import { globalSingleton, politeFetch, sleep, withTimeout } from "./shared";

/**
 * 闲鱼在售数据层：
 * 1) 首页「猜你喜欢」PC feed —— 免登录，两段式签名即可，后台深抓沉淀商品池；
 * 2) 全站关键词搜索（pc.search）—— 需要用户自己的登录 Cookie（设置页配置，
 *    仅存浏览器本地）；Cookie 齐全时由服务端代签请求。若仍返回 RGV587，
 *    说明账号侧风控还要浏览器指纹，仅 Cookie 不够。
 */

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const XIANYU_APPKEY = "34839810";
const FEED_API = "mtop.taobao.idlehome.home.webpc.feed";

export interface XianyuItem {
  id: string;
  title: string;
  url: string;
  /** 到手价（元） */
  price: number | null;
  /** 原价 / 划线价（元），无则 null */
  originalPrice: number | null;
  /** 所在城市 */
  area: string;
  img: string;
  seller: string;
  /** 想要 / 收藏 热度文本，如「63人想要」 */
  heat: string;
  /** 想要人数（从 heat 解析，用于排序） */
  want: number;
  /** 是否包邮 */
  freeShip: boolean;
}

export interface XianyuPayload {
  updatedAt: string;
  status: "running" | "done";
  /** 已抓取轮数 */
  rounds: number;
  /** 目标轮数 */
  targetRounds: number;
  /** 去重后的商品池 */
  items: XianyuItem[];
  note?: string;
}

async function md5(input: string): Promise<string> {
  const { createHash } = await import("crypto");
  return createHash("md5").update(input).digest("hex");
}

interface MtopResult {
  ret: string;
  json: { ret?: string[]; data?: unknown };
  freshTk: string;
  freshEnc: string;
}

function cookieVal(cookie: string, name: string): string {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(cookie);
  return m?.[1]?.trim() ?? "";
}

function mergeCookie(base: string, freshTk: string, freshEnc: string): string {
  let next = base.replace(/(?:^|;\s*)_m_h5_tk=[^;]*/g, "").replace(/(?:^|;\s*)_m_h5_tk_enc=[^;]*/g, "");
  next = next.replace(/^;\s*|;\s*$/g, "").replace(/;;+/g, ";");
  const parts = [next, `_m_h5_tk=${freshTk}`];
  if (freshEnc) parts.push(`_m_h5_tk_enc=${freshEnc}`);
  return parts.filter(Boolean).join("; ");
}

async function mtopCall(
  api: string,
  data: string,
  token: string,
  cookie: string,
  referer = "https://www.goofish.com/",
): Promise<MtopResult> {
  const t = Date.now();
  const sign = await md5(`${token}&${t}&${XIANYU_APPKEY}&${data}`);
  const url =
    `https://h5api.m.goofish.com/h5/${api}/1.0/?jsv=2.7.2&appKey=${XIANYU_APPKEY}` +
    `&t=${t}&sign=${sign}&v=1.0&type=originaljson&accountSite=xianyu` +
    `&dataType=json&timeout=20000&api=${api}&sessionOption=AutoLoginOnly`;
  const res = await politeFetch(url, {
    method: "POST",
    body: `data=${encodeURIComponent(data)}`,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: referer,
      Origin: "https://www.goofish.com",
      "User-Agent": BROWSER_UA,
      ...(cookie ? { Cookie: cookie } : {}),
      Accept: "application/json",
    },
    timeoutMs: 12_000,
  });
  const setCookies: string[] =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  const joined = setCookies.join("\n");
  const freshTk = /_m_h5_tk=([^;\s]+)/.exec(joined)?.[1] ?? "";
  const freshEnc = /_m_h5_tk_enc=([^;\s]+)/.exec(joined)?.[1] ?? "";
  const json = (await res.json()) as { ret?: string[]; data?: unknown };
  return { ret: (json.ret ?? []).join(","), json, freshTk, freshEnc };
}

/** 两段式签名：优先用 Cookie 里的 _m_h5_tk；失败则用网关下发的新令牌重签。 */
async function mtopSigned(
  api: string,
  data: string,
  cookie: string,
  referer?: string,
): Promise<MtopResult> {
  const tk = cookieVal(cookie, "_m_h5_tk");
  const token0 = tk.includes("_") ? tk.split("_")[0] : tk || "0";
  const first = await mtopCall(api, data, token0, cookie, referer);
  if (/SUCCESS/i.test(first.ret)) return first;
  if (first.freshTk) {
    const token = first.freshTk.split("_")[0];
    const nextCookie = mergeCookie(cookie, first.freshTk, first.freshEnc);
    return mtopCall(api, data, token, nextCookie, referer);
  }
  return first;
}

