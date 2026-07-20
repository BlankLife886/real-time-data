import Parser from "rss-parser";
import { FEEDS } from "./feeds";
import { CRAWL_SOURCES, runCrawlSource } from "./crawl";
import { extractKeywords } from "./classify";
import {
  REALTIME_LOOKBACK_HOURS,
  TIMEZONE,
  hourBoundsShanghai,
  hourKeyShanghai,
  labelHourKey,
  rollingHourKeys,
} from "./time";
import {
  acceptCandidates,
  globalSingleton,
  normalizeLink,
  politeFetch,
  stripHtml,
  withBudget,
  type RawCandidate,
} from "./shared";
import type {
  CategoryStat,
  FeedFetchMeta,
  HourBucket,
  NewsItem,
  NewsPayload,
  PlatformStat,
  RejectStat,
  SourceStat,
} from "./types";
import { resolvePlatform, PLATFORM_ORDER } from "./platform";
import { recordHealth, recordItems } from "./db";

/** "1234.5万" / "1.2亿" / "678" → 数值（无法解析返回 null） */
function parseHeatNumber(heat: string | undefined): number | null {
  if (!heat) return null;
  const m = heat.match(/([\d.]+)\s*(万|亿)?/);
  if (!m) return null;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return null;
  const mul = m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1;
  return Math.round(base * mul);
}

const parser = new Parser({
  timeout: 10000,
  headers: {
    "User-Agent":
      "DailyShishi/2.1 (+hourly realtime aggregator; strict pubDate)",
    Accept:
      "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
  },
});

const PER_FEED_LIMIT = 40;

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

