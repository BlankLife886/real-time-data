import { createHash } from "crypto";
import type { ItemKind, NewsCategory, NewsItem, RejectStat } from "./types";
import {
  CLOCK_SKEW_MS,
  REALTIME_LOOKBACK_HOURS,
  hourKeyShanghai,
  parsePublishedAtStrict,
} from "./time";
import { classifyCategory } from "./classify";
import { resolvePlatform } from "./platform";

export const UA =
  "DailyShishi/2.1 (+open-data hourly aggregator; polite crawler; contact: local)";

export type RawCandidate = {
  title: string;
  link: string;
  summary: string;
  rawPublishedAt?: string;
  /** 热榜排名（kind=hot 时有意义） */
  rank?: number;
  /** 热度文本（kind=hot 时有意义） */
  heat?: string;
};

export function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function makeId(sourceId: string, link: string, title: string): string {
  return createHash("sha1")
    .update(`${sourceId}|${link}|${title}`)
    .digest("hex")
    .slice(0, 16);
}

export function normalizeLink(link: string): string {
  try {
    const u = new URL(link);
    // 协议白名单：外部数据里的 javascript:/data: 等一律作废，
    // 防止 href / window.open 执行脚本
    if (u.protocol !== "http:" && u.protocol !== "https:") return "#";
    u.hash = "";
    return u.toString();
  } catch {
    const t = link.trim();
    return /^https?:\/\//i.test(t) ? t : "#";
  }
}

export async function politeFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 12000, headers, ...rest } = init;
  return fetch(url, {
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "User-Agent": UA,
      Accept: "application/json, text/html, */*",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
      ...(headers as Record<string, string> | undefined),
    },
    ...rest,
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 跨路由共享的进程级单例。
 * Next 生产构建会给每个路由打包独立的模块实例，模块级 `let cache`
 * 在 / 、/hot 、/api/news 中是三份互不相通的内存，导致重复抓取
 * 与限流（linux.do 第二个实例必 429）。挂到 globalThis 上保证唯一。
 */
export function globalSingleton<T>(key: string, init: () => T): T {
  const g = globalThis as unknown as Record<string, T>;
  if (!(key in g)) g[key] = init();
  return g[key];
}

/**
 * 硬性时间预算：Next 生产运行时可能不遵守 fetch 的 AbortSignal，
 * 单个慢信源会把整轮聚合拖到数分钟。超出预算立即返回 fallback，
 * 不等原 Promise（其结果被丢弃）。
 */
export function withBudget<T>(
  promise: Promise<T>,
  ms: number,
  fallback: () => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        resolve(fallback());
      } catch (e) {
        reject(e);
      }
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * 硬超时（reject 版）：包住数据层的 inflight promise。
 * 生产运行时 fetch 偶尔不遵守 AbortSignal，一次挂死的请求会把
 * 共享的 inflight 永久污染（后续所有请求等一个永不 settle 的 promise）。
 * 用它保证 inflight 一定会在限期内 settle。
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label = "上游响应超时",
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function unixToIso(sec: number): string {
  return new Date(sec * 1000).toISOString();
}

export function acceptCandidates(opts: {
  sourceId: string;
  sourceName: string;
  language: "zh" | "en";
  defaultCategory: NewsCategory;
  channel: "rss" | "crawl";
  /** article 走严格时间校验；hot 作为榜单快照，不做 stale 剔除 */
  kind: ItemKind;
  candidates: RawCandidate[];
  now: Date;
  allowedHourKeys: Set<string>;
  fetchedAt: string;
}): { accepted: NewsItem[]; rejected: RejectStat[] } {
  const rejectMap = new Map<string, number>();
  const bump = (reason: string) =>
    rejectMap.set(reason, (rejectMap.get(reason) ?? 0) + 1);
  const accepted: NewsItem[] = [];
  const platform = resolvePlatform(opts.sourceId, opts.sourceName);

  for (const c of opts.candidates) {
    if (!c.title || !c.link) {
      bump("incomplete");
      continue;
    }

    if (opts.kind === "hot") {
      accepted.push(buildHotItem(c, platform, opts));
      continue;
    }

    const parsedTime = parsePublishedAtStrict(
      c.rawPublishedAt,
      opts.now,
      REALTIME_LOOKBACK_HOURS,
      opts.allowedHourKeys,
    );
    if (!parsedTime.ok) {
      bump(parsedTime.reason);
      continue;
    }

    accepted.push({
      id: makeId(opts.sourceId, c.link, c.title),
      title: c.title,
      link: normalizeLink(c.link),
      summary: c.summary,
      source: opts.sourceName,
      sourceId: opts.sourceId,
      kind: "article",
      category: classifyCategory(c.title, c.summary, opts.defaultCategory),
      platform,
      publishedAt: parsedTime.iso,
      hourKey: parsedTime.hourKey,
      timeQuality: "verified",
      rawPublishedAt: c.rawPublishedAt!,
      ageMinutes: parsedTime.ageMinutes,
      language: opts.language,
      fetchedAt: opts.fetchedAt,
      channel: opts.channel,
    });
  }

  return {
    accepted,
    rejected: [...rejectMap.entries()].map(([reason, count]) => ({
      reason,
      count,
    })),
  };
}

/**
 * 热榜条目：不伪造逐条发布时间。
 * 快照时间取榜单刷新时刻（若可解析且不超前于本机），否则回退到抓取时刻。
 * 标记 timeQuality="snapshot"，hourKey 归入快照所在小时，但不进入 stale 判定。
 */
function buildHotItem(
  c: RawCandidate,
  platform: NewsItem["platform"],
  opts: {
    sourceId: string;
    sourceName: string;
    language: "zh" | "en";
    defaultCategory: NewsCategory;
    channel: "rss" | "crawl";
    now: Date;
    fetchedAt: string;
  },
): NewsItem {
  const nowMs = opts.now.getTime();
  const boardMs = c.rawPublishedAt ? Date.parse(c.rawPublishedAt) : NaN;
  const snapshotMs =
    Number.isFinite(boardMs) && boardMs <= nowMs + CLOCK_SKEW_MS
      ? boardMs
      : nowMs;
  const snapshot = new Date(snapshotMs);

  return {
    id: makeId(opts.sourceId, c.link, c.title),
    title: c.title,
    link: normalizeLink(c.link),
    summary: c.summary,
    source: opts.sourceName,
    sourceId: opts.sourceId,
    kind: "hot",
    category: classifyCategory(c.title, c.summary, opts.defaultCategory),
    platform,
    rank: c.rank,
    heat: c.heat,
    publishedAt: snapshot.toISOString(),
    hourKey: hourKeyShanghai(snapshot),
    timeQuality: "snapshot",
    rawPublishedAt: c.rawPublishedAt ?? "",
    ageMinutes: Math.max(0, Math.round((nowMs - snapshotMs) / 60000)),
    language: opts.language,
    fetchedAt: opts.fetchedAt,
    channel: opts.channel,
  };
}
