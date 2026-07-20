import { globalSingleton, politeFetch, stripHtml, unixToIso, withTimeout } from "./shared";

/**
 * 全网客户需求（销售线索）聚合与搜索。
 * 目标：找到「有人正在表达需求 / 找人做事 / 求推荐服务」的公开帖子。
 *
 * 数据源：
 * - V2EX 外包节点（outsourcing）：客户直接发的项目需求（做小程序/网站/接单）；
 * - V2EX 酷工作节点（jobs）：公司/团队招人，也是明确的用人需求；
 * - Hacker News（Algolia 全网搜）：关键词搜索全球技术社区的需求/讨论，
 *   支撑「全网搜索客户需求」——用户输入自己的产品/服务词即可捞相关线索。
 *
 * 默认池（V2EX 两节点）10 分钟 SWR 缓存；HN 搜索按关键词实时查（30s 缓存）。
 */

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export type LeadSource = "V2EX·外包" | "V2EX·酷工作" | "HackerNews";

export interface Lead {
  id: string;
  source: LeadSource;
  title: string;
  snippet: string;
  author: string;
  url: string;
  publishedAt: string;
  /** 讨论热度：回帖/评论数 */
  replies: number;
  /** 需求类型标签：求外包 / 招聘 / 求推荐 / 合作 等 */
  intent: string;
}

export interface LeadsPayload {
  updatedAt: string;
  total: number;
  leads: Lead[];
  sources: Array<{ name: LeadSource; count: number; ok: boolean }>;
  /** 关键词搜索时回填（默认池为空） */
  keyword?: string;
}