/** 匿名两段式：首次空令牌触发网关下发 _m_h5_tk，再签名重试。 */
async function feedPage(page: number): Promise<MtopResult> {
  const data = JSON.stringify({
    itemId: "",
    pageNumber: page,
    machId: "",
    rowsPerPage: 30,
  });
  return mtopSigned(FEED_API, data, "");
}

interface FeedCard {
  cardData?: {
    itemId?: string;
    city?: string;
    titleSummary?: { text?: string } | string;
    priceInfo?: { price?: string; oriPrice?: string };
    mainPicInfo?: { url?: string };
    user?: { userNick?: string; nick?: string };
    attributeMap?: Record<string, string>;
    fishTags?: Record<string, { tagList?: Array<{ data?: { content?: string } }> }>;
  };
}

type FishTags = NonNullable<NonNullable<FeedCard["cardData"]>["fishTags"]>;

function pickWantTag(tags: FishTags | undefined): string {
  if (!tags) return "";
  for (const group of Object.values(tags)) {
    for (const it of group?.tagList ?? []) {
      const c = it?.data?.content ?? "";
      if (/想要|人想/.test(c)) return c;
    }
  }
  return "";
}

function normalizeImg(img: string): string {
  if (!img) return "";
  if (img.startsWith("//")) return `https:${img}`;
  return img.replace(/^http:/, "https:");
}

function parseFeed(data: unknown): XianyuItem[] {
  const root = data as { cardList?: FeedCard[] } | undefined;
  const items: XianyuItem[] = [];
  for (const card of root?.cardList ?? []) {
    const d = card?.cardData;
    if (!d?.itemId) continue;
    const title =
      typeof d.titleSummary === "string" ? d.titleSummary : (d.titleSummary?.text ?? "");
    if (!title) continue;
    const price = Number(d.priceInfo?.price);
    const ori = Number(d.priceInfo?.oriPrice);
    const heat = pickWantTag(d.fishTags);
    const want = Number(/(\d+)/.exec(heat)?.[1] ?? 0);
    items.push({
      id: d.itemId,
      title,
      url: `https://www.goofish.com/item?id=${d.itemId}`,
      price: Number.isFinite(price) && price > 0 ? price : null,
      originalPrice: Number.isFinite(ori) && ori > 0 ? ori : null,
      area: d.city ?? "",
      img: normalizeImg(d.mainPicInfo?.url ?? ""),
      seller: d.user?.userNick ?? d.user?.nick ?? "",
      heat,
      want: Number.isFinite(want) ? want : 0,
      freeShip: d.attributeMap?.freeShipping === "1",
    });
  }
  return items;
}

/** 从搜索 resultList 的嵌套结构里尽量抠出商品字段 */
function parseSearch(data: unknown): XianyuItem[] {
  const root = data as { resultList?: unknown[]; cardList?: FeedCard[] } | undefined;
  if (root?.cardList?.length) return parseFeed(root);

  const items: XianyuItem[] = [];
  const seen = new Set<string>();

  const dig = (node: unknown, depth = 0): void => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) {
      for (const x of node) dig(x, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const o = node as Record<string, unknown>;

    const ex = (o.exContent ?? o.cardData ?? o) as Record<string, unknown>;
    const detail = (ex.detailParams ?? {}) as Record<string, unknown>;
    const id = String(
      detail.itemId ?? ex.itemId ?? o.itemId ?? (o.clickParam as { args?: { id?: string } })?.args?.id ?? "",
    );
    let title = String(detail.title ?? ex.title ?? o.title ?? "");
    if (!title && typeof ex.titleSummary === "string") title = ex.titleSummary;
    if (!title && ex.titleSummary && typeof ex.titleSummary === "object") {
      title = String((ex.titleSummary as { text?: string }).text ?? "");
    }

    if (id && title && !seen.has(id)) {
      seen.add(id);
      let price: number | null = null;
      const priceInfo = ex.priceInfo as { price?: string; oriPrice?: string } | undefined;
      if (priceInfo?.price) {
        const n = Number(priceInfo.price);
        if (Number.isFinite(n)) price = n;
      } else if (Array.isArray(ex.price)) {
        const t = (ex.price as Array<{ text?: string }>).map((p) => p.text).join("");
        const n = Number(t.replace(/[^\d.]/g, ""));
        if (Number.isFinite(n)) price = n;
      } else if (typeof ex.price === "string" || typeof ex.price === "number") {
        const n = Number(String(ex.price).replace(/[^\d.]/g, ""));
        if (Number.isFinite(n)) price = n;
      }
      const oriRaw = priceInfo?.oriPrice ?? ex.oriPrice;
      const ori = Number(oriRaw);
      const img = String(ex.picUrl ?? (ex.mainPicInfo as { url?: string })?.url ?? ex.img ?? "");
      const area = String(ex.area ?? ex.city ?? "");
      const seller = String(
        ex.userNickName ?? (ex.user as { userNick?: string })?.userNick ?? ex.seller ?? "",
      );
      const heat = String(ex.want ?? ex.fishTagsLabel ?? "");
      const want = Number(/(\d+)/.exec(heat)?.[1] ?? 0);
      items.push({
        id,
        title,
        url: `https://www.goofish.com/item?id=${id}`,
        price: price !== null && price > 0 ? price : null,
        originalPrice: Number.isFinite(ori) && ori > 0 ? ori : null,
        area,
        img: normalizeImg(img),
        seller,
        heat: heat && !/^\d+$/.test(heat) ? heat : want > 0 ? `${want}人想要` : "",
        want: Number.isFinite(want) ? want : 0,
        freeShip: String(ex.freeShipping ?? "") === "1" || /包邮/.test(String(ex.fishTagsLabel ?? "")),
      });
    }

    for (const v of Object.values(o)) {
      if (v && typeof v === "object") dig(v, depth + 1);
    }
  };

  dig(root?.resultList ?? root);
  return items;
}

