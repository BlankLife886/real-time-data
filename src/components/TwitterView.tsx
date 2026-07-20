"use client";

import { useEffect, useMemo, useState } from "react";
import type { TwPayload } from "@/lib/social";
import { formatShanghaiDateTime } from "@/lib/time";
import { Panel } from "./ui";

const X_COLOR = "#e7e9ea";

export function TwitterView({ tw: tw0 }: { tw: TwPayload | null }) {
  const [tw, setTw] = useState(tw0);
  const [q, setQ] = useState("");

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/social?include=tw", { cache: "no-store" });
        const json = (await res.json()) as { tw?: TwPayload | null };
        if (json.tw) setTw(json.tw);
      } catch {
        /* 保留旧数据 */
      }
    };
    const id = window.setInterval(load, 5 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const regions = useMemo(() => {
    const all = tw?.regions ?? [];
    const kw = q.trim().toLowerCase();
    if (!kw) return all;
    return all
      .map((r) => ({
        region: r.region,
        trends: r.trends.filter((t) => t.name.toLowerCase().includes(kw)),
      }))
      .filter((r) => r.trends.length > 0);
  }, [tw, q]);

  const total = useMemo(
    () => (tw?.regions ?? []).reduce((n, r) => n + r.trends.length, 0),
    [tw],
  );

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          X (Twitter) 全球 {tw?.regions.length ?? 0} 个地区趋势 · 共 {total} 条
          {tw && ` · 更新于 ${formatShanghaiDateTime(tw.updatedAt)}`}
        </p>
        <div className="filter-bar">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索趋势关键词…"
            spellCheck={false}
          />
        </div>
      </div>

      <div className="screen-grid">
        {regions.map((region) => (
          <Panel
            key={region.region}
            title={`趋势 · ${region.region}`}
            subtitle="X TRENDS · trends24"
            className="col-3 tall board-panel"
            right={<span className="board-dot" style={{ background: X_COLOR }} aria-hidden />}
          >
            <ol className="hot-list">
              {region.trends.map((t) => (
                <li key={`${region.region}-${t.rank}`}>
                  <a href={t.url} target="_blank" rel="noreferrer" title={t.name}>
                    <span
                      className={`hot-rank tabular ${t.rank <= 3 ? "top" : ""}`}
                      style={
                        t.rank <= 3
                          ? { color: X_COLOR, textShadow: "0 0 12px #ffffff88" }
                          : undefined
                      }
                    >
                      {t.rank}
                    </span>
                    <span className="hot-title">{t.name}</span>
                    {t.tweets && <span className="hot-heat tabular">{t.tweets}</span>}
                  </a>
                </li>
              ))}
            </ol>
          </Panel>
        ))}
        {regions.length === 0 && (
          <Panel title="推特趋势" subtitle="X TRENDS" className="col-12">
            <p className="empty">{q ? "没有匹配的趋势" : "趋势数据获取中…"}</p>
          </Panel>
        )}
      </div>

      <p className="page-foot dim">
        趋势数据来自 trends24 公开镜像（Twitter 官方 API 需付费）；每 10 分钟刷新，点击跳转 X 搜索。
      </p>
    </>
  );
}
