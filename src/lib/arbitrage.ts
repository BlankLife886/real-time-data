import { getPriceai, getPriceaiAllOffers } from "./priceai";
import { getCheapai } from "./cheapai";
import { queryArbPersistence, recordArbSpreads } from "./db";

/**
 * 跨源比价 / 套利引擎。
 *
 * 把两个 AI 订阅聚合源（PriceAI priceai.cc + Cheap AI cheap-ai.uk）的报价，
 * 用统一 SKU 归一到同一「品牌·档位·周期」，从而回答两个问题：
 *  1) 同一商品在不同源/店铺的最低价差（跨源套利：哪买更便宜）。
 *  2) 同一 SKU 内最低价相对公允价（中位数）的折让（捡漏分）。
 *
 * 两个源都是后台渐进聚合、非阻塞读取；本引擎只读当前内存状态并现算，
 * 因此接口秒回，随后台抓取进度不断变准。所有价格只取 CNY、且落在合理区间。
 */

export type ArbSourceId = "priceai" | "cheapai";

export interface ArbOffer {
  source: ArbSourceId;
  sourceLabel: string;
  /** 店铺/渠道名 */
  store: string;
  price: number;
  currency: "CNY";
  /** 原始商品标题 */
  title: string;
  url: string;
  inStock: boolean;
}

export interface ArbGroup {
  key: string;
  /** 展示名，如「ChatGPT · Plus · 月」 */
  label: string;
  brand: string;
  tier: string;
  period: "month" | "year";
  offers: ArbOffer[];
  offerCount: number;
  /** 覆盖的源数量（>=2 才能做跨源套利） */
  sourceCount: number;
  sources: ArbSourceId[];
  /** 全组最低价 */
  low: number;
  lowSource: ArbSourceId;
  lowStore: string;
  lowUrl: string;
  /** 公允价：全组价格中位数 */
  median: number;
  /** 捡漏空间：median - low */
  spread: number;
  spreadPct: number;
  /** 各源最低价（跨源比价用） */
  perSourceLow: Array<{ source: ArbSourceId; sourceLabel: string; low: number }>;
  /** 跨源价差：各源最低价的最高 - 最低（仅 sourceCount>=2 有意义） */
  crossSpread: number;
  crossSpreadPct: number;
  crossSource: boolean;
  /** 综合机会分（越大越值得看） */
  score: number;
  /** 跨源价差已持续小时数（来自落库历史；0 = 刚出现或无历史） */
  persistHours: number;
}

export interface ArbPayload {
  updatedAt: string;
  status: "running" | "done";
  groups: ArbGroup[];
  totalOffers: number;
  matchedSkus: number;
  crossSourceSkus: number;
  sources: Array<{
    id: ArbSourceId;
    label: string;
    offers: number;
    status: "running" | "done";
  }>;
}

const SOURCE_LABEL: Record<ArbSourceId, string> = {
  priceai: "PriceAI",
  cheapai: "Cheap AI",
};

/* ——— SKU 归一：品牌 / 档位 / 周期 ——— */

const BRANDS: Array<{ key: string; label: string; re: RegExp }> = [
  { key: "chatgpt", label: "ChatGPT", re: /chat\s*gpt|openai|gpt[\s-]?(?:4|5|plus|pro|o\d)|奥特曼/i },
  { key: "claude", label: "Claude", re: /claude|anthropic/i },
  { key: "gemini", label: "Gemini", re: /gemini|bard|谷歌\s*ai/i },
  { key: "grok", label: "Grok", re: /\bgrok\b/i },
  { key: "perplexity", label: "Perplexity", re: /perplexity|pplx/i },
  { key: "cursor", label: "Cursor", re: /\bcursor\b/i },
  { key: "midjourney", label: "Midjourney", re: /midjourney|\bmj\b/i },
  { key: "sora", label: "Sora", re: /\bsora\b/i },
  { key: "copilot", label: "Copilot", re: /copilot/i },
  { key: "suno", label: "Suno", re: /\bsuno\b/i },
  { key: "runway", label: "Runway", re: /runway/i },
  { key: "deepseek", label: "DeepSeek", re: /deepseek|深度求索/i },
  { key: "kimi", label: "Kimi", re: /\bkimi\b/i },
  { key: "notion", label: "Notion", re: /notion/i },
  { key: "canva", label: "Canva", re: /canva/i },
  { key: "spotify", label: "Spotify", re: /spotify/i },
  { key: "youtube", label: "YouTube", re: /youtube|油管|\bytb\b/i },
  { key: "netflix", label: "Netflix", re: /netflix|奈飞/i },
  { key: "disney", label: "Disney+", re: /disney/i },
];