/* ——— 需求意图识别 ——— */
const INTENT_RULES: Array<{ tag: string; re: RegExp }> = [
  { tag: "求外包", re: /外包|接单|求做|找人做|代做|承接|开发一个|做个|做一个|需求|外协/i },
  { tag: "招聘", re: /招聘|招人|诚聘|hiring|内推|求职者|we['’]?re hiring|join us/i },
  { tag: "求推荐", re: /求推荐|推荐个|有没有.*推荐|求助|哪个好|选型|求方案|looking for/i },
  { tag: "合作", re: /合作|合伙|一起做|寻求|partnership|collaborat/i },
  { tag: "采购", re: /采购|求购|想买|收一个|求租|need to buy|want to buy/i },
];

function detectIntent(text: string): string {
  for (const r of INTENT_RULES) if (r.re.test(text)) return r.tag;
  return "需求";
}

/* ——— V2EX 节点 ——— */
interface V2exRaw {
  id?: number;
  title?: string;
  content?: string;
  url?: string;
  replies?: number;
  created?: number;
  member?: { username?: string };
}

async function fetchV2ex(node: string, source: LeadSource): Promise<Lead[]> {
  const res = await politeFetch(
    `https://www.v2ex.com/api/topics/show.json?node_name=${node}`,
    { timeoutMs: 12_000, headers: { "User-Agent": BROWSER_UA, Accept: "application/json" } },
  );
  if (!res.ok) throw new Error(`V2EX ${node} HTTP ${res.status}`);
  const arr = (await res.json()) as V2exRaw[];
  return arr
    .filter((t) => t.title)
    .map((t) => {
      const title = stripHtml(t.title ?? "");
      const snippet = stripHtml(t.content ?? "").slice(0, 200);
      return {
        id: `v2_${t.id}`,
        source,
        title,
        snippet,
        author: t.member?.username ?? "",
        url: t.url ?? "",
        publishedAt: t.created ? unixToIso(t.created) : "",
        replies: t.replies ?? 0,
        intent: detectIntent(`${title} ${snippet}`),
      };
    });
}

/**
 * V2EX 节点网页翻页（API 每节点只给 10 条，网页每页 20 条可翻页）。
 * 网页条目没有正文摘要，但有作者/时间/回复数，作为 API 结果的补充池。
 */
async function fetchV2exNodePages(
  node: string,
  source: LeadSource,
  pages: number,
): Promise<Lead[]> {
  const out: Lead[] = [];
  for (let p = 1; p <= pages; p++) {
    const res = await politeFetch(`https://www.v2ex.com/go/${node}?p=${p}`, {
      timeoutMs: 10_000,
      headers: { "User-Agent": BROWSER_UA, Accept: "text/html" },
    });
    if (!res.ok) break;
    const html = await res.text();
    const cellRe =
      /<div class="cell from_\d+ t_(\d+)">([\s\S]*?)<\/table>\s*<\/div>/g;
    let m: RegExpExecArray | null;
    let found = 0;
    while ((m = cellRe.exec(html))) {
      const id = m[1];
      const block = m[2];
      const title = stripHtml(
        /class="topic-link"[^>]*>([\s\S]*?)<\/a>/.exec(block)?.[1] ?? "",
      );
      if (!title) continue;
      const author = /\/member\/([\w-]+)"/.exec(block)?.[1] ?? "";
      const timeTitle = /<span title="([^"]+)">/.exec(block)?.[1] ?? "";
      const replies = Number(/class="count_livid">(\d+)</.exec(block)?.[1] ?? 0);
      const ts = timeTitle ? new Date(timeTitle.replace(" +08:00", "+08:00")) : null;
      out.push({
        id: `v2_${id}`,
        source,
        title,
        snippet: "",
        author,
        url: `https://www.v2ex.com/t/${id}`,
        publishedAt: ts && !Number.isNaN(ts.getTime()) ? ts.toISOString() : "",
        replies: Number.isFinite(replies) ? replies : 0,
        intent: detectIntent(title),
      });
      found++;
    }
    if (found < 20) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  return out;
}

/* ——— HN Algolia 全网搜索 ——— */
interface HnHit {
  objectID?: string;
  title?: string;
  story_title?: string;
  comment_text?: string;
  story_text?: string;
  author?: string;
  url?: string;
  story_url?: string;
  points?: number;
  num_comments?: number;
  created_at_i?: number;
}

async function fetchHn(query: string, byDate: boolean): Promise<Lead[]> {
  const endpoint = byDate ? "search_by_date" : "search";
  const url =
    `https://hn.algolia.com/api/v1/${endpoint}` +
    `?query=${encodeURIComponent(query)}&tags=(story,comment)&hitsPerPage=40`;
  const res = await politeFetch(url, {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HN HTTP ${res.status}`);
  const json = (await res.json()) as { hits?: HnHit[] };
  const out: Lead[] = [];
  for (const h of json.hits ?? []) {
    const title = stripHtml(h.title || h.story_title || "");
    const body = stripHtml(h.comment_text || h.story_text || "");
    const text = title || body.slice(0, 80);
    if (!text) continue;
    out.push({
      id: `hn_${h.objectID}`,
      source: "HackerNews",
      title: text.slice(0, 120),
      snippet: (title ? body : body.slice(80)).slice(0, 220),
      author: h.author ?? "",
      url: h.story_url || h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      publishedAt: h.created_at_i ? unixToIso(h.created_at_i) : "",
      replies: h.num_comments ?? 0,
      intent: detectIntent(`${title} ${body}`),
    });
  }
  return out;
}

/* ——— 默认池（V2EX 两节点）SWR 缓存 ——— */
type Slot = {
  value: LeadsPayload | null;
  expiresAt: number;
  staleAt: number;
  inflight: Promise<LeadsPayload> | null;
};

const FRESH_MS = 10 * 60_000;
const STALE_MS = 60 * 60_000;

function store(): Slot {
  return globalSingleton<Slot>("__shishi_leads", () => ({
    value: null,
    expiresAt: 0,
    staleAt: 0,
    inflight: null,
  }));
}

async function aggregate(): Promise<LeadsPayload> {
  /* API（10 条含正文摘要）+ 节点网页翻页（外包 10 页 / 酷工作 6 页，各 20 条/页）；
     API 结果优先（有 snippet），网页补量。 */
  const settled = await Promise.allSettled([
    withTimeout(fetchV2ex("outsourcing", "V2EX·外包"), 12_000),
    withTimeout(fetchV2ex("jobs", "V2EX·酷工作"), 12_000),
    withTimeout(fetchV2exNodePages("outsourcing", "V2EX·外包", 10), 30_000),
    withTimeout(fetchV2exNodePages("jobs", "V2EX·酷工作", 6), 28_000),
  ]);
  const merged = new Map<string, Lead>();
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    for (const l of s.value) {
      const prev = merged.get(l.id);
      /* 有摘要的（API 版）覆盖无摘要的网页版 */
      if (!prev || (!prev.snippet && l.snippet)) merged.set(l.id, l);
    }
  }
  const leads = [...merged.values()];
  leads.sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""));
  const count = (name: LeadSource) => leads.filter((l) => l.source === name).length;
  const okAny = (idx: number[]) => idx.some((i) => settled[i].status === "fulfilled");
  const sources: LeadsPayload["sources"] = [
    { name: "V2EX·外包", count: count("V2EX·外包"), ok: okAny([0, 2]) },
    { name: "V2EX·酷工作", count: count("V2EX·酷工作"), ok: okAny([1, 3]) },
  ];
  return { updatedAt: new Date().toISOString(), total: leads.length, leads, sources };
}

/** 默认需求池（V2EX 外包 + 酷工作，10 分钟 SWR） */
export function getLeads(): Promise<LeadsPayload> {
  const slot = store();
  const now = Date.now();
  if (slot.value && slot.expiresAt > now) return Promise.resolve(slot.value);
  if (!slot.inflight) {
    slot.inflight = withTimeout(aggregate(), 35_000)
      .then((v) => {
        slot.value = v;
        slot.expiresAt = now + FRESH_MS;
        slot.staleAt = now + STALE_MS;
        return v;
      })
      .finally(() => {
        slot.inflight = null;
      });
    slot.inflight.catch(() => {});
  }
  if (slot.value && slot.staleAt > now) return Promise.resolve(slot.value);
  return slot.inflight;
}

/* ——— 全网关键词搜索（HN 全网 + V2EX 池内匹配）——— */
const searchCache = globalSingleton<Record<string, { payload: LeadsPayload; at: number }>>(
  "__shishi_leads_search",
  () => ({}),
);
const SEARCH_TTL = 60_000;

/**
 * 全网搜索客户需求：关键词命中 HN Algolia（全网技术社区）+ 默认池内匹配，
 * 合并去重、按时间排序。空关键词回退默认池。
 */
export async function searchLeads(keyword: string): Promise<LeadsPayload> {
  const kw = keyword.trim().slice(0, 60);
  if (!kw) return getLeads();

  const cacheKey = kw.toLowerCase();
  const hit = searchCache[cacheKey];
  if (hit && Date.now() - hit.at < SEARCH_TTL) return hit.payload;

  const [hnRes, pool] = await Promise.all([
    withTimeout(fetchHn(kw, true), 12_000).catch(() => [] as Lead[]),
    getLeads().catch(() => null),
  ]);

  const kwLower = kw.toLowerCase();
  const poolHits =
    pool?.leads.filter(
      (l) =>
        l.title.toLowerCase().includes(kwLower) ||
        l.snippet.toLowerCase().includes(kwLower),
    ) ?? [];

  const merged: Lead[] = [];
  const seen = new Set<string>();
  for (const l of [...hnRes, ...poolHits]) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);
    merged.push(l);
  }
  merged.sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""));

  const hnOk = hnRes.length > 0;
  const payload: LeadsPayload = {
    updatedAt: new Date().toISOString(),
    total: merged.length,
    leads: merged,
    keyword: kw,
    sources: [
      { name: "HackerNews", count: hnRes.length, ok: hnOk },
      { name: "V2EX·外包", count: poolHits.length, ok: Boolean(pool) },
    ],
  };
  searchCache[cacheKey] = { payload, at: Date.now() };
  return payload;
}
