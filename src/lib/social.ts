import { globalSingleton, politeFetch, sleep, stripHtml, withTimeout } from "./shared";

/**
 * 社交页数据层：
 * - 推特趋势：trends24.in 公开页面（Twitter 官方 API 需付费，这是常用的公开镜像站）；
 * - Telegram：官方 t.me/s/<频道> 公开网页预览（仅对开启预览的公开频道有效）；
 * - 链动小铺：发卡平台公开店铺接口（shopApi/Shop/*），店铺链接由用户在设置里配置。
 */

type Slot<T> = { value: T | null; expiresAt: number; inflight: Promise<T> | null };

function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const slot = globalSingleton<Slot<T>>(`__shishi_social_${key}`, () => ({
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

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

/* ——— 推特趋势（trends24.in）——— */

export interface TwTrend {
  rank: number;
  name: string;
  url: string;
  /** 推文量文本，如 "1.2M"（页面有时不提供） */
  tweets: string;
}

export interface TwRegion {
  region: string;
  trends: TwTrend[];
}

export interface TwPayload {
  updatedAt: string;
  regions: TwRegion[];
}

async function fetchTwRegion(path: string, label: string): Promise<TwRegion> {
  const res = await politeFetch(`https://trends24.in/${path}`, {
    headers: { Accept: "text/html" },
  });
  if (!res.ok) throw new Error(`trends24 HTTP ${res.status}`);
  const html = await res.text();
  // 取第一张（最新一小时）趋势卡片；页面属性未加引号
  const m = /<ol class=trend-card__list>([\s\S]*?)<\/ol>/.exec(html);
  const trends: TwTrend[] = [];
  if (m) {
    const re =
      /<a href="(https:\/\/twitter\.com\/search\?q=[^"]+)"[^>]*>([^<]+)<\/a><span class=tweet-count[^>]*data-count=(?:"?)(\d*)/g;
    for (const it of m[1].matchAll(re)) {
      trends.push({
        rank: trends.length + 1,
        name: decodeEntities(it[2]).trim(),
        url: it[1],
        tweets: it[3] ? formatTweetCount(Number(it[3])) : "",
      });
      if (trends.length >= 30) break;
    }
  }
  return { region: label, trends };
}

function formatTweetCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

/** trends24 各地区页面（探测确认可用）；全球+美国在前 */
const TW_REGIONS: Array<{ path: string; label: string }> = [
  { path: "", label: "全球" },
  { path: "united-states/", label: "美国" },
  { path: "japan/", label: "日本" },
  { path: "united-kingdom/", label: "英国" },
  { path: "india/", label: "印度" },
  { path: "singapore/", label: "新加坡" },
  { path: "canada/", label: "加拿大" },
  { path: "germany/", label: "德国" },
  { path: "france/", label: "法国" },
  { path: "brazil/", label: "巴西" },
  { path: "australia/", label: "澳大利亚" },
];

export function getTwitterTrends(): Promise<TwPayload> {
  return cached("tw", 10 * 60_000, async () => {
    // 分批抓取，避免 11 个并发请求触发限流
    const regions: TwRegion[] = [];
    for (let i = 0; i < TW_REGIONS.length; i += 4) {
      const batch = await Promise.all(
        TW_REGIONS.slice(i, i + 4).map((r) =>
          fetchTwRegion(r.path, r.label).catch(
            () => ({ region: r.label, trends: [] }) satisfies TwRegion,
          ),
        ),
      );
      regions.push(...batch);
    }
    return {
      updatedAt: new Date().toISOString(),
      regions: regions.filter((r) => r.trends.length > 0),
    };
  });
}

/* ——— 微博 / 小红书（rebang.today 开放聚合，与热榜爬虫同一来源）——— */

export interface BoardItem {
  rank: number;
  title: string;
  url: string;
  /** 热度文本，如 "116万热度" / "943.1w" */
  heat: string;
  /** 标签：热 / 新 / 爆 / 沸 */
  tag: string;
  tagColor: string;
}

export interface BoardPayload {
  updatedAt: string;
  boards: Array<{ name: string; items: BoardItem[] }>;
}

interface RebangRawRow {
  title?: string;
  www_url?: string;
  extra_info?: {
    display_icon?: { text?: string; color?: string };
    display_text_items?: Array<{ text?: string }>;
  };
}