const TIERS: Array<{ key: string; label: string; re: RegExp }> = [
  { key: "max20", label: "Max 20x", re: /max\s*20x?|20\s*倍/i },
  { key: "max5", label: "Max 5x", re: /max\s*5x?|5\s*倍/i },
  { key: "ultra", label: "Ultra", re: /\bultra\b|旗舰/i },
  { key: "max", label: "Max", re: /\bmax\b/i },
  { key: "pro", label: "Pro", re: /\bpro\b|专业版/i },
  { key: "plus", label: "Plus", re: /\bplus\b|超能|升级版/i },
  { key: "team", label: "Team", re: /\bteam\b|团队版?/i },
  { key: "advanced", label: "Advanced", re: /advanced|高级版?/i },
  { key: "enterprise", label: "企业", re: /enterprise|business|企业版?|商业版?/i },
  { key: "go", label: "Go", re: /\bgo\b/i },
];

interface Canon {
  key: string;
  label: string;
  brand: string;
  tier: string;
  period: "month" | "year";
}

/** 从商品标题解析出归一 SKU；无法识别品牌则返回 null（不参与比价，避免误配） */
function canonical(title: string): Canon | null {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t) return null;
  const brand = BRANDS.find((b) => b.re.test(t));
  if (!brand) return null;
  const tier = TIERS.find((x) => x.re.test(t));
  const period: "month" | "year" =
    /年付|按年|\/年|一年|12\s*个?月|annual|yearly|年卡/i.test(t) ? "year" : "month";
  const tierKey = tier?.key ?? "base";
  return {
    key: `${brand.key}|${tierKey}|${period}`,
    label: `${brand.label}${tier ? ` · ${tier.label}` : ""} · ${period === "year" ? "年" : "月"}`,
    brand: brand.label,
    tier: tier?.label ?? "",
    period,
  };
}

/* ——— 价格清洗 ——— */

const MIN_PRICE = 0.5;
const MAX_PRICE = 5000;

