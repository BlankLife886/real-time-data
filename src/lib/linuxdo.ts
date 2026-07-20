import Parser from "rss-parser";
import {
  globalSingleton,
  normalizeLink,
  sleep,
  stripHtml,
  type RawCandidate,
} from "./shared";

/*
 * L站（linux.do，Discourse 论坛）独立数据层。
 *
 * 数据面：
 * - latest.rss 第 1-3 页（每页 30 条，含真实发布时间）→ 滚动累积，最多 300 条；
 * - top.rss?period=daily/weekly/monthly（各 30 条热门）。
 *
 * 约束（实测）：
 * - JSON 接口被 Cloudflare 全封（任何客户端 403）；
 * - RSS 对 Node fetch 的 TLS 指纹 403，curl 可过 → 用 curl 子进程；
 * - 限流：约 20s 内第二次请求即 429 → 全部端点顺序抓取、间隔 25s，
 *   一轮完整刷新约 2.5 分钟，全程后台进行，前台永远秒回缓存；
 * - 磁盘持久化（.cache/linuxdo-v2.json）：重启/限流期间数据不丢。
 */

export interface LdTopic {
  title: string;
  link: string;
  author: string;
  category: string;
  summary: string;
  /** ISO 时间（latest 有；top 为话题创建时间） */
  publishedAt?: string;
  /** 回帖数（从描述"N 个帖子"解析） */
  posts?: number;
}

export interface LdPayload {
  updatedAt: string;
  /** 滚动累积的最新话题（新→旧） */
  latest: LdTopic[];
  /** 累积池总量 */
  totalCollected: number;
  tops: {
    daily: LdTopic[];
    weekly: LdTopic[];
    monthly: LdTopic[];
    yearly: LdTopic[];
  };
}

type LdState = {
  /** link → topic，滚动累积 */
  acc: Record<string, LdTopic>;
  tops: {
    daily: LdTopic[];
    weekly: LdTopic[];
    monthly: LdTopic[];
    yearly: LdTopic[];
  };
  updatedAt: string;
};

type LdStore = {
  state: LdState | null;
  refreshing: boolean;
  /** 当前刷新轮「首个端点完成」的 promise，冷启动并发请求共享等待 */
  firstDone: Promise<void> | null;
  lastCycleStartedAt: number;
  diskLoad: Promise<void> | null;
};

const store = globalSingleton<LdStore>("__shishi_linuxdo_v2", () => ({
  state: null,
  refreshing: false,
  firstDone: null,
  lastCycleStartedAt: 0,
  diskLoad: null,
}));

const GAP_MS = 30_000;
const CYCLE_TTL_MS = 5 * 60_000;
/** latest.rss 每轮抓的页数（每页 30 条），可按需扩 */
const LATEST_PAGES = 5;
/** 热榜周期（Discourse top.rss 支持 daily/weekly/monthly/quarterly/yearly/all） */
const TOP_PERIODS = ["daily", "weekly", "monthly", "yearly"] as const;
/** 累积池上限与接口单次返回上限 */
const ACC_MAX = 1000;
const LATEST_LIMIT = 500;
const UA = "DailyShishi/2.1 (+hourly realtime aggregator)";
const DISK_PATH = () => `${process.cwd()}/.cache/linuxdo-v2.json`;
const DISK_MAX_AGE_MS = 24 * 60 * 60_000;

const parser = new Parser({ timeout: 8000 });

/*
 * Cloudflare 清障：linux.do 现已对普通 curl/Node 的 TLS 指纹返回
 * “Just a moment...”质询页（topic.json、RSS 全中）。curl-impersonate
 * 复刻 Chrome 131 的 ClientHello（JA3/JA4）+ HTTP/2 指纹，可直接过墙。
 * 二进制放在 .tools/curl-impersonate/，可用 LINUXDO_CURL 环境变量覆盖。
 */
function impersonatePath(): string {
  return (
    process.env.LINUXDO_CURL ||
    `${process.cwd()}/.tools/curl-impersonate/curl-impersonate`
  );
}

