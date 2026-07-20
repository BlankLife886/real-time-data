import { globalSingleton, politeFetch, withTimeout } from "./shared";

/**
 * Bluesky 热门帖子：官方完全公开的 AppView API（public.api.bsky.app，无需认证）。
 * 数据来自官方 "What's Hot" 算法流。缓存 5 分钟。
 */

const FEED_URI =
  "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot";
const API = `https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=${encodeURIComponent(
  FEED_URI,
)}&limit=50`;

export interface BskyPost {
  uri: string;
  url: string;
  handle: string;
  displayName: string;
  avatar: string;
  text: string;
  likes: number;
  reposts: number;
  replies: number;
  indexedAt: string;
}

export interface BskyPayload {
  updatedAt: string;
  ok: boolean;
  error?: string;
  posts: BskyPost[];
}

interface BskyApiPost {
  post: {
    uri: string;
    author: {
      handle: string;
      displayName?: string;
      avatar?: string;
    };
    record: { text?: string };
    likeCount?: number;
    repostCount?: number;
    replyCount?: number;
    indexedAt: string;
  };
}

/** at://did/app.bsky.feed.post/rkey → https://bsky.app/profile/did/post/rkey */
function postUrl(uri: string, handle: string): string {
  const rkey = uri.split("/").pop() ?? "";
  return `https://bsky.app/profile/${handle}/post/${rkey}`;
}

const CACHE_TTL_MS = 5 * 60_000;
type BskyStore = {
  cache: { payload: BskyPayload; expiresAt: number } | null;
  inflight: Promise<BskyPayload> | null;
};
// 进程级单例：各路由 bundle 共享缓存，避免重复请求
const store = globalSingleton<BskyStore>("__shishi_bsky", () => ({
  cache: null,
  inflight: null,
}));

/** 过期缓存的最长可用时限（stale-while-revalidate） */
const STALE_MAX_MS = 30 * 60_000;

export async function getBluesky(): Promise<BskyPayload> {
  const cached = store.cache;
  if (cached) {
    if (cached.expiresAt > Date.now()) return cached.payload;
    if (cached.expiresAt > Date.now() - STALE_MAX_MS) {
      // 立即返回旧数据，后台刷新，页面请求不再同步等待外部 API
      void refreshBluesky().catch(() => {});
      return cached.payload;
    }
  }
  return refreshBluesky();
}

function refreshBluesky(): Promise<BskyPayload> {
  if (store.inflight) return store.inflight;

  // 硬超时：防止个别挂死的 fetch 永久污染共享 inflight
  store.inflight = withTimeout(
    (async (): Promise<BskyPayload> => {
    try {
      const res = await politeFetch(API, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { feed: BskyApiPost[] };

      const posts: BskyPost[] = (body.feed ?? [])
        .map(({ post }) => ({
          uri: post.uri,
          url: postUrl(post.uri, post.author.handle),
          handle: post.author.handle,
          displayName: post.author.displayName || post.author.handle,
          avatar: post.author.avatar ?? "",
          text: (post.record.text ?? "").slice(0, 300),
          likes: post.likeCount ?? 0,
          reposts: post.repostCount ?? 0,
          replies: post.replyCount ?? 0,
          indexedAt: post.indexedAt,
        }))
        .filter((p) => p.text.trim());

      return { updatedAt: new Date().toISOString(), ok: true, posts };
    } catch (error) {
      return {
        updatedAt: new Date().toISOString(),
        ok: false,
        error: error instanceof Error ? error.message : "未知错误",
        posts: [],
      };
    }
    })(),
    15_000,
    "Bluesky API 响应超时",
  )
    .catch(
      (error): BskyPayload => ({
        updatedAt: new Date().toISOString(),
        ok: false,
        error: error instanceof Error ? error.message : "未知错误",
        posts: [],
      }),
    )
    .then((payload) => {
      if (payload.ok)
        store.cache = { payload, expiresAt: Date.now() + CACHE_TTL_MS };
      return payload;
    })
    .finally(() => {
      store.inflight = null;
    });

  return store.inflight;
}
