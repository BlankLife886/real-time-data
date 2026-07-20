import { resolvePlatform } from "./platform";
import { collectLinuxDoLatest, collectLinuxDoTop } from "./linuxdo";
import type {
  FeedFetchMeta,
  ItemKind,
  NewsCategory,
  NewsItem,
  RejectStat,
} from "./types";
import {
  acceptCandidates,
  normalizeLink,
  politeFetch,
  stripHtml,
  unixToIso,
  type RawCandidate,
} from "./shared";

export type CrawlDef = {
  id: string;
  name: string;
  defaultCategory: NewsCategory;
  language: "zh" | "en";
  /** article：真实时间新闻；hot：热榜快照 */
  kind: ItemKind;
  /** 开放数据说明 */
  note: string;
  collect: () => Promise<RawCandidate[]>;
};

/** 将大数字热度格式化为「万」为单位的简洁文本。 */
function formatHeat(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)}亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)}万`;
  return String(value);
}

/** "933.6w" / "1.2万" / 1908260 → 统一「万/亿」文本。 */
function normalizeHeat(raw: string | number | undefined): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw === "number") return formatHeat(raw);
  const s = String(raw).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return formatHeat(Number(s));
  return s.replace(/w$/i, "万");
}

type RebangRow = Record<string, unknown>;

/**
 * 今日热榜（rebang.today）开放聚合 API。
 * 只读公开榜单，不绕过任何签名/登录；时间取榜单 last_list_time 作为快照时刻。
 */
async function fetchRebangBoard(
  tab: string,
  subTab: string,
): Promise<{ rows: RebangRow[]; boardTime?: string }> {
  const url = `https://api.rebang.today/v1/items?tab=${tab}&sub_tab=${subTab}&page=1&version=1`;
  const res = await politeFetch(url, {
    headers: {
      Origin: "https://www.rebang.today",
      Referer: "https://www.rebang.today/",
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    code?: number;
    msg?: string;
    data?: { last_list_time?: number; list?: string | RebangRow[] };
  };
  if (json.code !== 200) throw new Error(json.msg || `rebang code=${json.code}`);
  const rawList = json.data?.list;
  const rows: RebangRow[] =
    typeof rawList === "string"
      ? (JSON.parse(rawList) as RebangRow[])
      : (rawList ?? []);
  const boardTime =
    typeof json.data?.last_list_time === "number"
      ? unixToIso(json.data.last_list_time)
      : undefined;
  return { rows, boardTime };
}

/**
 * rebang.today 新版接口（latest-list）。v1/items 只覆盖部分老榜单，
 * 微博/知乎/掘金/IT之家等走这个端点。
 */
async function fetchRebangLatestList(
  tab: string,
  subTab: string,
): Promise<RebangRow[]> {
  const sub = subTab ? `&sub_tab=${subTab}` : "";
  const url = `https://rebang.today/api/latest-list?tab=${tab}${sub}&page=1&page_size=30&list_mode=1`;
  const res = await politeFetch(url, {
    headers: {
      Referer: "https://rebang.today/",
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    code?: number;
    msg?: string;
    data?: { list?: string | RebangRow[] };
  };
  if (json.code !== 200) throw new Error(json.msg || `rebang code=${json.code}`);
  const rawList = json.data?.list;
  return typeof rawList === "string"
    ? (JSON.parse(rawList) as RebangRow[])
    : (rawList ?? []);
}

/** latest-list 条目的热度文本，如 "1040万热度" */
function latestListHeat(row: RebangRow): string {
  const extra = row.extra_info as
    | { display_text_items?: Array<{ text?: string }> }
    | undefined;
  const text = extra?.display_text_items?.[0]?.text ?? "";
  return text.replace(/热度$/, "");
}

/**
 * 礼貌爬虫 / 开放接口采集。
 * 规则：只打公开页面或公开 API；可识别 UA；限并发与深度；不绕过登录/付费墙/验证码。
 */
async function collectWallstreetLives(): Promise<RawCandidate[]> {
  const res = await politeFetch(
    "https://api-one-wscn.awtmt.com/apiv1/content/lives?channel=global-channel&limit=30",
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: {
      items?: Array<{
        id: number | string;
        title?: string;
        content_text?: string;
        content?: string;
        display_time?: number;
        uri?: string;
      }>;
    };
  };
  const items = json.data?.items ?? [];
  return items
    .map((it) => {
      const title =
        stripHtml(it.title || it.content_text || it.content || "").slice(0, 120) ||
        `快讯 ${it.id}`;
      const summary = stripHtml(it.content_text || it.content || "").slice(0, 280);
      const link =
        it.uri ||
        `https://wallstreetcn.com/live/${it.id}`;
      return {
        title,
        link: normalizeLink(link),
        summary,
        rawPublishedAt:
          typeof it.display_time === "number"
            ? unixToIso(it.display_time)
            : undefined,
      };
    })
    .filter((c) => c.title && c.link);
}

async function collectWallstreetArticles(): Promise<RawCandidate[]> {
  const res = await politeFetch(
    "https://api.wallstreetcn.com/apiv1/content/information-flow?channel=global&accept=article&limit=25",
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: {
      items?: Array<{
        resource?: {
          id?: number | string;
          title?: string;
          content_short?: string;
          display_time?: number;
          uri?: string;
        };
      }>;
    };
  };
  return (json.data?.items ?? [])
    .map((row) => row.resource)
    .filter(Boolean)
    .map((it) => ({
      title: stripHtml(it!.title || ""),
      link: normalizeLink(
        it!.uri || `https://wallstreetcn.com/articles/${it!.id}`,
      ),
      summary: stripHtml(it!.content_short || "").slice(0, 280),
      rawPublishedAt:
        typeof it!.display_time === "number"
          ? unixToIso(it!.display_time)
          : undefined,
    }))
    .filter((c) => c.title && c.link);
}

async function collectHackerNews(): Promise<RawCandidate[]> {
  const res = await politeFetch(
    "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=30",
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    hits?: Array<{
      objectID: string;
      title?: string;
      url?: string | null;
      story_text?: string | null;
      created_at?: string;
      created_at_i?: number;
    }>;
  };
  return (json.hits ?? [])
    .map((hit) => {
      const link =
        hit.url ||
        `https://news.ycombinator.com/item?id=${hit.objectID}`;
      return {
        title: stripHtml(hit.title || ""),
        link: normalizeLink(link),
        summary: stripHtml(hit.story_text || "").slice(0, 280),
        rawPublishedAt:
          hit.created_at ||
          (typeof hit.created_at_i === "number"
            ? unixToIso(hit.created_at_i)
            : undefined),
      };
    })
    .filter((c) => c.title && c.link);
}

/** Show HN — Algolia 公开接口（hnrss.org 会重置 Node 的 TLS 连接）。 */
async function collectShowHn(): Promise<RawCandidate[]> {
  const res = await politeFetch(
    "https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=25",
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    hits?: Array<{
      objectID: string;
      title?: string;
      url?: string | null;
      story_text?: string | null;
      created_at?: string;
    }>;
  };
  return (json.hits ?? [])
    .map((hit) => ({
      title: stripHtml(hit.title || ""),
      link: normalizeLink(
        hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
      ),
      summary: stripHtml(hit.story_text || "").slice(0, 280),
      rawPublishedAt: hit.created_at,
    }))
    .filter((c) => c.title && c.link);
}

async function collectDevTo(): Promise<RawCandidate[]> {
  const res = await politeFetch(
    "https://dev.to/api/articles?per_page=25&top=1",
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as Array<{
    title?: string;
    url?: string;
    description?: string;
    published_at?: string;
  }>;
  return json
    .map((it) => ({
      title: stripHtml(it.title || ""),
      link: normalizeLink(it.url || ""),
      summary: stripHtml(it.description || "").slice(0, 280),
      rawPublishedAt: it.published_at,
    }))
    .filter((c) => c.title && c.link);
}

/**
 * 抖音热点榜 — 官方 Web 公开接口（含 event_time / hot_value）。
 * https://www.douyin.com/aweme/v1/web/hot/search/list/
 */
async function collectDouyinHot(): Promise<RawCandidate[]> {
  const url =
    "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1";
  const res = await politeFetch(url, {
    headers: {
      Referer: "https://www.douyin.com/",
      Accept: "application/json, text/plain, */*",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    status_code?: number;
    data?: {
      word_list?: Array<{
        sentence_id?: string | number;
        word?: string;
        event_time?: number;
        hot_value?: number;
        position?: number;
      }>;
    };
  };
  if (json.status_code !== 0 && json.status_code !== undefined) {
    throw new Error(`douyin status_code=${json.status_code}`);
  }
  const list = json.data?.word_list ?? [];
  return list
    .map((item, index) => {
      const id = String(item.sentence_id ?? index);
      const title = stripHtml(item.word || "");
      const rank = item.position ?? index + 1;
      const heat = formatHeat(item.hot_value ?? 0);
      return {
        title,
        link: normalizeLink(`https://www.douyin.com/hot/${id}`),
        summary: "",
        rank,
        heat,
        rawPublishedAt:
          typeof item.event_time === "number"
            ? unixToIso(item.event_time)
            : undefined,
      };
    })
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/**
 * 小红书热点 — 经今日热榜（rebang.today）开放聚合 API。
 * 官方小红书接口需签名，不绕过；此处只读公开聚合榜，时间取榜单 last_list_time。
 */
async function collectXiaohongshuHot(): Promise<RawCandidate[]> {
  const { rows, boardTime } = await fetchRebangBoard("xiaohongshu", "hot-search");
  return rows
    .map((item, index) => {
      const title = stripHtml(String(item.title || ""));
      const tag = item.tag ? stripHtml(String(item.tag)) : "";
      const link =
        (item.www_url as string) ||
        `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(title)}`;
      return {
        title,
        link: normalizeLink(link),
        summary: tag === "无" ? "" : tag,
        rank: index + 1,
        heat: normalizeHeat(item.view_num as string | number),
        rawPublishedAt: boardTime,
      };
    })
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** 今日头条热榜 — rebang.today 开放聚合。 */
async function collectToutiaoHot(): Promise<RawCandidate[]> {
  const { rows, boardTime } = await fetchRebangBoard("toutiao", "hot");
  return rows
    .map((item, index) => {
      const title = stripHtml(String(item.title || ""));
      const link =
        (item.www_url as string) ||
        `https://www.toutiao.com/search/?keyword=${encodeURIComponent(title)}`;
      return {
        title,
        link: normalizeLink(link),
        summary: "",
        rank: index + 1,
        heat: normalizeHeat(item.hot_value as string | number),
        rawPublishedAt: boardTime,
      };
    })
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** 百度热搜 — rebang.today 开放聚合。 */
async function collectBaiduHot(): Promise<RawCandidate[]> {
  const { rows, boardTime } = await fetchRebangBoard("baidu", "realtime");
  return rows
    .map((item, index) => {
      const title = stripHtml(String(item.word || item.title || ""));
      const query = String(item.query || title);
      const link = `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`;
      const desc = stripHtml(String(item.desc || "")).slice(0, 120);
      return {
        title,
        link: normalizeLink(link),
        summary: desc,
        rank: index + 1,
        heat: normalizeHeat(item.hot_score as string | number),
        rawPublishedAt: boardTime,
      };
    })
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** 哔哩哔哩热门 — rebang.today 开放聚合。 */
async function collectBilibiliHot(): Promise<RawCandidate[]> {
  const { rows, boardTime } = await fetchRebangBoard("bilibili", "popular");
  return rows
    .map((item, index) => {
      const title = stripHtml(String(item.title || ""));
      const bvid = item.bvid ? String(item.bvid) : "";
      const link = bvid
        ? `https://www.bilibili.com/video/${bvid}`
        : `https://search.bilibili.com/all?keyword=${encodeURIComponent(title)}`;
      const owner = item.owner_name ? String(item.owner_name) : "";
      return {
        title,
        link: normalizeLink(link),
        summary: owner ? `UP：${owner}` : "",
        rank: index + 1,
        heat: normalizeHeat(item.view as string | number),
        rawPublishedAt: boardTime,
      };
    })
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** 微博热搜 — rebang.today 开放聚合。 */
async function collectWeiboHot(): Promise<RawCandidate[]> {
  const rows = await fetchRebangLatestList("weibo", "search");
  return rows
    .map((item, index) => ({
      title: stripHtml(String(item.title || "")),
      link: normalizeLink(
        (item.www_url as string) ||
          `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${item.title}#`)}`,
      ),
      summary: "",
      rank: index + 1,
      heat: latestListHeat(item),
    }))
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** 知乎热榜 — rebang.today 开放聚合。 */
async function collectZhihuHot(): Promise<RawCandidate[]> {
  const rows = await fetchRebangLatestList("zhihu", "");
  return rows
    .map((item, index) => ({
      title: stripHtml(String(item.title || "")),
      link: normalizeLink(String(item.www_url || "")),
      summary: stripHtml(String(item.desc || "")).slice(0, 200),
      rank: index + 1,
      heat: latestListHeat(item),
    }))
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** 掘金热榜 — rebang.today 开放聚合。 */
async function collectJuejinHot(): Promise<RawCandidate[]> {
  const rows = await fetchRebangLatestList("juejin", "all");
  return rows
    .map((item, index) => ({
      title: stripHtml(String(item.title || "")),
      link: normalizeLink(String(item.www_url || "")),
      summary: stripHtml(String(item.desc || "")).slice(0, 200),
      rank: index + 1,
      heat: latestListHeat(item),
    }))
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** IT之家日榜 — rebang.today 开放聚合。 */
async function collectIthomeHot(): Promise<RawCandidate[]> {
  const rows = await fetchRebangLatestList("ithome", "today");
  return rows
    .map((item, index) => ({
      title: stripHtml(String(item.title || "")),
      link: normalizeLink(String(item.www_url || "")),
      summary: stripHtml(String(item.desc || "")).slice(0, 200),
      rank: index + 1,
      heat: latestListHeat(item),
    }))
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

/** Google 搜索趋势 — 官方每日趋势 RSS。 */
async function collectGoogleTrends(): Promise<RawCandidate[]> {
  const res = await politeFetch("https://trends.google.com/trending/rss?geo=US", {
    headers: { Accept: "application/rss+xml, application/xml, text/xml" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const out: RawCandidate[] = [];
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  for (const block of items) {
    const pick = (re: RegExp) => {
      const m = re.exec(block);
      return m ? stripHtml(m[1]) : "";
    };
    const title = pick(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/);
    if (!title) continue;
    const traffic = pick(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/);
    const newsTitle = pick(/<ht:news_item_title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/ht:news_item_title>/);
    const newsUrl = pick(/<ht:news_item_url>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/ht:news_item_url>/);
    out.push({
      title,
      link: normalizeLink(
        newsUrl || `https://www.google.com/search?q=${encodeURIComponent(title)}`,
      ),
      summary: newsTitle.slice(0, 200),
      rank: out.length + 1,
      heat: traffic ? `${traffic} 搜索` : "",
    });
    if (out.length >= 20) break;
  }
  return out;
}

/** 维基百科（中文）昨日最热条目 — Wikimedia 官方公开统计 API。 */
async function collectWikiTop(): Promise<RawCandidate[]> {
  // 统计有 1-2 天延迟：先试昨天，404 再退到前天
  for (const daysAgo of [1, 2]) {
    const d = new Date(Date.now() - daysAgo * 86_400_000);
    const path = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
    const res = await politeFetch(
      `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/zh.wikipedia/all-access/${path}`,
    );
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      items?: Array<{ articles?: Array<{ article?: string; views?: number }> }>;
    };
    const rows = json.items?.[0]?.articles ?? [];
    const out: RawCandidate[] = [];
    for (const r of rows) {
      const name = r.article ?? "";
      // 过滤首页/特殊页/项目页等非条目
      if (!name || name.includes(":") || name === "首页" || name.startsWith("Wikipedia")) {
        continue;
      }
      const title = name.replace(/_/g, " ");
      out.push({
        title,
        link: `https://zh.wikipedia.org/wiki/${encodeURIComponent(name)}`,
        summary: "",
        rank: out.length + 1,
        heat: normalizeHeat(r.views),
      });
      if (out.length >= 20) break;
    }
    return out;
  }
  return [];
}

/** V2EX 热议 — 官方公开 API。 */
async function collectV2exHot(): Promise<RawCandidate[]> {
  const res = await politeFetch("https://www.v2ex.com/api/topics/hot.json");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as Array<{
    title?: string;
    url?: string;
    content?: string;
    created?: number;
    replies?: number;
  }>;
  return json
    .map((it, index) => ({
      title: stripHtml(it.title || ""),
      link: normalizeLink(it.url || ""),
      summary: stripHtml(it.content || "").slice(0, 200),
      rank: index + 1,
      heat: it.replies ? `${it.replies} 回复` : "",
      rawPublishedAt:
        typeof it.created === "number" ? unixToIso(it.created) : undefined,
    }))
    .filter((c) => c.title && c.link)
    .slice(0, 40);
}

export const CRAWL_SOURCES: CrawlDef[] = [
  {
    id: "crawl-weibo-hot",
    name: "微博·热搜",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · 微博热搜",
    collect: collectWeiboHot,
  },
  {
    id: "crawl-zhihu-hot",
    name: "知乎·热榜",
    defaultCategory: "社会",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · 知乎热榜",
    collect: collectZhihuHot,
  },
  {
    id: "crawl-juejin-hot",
    name: "掘金·热榜",
    defaultCategory: "科技",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · 掘金综合热榜",
    collect: collectJuejinHot,
  },
  {
    id: "crawl-ithome-hot",
    name: "IT之家·日榜",
    defaultCategory: "科技",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · IT之家日榜",
    collect: collectIthomeHot,
  },
  {
    id: "crawl-v2ex-hot",
    name: "V2EX·热议",
    defaultCategory: "科技",
    language: "zh",
    kind: "hot",
    note: "V2EX 官方公开 API · 今日热议",
    collect: collectV2exHot,
  },
  {
    id: "crawl-douyin-hot",
    name: "抖音·热点榜",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "抖音 Web 公开热榜接口",
    collect: collectDouyinHot,
  },
  {
    id: "crawl-xhs-hot",
    name: "小红书·热点",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · 小红书热点",
    collect: collectXiaohongshuHot,
  },
  {
    id: "crawl-toutiao-hot",
    name: "今日头条·热榜",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · 今日头条",
    collect: collectToutiaoHot,
  },
  {
    id: "crawl-baidu-hot",
    name: "百度·热搜",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · 百度实时热搜",
    collect: collectBaiduHot,
  },
  {
    id: "crawl-bilibili-hot",
    name: "哔哩哔哩·热门",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "今日热榜开放聚合 · B站热门视频",
    collect: collectBilibiliHot,
  },
  {
    id: "crawl-wscn-lives",
    name: "华尔街见闻·快讯",
    defaultCategory: "经济",
    language: "zh",
    kind: "article",
    note: "公开 JSON API · 实时快讯",
    collect: collectWallstreetLives,
  },
  {
    id: "crawl-wscn-articles",
    name: "华尔街见闻·全球",
    defaultCategory: "国际",
    language: "zh",
    kind: "article",
    note: "公开 JSON API · 文章流",
    collect: collectWallstreetArticles,
  },
  {
    id: "crawl-hn",
    name: "Hacker News",
    defaultCategory: "科技",
    language: "en",
    kind: "article",
    note: "Algolia 公开接口",
    collect: collectHackerNews,
  },
  {
    id: "hn-show",
    name: "Show HN",
    defaultCategory: "科技",
    language: "en",
    kind: "article",
    note: "Algolia 公开接口 · Show HN 新品展示",
    collect: collectShowHn,
  },
  {
    id: "crawl-devto",
    name: "Dev.to",
    defaultCategory: "科技",
    language: "en",
    kind: "article",
    note: "公开 REST API",
    collect: collectDevTo,
  },
  {
    id: "crawl-google-trends",
    name: "Google·搜索趋势",
    defaultCategory: "其他",
    language: "en",
    kind: "hot",
    note: "Google Trends 官方每日趋势 RSS",
    collect: collectGoogleTrends,
  },
  {
    id: "crawl-wiki-top",
    name: "维基百科·热读",
    defaultCategory: "其他",
    language: "zh",
    kind: "hot",
    note: "Wikimedia 官方公开统计 · 中文维基昨日热读条目",
    collect: collectWikiTop,
  },
  {
    id: "crawl-linuxdo-latest",
    name: "L站·最新话题",
    defaultCategory: "科技",
    language: "zh",
    kind: "article",
    note: "linux.do 公开 RSS · 最新话题",
    collect: collectLinuxDoLatest,
  },
  {
    id: "crawl-linuxdo-top",
    name: "L站·每日热门",
    defaultCategory: "科技",
    language: "zh",
    kind: "hot",
    note: "linux.do 公开 RSS · 每日热门话题",
    collect: collectLinuxDoTop,
  },
];

export async function runCrawlSource(
  def: CrawlDef,
  now: Date,
  allowedHourKeys: Set<string>,
): Promise<{
  accepted: NewsItem[];
  rejected: RejectStat[];
  meta: FeedFetchMeta;
}> {
  const started = Date.now();
  try {
    const candidates = await def.collect();
    const fetchedAt = new Date().toISOString();
    const { accepted, rejected } = acceptCandidates({
      sourceId: def.id,
      sourceName: def.name,
      language: def.language,
      defaultCategory: def.defaultCategory,
      channel: "crawl",
      kind: def.kind,
      candidates,
      now,
      allowedHourKeys,
      fetchedAt,
    });
    return {
      accepted,
      rejected,
      meta: {
        source: def.name,
        sourceId: def.id,
        platform: resolvePlatform(def.id, def.name),
        channel: "crawl",
        ok: true,
        latencyMs: Date.now() - started,
        accepted: accepted.length,
        rejected: rejected.reduce((s, r) => s + r.count, 0),
        note: def.note,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    return {
      accepted: [],
      rejected: [{ reason: "fetch_error", count: 1 }],
      meta: {
        source: def.name,
        sourceId: def.id,
        platform: resolvePlatform(def.id, def.name),
        channel: "crawl",
        ok: false,
        latencyMs: Date.now() - started,
        accepted: 0,
        rejected: 1,
        error: message,
        note: def.note,
      },
    };
  }
}
