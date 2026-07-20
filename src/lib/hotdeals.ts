import { recordItems } from "./db";
import { globalSingleton, politeFetch, withTimeout } from "./shared";

/**
 * 爆款 / 好价数据层：
 * 什么值得买移动端「好价排行榜」（m.smzdm.com/top/）：总榜 + 8 个品类榜，
 * 每榜 20 条精细字段（到手价 / 优惠说明 / 商城 / 时间 / 评论数 / 值率），
 * 服务端直出，免签名。相比 PC 榜字段更全、覆盖更广（约 180 条）。
 * 均为公开数据的转述展示，不绕过登录墙 / 验证码。
 * （闲鱼在售数据已独立到 lib/xianyu.ts）
 */

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

type Slot<T> = { value: T | null; expiresAt: number; inflight: Promise<T> | null };

function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const slot = globalSingleton<Slot<T>>(`__shishi_deals_${key}`, () => ({
    value: null,
    expiresAt: 0,
    inflight: null,
  }));
  const fresh = slot.value !== null && slot.expiresAt > Date.now();
  if (fresh) return Promise.resolve(slot.value as T);
  if (!slot.inflight) {
    slot.inflight = withTimeout(fetcher(), 15_000)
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

/* ——————————————— 什么值得买 · 排行榜 ——————————————— */

export interface HotDeal {
  id: string;
  /** 榜内名次（同榜连续） */
  rank: number;
  title: string;
  url: string;
  img: string;
  /** 从优惠文本解析出的到手价（元），无法解析为 null */
  price: number | null;
  /** 原始优惠文本，如「127元（需用券）」「29-20神券」 */
  priceText: string;
  /** 商城，如 京东 / 拼多多 / 天猫超市 */
  mall: string;
  /** 上榜时间 HH:MM */
  time: string;
  /** 评论数 */
  comments: number;
  /** 值率（值得买用户「值」的百分比），如 88 */
  worthy: number;
}

export interface HotDealBoard {
  /** 榜单标识（分类 slug） */
  key: string;
  name: string;
  items: HotDeal[];
}

export interface SmzdmPayload {
  updatedAt: string;
  total: number;
  boards: HotDealBoard[];
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
}

/**
 * 从优惠文本抽取到手价：取第一个「XX元」数字。
 * 「29-20神券」「满减」等无绝对价的返回 null（但保留原文）。
 */
function parsePrice(text: string): number | null {
  const m = /([0-9]+(?:\.[0-9]+)?)\s*元/.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function pick(re: RegExp, s: string): string {
  const m = re.exec(s);
  return m ? m[1].trim() : "";
}

/** 值得买移动端好价榜：总榜 + 8 个品类榜 */
const SMZDM_BOARDS: Array<{ slug: string; name: string }> = [
  { slug: "", name: "好价热度总榜" },
  { slug: "diannaoshuma", name: "电脑数码" },
  { slug: "jiayongdianqi", name: "家用电器" },
  { slug: "yundonghuwai", name: "运动户外" },
  { slug: "fushixiebao", name: "服饰鞋包" },
  { slug: "gehuhuazhuang", name: "个护化妆" },
  { slug: "muyingyongpin", name: "母婴用品" },
  { slug: "riyongbaihuo", name: "日用百货" },
  { slug: "youxi", name: "游戏" },
];

/**
 * 解析 m.smzdm.com/top 页面的 zm-card 卡片。
 * 字段：标题 / 到手价 / 优惠说明 / 商城 / 时间 / 评论数 / 值率。
 */
function parseMobileTop(html: string): HotDeal[] {
  const linkRe =
    /<a href="(https:\/\/m\.smzdm\.com\/p\/(\d+)\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
  const items: HotDeal[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;

  while ((m = linkRe.exec(html)) !== null) {
    const url = m[1];
    const id = m[2];
    const body = m[3];
    if (!body.includes("zm-card") || seen.has(id)) continue;
    seen.add(id);

    const title = decodeEntities(pick(/card-title[^>]*>([^<]+)</, body));
    if (!title) continue;
    const priceText = decodeEntities(pick(/card-price[^>]*>([^<]*)</, body));
    const mall = decodeEntities(pick(/card-mall[^>]*>([^<]+)</, body));
    const img = pick(/<img src="(https:\/\/y\.zdmimg[^"]+)"/, body);
    const time = pick(/<span[^>]*>(\d{1,2}:\d{2})<\/span>/, body);
    const comments = Number(
      pick(/icon-comment-o-thin[^>]*><\/i><span[^>]*>([\d.]+)</, body),
    );
    const worthy = Number(
      pick(/icon-zhi-o-thin[^>]*><\/i><span[^>]*>([\d.]+)%/, body),
    );

    items.push({
      id,
      rank: items.length + 1,
      title,
      url: url.replace("m.smzdm.com", "www.smzdm.com"),
      img,
      price: parsePrice(priceText),
      priceText,
      mall,
      time,
      comments: Number.isFinite(comments) ? comments : 0,
      worthy: Number.isFinite(worthy) ? worthy : 0,
    });
  }
  return items;
}

async function fetchBoard(slug: string): Promise<HotDeal[]> {
  const url = `https://m.smzdm.com/top/${slug ? `${slug}/` : ""}`;
  const res = await politeFetch(url, {
    headers: {
      Referer: "https://m.smzdm.com/top/",
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": MOBILE_UA,
    },
    timeoutMs: 12_000,
  });
  if (!res.ok) throw new Error(`smzdm HTTP ${res.status}`);
  return parseMobileTop(await res.text());
}

export function getSmzdmTop(): Promise<SmzdmPayload> {
  return cached("smzdm", 15 * 60_000, async () => {
    const results = await Promise.all(
      SMZDM_BOARDS.map(async (b) => ({
        board: b,
        items: await fetchBoard(b.slug).catch(() => [] as HotDeal[]),
      })),
    );
    const boards: HotDealBoard[] = results
      .filter((r) => r.items.length > 0)
      .map((r) => ({
        key: r.board.slug || "all",
        name: r.board.name,
        items: r.items,
      }));
    if (boards.length === 0) throw new Error("smzdm 解析为空（页面结构可能变化）");

    /* 落库进全局索引：可被 /search 搜到、可导出，形成好价历史 */
    try {
      const now = new Date().toISOString();
      recordItems(
        boards.flatMap((b) =>
          b.items.map((d) => ({
            id: `smzdm_${d.id}`,
            title: d.priceText ? `${d.title}（${d.priceText}）` : d.title,
            url: d.url,
            source: `值得买·${b.name}`,
            platform: "值得买",
            kind: "hot",
            category: "消费",
            publishedAt: now,
            heat: d.comments || null,
            rank: d.rank,
          })),
        ),
      );
    } catch {
      /* 索引失败不影响页面 */
    }

    return {
      updatedAt: new Date().toISOString(),
      total: boards.reduce((n, b) => n + b.items.length, 0),
      boards,
    };
  });
}