async function fetchRebangList(
  tab: string,
  subTab: string,
  pageSize: number,
): Promise<BoardItem[]> {
  const url = `https://rebang.today/api/latest-list?tab=${tab}&sub_tab=${subTab}&page=1&page_size=${pageSize}&list_mode=1`;
  const res = await politeFetch(url, {
    headers: { Referer: "https://rebang.today/", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`rebang HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { list?: string | RebangRawRow[] } };
  const rawList = json.data?.list;
  const rows: RebangRawRow[] =
    typeof rawList === "string" ? (JSON.parse(rawList) as RebangRawRow[]) : (rawList ?? []);
  return rows
    .filter((r) => r.title && r.www_url)
    .map((r, i) => ({
      rank: i + 1,
      title: stripHtml(String(r.title)),
      url: String(r.www_url),
      heat: r.extra_info?.display_text_items?.[0]?.text ?? "",
      tag: r.extra_info?.display_icon?.text ?? "",
      tagColor: r.extra_info?.display_icon?.color ?? "",
    }));
}

export function getWeiboBoards(): Promise<BoardPayload> {
  return cached("weibo", 5 * 60_000, async () => {
    const [search, ent] = await Promise.all([
      fetchRebangList("weibo", "search", 50),
      fetchRebangList("weibo", "ent", 50).catch(() => [] as BoardItem[]),
    ]);
    return {
      updatedAt: new Date().toISOString(),
      boards: [
        { name: "热搜榜", items: search },
        { name: "文娱榜", items: ent },
      ].filter((b) => b.items.length > 0),
    };
  });
}

export function getXhsBoards(): Promise<BoardPayload> {
  return cached("xhs", 5 * 60_000, async () => {
    const hot = await fetchRebangList("xiaohongshu", "hot-search", 50);
    return {
      updatedAt: new Date().toISOString(),
      boards: [{ name: "热点", items: hot }].filter((b) => b.items.length > 0),
    };
  });
}

/* ——— 小红书笔记流（官网 explore SSR，__INITIAL_STATE__，无需签名）——— */

const XHS_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** explore 首页频道分类（探测确认可通过 ?channel_id= 走 SSR 拿到各自笔记流） */
const XHS_CHANNELS: Array<{ id: string; name: string }> = [
  { id: "", name: "推荐" },
  { id: "homefeed.fashion_v3", name: "穿搭" },
  { id: "homefeed.food_v3", name: "美食" },
  { id: "homefeed.cosmetics_v3", name: "彩妆" },
  { id: "homefeed.movie_and_tv_v3", name: "影视" },
  { id: "homefeed.career_v3", name: "职场" },
  { id: "homefeed.love_v3", name: "情感" },
  { id: "homefeed.household_product_v3", name: "家居" },
  { id: "homefeed.gaming_v3", name: "游戏" },
  { id: "homefeed.travel_v3", name: "旅行" },
  { id: "homefeed.fitness_v3", name: "健身" },
];

export interface XhsNote {
  id: string;
  url: string;
  title: string;
  author: string;
  avatar: string;
  likes: string;
  cover: string;
  type: "normal" | "video";
}

export interface XhsCategory {
  name: string;
  notes: XhsNote[];
}

export interface XhsNotesPayload {
  updatedAt: string;
  total: number;
  categories: XhsCategory[];
}

interface XhsRawFeed {
  id?: string;
  xsecToken?: string;
  noteCard?: {
    type?: string;
    displayTitle?: string;
    cover?: { urlDefault?: string; url?: string };
    user?: { nickname?: string; nickName?: string; avatar?: string };
    interactInfo?: { likedCount?: string };
  };
}

function toHttps(u: string): string {
  return u.startsWith("http://") ? `https://${u.slice(7)}` : u;
}

async function fetchXhsChannel(channelId: string, name: string): Promise<XhsCategory> {
  const url = channelId
    ? `https://www.xiaohongshu.com/explore?channel_id=${channelId}`
    : "https://www.xiaohongshu.com/explore";
  const res = await politeFetch(url, {
    headers: {
      "User-Agent": XHS_UA,
      Referer: "https://www.xiaohongshu.com/",
      Accept: "text/html",
    },
  });
  if (!res.ok) throw new Error(`xhs HTTP ${res.status}`);
  const html = await res.text();
  const m = /window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})<\/script>/.exec(html);
  if (!m) return { name, notes: [] };
  let feeds: XhsRawFeed[] = [];
  try {
    const state = JSON.parse(m[1].replace(/:undefined/g, ":null")) as {
      feed?: { feeds?: XhsRawFeed[] | { _value?: XhsRawFeed[]; _rawValue?: XhsRawFeed[] } };
    };
    const raw = state.feed?.feeds;
    feeds = Array.isArray(raw) ? raw : (raw?._value ?? raw?._rawValue ?? []);
  } catch {
    return { name, notes: [] };
  }
  const notes: XhsNote[] = [];
  for (const f of feeds) {
    const nc = f.noteCard;
    const title = stripHtml(nc?.displayTitle ?? "").trim();
    if (!f.id || !title) continue;
    const cover = toHttps(nc?.cover?.urlDefault || nc?.cover?.url || "");
    notes.push({
      id: f.id,
      url: `https://www.xiaohongshu.com/explore/${f.id}?xsec_token=${f.xsecToken ?? ""}&xsec_source=pc_feed`,
      title: title.slice(0, 80),
      author: (nc?.user?.nickname || nc?.user?.nickName || "").slice(0, 24),
      avatar: toHttps(nc?.user?.avatar ?? ""),
      likes: nc?.interactInfo?.likedCount ?? "",
      cover,
      type: nc?.type === "video" ? "video" : "normal",
    });
  }
  return { name, notes };
}

export function getXhsNotes(): Promise<XhsNotesPayload> {
  return cached("xhsnotes", 5 * 60_000, async () => {
    // 分批抓取，批间留间隔，避免并发过高被限流
    const categories: XhsCategory[] = [];
    for (let i = 0; i < XHS_CHANNELS.length; i += 3) {
      const batch = await Promise.all(
        XHS_CHANNELS.slice(i, i + 3).map((c) =>
          fetchXhsChannel(c.id, c.name).catch(() => ({ name: c.name, notes: [] })),
        ),
      );
      categories.push(...batch);
      if (i + 3 < XHS_CHANNELS.length) await sleep(400);
    }
    const kept = categories.filter((c) => c.notes.length > 0);
    return {
      updatedAt: new Date().toISOString(),
      total: kept.reduce((n, c) => n + c.notes.length, 0),
      categories: kept,
    };
  });
}

/* ——— Telegram 公开频道（t.me/s 网页预览）——— */

const TG_CHANNELS: Array<{ handle: string; name: string }> = [
  { handle: "tnews365", name: "竹新社" },
  { handle: "zaihuanews", name: "在花频道·科技圈" },
  { handle: "xhqcankao", name: "风向旗参考快讯" },
  { handle: "telegram", name: "Telegram News" },
  { handle: "durov", name: "Du Rov's Channel" },
  { handle: "cnBeta_com", name: "cnBeta 资讯" },
  { handle: "v2exhot", name: "V2EX 热门" },
];

export interface TgMessage {
  url: string;
  text: string;
  time: string;
  views: string;
}

export interface TgChannel {
  handle: string;
  name: string;
  ok: boolean;
  messages: TgMessage[];
}

export interface TgPayload {
  updatedAt: string;
  channels: TgChannel[];
}

function parseTgPage(html: string): { messages: TgMessage[]; oldestId: number } {
  const blocks = html.split('class="tgme_widget_message_wrap').slice(1);
  const messages: TgMessage[] = [];
  let oldestId = 0;
  for (const block of blocks) {
    const post = /data-post="([^"]+)"/.exec(block)?.[1] ?? "";
    const textHtml =
      /class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(block)?.[1] ?? "";
    const time = /<time datetime="([^"]+)"/.exec(block)?.[1] ?? "";
    const views = /class="tgme_widget_message_views">([^<]+)</.exec(block)?.[1] ?? "";
    const text = stripHtml(textHtml.replace(/<br\s*\/?>/g, " ")).slice(0, 400);
    if (!post) continue;
    const id = Number(post.split("/")[1]) || 0;
    if (!oldestId || (id && id < oldestId)) oldestId = id;
    if (!text) continue;
    messages.push({ url: `https://t.me/${post}`, text, time, views });
  }
  return { messages, oldestId };
}