/** 排序维度，对应闲鱼 pc.search 的 sortField / sortValue */
export type XianyuSort =
  | "comprehensive"
  | "priceAsc"
  | "priceDesc"
  | "newest"
  | "want";

const SORT_PARAMS: Record<XianyuSort, { sortField: string; sortValue: string }> = {
  comprehensive: { sortField: "", sortValue: "" },
  priceAsc: { sortField: "price", sortValue: "asc" },
  priceDesc: { sortField: "price", sortValue: "desc" },
  newest: { sortField: "modifyTime", sortValue: "desc" },
  want: { sortField: "wantNum", sortValue: "desc" },
};

export interface XianyuSearchOptions {
  pages?: number;
  startPage?: number;
  sort?: XianyuSort;
  priceMin?: number | null;
  priceMax?: number | null;
  /** 仅个人闲置（对应筛选 quickFilter：过滤商家） */
  personalOnly?: boolean;
  /** 仅包邮 */
  freeShipOnly?: boolean;
}

export interface XianyuSearchPayload {
  updatedAt: string;
  keyword: string;
  sort: XianyuSort;
  /** 本次抓取到的最后一页页码 */
  page: number;
  /** 请求的页数跨度 */
  pages: number;
  items: XianyuItem[];
  /** 是否还可能有下一页（末页仍较满） */
  hasMore: boolean;
  /** SUCCESS / 错误说明 */
  ok: boolean;
  note?: string;
}

const SEARCH_API = "mtop.taobao.idlemtopsearch.pc.search";
const SEARCH_PAGE_SIZE = 30;

/**
 * 用用户登录 Cookie 做全站关键词搜索，支持颗粒度筛选：
 * 排序（综合/价格升降/最新/人气）、价格区间、仅个人闲置、仅包邮。
 * 价格区间与快捷筛选走闲鱼原生 propValueStr / fromFilter，服务端下发；
 * 兜底再由前端复筛，保证条件一定生效。Cookie 不落盘。
 */