function validPrice(p: number | null | undefined): p is number {
  return typeof p === "number" && Number.isFinite(p) && p >= MIN_PRICE && p <= MAX_PRICE;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/* ——— 采集各源报价并归一 ——— */

function collectOffers(
  priceaiOffers: ArbOffer[],
  cheapaiOffers: ArbOffer[],
): Map<string, { canon: Canon; offers: ArbOffer[] }> {
  const groups = new Map<string, { canon: Canon; offers: ArbOffer[] }>();
  const seen = new Set<string>();
  const push = (o: ArbOffer) => {
    const canon = canonical(o.title);
    if (!canon) return;
    /* 同源同链接同价去重 */
    const dedupe = `${o.source}|${o.url}|${o.price}`;
    if (o.url && seen.has(dedupe)) return;
    if (o.url) seen.add(dedupe);
    const slot = groups.get(canon.key) ?? { canon, offers: [] };
    slot.offers.push(o);
    groups.set(canon.key, slot);
  };
  priceaiOffers.forEach(push);
  cheapaiOffers.forEach(push);
  return groups;
}

function buildGroup(canon: Canon, offers: ArbOffer[]): ArbGroup {
  const sorted = [...offers].sort((a, b) => a.price - b.price);
  const prices = sorted.map((o) => o.price);
  const low = prices[0];
  const med = median(prices);
  const lowOffer = sorted[0];

  const perSourceMap = new Map<ArbSourceId, number>();
  for (const o of sorted) {
    const cur = perSourceMap.get(o.source);
    if (cur === undefined || o.price < cur) perSourceMap.set(o.source, o.price);
  }
  const perSourceLow = [...perSourceMap.entries()].map(([source, lo]) => ({
    source,
    sourceLabel: SOURCE_LABEL[source],
    low: lo,
  }));
  const sourceLows = perSourceLow.map((x) => x.low);
  const crossSpread =
    perSourceLow.length >= 2 ? Math.max(...sourceLows) - Math.min(...sourceLows) : 0;
  const crossSpreadPct =
    crossSpread > 0 ? crossSpread / Math.max(...sourceLows) : 0;

  const spread = Math.max(0, med - low);
  const spreadPct = med > 0 ? spread / med : 0;

  /* 机会分：跨源价差权重更高（可直接搬砖），叠加组内折让；样本太少降权 */
  const sampleFactor = Math.min(1, offers.length / 4);
  const score = Math.round(
    (crossSpreadPct * 140 + spreadPct * 60) * sampleFactor,
  );

  return {
    key: canon.key,
    label: canon.label,
    brand: canon.brand,
    tier: canon.tier,
    period: canon.period,
    offers: sorted.slice(0, 10),
    offerCount: offers.length,
    sourceCount: perSourceMap.size,
    sources: [...perSourceMap.keys()],
    low,
    lowSource: lowOffer.source,
    lowStore: lowOffer.store,
    lowUrl: lowOffer.url,
    median: Math.round(med * 100) / 100,
    spread: Math.round(spread * 100) / 100,
    spreadPct: Math.round(spreadPct * 1000) / 1000,
    perSourceLow,
    crossSpread: Math.round(crossSpread * 100) / 100,
    crossSpreadPct: Math.round(crossSpreadPct * 1000) / 1000,
    crossSource: perSourceMap.size >= 2,
    score,
    persistHours: 0,
  };
}

/** 跨源比价结果（非阻塞，随后台聚合进度变准） */
export async function getArbitrage(): Promise<ArbPayload> {
  /* PriceAI：榜面（快，45 商品最低价）+ 全量报价（渐进，逐店铺明细） */
  const channels = await getPriceai().catch(() => null);
  const all = getPriceaiAllOffers();
  const cheap = getCheapai();

  const priceaiOffers: ArbOffer[] = [];
  if (channels) {
    for (const p of channels.products) {
      if (p.currency !== "CNY" || !validPrice(p.lowestPrice)) continue;
      priceaiOffers.push({
        source: "priceai",
        sourceLabel: SOURCE_LABEL.priceai,
        store: p.sourceName || "PriceAI",
        price: p.lowestPrice as number,
        currency: "CNY",
        title: p.name,
        url: p.buyUrl || `https://priceai.cc/products/${p.id}`,
        inStock: p.inStockCount > 0,
      });
    }
  }
  for (const o of all.offers) {
    if (o.currency !== "CNY" || !validPrice(o.price)) continue;
    priceaiOffers.push({
      source: "priceai",
      sourceLabel: SOURCE_LABEL.priceai,
      store: o.sourceName || "PriceAI",
      price: o.price as number,
      currency: "CNY",
      title: o.productName,
      url: o.url || `https://priceai.cc/products/${o.productId}`,
      inStock: o.status === "in_stock",
    });
  }

  const cheapaiOffers: ArbOffer[] = [];
  for (const it of cheap.items) {
    if (!validPrice(it.price)) continue;
    cheapaiOffers.push({
      source: "cheapai",
      sourceLabel: SOURCE_LABEL.cheapai,
      store: it.storeName || "Cheap AI",
      price: it.price as number,
      currency: "CNY",
      title: it.name,
      url: it.productUrl || "https://cheap-ai.uk/",
      inStock: !/out|缺货|售罄|sold/i.test(it.status),
    });
  }

  const grouped = collectOffers(priceaiOffers, cheapaiOffers);
  const groups: ArbGroup[] = [];
  for (const { canon, offers } of grouped.values()) {
    /* 至少 2 条报价才有比价意义 */
    if (offers.length < 2) continue;
    groups.push(buildGroup(canon, offers));
  }
  groups.sort((a, b) => b.score - a.score);

  const status: "running" | "done" =
    all.status === "running" || cheap.status === "running" ? "running" : "done";

  /* 价差历史：聚合完成后落库（库内 20 分钟节流），并标注持续时长 */
  try {
    if (status === "done") {
      recordArbSpreads(
        groups
          .filter((g) => g.crossSource)
          .map((g) => ({
            sku: g.key,
            label: g.label,
            low: g.low,
            lowSource: g.lowSource,
            median: g.median,
            crossSpread: g.crossSpread,
            crossPct: g.crossSpreadPct,
            offerCount: g.offerCount,
            sourceCount: g.sourceCount,
          })),
      );
    }
    const persistence = queryArbPersistence();
    for (const g of groups) g.persistHours = persistence.get(g.key) ?? 0;
  } catch {
    /* 落库/查询失败不影响榜面 */
  }

  return {
    updatedAt: new Date().toISOString(),
    status,
    groups: groups.slice(0, 300),
    totalOffers: priceaiOffers.length + cheapaiOffers.length,
    matchedSkus: groups.length,
    crossSourceSkus: groups.filter((g) => g.crossSource).length,
    sources: [
      {
        id: "priceai",
        label: SOURCE_LABEL.priceai,
        offers: priceaiOffers.length,
        status: all.status,
      },
      {
        id: "cheapai",
        label: SOURCE_LABEL.cheapai,
        offers: cheapaiOffers.length,
        status: cheap.status,
      },
    ],
  };
}
