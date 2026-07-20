"use client";

import { useEffect, useState } from "react";
import type { BoardPayload } from "@/lib/social";
import { formatShanghaiDateTime } from "@/lib/time";
import { BoardPanel } from "./BoardPanel";
import { platformColor } from "./ui";

export function WeiboView({ data: data0 }: { data: BoardPayload | null }) {
  const [data, setData] = useState(data0);
  const color = platformColor("微博");

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/social?include=weibo", { cache: "no-store" });
        const json = (await res.json()) as { weibo?: BoardPayload | null };
        if (json.weibo) setData(json.weibo);
      } catch {
        /* 保留旧数据 */
      }
    };
    const id = window.setInterval(load, 5 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const total = (data?.boards ?? []).reduce((n, b) => n + b.items.length, 0);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          微博热搜榜 + 文娱榜 · 共 {total} 条
          {data && ` · 更新于 ${formatShanghaiDateTime(data.updatedAt)}`}
        </p>
      </div>

      <div className="screen-grid">
        {(data?.boards ?? []).map((b) => (
          <BoardPanel
            key={b.name}
            title={`微博 · ${b.name}`}
            subtitle={`TOP ${b.items.length} · 5 分钟刷新`}
            source={`微博${b.name}`}
            color={color}
            items={b.items}
            className="col-6 xtall board-panel"
          />
        ))}
      </div>

      <p className="page-foot dim">
        数据来自今日热榜开放聚合（rebang.today），点击进入站内详情，可跳转微博搜索原文。
      </p>
    </>
  );
}