export async function searchXianyu(
  keyword: string,
  cookie: string,
  opts: XianyuSearchOptions = {},
): Promise<XianyuSearchPayload> {
  const {
    pages = 10,
    startPage = 1,
    sort = "comprehensive",
    priceMin = null,
    priceMax = null,
    personalOnly = false,
    freeShipOnly = false,
  } = opts;
  const kw = keyword.trim().slice(0, 40);
  const base = {
    updatedAt: new Date().toISOString(),
    keyword: kw,
    sort,
    page: 0,
    pages: 0,
    items: [] as XianyuItem[],
    hasMore: false,
  };
  if (!kw) return { ...base, ok: false, note: "请输入关键词" };
  if (!cookie.trim())
    return {
      ...base,
      ok: false,
      note: "未配置闲鱼 Cookie。请到设置页粘贴登录后的 Cookie。",
    };

  const { sortField, sortValue } = SORT_PARAMS[sort] ?? SORT_PARAMS.comprehensive;

  /* 闲鱼筛选：价格区间与快捷筛选写进 propValueStr，并置 fromFilter=true */
  const filters: string[] = [];
  const hasPrice =
    (priceMin != null && priceMin > 0) || (priceMax != null && priceMax > 0);
  if (hasPrice) {
    const lo = priceMin != null && priceMin > 0 ? priceMin : 0;
    const hi = priceMax != null && priceMax > 0 ? priceMax : 999999;
    filters.push(`priceRange:${lo},${hi}`);
  }
  if (personalOnly) filters.push("publishStatus:personal");
  if (freeShipOnly) filters.push("freeShipment:true");
  const useFilter = filters.length > 0;
  const propValueStr = useFilter ? { searchFilter: filters.join(";") } : {};

  const n = Math.max(1, Math.min(20, pages));
  const from = Math.max(1, Math.min(100, startPage));
  const all: XianyuItem[] = [];
  const ids = new Set<string>();
  let lastRet = "";
  let lastPage = from - 1;
  let lastBatch = 0;

  for (let i = 0; i < n; i++) {
    const page = from + i;
    const data = JSON.stringify({
      pageNumber: page,
      keyword: kw,
      fromFilter: useFilter || Boolean(sortField),
      rowsPerPage: SEARCH_PAGE_SIZE,
      sortValue,
      sortField,
      customDistance: "",
      gps: "",
      propValueStr,
      customGps: "",
      searchReqFromPage: "pcSearch",
      extraFilterValue: "{}",
      userPositionJson: "{}",
    });
    const referer = `https://www.goofish.com/search?q=${encodeURIComponent(kw)}`;
    try {
      const { ret, json } = await withTimeout(
        mtopSigned(SEARCH_API, data, cookie.trim(), referer),
        15_000,
      );
      lastRet = ret;
      if (!/SUCCESS/i.test(ret)) break;
      const batch = parseSearch(json.data);
      lastBatch = batch.length;
      lastPage = page;
      for (const it of batch) {
        if (ids.has(it.id)) continue;
        ids.add(it.id);
        all.push(it);
      }
      if (batch.length < 5) break;
    } catch (e) {
      lastRet = e instanceof Error ? e.message : "请求失败";
      break;
    }
    if (i < n - 1) await sleep(320);
  }

  if (all.length === 0) {
    const risk = /RGV587|挤爆|SESSION|FAIL_SYS_SESSION|登录/i.test(lastRet);
    /* propValueStr 编码不被接受时给出可操作提示 */
    const paramErr = /FAIL_SYS_BIZPARAM|PARAM/i.test(lastRet);
    return {
      ...base,
      page: lastPage,
      pages: n,
      ok: false,
      note: risk
        ? `闲鱼拒绝了搜索（${lastRet || "风控"}）。Cookie 可能过期，或账号仍需浏览器指纹；请重新从已登录的 goofish.com 复制完整 Cookie 再试。`
        : paramErr
          ? `筛选参数未被接受（${lastRet}），已可去掉价格/快捷筛选仅按排序搜索。`
          : `搜索无结果或失败：${lastRet || "未知"}`,
    };
  }

  return {
    ...base,
    page: lastPage,
    pages: n,
    items: all,
    hasMore: lastBatch >= 15,
    ok: true,
    note: `已抓第 ${from}–${lastPage} 页，共 ${all.length} 件`,
  };
}

interface XianyuState {
  status: "idle" | "running" | "done";
  items: XianyuItem[];
  ids: Set<string>;
  rounds: number;
  targetRounds: number;
  updatedAt: string;
  finishedAt: number;
  /** 商品池的起始时间：太老（>1h）才整池丢弃，否则重聚合时保留继续沉淀 */
  poolStartedAt: number;
  running: Promise<void> | null;
  diskLoad: Promise<void> | null;
  note: string;
}

const TTL = 10 * 60_000;
/* 深度抓取：默认 25 轮 × ~20 条，去重后通常沉淀数百条 */
const TARGET_ROUNDS = 25;
const MAX_POOL = 800;
/* 池龄超过 1 小时整体作废（价格/在售状态会变），1 小时内重聚合只增量沉淀 */
const POOL_MAX_AGE = 60 * 60_000;
const DISK_PATH = () => `${process.cwd()}/.cache/xianyu-v1.json`;

function state(): XianyuState {
  return globalSingleton<XianyuState>("__shishi_xianyu", () => ({
    status: "idle",
    items: [],
    ids: new Set<string>(),
    rounds: 0,
    targetRounds: TARGET_ROUNDS,
    updatedAt: "",
    finishedAt: 0,
    poolStartedAt: 0,
    running: null,
    diskLoad: null,
    note: "",
  }));
}

