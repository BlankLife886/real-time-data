import { globalSingleton, politeFetch, sleep, withTimeout } from "./shared";

/**
 * Cheap AI（cheap-ai.uk）数据层：AI 订阅与数字资源聚合导航。
 * 收录 1300+ 商品 / 125+ 店铺（GPT、Claude、Gemini、Grok、中转站、AI 充值）。
 * 接口：/api/v1/products 分页 JSON（固定每页 30 条），需要携带
 * 主页 HTML 内嵌的 window.__ANON_TOKEN__ 作为 X-Anonymous-Token 请求头。
 * 全量约 46 页，后台任务逐页抓取（带间隔限速），15 分钟一轮。
 */

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export interface CheapaiItem {
  name: string;
  category: string;
  status: string;
  /** 价格（CNY，字符串转数字） */
  price: number | null;
  storeName: string;
  imageUrl: string;
  productUrl: string;
}

export interface CheapaiPayload {
  updatedAt: string;
  status: "running" | "done";
  fetchedPages: number;
  pageTotal: number;
  /** 上游商品总数 */
  total: number;
  categories: string[];
  items: CheapaiItem[];
}

interface RawItem {
  name?: string;
  category?: string;
  status?: string;
  price?: string | number;
  store_name?: string;
  image_url?: string;
  product_url?: string;
}

interface CheapaiState {
  status: "idle" | "running" | "done";
  items: CheapaiItem[];
  categories: string[];
  fetchedPages: number;
  pageTotal: number;
  total: number;
  updatedAt: string;
  finishedAt: number;
  running: Promise<void> | null;
}

const TTL = 15 * 60_000;
const PAGE_SIZE = 30;
const MAX_PAGES = 80;

function state(): CheapaiState {
  return globalSingleton<CheapaiState>("__shishi_cheapai", () => ({
    status: "idle",
    items: [],
    categories: [],
    fetchedPages: 0,
    pageTotal: 0,
    total: 0,
    updatedAt: "",
    finishedAt: 0,
    running: null,
  }));
}

/** 从主页 HTML 提取匿名 token（1 小时缓存，过期或失效时重取） */
async function fetchToken(): Promise<string> {
  const slot = globalSingleton<{ token: string; at: number }>(
    "__shishi_cheapai_token",
    () => ({ token: "", at: 0 }),
  );
  if (slot.token && Date.now() - slot.at < 60 * 60_000) return slot.token;
  const res = await politeFetch("https://cheap-ai.uk/", {
    timeoutMs: 12000,
    headers: { "User-Agent": BROWSER_UA, Accept: "text/html" },
  });
  if (!res.ok) throw new Error(`cheap-ai.uk HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/__ANON_TOKEN__\s*=\s*"([^"]+)"/);
  if (!m) throw new Error("cheap-ai.uk token 解析失败");
  slot.token = m[1];
  slot.at = Date.now();
  return slot.token;
}

async function fetchPage(
  token: string,
  page: number,
): Promise<{ items: CheapaiItem[]; total: number }> {
  const res = await politeFetch(
    `https://cheap-ai.uk/api/v1/products?page=${page}&sort_by=updated_at&order=desc&hide_out_of_stock=0`,
    {
      timeoutMs: 12000,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json",
        "X-Anonymous-Token": token,
        Referer: "https://cheap-ai.uk/",
      },
    },
  );
  if (!res.ok) throw new Error(`products HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: RawItem[];
    meta?: { total?: number };
  };
  return {
    total: json.meta?.total ?? 0,
    items: (json.data ?? []).map((r) => ({
      name: r.name ?? "",
      category: r.category ?? "其他",
      status: r.status ?? "",
      price:
        r.price == null || r.price === ""
          ? null
          : Number.isFinite(Number(r.price))
            ? Number(r.price)
            : null,
      storeName: r.store_name ?? "",
      imageUrl: r.image_url ?? "",
      productUrl: r.product_url ?? "",
    })),
  };
}

async function fetchCategories(token: string): Promise<string[]> {
  try {
    const res = await politeFetch("https://cheap-ai.uk/api/v1/categories", {
      timeoutMs: 10000,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json",
        "X-Anonymous-Token": token,
        Referer: "https://cheap-ai.uk/",
      },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: string[] };
    return json.data ?? [];
  } catch {
    return [];
  }
}

async function runJob(st: CheapaiState): Promise<void> {
  const token = await fetchToken();
  st.categories = await fetchCategories(token);

  const first = await fetchPage(token, 1);
  st.total = first.total;
  st.pageTotal = Math.min(MAX_PAGES, Math.ceil(first.total / PAGE_SIZE));
  st.fetchedPages = 1;

  const fresh: CheapaiItem[] = [...first.items];
  st.items = mergeProgress(fresh, st.items);
  st.updatedAt = new Date().toISOString();

  for (let page = 2; page <= st.pageTotal; page++) {
    try {
      const r = await withTimeout(fetchPage(token, page), 15_000);
      if (r.items.length === 0) break;
      fresh.push(...r.items);
    } catch {
      break;
    }
    st.fetchedPages = page;
    st.items = mergeProgress(fresh, st.items);
    st.updatedAt = new Date().toISOString();
    await sleep(250);
  }

  st.items = fresh;
  st.updatedAt = new Date().toISOString();
  st.finishedAt = Date.now();
  st.status = "done";
}

/** 渐进合并：新一轮已抓部分优先，旧数据只保留还没被新一轮覆盖到的尾部 */
function mergeProgress(fresh: CheapaiItem[], old: CheapaiItem[]): CheapaiItem[] {
  if (old.length <= fresh.length) return [...fresh];
  return [...fresh, ...old.slice(fresh.length)];
}

/**
 * Cheap AI 全量商品。首次调用启动后台聚合并立即返回已抓部分；
 * 一轮约 15-25 秒（46 页 × 250ms 间隔），15 分钟自动重聚合。
 */
export function getCheapai(): CheapaiPayload {
  const st = state();
  const stale = st.status === "done" && Date.now() - st.finishedAt > TTL;
  if ((st.status === "idle" || stale) && !st.running) {
    st.status = "running";
    st.running = withTimeout(runJob(st), 3 * 60_000, "cheapai 聚合超时")
      .catch(() => {
        if (st.status === "running") st.status = st.items.length > 0 ? "done" : "idle";
        st.finishedAt = Date.now() - TTL + 60_000;
      })
      .finally(() => {
        st.running = null;
      });
  }
  return {
    updatedAt: st.updatedAt || new Date().toISOString(),
    status: st.status === "done" ? "done" : "running",
    fetchedPages: st.fetchedPages,
    pageTotal: st.pageTotal,
    total: st.total,
    categories: st.categories,
    items: st.items,
  };
}
