import { globalSingleton, politeFetch, withTimeout } from "./shared";

/**
 * YouTube 数据：官方频道 RSS（无需密钥，完全公开）。
 * feed 自带 media:statistics views 播放量与 media:thumbnail 封面。
 * 频道榜单每 10 分钟刷新一次缓存。
 */

export interface YtChannel {
  id: string;
  name: string;
  group: "新闻" | "科技" | "AI" | "科普" | "娱乐";
}

export const YT_CHANNELS: YtChannel[] = [
  { id: "UC16niRr50-MSBwiO3YDb3RA", name: "BBC News", group: "新闻" },
  { id: "UCupvZG-5ko_eiXAupbDfxWw", name: "CNN", group: "新闻" },
  { id: "UCIALMKvObZNtJ6AmdCLP7Lg", name: "Bloomberg TV", group: "新闻" },
  { id: "UCXZCJLdBC09xxGZ6gcdrc6A", name: "OpenAI", group: "AI" },
  { id: "UCP7jMXSY2xbc3KCAE0MHQ-A", name: "Google DeepMind", group: "AI" },
  { id: "UCbfYPyITQ-7l4upoX8nvctg", name: "Two Minute Papers", group: "AI" },
  { id: "UCsBjURrPoezykLs9EqgamOA", name: "Fireship", group: "科技" },
  { id: "UCBJycsmduvYEL83R_U4JriQ", name: "MKBHD", group: "科技" },
  { id: "UCHnyfMqiRRG1u-2MsSQLbXA", name: "Veritasium", group: "科普" },
  { id: "UCsXVk37bltHxD1rDPwtNM8Q", name: "Kurzgesagt", group: "科普" },
  { id: "UCLA_DiR1FfKNvjuUpBHmylQ", name: "NASA", group: "科普" },
  { id: "UCAuUUnT6oDeKwE6v1NGQxug", name: "TED", group: "科普" },
  { id: "UCX6OQ3DkcsbYNE6H8uQQuVA", name: "MrBeast", group: "娱乐" },
  { id: "UCoC47do520os_4DBMEFGg4A", name: "李子柒", group: "娱乐" },
];

export interface YtVideo {
  id: string;
  title: string;
  url: string;
  thumbnail: string;
  channelId: string;
  channel: string;
  group: YtChannel["group"];
  publishedAt: string;
  /** 官方 RSS 提供的累计播放量 */
  views: number;
}

export interface YtChannelMeta {
  id: string;
  name: string;
  group: YtChannel["group"];
  ok: boolean;
  count: number;
  error?: string;
}

export interface YtPayload {
  updatedAt: string;
  channels: YtChannelMeta[];
  videos: YtVideo[];
}

const ENTRY_RE = /<entry>([\s\S]*?)<\/entry>/g;

function pick(block: string, re: RegExp): string {
  const m = re.exec(block);
  return m ? m[1] : "";
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

async function fetchChannel(
  ch: YtChannel,
): Promise<{ videos: YtVideo[]; meta: YtChannelMeta }> {
  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`;
  try {
    const res = await politeFetch(url, {
      headers: { Accept: "application/atom+xml, application/xml, */*" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();

    const videos: YtVideo[] = [];
    for (const m of xml.matchAll(ENTRY_RE)) {
      const block = m[1];
      const videoId = pick(block, /<yt:videoId>([^<]+)<\/yt:videoId>/);
      const title = decodeXml(pick(block, /<title>([^<]*)<\/title>/));
      const published = pick(block, /<published>([^<]+)<\/published>/);
      const thumbnail = pick(block, /<media:thumbnail url="([^"]+)"/);
      const views = Number(pick(block, /<media:statistics views="(\d+)"/)) || 0;
      if (!videoId || !title || !published) continue;
      videos.push({
        id: videoId,
        title,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        thumbnail: thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        channelId: ch.id,
        channel: ch.name,
        group: ch.group,
        publishedAt: new Date(published).toISOString(),
        views,
      });
    }

    return {
      videos,
      meta: { ...ch, ok: true, count: videos.length },
    };
  } catch (error) {
    return {
      videos: [],
      meta: {
        ...ch,
        ok: false,
        count: 0,
        error: error instanceof Error ? error.message : "未知错误",
      },
    };
  }
}

const CACHE_TTL_MS = 10 * 60_000;
type YtStore = {
  cache: { payload: YtPayload; expiresAt: number } | null;
  inflight: Promise<YtPayload> | null;
};
// 进程级单例：各路由 bundle 共享缓存，避免重复请求
const store = globalSingleton<YtStore>("__shishi_yt", () => ({
  cache: null,
  inflight: null,
}));

/** 过期缓存的最长可用时限（stale-while-revalidate） */
const STALE_MAX_MS = 60 * 60_000;

export async function getYoutube(): Promise<YtPayload> {
  const cached = store.cache;
  if (cached) {
    if (cached.expiresAt > Date.now()) return cached.payload;
    if (cached.expiresAt > Date.now() - STALE_MAX_MS) {
      // 立即返回旧数据，后台刷新，页面请求不再同步等待 30+ 个频道 RSS
      void refreshYoutube().catch(() => {});
      return cached.payload;
    }
  }
  return refreshYoutube();
}

function refreshYoutube(): Promise<YtPayload> {
  if (store.inflight) return store.inflight;

  // 硬超时：防止个别挂死的 fetch 永久污染共享 inflight
  store.inflight = withTimeout(
    Promise.all(YT_CHANNELS.map(fetchChannel)),
    20_000,
    "YouTube RSS 响应超时",
  )
    .then((results) => {
      const videos = results
        .flatMap((r) => r.videos)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      const payload: YtPayload = {
        updatedAt: new Date().toISOString(),
        channels: results.map((r) => r.meta),
        videos,
      };
      store.cache = { payload, expiresAt: Date.now() + CACHE_TTL_MS };
      return payload;
    })
    .finally(() => {
      store.inflight = null;
    });

  return store.inflight;
}