/** 重启后从磁盘快照恢复商品池（1 小时内有效），避免冷启动从零重抓 */
async function diskLoad(st: XianyuState): Promise<void> {
  try {
    const fs = await import("node:fs/promises");
    const raw = await fs.readFile(DISK_PATH(), "utf8");
    const saved = JSON.parse(raw) as {
      savedAt: number;
      poolStartedAt: number;
      updatedAt: string;
      items: XianyuItem[];
    };
    if (Date.now() - saved.savedAt > POOL_MAX_AGE) return;
    if (!Array.isArray(saved.items) || saved.items.length === 0) return;
    for (const it of saved.items) {
      if (!it?.id || st.ids.has(it.id)) continue;
      st.ids.add(it.id);
      st.items.push(it);
    }
    if (!st.poolStartedAt) st.poolStartedAt = saved.poolStartedAt || saved.savedAt;
    if (!st.updatedAt) st.updatedAt = saved.updatedAt;
  } catch {
    /* 无快照或损坏则忽略 */
  }
}

async function diskSave(st: XianyuState): Promise<void> {
  try {
    const fs = await import("node:fs/promises");
    const path = DISK_PATH();
    await fs.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await fs.writeFile(
      path,
      JSON.stringify({
        savedAt: Date.now(),
        poolStartedAt: st.poolStartedAt,
        updatedAt: st.updatedAt,
        items: st.items,
      }),
      "utf8",
    );
  } catch {
    /* 写盘失败无碍 */
  }
}

async function runJob(st: XianyuState, rounds: number): Promise<void> {
  st.targetRounds = rounds;
  if (!st.poolStartedAt) st.poolStartedAt = Date.now();
  let emptyStreak = 0;
  for (let page = 1; page <= rounds; page++) {
    let added = 0;
    try {
      const { ret, json } = await withTimeout(feedPage(page), 15_000);
      if (!/SUCCESS/i.test(ret)) {
        st.note = `闲鱼接口返回：${ret || "未知"}`;
        emptyStreak++;
      } else {
        for (const it of parseFeed(json.data)) {
          if (st.ids.has(it.id)) continue;
          st.ids.add(it.id);
          st.items.push(it);
          added++;
        }
        st.note = "";
      }
    } catch {
      emptyStreak++;
    }
    st.rounds = page;
    st.updatedAt = new Date().toISOString();
    if (st.items.length >= MAX_POOL) break;
    /* 连续多轮无新增（接口空转或风控）则提前收尾 */
    if (added === 0) emptyStreak++;
    else emptyStreak = 0;
    if (emptyStreak >= 4) break;
    await sleep(300);
  }
  st.finishedAt = Date.now();
  st.status = "done";
  void diskSave(st);
}

/**
 * 闲鱼在售商品池。首次调用启动后台深度抓取并立即返回已抓部分；
 * 客户端轮询 status 直到 done。10 分钟后自动重聚合。
 * rounds 可由调用方指定（深度搜索用更大值）。
 */
export function getXianyu(rounds = TARGET_ROUNDS): XianyuPayload {
  const st = state();
  const n = Math.max(3, Math.min(40, rounds));
  if (!st.diskLoad) st.diskLoad = diskLoad(st);
  const stale = st.status === "done" && Date.now() - st.finishedAt > TTL;
  if ((st.status === "idle" || stale) && !st.running) {
    /* 池太老才整体丢弃；1 小时内的重聚合保留旧池继续增量沉淀 */
    if (stale && Date.now() - st.poolStartedAt > POOL_MAX_AGE) {
      st.items = [];
      st.ids = new Set<string>();
      st.rounds = 0;
      st.poolStartedAt = 0;
    }
    st.status = "running";
    st.running = withTimeout(runJob(st, n), 3 * 60_000, "xianyu 聚合超时")
      .catch(() => {
        if (st.status === "running")
          st.status = st.items.length > 0 ? "done" : "idle";
        st.finishedAt = Date.now() - TTL + 60_000;
      })
      .finally(() => {
        st.running = null;
      });
  } else if (st.status === "done" && n > st.targetRounds && !st.running) {
    /* 请求更深：在已有池上继续追加抓取 */
    st.status = "running";
    st.running = withTimeout(runJob(st, n), 3 * 60_000, "xianyu 深抓超时")
      .catch(() => {
        if (st.status === "running") st.status = "done";
      })
      .finally(() => {
        st.running = null;
      });
  }
  return {
    updatedAt: st.updatedAt || new Date().toISOString(),
    status: st.status === "done" ? "done" : "running",
    rounds: st.rounds,
    targetRounds: st.targetRounds,
    items: st.items,
    note: st.note || undefined,
  };
}
