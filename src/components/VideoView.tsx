"use client";

import { memo, useMemo, useState } from "react";
import type { YtPayload, YtVideo } from "@/lib/youtube";
import { formatShanghaiDateTime } from "@/lib/time";
import { useDrawer } from "./drawer";
import { formatCount } from "./ui";

const GROUPS = ["全部", "新闻", "科技", "AI", "科普", "娱乐"] as const;
type Group = (typeof GROUPS)[number];

type SortMode = "time" | "views";

export function VideoView({ initial }: { initial: YtPayload }) {
  const [group, setGroup] = useState<Group>("全部");
  const [sort, setSort] = useState<SortMode>("time");
  const [q, setQ] = useState("");

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    let vs = initial.videos.filter((v) => {
      if (group !== "全部" && v.group !== group) return false;
      if (kw && !`${v.title} ${v.channel}`.toLowerCase().includes(kw))
        return false;
      return true;
    });
    if (sort === "views") vs = [...vs].sort((a, b) => b.views - a.views);
    return vs;
  }, [initial.videos, group, sort, q]);

  const okChannels = initial.channels.filter((c) => c.ok).length;

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          YouTube 官方频道 RSS · {okChannels}/{initial.channels.length} 个频道在线
          · 共 {initial.videos.length} 条视频 · 更新于{" "}
          {formatShanghaiDateTime(initial.updatedAt)}
        </p>
      </div>

      <div className="filter-bar">
        <div className="hot-tabs gh-tabs">
          {GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              className={g === group ? "on" : ""}
              style={
                g === group
                  ? { color: "#fff", background: "#ff0000", borderColor: "#ff0000" }
                  : { borderColor: "#ff000055" }
              }
              onClick={() => setGroup(g)}
            >
              {g}
            </button>
          ))}
          <span className="gh-sep" aria-hidden />
          {(
            [
              ["time", "最新发布"],
              ["views", "播放量"],
            ] as const
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              className={s === sort ? "on" : ""}
              style={
                s === sort
                  ? { color: "#fff", background: "#2fbfae", borderColor: "#2fbfae" }
                  : { borderColor: "#2fbfae55" }
              }
              onClick={() => setSort(s)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="gh-search">
          <input
            value={q}
            placeholder="搜索视频 / 频道…"
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <button type="button" onClick={() => setQ("")}>
              清除
            </button>
          )}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="empty">没有匹配的视频</p>
      ) : (
        <div className="video-grid">
          {shown.map((v) => (
            <VideoCard key={v.id} video={v} />
          ))}
        </div>
      )}
    </>
  );
}

/** memo：搜索输入时 200+ 卡片不整体重渲染 */
const VideoCard = memo(function VideoCard({ video }: { video: YtVideo }) {
  const { open } = useDrawer();
  return (
    <a
      href={video.url}
      className="video-card"
      onClick={(e) => {
        e.preventDefault();
        open({
          type: "video",
          id: video.id,
          title: video.title,
          channel: video.channel,
          url: video.url,
        });
      }}
    >
      <span className="video-thumb">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={video.thumbnail} alt="" loading="lazy" />
        {video.views > 0 && (
          <b className="video-views tabular">▶ {formatCount(video.views)}</b>
        )}
      </span>
      <span className="video-title">{video.title}</span>
      <span className="video-meta">
        <b>{video.channel}</b>
        <em className="dim tabular">
          {formatShanghaiDateTime(video.publishedAt).slice(0, -3)}
        </em>
      </span>
    </a>
  );
});