async function fetchTgChannel(handle: string, name: string): Promise<TgChannel> {
  try {
    const res = await politeFetch(`https://t.me/s/${handle}`, {
      headers: { Accept: "text/html" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page1 = parseTgPage(await res.text());
    let messages = page1.messages;

    // 用 ?before=<最老消息 id> 再翻一页，单频道拿到约 40 条
    if (page1.oldestId > 1) {
      try {
        const res2 = await politeFetch(`https://t.me/s/${handle}?before=${page1.oldestId}`, {
          headers: { Accept: "text/html" },
        });
        if (res2.ok) {
          const page2 = parseTgPage(await res2.text());
          messages = [...page2.messages, ...messages];
        }
      } catch {
        /* 第二页失败无妨 */
      }
    }

    // 新的在前
    messages.reverse();
    return { handle, name, ok: messages.length > 0, messages: messages.slice(0, 40) };
  } catch {
    return { handle, name, ok: false, messages: [] };
  }
}

export function getTelegram(): Promise<TgPayload> {
  return cached("tg", 5 * 60_000, async () => {
    const channels = await Promise.all(
      TG_CHANNELS.map((c) => fetchTgChannel(c.handle, c.name)),
    );
    return { updatedAt: new Date().toISOString(), channels };
  });
}

/** 允许用户在页面里临时添加自定义公开频道（未开启预览的频道会失败） */
export function getTgCustom(handle: string): Promise<TgChannel> {
  const safe = handle.replace(/[^A-Za-z0-9_]/g, "").slice(0, 32);
  if (!safe) return Promise.resolve({ handle, name: handle, ok: false, messages: [] });
  return cached(`tg_${safe}`, 5 * 60_000, () => fetchTgChannel(safe, `@${safe}`));
}

/* ——— 链动小铺（发卡平台公开店铺接口）——— */

export interface LdxpGoods {
  name: string;
  price: number;
  stock: string;
  type: string;
}

export interface LdxpPayload {
  updatedAt: string;
  ok: boolean;
  error?: string;
  shopName: string;
  goods: LdxpGoods[];
}

/** 支持粘贴完整链接（https://pay.ldxp.cn/shop/XXXX）或直接填店铺码 */
export function parseLdxpToken(raw: string): string | null {
  const t = raw.trim();
  const fromUrl = /\/shop\/([A-Za-z0-9]{4,24})/.exec(t)?.[1];
  const token = fromUrl ?? t;
  return /^[A-Za-z0-9]{4,24}$/.test(token) ? token : null;
}

async function ldxpPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await politeFetch(`https://pay.ldxp.cn/shopApi/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`链动小铺 HTTP ${res.status}`);
  return (await res.json()) as T;
}

interface LdxpResp<T> {
  code?: number;
  msg?: string;
  data?: T;
}

interface LdxpRawGoods {
  name?: string;
  title?: string;
  price?: number | string;
  stock?: number | string;
  inventory?: number | string;
  goods_type?: string;
}

export async function getLdxpShop(token: string): Promise<LdxpPayload> {
  return cached(`ldxp_${token}`, 5 * 60_000, async () => {
    const info = await ldxpPost<LdxpResp<{ nickname?: string; name?: string }>>(
      "Shop/info",
      { token },
    );
    if (info.code !== 1) {
      return {
        updatedAt: new Date().toISOString(),
        ok: false,
        error: info.msg || "店铺不存在",
        shopName: "",
        goods: [],
      };
    }
    const shopName = info.data?.nickname || info.data?.name || "链动小铺";

    // 三种商品类型都拉一遍，每种翻页累积（单店最多约 200 条），失败的类型忽略
    const types = ["card", "article", "resource"] as const;
    const GOODS_CAP = 200;
    const PAGE_LIMIT = 50;
    const lists = await Promise.all(
      types.map(async (goods_type) => {
        const out: LdxpGoods[] = [];
        for (let page = 1; page <= 6; page++) {
          try {
            const r = await ldxpPost<LdxpResp<{ list?: LdxpRawGoods[] } | LdxpRawGoods[]>>(
              "Shop/goodsList",
              { token, goods_type, page, limit: PAGE_LIMIT },
            );
            if (r.code !== 1) break;
            const data = r.data;
            const arr = Array.isArray(data) ? data : (data?.list ?? []);
            if (arr.length === 0) break;
            for (const g of arr) {
              out.push({
                name: (g.name || g.title || "").slice(0, 80),
                price: Number(g.price) || 0,
                stock: String(g.stock ?? g.inventory ?? ""),
                type: goods_type,
              });
            }
            // 返回不足一页说明已到末页
            if (arr.length < PAGE_LIMIT) break;
          } catch {
            break;
          }
        }
        return out;
      }),
    );
    const goods = lists.flat().filter((g) => g.name).slice(0, GOODS_CAP);
    return {
      updatedAt: new Date().toISOString(),
      ok: true,
      shopName,
      goods,
    };
  });
}
