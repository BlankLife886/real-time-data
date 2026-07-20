"use client";

import { useMemo } from "react";
import type { NewsItem, NewsPayload, Platform } from "@/lib/types";
import type { BskyPayload } from "@/lib/bluesky";
import type { AppsPayload, QuakePayload, SteamPayload } from "@/lib/extras";
import { sortPlatforms } from "@/lib/platform";
import { formatShanghaiDateTime } from "@/lib/time";
import { useDrawer } from "./drawer";
import { formatCount, Panel, platformColor } from "./ui";

export function HotView({
  initial,
  bsky,
  steam,
  quakes,
  apps,
}: {
  initial: NewsPayload;
  bsky: BskyPayload;
  steam: SteamPayload | null;
  quakes: QuakePayload | null;
  apps: AppsPayload | null;
}) {
  const { open } = useDrawer();
  const boards = useMemo(() => {
    const hot = initial.items.filter((i) => i.kind === "hot");
    const byPlatform = new Map<Platform, NewsItem[]>();
    for (const item of hot) {
      const list = byPlatform.get(item.platform) ?? [];
      list.push(item);
      byPlatform.set(item.platform, list);
    }
    return sortPlatforms([...byPlatform.keys()]).map((p) => ({
      platform: p,
      items: (byPlatform.get(p) ?? [])
        .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))
        .slice(0, 15),
    }));
  }, [initial.items]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          各平台热榜快照 + Bluesky 全站热帖 · 更新于{" "}
          {formatShanghaiDateTime(initial.updatedAt)}
        </p>
      </div>

      <div className="screen-grid">
        {boards.map(({ platform, items }) => (
          <Panel
            key={platform}
            title={platform}
            subtitle={`TOP ${items.length}`}
            className="col-4 tall board-panel"
            right={
              <span
                className="board-dot"
                style={{ background: platformColor(platform) }}
                aria-hidden
              />
            }
          >
            <ol className="hot-list">
              {items.map((item) => (
                <li key={item.id}>
                  <a
                    href={item.link}
                    title={item.title}
                    onClick={(e) => {
                      e.preventDefault();
                      open({
                        type: "news",
                        title: item.title,
                        link: item.link,
                        summary: item.summary,
                        source: item.source,
                        platform: item.platform,
                        publishedAt: item.publishedAt,
                      });
                    }}
                  >
                    <span
                      className={`hot-rank tabular ${(item.rank ?? 99) <= 3 ? "top" : ""}`}
                      style={
                        (item.rank ?? 99) <= 3
                          ? {
                              color: platformColor(platform),
                              textShadow: `0 0 12px ${platformColor(platform)}aa`,
                            }
                          : undefined
                      }
                    >
                      {item.rank ?? "·"}
                    </span>
                    <span className="hot-title">{item.title}</span>
                    {item.heat && (
                      <span className="hot-heat tabular">{item.heat}</span>
                    )}
                  </a>
                </li>
              ))}
            </ol>
          </Panel>
        ))}

        {steam && steam.topSellers.length > 0 && (
          <Panel
            title="Steam 热销"
            subtitle="TOP SELLERS · 官方商店公开接口"
            className="col-4 tall board-panel"
            right={
              <span className="board-dot" style={{ background: "#66c0f4" }} aria-hidden />
            }
          >
            <ol className="hot-list">
              {steam.topSellers.map((g, i) => (
                <li key={g.id}>
                  <a href={g.url} target="_blank" rel="noreferrer" title={g.name}>
                    <span
                      className={`hot-rank tabular ${i < 3 ? "top" : ""}`}
                      style={
                        i < 3
                          ? { color: "#66c0f4", textShadow: "0 0 12px #66c0f4aa" }
                          : undefined
                      }
                    >
                      {i + 1}
                    </span>
                    <span className="hot-title">{g.name}</span>
                    <span className="hot-heat tabular">
                      {g.discountPct > 0 && (
                        <em className="steam-off">-{g.discountPct}%</em>
                      )}
                      {g.finalPrice > 0 ? ` ¥${g.finalPrice.toFixed(0)}` : ""}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </Panel>
        )}

        {apps && apps.topFree.length > 0 && (
          <Panel
            title="App Store 免费榜"
            subtitle="中国区 · Apple 官方接口"
            className="col-4 tall board-panel"
            right={
              <span className="board-dot" style={{ background: "#0d84ff" }} aria-hidden />
            }
          >
            <ol className="hot-list">
              {apps.topFree.slice(0, 15).map((a) => (
                <li key={a.rank}>
                  <a href={a.url} target="_blank" rel="noreferrer" title={a.name}>
                    <span
                      className={`hot-rank tabular ${a.rank <= 3 ? "top" : ""}`}
                      style={
                        a.rank <= 3
                          ? { color: "#0d84ff", textShadow: "0 0 12px #0d84ffaa" }
                          : undefined
                      }
                    >
                      {a.rank}
                    </span>
                    <span className="hot-title">{a.name}</span>
                    <span className="hot-heat">{a.artist.slice(0, 14)}</span>
                  </a>
                </li>
              ))}
            </ol>
          </Panel>
        )}

        {quakes && quakes.quakes.length > 0 && (
          <Panel
            title="全球地震速报"
            subtitle="USGS · M4.5+ 过去 24 小时"
            className="col-4 tall board-panel"
            right={
              <span className="board-dot" style={{ background: "#ff5c6c" }} aria-hidden />
            }
          >
            <ol className="hot-list">
              {quakes.quakes.slice(0, 15).map((q) => (
                <li key={q.id}>
                  <a href={q.url} target="_blank" rel="noreferrer" title={q.place}>
                    <span
                      className={`hot-rank tabular ${q.mag >= 6 ? "top" : ""}`}
                      style={
                        q.mag >= 6
                          ? { color: "#ff5c6c", textShadow: "0 0 12px #ff5c6caa" }
                          : undefined
                      }
                    >
                      {q.mag.toFixed(1)}
                    </span>
                    <span className="hot-title">
                      {q.tsunami ? "🌊 " : ""}
                      {q.place}
                    </span>
                    <span className="hot-heat tabular">
                      {formatShanghaiDateTime(q.time).slice(-8, -3)}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </Panel>
        )}

        <Panel
          title="Bluesky 全站热帖"
          subtitle="WHAT'S HOT · 官方公开 API"
          className="col-12 xtall"
          right={
            <span className="panel-count tabular">{bsky.posts.length}</span>
          }
        >
          {!bsky.ok ? (
            <p className="empty">Bluesky 获取失败：{bsky.error}</p>
          ) : (
            <div className="bsky-list">
              {bsky.posts.map((post) => (
                <a
                  key={post.uri}
                  href={post.url}
                  className="bsky-item"
                  onClick={(e) => {
                    e.preventDefault();
                    open({
                      type: "news",
                      title: `@${post.handle} 的帖子`,
                      link: post.url,
                      summary: post.text,
                      source: `Bluesky · ${post.displayName}`,
                      platform: "其他",
                      publishedAt: post.indexedAt,
                    });
                  }}
                >
                  <span className="bsky-author">
                    <b>{post.displayName}</b>
                    <em className="dim">@{post.handle}</em>
                  </span>
                  <span className="bsky-text">{post.text}</span>
                  <span className="bsky-stats tabular">
                    <i>♥ {formatCount(post.likes)}</i>
                    <i>⇄ {formatCount(post.reposts)}</i>
                    <i>💬 {formatCount(post.replies)}</i>
                    <em className="dim">
                      {formatShanghaiDateTime(post.indexedAt).slice(0, -3)}
                    </em>
                  </span>
                </a>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
