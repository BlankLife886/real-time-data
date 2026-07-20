"use client";

import { useEffect, useState } from "react";
import type { TgChannel, TgPayload } from "@/lib/social";
import { loadSettings, saveSettings } from "@/lib/settings";
import { formatShanghai, formatShanghaiDateTime } from "@/lib/time";
import { useDrawer } from "./drawer";
import { Panel } from "./ui";

const TG_COLOR = "#2aabee";

export function TelegramView({ tg: tg0 }: { tg: TgPayload | null }) {
  const { open } = useDrawer();
  const [tg, setTg] = useState(tg0);
  const [custom, setCustom] = useState<TgChannel[]>([]);
  const [customHandles, setCustomHandles] = useState<string[]>([]);
  const [input, setInput] = useState("");

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/social?include=tg", { cache: "no-store" });
        const json = (await res.json()) as { tg?: TgPayload | null };
        if (json.tg) setTg(json.tg);
      } catch {
        /* 保留旧数据 */
      }
    };
    const id = window.setInterval(load, 5 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  // 自定义频道：从设置读，逐个拉取
  useEffect(() => {
    setCustomHandles(loadSettings().tgChannels);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const results = await Promise.all(
        customHandles.map(async (h) => {
          try {
            const res = await fetch(
              `/api/social?include=tgc&handle=${encodeURIComponent(h)}`,
              { cache: "no-store" },
            );
            const json = (await res.json()) as { tgc?: TgChannel | null };
            return json.tgc ?? null;
          } catch {
            return null;
          }
        }),
      );
      if (!cancelled) setCustom(results.filter((c): c is TgChannel => c !== null));
    };
    if (customHandles.length > 0) load();
    else setCustom([]);
    const id = window.setInterval(() => {
      if (customHandles.length > 0) load();
    }, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [customHandles]);

  const addChannel = () => {
    const h = input.trim().replace(/^@/, "").replace(/^https?:\/\/t\.me\/(s\/)?/, "");
    if (!/^[A-Za-z0-9_]{3,32}$/.test(h)) return;
    if (customHandles.includes(h)) return;
    const next = [...customHandles, h];
    setCustomHandles(next);
    saveSettings({ tgChannels: next });
    setInput("");
  };

  const removeChannel = (h: string) => {
    const next = customHandles.filter((x) => x !== h);
    setCustomHandles(next);
    saveSettings({ tgChannels: next });
  };

  const channels = [...(tg?.channels ?? []).filter((c) => c.ok), ...custom.filter((c) => c.ok)];
  const failed = custom.filter((c) => !c.ok);
  const total = channels.reduce((n, c) => n + c.messages.length, 0);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          Telegram 公开频道 · {channels.length} 个频道 · 共 {total} 条
          {tg && ` · 更新于 ${formatShanghaiDateTime(tg.updatedAt)}`}
        </p>
        <div className="filter-bar">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addChannel();
            }}
            placeholder="添加公开频道：@handle 或 t.me/xxx（需开启网页预览）"
            spellCheck={false}
          />
          <button type="button" onClick={addChannel}>
            添加频道
          </button>
        </div>
      </div>

      {failed.length > 0 && (
        <p className="page-desc dim">
          以下频道拉取失败（可能未开启网页预览）：
          {failed.map((c) => (
            <button
              key={c.handle}
              type="button"
              className="panel-link"
              style={{ marginLeft: "0.5rem" }}
              onClick={() => removeChannel(c.handle)}
            >
              @{c.handle} ✕
            </button>
          ))}
        </p>
      )}

      <div className="screen-grid">
        {channels.map((ch) => (
          <Panel
            key={ch.handle}
            title={`TG · ${ch.name}`}
            subtitle={`@${ch.handle} · ${ch.messages.length} 条`}
            className="col-6 xtall"
            right={
              customHandles.includes(ch.handle) ? (
                <button
                  type="button"
                  className="panel-link"
                  onClick={() => removeChannel(ch.handle)}
                >
                  移除
                </button>
              ) : (
                <span className="board-dot" style={{ background: TG_COLOR }} aria-hidden />
              )
            }
          >
            <ul className="mini-list">
              {ch.messages.map((m) => (
                <li key={m.url}>
                  <a
                    href={m.url}
                    className="mini-row"
                    title={m.text}
                    onClick={(e) => {
                      e.preventDefault();
                      open({
                        type: "news",
                        title: m.text.slice(0, 60),
                        link: m.url,
                        summary: m.text,
                        source: `Telegram · ${ch.name}`,
                        publishedAt: m.time || undefined,
                      });
                    }}
                  >
                    {m.time && (
                      <span className="mini-time tabular">
                        {formatShanghai(m.time, {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                          hourCycle: "h23",
                        })}
                      </span>
                    )}
                    <span className="mini-title">{m.text}</span>
                    {m.views && <span className="mini-badge tabular">👁 {m.views}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
        {channels.length === 0 && (
          <div className="col-12">
            <p className="empty">频道数据获取中…</p>
          </div>
        )}
      </div>

      <p className="page-foot dim">
        数据来自 Telegram 官方公开网页预览（t.me/s），仅对开启预览的公开频道有效；
        每频道抓取约 40 条，可在上方添加你关注的频道。
      </p>
    </>
  );
}
