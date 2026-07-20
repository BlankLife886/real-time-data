import { globalSingleton, politeFetch, withTimeout } from "./shared";

/**
 * GitHub 热门项目：走官方公开搜索 API（无需密钥）。
 * - 榜单口径：该时间窗内新建仓库，按 stars/forks 降序（GitHub Trending 的标准近似）。
 * - 浏览量（traffic views）GitHub 不对外公开，以 forks 作为热度替代指标。
 * - 未认证搜索限流 10 次/分钟，因此每个查询键缓存 10 分钟；
 *   可选设置 GITHUB_TOKEN 环境变量提升配额。
 */

const API = "https://api.github.com/search/repositories";
const PAGE_SIZE = 100;
const TARGET_COUNT = 200;
const CACHE_TTL_MS = 10 * 60_000;

export type GhPeriod = "day" | "week" | "month" | "year";
export type GhSort = "stars" | "forks";

export interface GhRepo {
  id: number;
  fullName: string;
  url: string;
  description: string;
  language: string;
  stars: number;
  forks: number;
  openIssues: number;
  createdAt: string;
  pushedAt: string;
  owner: string;
}

export interface GhPayload {
  mode: "trending" | "search";
  period: GhPeriod;
  sort: GhSort;
  query: string;
  totalCount: number;
  updatedAt: string;
  repos: GhRepo[];
}

const PERIOD_DAYS: Record<GhPeriod, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

function sinceDate(period: GhPeriod): string {
  const d = new Date(Date.now() - PERIOD_DAYS[period] * 86_400_000);
  return d.toISOString().slice(0, 10);
}

interface GhApiItem {
  id: number;
  full_name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  created_at: string;
  pushed_at: string;
  owner: { login: string } | null;
}

async function searchPage(
  q: string,
  sort: GhSort,
  page: number,
): Promise<{ items: GhApiItem[]; totalCount: number }> {
  const url = `${API}?q=${encodeURIComponent(q)}&sort=${sort}&order=desc&per_page=${PAGE_SIZE}&page=${page}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await politeFetch(url, { headers, timeoutMs: 15_000 });
  if (res.status === 403 || res.status === 429) {
    throw new Error("GitHub API 限流（未认证 10 次/分钟），请稍后重试");
  }
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const body = (await res.json()) as {
    total_count: number;
    items: GhApiItem[];
  };
  return { items: body.items ?? [], totalCount: body.total_count ?? 0 };
}

function toRepo(item: GhApiItem): GhRepo {
  return {
    id: item.id,
    fullName: item.full_name,
    url: item.html_url,
    description: (item.description ?? "").slice(0, 200),
    language: item.language ?? "",
    stars: item.stargazers_count,
    forks: item.forks_count,
    openIssues: item.open_issues_count,
    createdAt: item.created_at,
    pushedAt: item.pushed_at,
    owner: item.owner?.login ?? "",
  };
}

// 进程级单例：各路由 bundle 共享缓存，减少对 GitHub API 限额的消耗
const cache = globalSingleton(
  "__shishi_gh_cache",
  () => new Map<string, { payload: GhPayload; expiresAt: number }>(),
);
const inflight = globalSingleton(
  "__shishi_gh_inflight",
  () => new Map<string, Promise<GhPayload>>(),
);

async function fetchGithub(
  period: GhPeriod,
  sort: GhSort,
  query: string,
): Promise<GhPayload> {
  const mode = query ? "search" : "trending";
  // 搜索模式：全站搜索，过滤 fork 仓库；榜单模式：窗口内新建仓库
  const q = query
    ? `${query} in:name,description fork:false`
    : `created:>${sinceDate(period)}`;

  const first = await searchPage(q, sort, 1);
  let items = first.items;
  // 搜索 API 每次最多 100 条，凑满 200 需要第二页
  if (items.length === PAGE_SIZE && first.totalCount > PAGE_SIZE) {
    try {
      const second = await searchPage(q, sort, 2);
      items = items.concat(second.items);
    } catch {
      // 第二页失败（多为限流）时保留前 100 条
    }
  }

  return {
    mode,
    period,
    sort,
    query,
    totalCount: first.totalCount,
    updatedAt: new Date().toISOString(),
    repos: items.slice(0, TARGET_COUNT).map(toRepo),
  };
}

export async function getGithub(
  period: GhPeriod,
  sort: GhSort,
  query = "",
): Promise<GhPayload> {
  const key = `${period}|${sort}|${query.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.payload;

  const running = inflight.get(key);
  if (running) return running;

  // 硬超时：防止个别挂死的 fetch 永久污染共享 inflight
  const p = withTimeout(fetchGithub(period, sort, query), 25_000, "GitHub API 响应超时")
    .then((payload) => {
      cache.set(key, { payload, expiresAt: Date.now() + CACHE_TTL_MS });
      return payload;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}