/** Chrome 131 指纹参数（取自官方 curl_chrome131 wrapper） */
const IMPERSONATE_ARGS = [
  "--ciphers",
  "TLS_AES_128_GCM_SHA256:TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305:ECDHE-RSA-AES128-SHA:ECDHE-RSA-AES256-SHA:AES128-GCM-SHA256:AES256-GCM-SHA384:AES128-SHA:AES256-SHA",
  "--curves",
  "X25519MLKEM768:X25519:P-256:P-384",
  "-H",
  'sec-ch-ua: "Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  "-H",
  "sec-ch-ua-mobile: ?0",
  "-H",
  'sec-ch-ua-platform: "macOS"',
  "-H",
  "Upgrade-Insecure-Requests: 1",
  "-H",
  "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "-H",
  "Accept-Language: en-US,en;q=0.9",
  "--http2",
  "--http2-settings",
  "1:65536;2:0;4:6291456;6:262144",
  "--http2-window-update",
  "15663105",
  "--http2-stream-weight",
  "256",
  "--http2-stream-exclusive",
  "1",
  "--compressed",
  "--tlsv1.2",
  "--alps",
  "--tls-permute-extensions",
  "--cert-compression",
  "brotli",
  "--tls-grease",
  "--tls-signed-cert-timestamps",
];

async function runCurl(bin: string, args: string[]): Promise<string> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const { stdout } = await run(bin, args, {
    maxBuffer: 8 * 1024 * 1024,
    timeout: 20_000,
  });
  return stdout;
}

/*
 * 全局请求间隔闸门：linux.do 有每 IP 速率限制，连续快速请求会被
 * Cloudflare 返回 429 质询页。这里把「所有」对 linux.do 的 curl（RSS 刷新
 * 与评论翻页）串行化并强制最小间隔，避免自己把自己打成 429。
 */
const RATE_GATE = globalSingleton<{ chain: Promise<unknown> }>(
  "__shishi_linuxdo_gate",
  () => ({ chain: Promise.resolve() }),
);
const MIN_GAP_MS = 2_500;
let lastCallAt = 0;

