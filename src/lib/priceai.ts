import { globalSingleton, politeFetch, sleep, withTimeout } from "./shared";
import { recordPrices } from "./db";

/**
 * 卡网聚合数据层：来自 PriceAI（priceai.cc，开源仓库 github.com/dimthink/PriceAI）。
 * 覆盖全站四个模块 + 逐商品完整报价：
 * - /channels        卡网订阅比价（45 个标准商品，聚合 6600+ 报价的榜面）
 * - /api/products/<id>/offers  站点自身的公开 JSON 接口，逐商品全部报价（可翻页）
 * - /official-prices 官方订阅多地区价（App Store / Google Play 各国价 + 人民币估算）
 * - /official-api    官方 API 模型价目 + 官方订阅套餐额度
 * - /api-transit     API 中转站（倍率、充值系数、风险标签）
 * 页面为 Next.js RSC 流式渲染，数据内嵌在 self.__next_f.push 分片中，
 * 拼接分片后按平衡括号提取目标数组即可。
 */

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

type Slot<T> = { value: T | null; expiresAt: number; inflight: Promise<T> | null };

function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const slot = globalSingleton<Slot<T>>(`__shishi_priceai_${key}`, () => ({
    value: null,
    expiresAt: 0,
    inflight: null,
  }));
  const fresh = slot.value !== null && slot.expiresAt > Date.now();
  if (fresh) return Promise.resolve(slot.value as T);
  if (!slot.inflight) {
    slot.inflight = withTimeout(fetcher(), 20_000)
      .then((v) => {
        slot.value = v;
        slot.expiresAt = Date.now() + ttlMs;
        return v;
      })
      .finally(() => {
        slot.inflight = null;
      });
    slot.inflight.catch(() => {});
  }
  if (slot.value !== null) return Promise.resolve(slot.value);
  return slot.inflight;
}

/* ——— RSC flight 解析 ——— */

/** 拼接 Next.js flight 分片为完整字符串 */
function joinFlightChunks(html: string): string {
  const parts: string[] = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      parts.push(JSON.parse(m[1]) as string);
    } catch {
      /* 忽略非字符串分片 */
    }
  }
  return parts.join("");
}