async function fetchFeedStrict(
  feed: (typeof FEEDS)[number],
  now: Date,
  allowedHourKeys: Set<string>,
): Promise<{
  accepted: NewsItem[];
  rejected: RejectStat[];
  meta: FeedFetchMeta;
}> {
  const started = Date.now();
  try {
    const res = await politeFetch(feed.url, {
      headers: {
        Accept:
          "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    if (!xml.trim()) throw new Error("empty body");

    const parsed = await parser.parseString(xml);
    const fetchedAt = new Date().toISOString();
    // 低频官方/CEO 信源可放宽窗口，否则几天一更的源永远为空
    const feedHourKeys = feed.lookbackHours
      ? new Set(rollingHourKeys(now, feed.lookbackHours))
      : allowedHourKeys;
    const candidates: RawCandidate[] = (parsed.items ?? [])
      .map((item) => {
        const title = stripHtml(item.title ?? "");
        const link = normalizeLink(
          item.link || (item.guid ? String(item.guid) : "") || "",
        );
        const summary = stripHtml(
          item.contentSnippet || item.content || item.summary || "",
        ).slice(0, 280);
        const rawPublishedAt = item.isoDate || item.pubDate || undefined;
        return { title, link, summary, rawPublishedAt };
      })
      .filter((c) => c.title && c.link)
      .slice(0, PER_FEED_LIMIT);

    const { accepted, rejected } = acceptCandidates({
      sourceId: feed.id,
      sourceName: feed.name,
      language: feed.language,
      defaultCategory: feed.defaultCategory,
      channel: "rss",
      kind: "article",
      candidates,
      now,
      allowedHourKeys: feedHourKeys,
      fetchedAt,
    });

    return {
      accepted,
      rejected,
      meta: {
        source: feed.name,
        sourceId: feed.id,
        platform: resolvePlatform(feed.id, feed.name),
        channel: "rss",
        ok: true,
        latencyMs: Date.now() - started,
        accepted: accepted.length,
        rejected: rejected.reduce((s, r) => s + r.count, 0),
        note: "RSS",
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    return {
      accepted: [],
      rejected: [{ reason: "fetch_error", count: 1 }],
      meta: {
        source: feed.name,
        sourceId: feed.id,
        platform: resolvePlatform(feed.id, feed.name),
        channel: "rss",
        ok: false,
        latencyMs: Date.now() - started,
        accepted: 0,
        rejected: 1,
        error: message,
        note: "RSS",
      },
    };
  }
}

function buildHours(items: NewsItem[], now: Date): HourBucket[] {
  const currentKey = hourKeyShanghai(now);
  const keys = rollingHourKeys(now, REALTIME_LOOKBACK_HOURS);
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.kind !== "article") continue;
    counts.set(item.hourKey, (counts.get(item.hourKey) ?? 0) + 1);
  }

  return keys.map((key) => {
    const { start, end } = hourBoundsShanghai(key);
    return {
      key,
      label: labelHourKey(key),
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      count: counts.get(key) ?? 0,
      isCurrent: key === currentKey,
    };
  });
}

function buildStats(
  items: NewsItem[],
  hours: HourBucket[],
  rejected: RejectStat[],
): NewsPayload["stats"] {
  const total = items.length;
  const currentHourCount = hours.find((h) => h.isCurrent)?.count ?? 0;
  const lastHourCount = hours[1]?.count ?? 0;

  const categoryMap = new Map<string, number>();
  const platformMap = new Map<string, number>();
  const sourceMap = new Map<string, number>();
  for (const item of items) {
    categoryMap.set(item.category, (categoryMap.get(item.category) ?? 0) + 1);
    platformMap.set(item.platform, (platformMap.get(item.platform) ?? 0) + 1);
    sourceMap.set(item.source, (sourceMap.get(item.source) ?? 0) + 1);
  }

  const categories: CategoryStat[] = [...categoryMap.entries()]
    .map(([category, count]) => ({
      category: category as CategoryStat["category"],
      count,
      ratio: total ? count / total : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const platforms: PlatformStat[] = [...platformMap.entries()]
    .map(([platform, count]) => ({
      platform: platform as PlatformStat["platform"],
      count,
      ratio: total ? count / total : 0,
    }))
    .sort(
      (a, b) =>
        PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform),
    );

  const sources: SourceStat[] = [...sourceMap.entries()]
    .map(([source, count]) => ({
      source,
      count,
      ratio: total ? count / total : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const rejectMerged = new Map<string, number>();
  for (const r of rejected) {
    rejectMerged.set(r.reason, (rejectMerged.get(r.reason) ?? 0) + r.count);
  }
  const rejectedStats = [...rejectMerged.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const scanned = total + rejectedStats.reduce((s, r) => s + r.count, 0);

  const articles = items.filter((i) => i.kind === "article");

  return {
    total,
    articleCount: articles.length,
    hotCount: items.filter((i) => i.kind === "hot").length,
    currentHourCount,
    lastHourCount,
    sourceCount: sources.length,
    categoryCount: categories.length,
    platformCount: platforms.length,
    crawlCount: items.filter((i) => i.channel === "crawl").length,
    rssCount: items.filter((i) => i.channel === "rss").length,
    verifiedRate: scanned ? total / scanned : 1,
    medianAgeMinutes: median(articles.map((i) => i.ageMinutes)),
    platforms,
    categories,
    sources,
    keywords: extractKeywords(items.map((i) => i.title)),
    rejected: rejectedStats,
  };
}

/**
 * 严格聚合：RSS + 开放爬虫。
 * - article：仅输出通过时间校验、落在实时窗口的条目。
 * - hot：热榜快照，按排名保留。
 */
/** 单个信源的硬性时间预算：超时按失败计，绝不拖垮整轮聚合 */
const SOURCE_BUDGET_MS = 15_000;

function budgetFallback(
  source: string,
  sourceId: string,
  channel: "rss" | "crawl",
  started: number,
): { accepted: NewsItem[]; rejected: RejectStat[]; meta: FeedFetchMeta } {
  return {
    accepted: [],
    rejected: [{ reason: "fetch_error", count: 1 }],
    meta: {
      source,
      sourceId,
      platform: resolvePlatform(sourceId, source),
      channel,
      ok: false,
      latencyMs: Date.now() - started,
      accepted: 0,
      rejected: 1,
      error: `超时（>${SOURCE_BUDGET_MS / 1000}s 预算）`,
      note: channel === "rss" ? "RSS" : "爬虫",
    },
  };
}

export async function aggregateNews(): Promise<NewsPayload> {
  const now = new Date();
  const started = Date.now();
  const allowedHourKeys = new Set(rollingHourKeys(now, REALTIME_LOOKBACK_HOURS));

  const results = await Promise.all([
    ...FEEDS.map((feed) =>
      withBudget(
        fetchFeedStrict(feed, now, allowedHourKeys),
        SOURCE_BUDGET_MS,
        () => budgetFallback(feed.name, feed.id, "rss", started),
      ),
    ),
    ...CRAWL_SOURCES.map((src) =>
      withBudget(
        runCrawlSource(src, now, allowedHourKeys),
        SOURCE_BUDGET_MS,
        () => budgetFallback(src.name, src.id, "crawl", started),
      ),
    ),
  ]);

  const errors: NewsPayload["errors"] = [];
  const feeds: FeedFetchMeta[] = [];
  const allRejected: RejectStat[] = [];
  const merged: NewsItem[] = [];
  const seen = new Set<string>();

  for (const result of results) {
    feeds.push(result.meta);
    allRejected.push(...result.rejected);
    if (!result.meta.ok && result.meta.error) {
      errors.push({ source: result.meta.source, message: result.meta.error });
    }

    for (const item of result.accepted) {
      // 按 kind 分开去重：同一话题可以同时出现在快讯流（article）
      // 和热榜快照（hot），互不吞掉
      const linkKey = `${item.kind}|${item.link}`;
      const dedupeKey = `${linkKey}|${item.title}`;
      if (seen.has(dedupeKey) || seen.has(linkKey)) continue;
      seen.add(dedupeKey);
      seen.add(linkKey);
      merged.push(item);
    }
  }

  merged.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  const hours = buildHours(merged, now);
  const currentHourKey = hourKeyShanghai(now);

  /* 落库：条目 upsert + 信源健康日志（同步 SQLite，整轮 <10ms，失败不影响聚合） */
  try {
    recordItems(
      merged.map((item) => ({
        id: `${item.kind}|${item.link}`,
        title: item.title,
        url: item.link,
        source: item.source,
        platform: item.platform,
        kind: item.kind,
        category: item.category,
        publishedAt: item.publishedAt,
        heat: parseHeatNumber(item.heat),
        rank: item.rank ?? null,
      })),
    );
    recordHealth(
      feeds.map((f) => ({
        source: f.source,
        ok: f.ok,
        ms: f.latencyMs,
        items: f.accepted,
      })),
    );
  } catch {
    /* 数据库异常不阻塞聚合主流程 */
  }

  return {
    timezone: TIMEZONE,
    updatedAt: now.toISOString(),
    currentHourKey,
    lookbackHours: REALTIME_LOOKBACK_HOURS,
    items: merged,
    hours,
    stats: buildStats(merged, hours, allRejected),
    feeds,
    errors,
  };
}

/** 共享缓存 TTL：同一时间窗内多次请求复用同一份聚合结果。 */
const CACHE_TTL_MS = 60_000;
/** 过期数据的最长可用时限：超过则必须同步重抓。 */
const STALE_MAX_MS = 10 * 60_000;

type NewsStore = {
  cache: { payload: NewsPayload; expiresAt: number } | null;
  inflight: Promise<NewsPayload> | null;
};
// 进程级单例：page 路由与 /api/news 各自的模块实例共享同一份缓存
const store = globalSingleton<NewsStore>("__shishi_news", () => ({
  cache: null,
  inflight: null,
}));

function revalidate(): Promise<NewsPayload> {
  if (store.inflight) return store.inflight;
  store.inflight = aggregateNews()
    .then((payload) => {
      store.cache = { payload, expiresAt: Date.now() + CACHE_TTL_MS };
      return payload;
    })
    .finally(() => {
      store.inflight = null;
    });
  return store.inflight;
}

/**
 * 带 60s 共享缓存 + stale-while-revalidate 的聚合入口。
 * - 缓存新鲜：直接返回。
 * - 缓存过期但在 10 分钟内：立即返回旧数据，同时后台重抓。
 *   （否则每 60s 就有一个倒霉的页面请求要同步等 ~10s 全量聚合，表现为“卡”。）
 * - 缓存过期太久或不存在：同步等待重抓。
 * 并发请求合并到同一个 in-flight promise。
 */
export async function getNews(force = false): Promise<NewsPayload> {
  const now = Date.now();
  const cached = store.cache;
  if (cached && !force) {
    if (cached.expiresAt > now) return cached.payload;
    if (cached.expiresAt > now - STALE_MAX_MS) {
      void revalidate().catch(() => {});
      return cached.payload;
    }
  }
  return revalidate();
}