function throughGate<T>(fn: () => Promise<T>): Promise<T> {
  const run = RATE_GATE.chain.then(async () => {
    const wait = MIN_GAP_MS - (Date.now() - lastCallAt);
    if (wait > 0) await sleep(wait);
    try {
      return await fn();
    } finally {
      lastCallAt = Date.now();
    }
  });
  /* 保持链不因单次失败而断裂 */
  RATE_GATE.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * 抓取并校验响应体前缀。优先用 curl-impersonate 过 Cloudflare，
 * 失败（二进制缺失/仍被拦）时回退普通 curl。expect="xml"|"json"
 */
async function fetchWithImpersonate(
  url: string,
  expect: "xml" | "json",
  accept: string,
): Promise<string> {
  const ok = (s: string) =>
    expect === "xml"
      ? s.trimStart().startsWith("<?xml")
      : s.trimStart().startsWith("{") || s.trimStart().startsWith("[");

  /* 主：curl-impersonate（Chrome 131 指纹）。经速率闸门串行 + 最小间隔 */
  try {
    const out = await throughGate(() =>
      runCurl(impersonatePath(), [
        "-sL",
        "--max-time",
        "15",
        ...IMPERSONATE_ARGS,
        "-H",
        `Accept: ${accept}`,
        "-H",
        "Referer: https://linux.do/",
        url,
      ]),
    );
    if (ok(out)) return out;
  } catch {
    /* 二进制缺失或执行失败 → 回退 */
  }

  /* 兜底：普通 curl（RSS 仍常能过；JSON 多半被 CF 拦） */
  const out = await throughGate(() =>
    runCurl("curl", [
      "-sL",
      "--compressed",
      "--max-time",
      "12",
      "-A",
      UA,
      "-H",
      `Accept: ${accept}`,
      url,
    ]),
  );
  if (ok(out)) return out;
  throw new Error(
    `非${expect === "xml" ? " XML" : " JSON"}响应（Cloudflare 质询/限流，请稍后重试）`,
  );
}

function curlFetchXml(url: string): Promise<string> {
  return fetchWithImpersonate(
    url,
    "xml",
    "application/rss+xml, application/xml, text/xml",
  );
}

function curlFetchJson(url: string): Promise<string> {
  return fetchWithImpersonate(url, "json", "application/json");
}

/* ——— 话题评论（Discourse topic.json 完整评论流）——— */

export interface LdComment {
  floor: number;
  author: string;
  avatar: string;
  content: string;
  publishedAt?: string;
  likes: number;
  /** 回复给第几楼（无则为主楼下的直接回复） */
  replyTo?: number;
}

export interface LdCommentPayload {
  topicId: number;
  title: string;
  postsCount: number;
  comments: LdComment[];
}

interface DiscoursePost {
  post_number?: number;
  name?: string;
  username?: string;
  avatar_template?: string;
  cooked?: string;
  created_at?: string;
  reply_to_post_number?: number | null;
  actions_summary?: Array<{ id?: number; count?: number }>;
}

interface DiscourseTopic {
  id?: number;
  title?: string;
  posts_count?: number;
  post_stream?: { posts?: DiscoursePost[] };
}

const commentCache = globalSingleton<
  Record<string, { payload: LdCommentPayload; expiresAt: number }>
>("__shishi_linuxdo_comments", () => ({}));

const COMMENT_TTL_MS = 3 * 60_000;

/** 拉取某话题的评论：Discourse `<topic>.json` 完整评论流，curl 绕过 Cloudflare */
export async function getLinuxdoComments(topicId: number): Promise<LdCommentPayload> {
  const key = String(topicId);
  const hit = commentCache[key];
  if (hit && hit.expiresAt > Date.now()) return hit.payload;

  // 必须带 slug 段：/t/topic/<id>.json 才能过 Cloudflare（裸 /t/<id>.json 会 403）
  // 后台 RSS 刷新周期会占用限流额度，评论请求可能撞上 429 → 间隔重试，让请求挤进空档
  const base = `https://linux.do/t/topic/${topicId}.json`;

  // 第 1 页带重试，必须成功；后续页 best-effort，失败即止（批量 posts.json 被 403 封）
  // impersonate 通常一次即过，重试仅防瞬时限流；退避要短，避免吃满路由预算
  let raw = "";
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(2_000);
    try {
      raw = await curlFetchJson(base);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr || !raw) throw lastErr ?? new Error("评论加载失败");
  const data = JSON.parse(raw) as DiscourseTopic;
  const posts: DiscoursePost[] = [...(data.post_stream?.posts ?? [])];

  /*
   * Discourse 每页约 20 楼。多抓几页拼出更完整的讨论，但有硬时限兜底：
   * 后台 RSS 刷新会占用 Cloudflare 限流额度，翻页可能撞质询变慢，
   * 因此设 24s 墙钟 deadline——到点立刻收工，第一页已到手，拿到多少返回多少，
   * 绝不拖垮路由（路由预算 40s）。批量 posts.json 被 CF 封，只能逐页翻。
   */
  const deadline = Date.now() + 24_000;
  const maxFloors = Math.min(data.posts_count ?? 20, 200);
  for (let page = 2; page <= 8 && posts.length < maxFloors; page++) {
    if (Date.now() > deadline) break;
    await sleep(900);
    try {
      const more = JSON.parse(
        await curlFetchJson(`${base}?page=${page}`),
      ) as DiscourseTopic;
      const morePosts = more.post_stream?.posts ?? [];
      if (morePosts.length === 0) break;
      posts.push(...morePosts);
    } catch {
      /* 单页失败（限流/质询）即止，已抓到的照常返回 */
      break;
    }
  }

  const seen = new Set<number>();
  const comments: LdComment[] = posts
    .filter((p) => {
      const n = p.post_number ?? 0;
      if (seen.has(n)) return false;
      seen.add(n);
      return true;
    })
    .map((p) => {
      const likes =
        p.actions_summary?.find((a) => a.id === 2)?.count ?? 0;
      const avatarTpl = p.avatar_template ?? "";
      const avatar = avatarTpl
        ? `https://linux.do${avatarTpl.replace("{size}", "48")}`
        : "";
      return {
        floor: p.post_number ?? 0,
        author: p.username ?? p.name ?? "匿名",
        avatar,
        content: cleanComment(p.cooked ?? ""),
        publishedAt: p.created_at,
        likes,
        replyTo: p.reply_to_post_number ?? undefined,
      };
    })
    .filter((c) => c.content);

  const payload: LdCommentPayload = {
    topicId,
    title: data.title ?? "",
    postsCount: data.posts_count ?? comments.length,
    comments,
  };
  commentCache[key] = { payload, expiresAt: Date.now() + COMMENT_TTL_MS };
  return payload;
}

/** Discourse cooked HTML → 纯文本；去掉引用块残留，保留可读性 */
function cleanComment(html: string): string {
  return stripHtml(
    html
      .replace(/<br\s*\/?>/g, "\n")
      .replace(/<\/p>/g, "\n")
      .replace(/<aside[\s\S]*?<\/aside>/g, " "),
  )
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, 1200);
}