/** 从 flight 流中按平衡括号提取 "key":[...] 数组并解析（flight 的 $undefined 归一为 null） */
function extractArray(blob: string, key: string): unknown[] | null {
  const anchor = `"${key}":[`;
  const i = blob.indexOf(anchor);
  if (i < 0) return null;
  const start = i + anchor.length - 1;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = start; j < blob.length; j++) {
    const c = blob[j];
    if (esc) {
      esc = false;
      continue;
    }
    if (c === "\\") {
      esc = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) {
        try {
          const raw = blob
            .slice(start, j + 1)
            .replaceAll('"$undefined"', "null");
          return JSON.parse(raw) as unknown[];
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function fetchFlight(path: string): Promise<string> {
  const res = await politeFetch(`https://priceai.cc${path}`, {
    timeoutMs: 15000,
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`priceai.cc${path} HTTP ${res.status}`);
  return joinFlightChunks(await res.text());
}

/* ═══════════ 模块一：卡网订阅比价（/channels） ═══════════ */

export interface PriceaiProduct {
  id: string;
  slug: string;
  /** 标准商品名，如 ChatGPT Plus 正价代充 */
  name: string;
  /** 规格，如 Plus / Pro 20x */
  spec: string;
  summary: string;
  /** 平台分组：ChatGPT / Claude / Gemini / Grok / 接码 / 邮箱 / 其他 */
  platform: string;
  /** 商品类型，如 订阅/会员 */
  productType: string;
  /** 最低有货价（CNY） */
  lowestPrice: number | null;
  currency: string;
  /** 有货 / 缺货 等标签 */
  priceLabel: string;
  /** good / warn 等色调提示 */
  priceTone: string;
  offerCount: number;
  inStockCount: number;
  outOfStockCount: number;
  warrantyOfferCount: number;
  /** 最低价来源店铺名 */
  sourceName: string;
  /** 来源商品原始标题 */
  sourceTitle: string;
  /** 原站购买链接 */
  buyUrl: string;
  /** 商品口径更新时间 */
  updatedAt: string;
  /** 报价最近确认时间 */
  latestSeenAt: string;
}

export interface PriceaiPayload {
  updatedAt: string;
  products: PriceaiProduct[];
  /** 平台分组及数量（按出现顺序） */
  platforms: Array<{ name: string; count: number }>;
  offerTotal: number;
  inStockTotal: number;
}

interface RawOffer {
  url?: string;
  price?: number;
  status?: string;
  currency?: string;
  sourceName?: string;
  sourceTitle?: string;
  sourceStoreName?: string;
}

interface RawProduct {
  id?: string;
  slug?: string;
  spec?: string;
  summary?: string;
  platform?: string;
  updatedAt?: string;
  offerCount?: number;
  displayName?: string;
  lowestOffer?: RawOffer | null;
  lowestPrice?: number | null;
  productType?: string;
  inStockCount?: number;
  latestSeenAt?: string;
  lowestPriceTone?: string;
  outOfStockCount?: number;
  lowestPriceLabel?: string;
  warrantyOfferCount?: number;
}

async function fetchChannels(): Promise<PriceaiPayload> {
  const blob = await fetchFlight("/channels");
  const raw = extractArray(blob, "products") as RawProduct[] | null;
  if (!raw || raw.length === 0) throw new Error("priceai products 解析失败");

  const products: PriceaiProduct[] = raw
    .filter((p) => p.displayName)
    .map((p) => {
      const lo = p.lowestOffer ?? {};
      return {
        id: p.id ?? p.slug ?? p.displayName!,
        slug: p.slug ?? "",
        name: p.displayName!,
        spec: p.spec ?? "",
        summary: p.summary ?? "",
        platform: p.platform ?? "其他",
        productType: p.productType ?? "",
        lowestPrice: typeof p.lowestPrice === "number" ? p.lowestPrice : null,
        currency: lo.currency ?? "CNY",
        priceLabel: p.lowestPriceLabel ?? "",
        priceTone: p.lowestPriceTone ?? "",
        offerCount: p.offerCount ?? 0,
        inStockCount: p.inStockCount ?? 0,
        outOfStockCount: p.outOfStockCount ?? 0,
        warrantyOfferCount: p.warrantyOfferCount ?? 0,
        sourceName: lo.sourceName || lo.sourceStoreName || "",
        sourceTitle: lo.sourceTitle ?? "",
        buyUrl: lo.url ?? "",
        updatedAt: p.updatedAt ?? "",
        latestSeenAt: p.latestSeenAt ?? "",
      };
    });

  const platformOrder: string[] = [];
  const platformCount = new Map<string, number>();
  for (const p of products) {
    if (!platformCount.has(p.platform)) platformOrder.push(p.platform);
    platformCount.set(p.platform, (platformCount.get(p.platform) ?? 0) + 1);
  }

  /* 价格历史落库（同一商品 20 分钟内只落一条），供走势图积累数据 */
  try {
    recordPrices(
      products.map((p) => ({
        productId: p.id,
        name: p.name,
        platform: p.platform,
        lowest: p.currency === "CNY" ? p.lowestPrice : null,
        offerCount: p.offerCount,
        inStock: p.inStockCount,
      })),
    );
  } catch {
    /* 落库失败不影响榜面 */
  }

  return {
    updatedAt: new Date().toISOString(),
    products,
    platforms: platformOrder.map((name) => ({
      name,
      count: platformCount.get(name) ?? 0,
    })),
    offerTotal: products.reduce((s, p) => s + p.offerCount, 0),
    inStockTotal: products.reduce((s, p) => s + p.inStockCount, 0),
  };
}

/** 卡网聚合比价表（10 分钟缓存） */
export function getPriceai(): Promise<PriceaiPayload> {
  return cached("channels", 10 * 60_000, fetchChannels);
}

/* ═══════════ 模块二：逐商品完整报价（站点公开 JSON 接口） ═══════════ */

export interface PriceaiOffer {
  id: string;
  price: number | null;
  currency: string;
  status: string;
  /** 库存数量（部分渠道无） */
  stockCount: number | null;
  sourceName: string;
  sourceTitle: string;
  /** 渠道标签，如 卡密 / 自动发货 / 质保 */
  tags: string[];
  /** 采集器类型，如 shopApi / html */
  collectorKind: string;
  lastSeenAt: string;
  url: string;
}

export interface PriceaiOffersPayload {
  productId: string;
  total: number;
  offset: number;
  offers: PriceaiOffer[];
}

interface RawFullOffer {
  id?: string;
  url?: string;
  tags?: string[];
  price?: number | null;
  status?: string;
  currency?: string;
  sourceName?: string;
  stockCount?: number | null;
  sourceTitle?: string;
  lastSeenAt?: string;
  collectorKind?: string | null;
  sourceStoreName?: string;
}

/** 单页报价原始抓取（上游单页上限 200） */
async function fetchOffersPage(
  safeId: string,
  offset: number,
  limit: number,
): Promise<{ total: number; offers: PriceaiOffer[] }> {
  const res = await politeFetch(
    `https://priceai.cc/api/products/${safeId}/offers?limit=${limit}&offset=${offset}`,
    {
      timeoutMs: 15000,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json",
        Referer: `https://priceai.cc/products/${safeId}`,
      },
    },
  );
  if (!res.ok) throw new Error(`offers HTTP ${res.status}`);
  const json = (await res.json()) as { total?: number; offers?: RawFullOffer[] };
  const offers: PriceaiOffer[] = (json.offers ?? []).map((o) => ({
    id: o.id ?? "",
    price: typeof o.price === "number" ? o.price : null,
    currency: o.currency ?? "CNY",
    status: o.status ?? "",
    stockCount: typeof o.stockCount === "number" ? o.stockCount : null,
    sourceName: o.sourceName || o.sourceStoreName || "",
    sourceTitle: o.sourceTitle ?? "",
    tags: Array.isArray(o.tags) ? o.tags.slice(0, 6) : [],
    collectorKind: o.collectorKind ?? "",
    lastSeenAt: o.lastSeenAt ?? "",
    url: o.url ?? "",
  }));
  return { total: json.total ?? offers.length, offers };
}

/** 逐商品全部报价，走 priceai.cc 自身的公开 JSON 接口，可翻页 */
export function getPriceaiOffers(
  productId: string,
  offset = 0,
  limit = 50,
): Promise<PriceaiOffersPayload> {
  const safeId = productId.toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (!safeId) return Promise.reject(new Error("无效商品 ID"));
  const safeOffset = Math.max(0, Math.min(5000, Math.floor(offset)));
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  return cached(`offers_${safeId}_${safeOffset}_${safeLimit}`, 5 * 60_000, async () => {
    const page = await fetchOffersPage(safeId, safeOffset, safeLimit);
    return { productId: safeId, total: page.total, offset: safeOffset, offers: page.offers };
  });
}

/* ═══════════ 模块二B：全量报价平铺（后台渐进聚合） ═══════════ */

export interface FlatOffer extends PriceaiOffer {
  productId: string;
  productName: string;
  platform: string;
}

export interface AllOffersPayload {
  updatedAt: string;
  /** running=后台仍在抓取，done=本轮已抓全 */
  status: "running" | "done";
  fetchedProducts: number;
  productTotal: number;
  /** 已聚合条数（全部，未截断） */
  collected: number;
  /** 上游报价总数估计（来自榜面 offerCount 合计） */
  estimate: number;
  offers: FlatOffer[];
}

interface AllOffersState {
  status: "idle" | "running" | "done";
  /** 正在对外提供的数据（上一轮完整结果或本轮渐进结果） */
  offers: FlatOffer[];
  fetchedProducts: number;
  productTotal: number;
  estimate: number;
  updatedAt: string;
  finishedAt: number;
  running: Promise<void> | null;
}

const ALL_OFFERS_TTL = 15 * 60_000;
const PAGE_SIZE = 200;
const PER_PRODUCT_CAP = 2000;
const TOTAL_CAP = 12000;

function allOffersState(): AllOffersState {
  return globalSingleton<AllOffersState>("__shishi_priceai_alloffers", () => ({
    status: "idle",
    offers: [],
    fetchedProducts: 0,
    productTotal: 0,
    estimate: 0,
    updatedAt: "",
    finishedAt: 0,
    running: null,
  }));
}

async function runAllOffersJob(st: AllOffersState): Promise<void> {
  const channels = await getPriceai();
  const products = channels.products;
  st.productTotal = products.length;
  st.estimate = channels.offerTotal;
  st.fetchedProducts = 0;
  /* 渐进重建：新一轮结果逐商品替换旧数据，避免整轮期间数据清零 */
  const seen = new Set<string>();
  const fresh: FlatOffer[] = [];

  for (const p of products) {
    if (fresh.length >= TOTAL_CAP) break;
    try {
      let offset = 0;
      const cap = Math.min(p.offerCount || PAGE_SIZE, PER_PRODUCT_CAP);
      while (offset < cap && fresh.length < TOTAL_CAP) {
        const page = await withTimeout(fetchOffersPage(p.id, offset, PAGE_SIZE), 15_000);
        for (const o of page.offers) {
          const key = o.id || `${p.id}|${o.url}`;
          if (seen.has(key)) continue;
          seen.add(key);
          fresh.push({ ...o, productId: p.id, productName: p.name, platform: p.platform });
        }
        offset += page.offers.length;
        if (page.offers.length < PAGE_SIZE || offset >= page.total) break;
        await sleep(200);
      }
    } catch {
      /* 单商品失败不阻塞整轮 */
    }
    st.fetchedProducts += 1;
    /* 渐进可见：把已完成部分 + 旧数据中未覆盖的商品合并 */
    const doneIds = new Set(fresh.map((o) => o.productId));
    st.offers = [...fresh, ...st.offers.filter((o) => !doneIds.has(o.productId))];
    st.updatedAt = new Date().toISOString();
    await sleep(200);
  }

  st.offers = fresh;
  st.updatedAt = new Date().toISOString();
  st.finishedAt = Date.now();
  st.status = "done";
}

/**
 * 全量报价平铺。首次调用启动后台聚合任务并立即返回已聚合部分；
 * 任务约 1-2 分钟抓全全部商品报价，15 分钟后自动重新聚合。
 */
export function getPriceaiAllOffers(): AllOffersPayload {
  const st = allOffersState();
  const stale = st.status === "done" && Date.now() - st.finishedAt > ALL_OFFERS_TTL;
  if ((st.status === "idle" || stale) && !st.running) {
    st.status = "running";
    st.running = withTimeout(runAllOffersJob(st), 5 * 60_000, "全量聚合超时")
      .catch(() => {
        /* 失败保留已抓到的部分，下次调用重试 */
        if (st.status === "running") st.status = st.offers.length > 0 ? "done" : "idle";
        st.finishedAt = Date.now() - ALL_OFFERS_TTL + 60_000;
      })
      .finally(() => {
        st.running = null;
      });
  }
  return {
    updatedAt: st.updatedAt || new Date().toISOString(),
    status: st.status === "done" ? "done" : "running",
    fetchedProducts: st.fetchedProducts,
    productTotal: st.productTotal,
    collected: st.offers.length,
    estimate: st.estimate,
    offers: st.offers,
  };
}

/* ═══════════ 模块二C：聚合统计（供页面图表） ═══════════ */

export interface PriceaiStats {
  updatedAt: string;
  status: "running" | "done";
  collected: number;
  estimate: number;
  fetchedProducts: number;
  productTotal: number;
  /** 近 24 小时报价确认活跃度（按 lastSeenAt 分桶，旧→新） */
  activity: Array<{ hour: string; count: number }>;
  /** 各平台报价量 / 有货量 / 最低价（CNY） */
  platforms: Array<{ name: string; offers: number; inStock: number; low: number | null }>;
  /** 价格区间分布（仅 CNY 报价） */
  priceBuckets: Array<{ label: string; count: number }>;
}

const PRICE_BUCKETS: Array<{ label: string; max: number }> = [
  { label: "0-10", max: 10 },
  { label: "10-30", max: 30 },
  { label: "30-50", max: 50 },
  { label: "50-100", max: 100 },
  { label: "100-200", max: 200 },
  { label: "200-500", max: 500 },
  { label: "500+", max: Infinity },
];

/**
 * 从当前聚合状态实时计算图表数据（纯内存，随后台抓取进度变化）。
 * 调用本身也会在需要时触发全量聚合任务。
 */
export function getPriceaiStats(): PriceaiStats {
  const payload = getPriceaiAllOffers();
  const offers = payload.offers;
  const now = Date.now();

  /* 24 小时活跃度：lastSeenAt 落进哪个小时桶 */
  const buckets = new Array<number>(24).fill(0);
  for (const o of offers) {
    if (!o.lastSeenAt) continue;
    const t = new Date(o.lastSeenAt).getTime();
    if (Number.isNaN(t)) continue;
    const ageH = Math.floor((now - t) / 3_600_000);
    if (ageH < 0 || ageH > 23) continue;
    buckets[23 - ageH] += 1;
  }
  const hourFmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const activity = buckets.map((count, i) => ({
    hour: hourFmt.format(new Date(now - (23 - i) * 3_600_000)),
    count,
  }));

  /* 平台聚合 */
  const byPlatform = new Map<string, { offers: number; inStock: number; low: number | null }>();
  for (const o of offers) {
    const slot = byPlatform.get(o.platform) ?? { offers: 0, inStock: 0, low: null };
    slot.offers += 1;
    if (o.status === "in_stock") slot.inStock += 1;
    if (o.price !== null && o.currency === "CNY" && o.price > 0) {
      slot.low = slot.low === null ? o.price : Math.min(slot.low, o.price);
    }
    byPlatform.set(o.platform, slot);
  }
  const platforms = [...byPlatform.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.offers - a.offers);

  /* 价格区间分布 */
  const priceBuckets = PRICE_BUCKETS.map((b) => ({ label: b.label, count: 0 }));
  for (const o of offers) {
    if (o.price === null || o.currency !== "CNY" || o.price < 0) continue;
    const idx = PRICE_BUCKETS.findIndex((b) => o.price! < b.max);
    if (idx >= 0) priceBuckets[idx].count += 1;
  }

  return {
    updatedAt: payload.updatedAt,
    status: payload.status,
    collected: payload.collected,
    estimate: payload.estimate,
    fetchedProducts: payload.fetchedProducts,
    productTotal: payload.productTotal,
    activity,
    platforms,
    priceBuckets,
  };
}

/* ═══════════ 模块三：官方订阅多地区价（/official-prices） ═══════════ */

export interface OfficialPriceRow {
  /** 应用，如 chatgpt / claude / gemini / grok */
  app: string;
  /** 套餐，如 go-monthly / plus-monthly */
  plan: string;
  countryCode: string;
  country: string;
  priceText: string;
  /** 人民币估算价 */
  cnyPrice: number | null;
  currency: string;
  status: string;
  sourceUrl: string;
  fetchedAt: string;
}

export interface OfficialPricesPayload {
  updatedAt: string;
  rows: OfficialPriceRow[];
  /** 套餐清单（appSlug + planSlug + 展示名） */
  plans: Array<{ app: string; plan: string; label: string; period: string }>;
}

interface RawPriceRow {
  countryCode?: string;
  countryLabel?: string;
  currencyCode?: string;
  appSlug?: string;
  planSlug?: string;
  priceText?: string;
  sourceUrl?: string;
  fetchedAt?: string;
  status?: string;
  cnyPrice?: number | null;
}

interface RawPlan {
  appSlug?: string;
  slug?: string;
  label?: string;
  billingPeriod?: string;
}

async function fetchOfficialPrices(): Promise<OfficialPricesPayload> {
  const blob = await fetchFlight("/official-prices");
  const rawRows = (extractArray(blob, "rows") as RawPriceRow[] | null) ?? [];
  const rawPlans = (extractArray(blob, "plans") as RawPlan[] | null) ?? [];
  if (rawRows.length === 0) throw new Error("official-prices rows 解析失败");
  return {
    updatedAt: new Date().toISOString(),
    rows: rawRows
      .filter((r) => r.appSlug && r.planSlug)
      .map((r) => ({
        app: r.appSlug!,
        plan: r.planSlug!,
        countryCode: r.countryCode ?? "",
        country: r.countryLabel ?? r.countryCode ?? "",
        priceText: r.priceText ?? "",
        cnyPrice: typeof r.cnyPrice === "number" ? r.cnyPrice : null,
        currency: r.currencyCode ?? "",
        status: r.status ?? "",
        sourceUrl: r.sourceUrl ?? "",
        fetchedAt: r.fetchedAt ?? "",
      })),
    plans: rawPlans
      .filter((p) => p.appSlug && p.slug)
      .map((p) => ({
        app: p.appSlug!,
        plan: p.slug!,
        label: p.label ?? p.slug!,
        period: p.billingPeriod ?? "",
      })),
  };
}

/** 官方订阅多地区价（30 分钟缓存，上游一天更新数次） */
export function getPriceaiOfficial(): Promise<OfficialPricesPayload> {
  return cached("official", 30 * 60_000, fetchOfficialPrices);
}

/* ═══════════ 模块四：官方 API 价目（/official-api） ═══════════ */

export interface ApiModelRow {
  id: string;
  name: string;
  /** 厂商系列：OpenAI / Anthropic / Google / DeepSeek… */
  family: string;
  description: string;
  contextWindow: string;
  capabilities: string[];
  /** 输入价 USD / 1M tokens（部分免费或订阅制为 null） */
  inputUsd: number | null;
  /** 输出价 USD / 1M tokens */
  outputUsd: number | null;
  /** 免费 / 计费说明 */
  planNote: string;
  sourceUrl: string;
}

export interface ApiPlanRow {
  provider: string;
  name: string;
  priceLabel: string;
  quotaSummary: string;
  url: string;
}

export interface OfficialApiPayload {
  updatedAt: string;
  models: ApiModelRow[];
  plans: ApiPlanRow[];
}

interface RawApiModel {
  id?: string;
  displayName?: string;
  family?: string;
  description?: string;
  contextWindow?: string;
  capabilities?: string[];
  sourceUrl?: string;
}

interface RawApiOffer {
  modelId?: string;
  inputPrice?: { kind?: string; usdPerMTokens?: number } | null;
  outputPrice?: { kind?: string; usdPerMTokens?: number } | null;
  freeOrPlan?: string;
}

interface RawApiPlan {
  providerName?: string;
  name?: string;
  priceLabel?: string;
  quotaSummary?: string;
  url?: string;
}

async function fetchOfficialApi(): Promise<OfficialApiPayload> {
  const blob = await fetchFlight("/official-api");
  const rawModels = (extractArray(blob, "models") as RawApiModel[] | null) ?? [];
  const rawOffers = (extractArray(blob, "offers") as RawApiOffer[] | null) ?? [];
  const rawPlans = (extractArray(blob, "plans") as RawApiPlan[] | null) ?? [];
  if (rawModels.length === 0) throw new Error("official-api models 解析失败");

  const offerByModel = new Map<string, RawApiOffer>();
  for (const o of rawOffers) {
    if (o.modelId && !offerByModel.has(o.modelId)) offerByModel.set(o.modelId, o);
  }

  return {
    updatedAt: new Date().toISOString(),
    models: rawModels
      .filter((m) => m.id && m.displayName)
      .map((m) => {
        const o = offerByModel.get(m.id!) ?? {};
        return {
          id: m.id!,
          name: m.displayName!,
          family: m.family ?? "",
          description: m.description ?? "",
          contextWindow: m.contextWindow ?? "",
          capabilities: m.capabilities ?? [],
          inputUsd: o.inputPrice?.usdPerMTokens ?? null,
          outputUsd: o.outputPrice?.usdPerMTokens ?? null,
          planNote: o.freeOrPlan ?? "",
          sourceUrl: m.sourceUrl ?? "",
        };
      }),
    plans: rawPlans
      .filter((p) => p.name)
      .map((p) => ({
        provider: p.providerName ?? "",
        name: p.name!,
        priceLabel: (p.priceLabel ?? "").replace(/^\$\$/, "$"),
        quotaSummary: p.quotaSummary ?? "",
        url: p.url ?? "",
      })),
  };
}

/** 官方 API 模型价目（30 分钟缓存） */
export function getPriceaiApi(): Promise<OfficialApiPayload> {
  return cached("api", 30 * 60_000, fetchOfficialApi);
}

/* ═══════════ 模块五：API 中转站（/api-transit） ═══════════ */

export interface TransitPriceRow {
  family: string;
  groupName: string;
  billingMode: string;
  /** 输入价（CNY / 1M tokens，token 计费时） */
  inputPrice: number | null;
  outputPrice: number | null;
  fixedPrice: number | null;
  rechargeRatio: string;
  standardModel: string;
}

export interface TransitStation {
  id: string;
  name: string;
  status: string;
  summary: string;
  websiteUrl: string;
  operatorType: string;
  minimumTopUp: string;
  paymentMethods: string[];
  riskLabels: string[];
  prices: TransitPriceRow[];
  lastUpdatedAt: string;
}

export interface TransitPayload {
  updatedAt: string;
  stations: TransitStation[];
}

interface RawTransitPrice {
  family?: string;
  groupName?: string;
  billingMode?: string;
  inputPrice?: number | null;
  outputPrice?: number | null;
  fixedPrice?: number | null;
  rechargeRatio?: string;
  standardModel?: string;
}

interface RawStation {
  id?: string;
  name?: string;
  status?: string;
  summary?: string;
  websiteUrl?: string;
  operatorType?: string;
  minimumTopUp?: string | number | null;
  paymentMethods?: string[] | null;
  riskLabels?: string[] | null;
  prices?: RawTransitPrice[] | null;
  lastUpdatedAt?: string;
}

async function fetchTransit(): Promise<TransitPayload> {
  const blob = await fetchFlight("/api-transit");
  const raw = (extractArray(blob, "stations") as RawStation[] | null) ?? [];
  if (raw.length === 0) throw new Error("api-transit stations 解析失败");
  return {
    updatedAt: new Date().toISOString(),
    stations: raw
      .filter((s) => s.name)
      .map((s) => ({
        id: s.id ?? s.name!,
        name: s.name!,
        status: s.status ?? "",
        summary: s.summary ?? "",
        websiteUrl: s.websiteUrl ?? "",
        operatorType: s.operatorType ?? "",
        minimumTopUp: s.minimumTopUp == null ? "" : String(s.minimumTopUp),
        paymentMethods: s.paymentMethods ?? [],
        riskLabels: s.riskLabels ?? [],
        lastUpdatedAt: s.lastUpdatedAt ?? "",
        prices: (s.prices ?? []).map((p) => ({
          family: p.family ?? "",
          groupName: p.groupName ?? "",
          billingMode: p.billingMode ?? "",
          inputPrice: typeof p.inputPrice === "number" ? p.inputPrice : null,
          outputPrice: typeof p.outputPrice === "number" ? p.outputPrice : null,
          fixedPrice: typeof p.fixedPrice === "number" ? p.fixedPrice : null,
          rechargeRatio: p.rechargeRatio ?? "",
          standardModel: p.standardModel ?? "",
        })),
      })),
  };
}

/** API 中转站清单（30 分钟缓存） */
export function getPriceaiTransit(): Promise<TransitPayload> {
  return cached("transit", 30 * 60_000, fetchTransit);
}