/** 从话题链接解析出数字 id：https://linux.do/t/topic/2615372 或 /t/slug/123 */
export function parseTopicId(link: string): number | null {
  const m = /linux\.do\/t\/[^/]+\/(\d+)/.exec(link) || /linux\.do\/t\/(\d+)/.exec(link);
  return m ? Number(m[1]) : null;
}

/** 去掉 Discourse 描述里的样板文字，压成一行摘要 */
function cleanSummary(html: string): string {
  return stripHtml(html)
    .replace(/\d+\s*个帖子\s*-\s*\d+\s*位参与者/g, "")
    .replace(/阅读完整话题/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}

function parsePosts(html: string): number | undefined {
  const m = /(\d+)\s*个帖子\s*-\s*\d+\s*位参与者/.exec(html);
  return m ? Number(m[1]) : undefined;
}

async function fetchTopics(url: string): Promise<LdTopic[]> {
  const xml = await curlFetchXml(url);
  const parsed = await parser.parseString(xml);
  return (parsed.items ?? [])
    .map((it) => {
      const html = it.content ?? it.contentSnippet ?? "";
      return {
        title: stripHtml(it.title ?? ""),
        link: normalizeLink(it.link ?? ""),
        author: stripHtml((it.creator as string) ?? "").replace(/\(.*\)$/, "").trim(),
        category: stripHtml((it.categories?.[0] as string) ?? ""),
        summary: cleanSummary(html),
        publishedAt: it.isoDate || undefined,
        posts: parsePosts(html),
      };
    })
    .filter((t) => t.title && t.link);
}

function ensureState(): LdState {
  if (!store.state) {
    store.state = {
      acc: {},
      tops: { daily: [], weekly: [], monthly: [], yearly: [] },
      updatedAt: new Date(0).toISOString(),
    };
  }
  // 旧版磁盘缓存可能没有新增的榜单字段
  if (!store.state.tops.yearly) store.state.tops.yearly = [];
  return store.state;
}

/** 合并进累积池并裁剪到上限（按时间新→旧保留） */
function mergeLatest(topics: LdTopic[]): void {
  const st = ensureState();
  for (const t of topics) st.acc[t.link] = t;
  const entries = Object.values(st.acc).sort((a, b) =>
    (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""),
  );
  if (entries.length > ACC_MAX) {
    st.acc = {};
    for (const t of entries.slice(0, ACC_MAX)) st.acc[t.link] = t;
  }
  st.updatedAt = new Date().toISOString();
}

function loadDisk(): Promise<void> {
  if (!store.diskLoad) {
    store.diskLoad = (async () => {
      try {
        const fs = await import("node:fs/promises");
        const raw = await fs.readFile(DISK_PATH(), "utf8");
        const saved = JSON.parse(raw) as { savedAt: number; state: LdState };
        if (
          Date.now() - saved.savedAt < DISK_MAX_AGE_MS &&
          saved.state?.acc &&
          !store.state
        ) {
          store.state = saved.state;
        }
      } catch {
        /* 无缓存文件或损坏：忽略 */
      }
    })();
  }
  return store.diskLoad;
}

async function saveDisk(): Promise<void> {
  if (!store.state) return;
  try {
    const fs = await import("node:fs/promises");
    const path = DISK_PATH();
    await fs.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await fs.writeFile(
      path,
      JSON.stringify({ savedAt: Date.now(), state: store.state }),
      "utf8",
    );
  } catch {
    /* 写失败不影响主流程 */
  }
}

/**
 * 后台刷新一轮（6 个端点顺序 + 间隔）。
 * 返回的 promise 在【第一个端点完成】后 resolve，其余端点继续后台跑；
 * 每个端点成功后立即更新内存态，前台请求能看到数据逐步长出来。
 */
function refreshCycle(): Promise<void> {
  // 已有刷新在跑：共享同一个「首个端点完成」promise，
  // 冷启动的并发请求不会误以为已刷新完而拿到空数据
  if (store.refreshing) return store.firstDone ?? Promise.resolve();
  store.refreshing = true;
  store.lastCycleStartedAt = Date.now();

  let resolveFirst!: () => void;
  const firstDone = new Promise<void>((r) => {
    resolveFirst = r;
  });
  store.firstDone = firstDone;

  void (async () => {
    try {
      // 端点清单是配置化的：调 LATEST_PAGES / TOP_PERIODS 即可扩容
      const jobs: Array<() => Promise<void>> = [
        ...Array.from({ length: LATEST_PAGES }, (_, i) => async () => {
          const suffix = i === 0 ? "" : `?page=${i + 1}`;
          mergeLatest(
            await fetchTopics(`https://linux.do/latest.rss${suffix}`),
          );
        }),
        ...TOP_PERIODS.map((period) => async () => {
          ensureState().tops[period] = (
            await fetchTopics(`https://linux.do/top.rss?period=${period}`)
          ).slice(0, 30);
        }),
      ];

      const failed: Array<() => Promise<void>> = [];
      for (let i = 0; i < jobs.length; i += 1) {
        if (i > 0) await sleep(GAP_MS);
        try {
          await jobs[i]();
          ensureState().updatedAt = new Date().toISOString();
        } catch {
          // 单端点失败（429 等）：记下来，本轮末尾再试一次
          failed.push(jobs[i]);
        }
        if (i === 0) resolveFirst();
      }

      for (const job of failed) {
        await sleep(GAP_MS);
        try {
          await job();
          ensureState().updatedAt = new Date().toISOString();
        } catch {
          /* 重试也失败：等下一轮 */
        }
      }

      await saveDisk();
    } finally {
      // 任何异常都不能让 refreshing 永久卡住、等待者挂死
      store.refreshing = false;
      store.firstDone = null;
      resolveFirst();
    }
  })();

  return firstDone;
}

async function ensureData(): Promise<LdState> {
  await loadDisk();
  const stale =
    Date.now() - store.lastCycleStartedAt > CYCLE_TTL_MS && !store.refreshing;

  if (store.state && Object.keys(store.state.acc).length > 0) {
    if (stale) void refreshCycle();
    return store.state;
  }
  // 全空（首次启动且无磁盘缓存）：等第一个端点回来就返回
  await refreshCycle();
  return ensureState();
}

export async function getLinuxdo(): Promise<LdPayload> {
  const st = await ensureData();
  const latest = Object.values(st.acc)
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
    .slice(0, LATEST_LIMIT);
  return {
    updatedAt: st.updatedAt,
    latest,
    totalCollected: Object.keys(st.acc).length,
    tops: st.tops,
  };
}

/* ——— 给新闻聚合用的采集器（快讯流 / 热榜面板）——— */

function topicSummary(t: LdTopic): string {
  return [t.category && `[${t.category}]`, t.author && `${t.author}：`, t.summary]
    .filter(Boolean)
    .join(" ")
    .slice(0, 280);
}

export async function collectLinuxDoLatest(): Promise<RawCandidate[]> {
  const payload = await getLinuxdo();
  return payload.latest.slice(0, 40).map((t) => ({
    title: t.title,
    link: t.link,
    summary: topicSummary(t),
    rawPublishedAt: t.publishedAt,
  }));
}

export async function collectLinuxDoTop(): Promise<RawCandidate[]> {
  const payload = await getLinuxdo();
  return payload.tops.daily.map((t, index) => ({
    title: t.title,
    link: t.link,
    summary: topicSummary(t),
    rank: index + 1,
    heat: t.posts ? `${t.posts}帖` : "",
  }));
}
