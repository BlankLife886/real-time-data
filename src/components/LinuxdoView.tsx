"use client";

import { memo, useEffect, useMemo, useState, useTransition } from "react";
import type { LdPayload, LdTopic } from "@/lib/linuxdo";
import { formatShanghai, formatShanghaiDateTime } from "@/lib/time";

/** 上海时区「MM/DD HH:MM」：累积池跨天，日期必须可见 */
function dateTime(iso: string): string {
  return formatShanghai(iso, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
import { useDrawer } from "./drawer";

type LdTab = "latest" | "daily" | "weekly" | "monthly" | "yearly";

const TABS: { id: LdTab; label: string }[] = [
  { id: "latest", label: "最新话题" },
  { id: "daily", label: "今日热门" },
  { id: "weekly", label: "本周热门" },
  { id: "monthly", label: "本月热门" },
  { id: "yearly", label: "年度热门" },
];

const PAGE_SIZE = 100;

const LD_COLOR = "#ffb003";

export function LinuxdoView({ initial }: { initial: LdPayload }) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<LdTab>("latest");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [pending, startTransition] = useTransition();

  // 60s 轮询：数据层是后台累积的，前台刷新零成本
  useEffect(() => {
    const id = window.setInterval(async () => {
      try {
        const res = await fetch("/api/linuxdo");
        if (res.ok) {
          const body = (await res.json()) as LdPayload;
          startTransition(() => setData(body));
        }
      } catch {
        /* 下轮再试 */
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const source = useMemo(() => {
    if (tab === "latest") return data.latest;
    return data.tops[tab];
  }, [data, tab]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of source) {
      if (t.category) map.set(t.category, (map.get(t.category) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [source]);

  const [cat, setCat] = useState<string>("");

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return source.filter((t) => {
      if (cat && t.category !== cat) return false;
      if (
        kw &&
        !`${t.title} ${t.summary} ${t.author} ${t.category}`
          .toLowerCase()
          .includes(kw)
      )
        return false;
      return true;
    });
  }, [source, q, cat]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          linux.do 公开 RSS · 已累积 <b className="tabular">{data.totalCollected}</b>{" "}
          条话题（滚动上限 1000）· 热榜日/周/月/年 · 更新于{" "}
          {formatShanghaiDateTime(data.updatedAt)}
          {pending && " · 同步中…"}
        </p>
      </div>

      <div className="filter-bar">
        <div className="hot-tabs gh-tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={t.id === tab ? "on" : ""}
              style={
                t.id === tab
                  ? { color: "#0a0f1e", background: LD_COLOR, borderColor: LD_COLOR }
                  : { borderColor: `${LD_COLOR}55` }
              }
              onClick={() => {
                setTab(t.id);
                setCat("");
                setLimit(PAGE_SIZE);
              }}
            >
              {t.label}{" "}
              <b className="tabular">
                {t.id === "latest" ? data.latest.length : data.tops[t.id].length}
              </b>
            </button>
          ))}
        </div>
        <div className="gh-search">
          <input
            value={q}
            placeholder="搜索标题 / 摘要 / 作者 / 板块…"
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(PAGE_SIZE);
            }}
          />
          {q && (
            <button type="button" onClick={() => setQ("")}>
              清除
            </button>
          )}
        </div>
      </div>

      {categories.length > 1 && (
        <div className="ld-cats">
          <button
            type="button"
            className={cat === "" ? "on" : ""}
            onClick={() => setCat("")}
          >
            全部板块
          </button>
          {categories.map(([name, count]) => (
            <button
              key={name}
              type="button"
              className={cat === name ? "on" : ""}
              onClick={() => setCat(cat === name ? "" : name)}
            >
              {name} <b className="tabular">{count}</b>
            </button>
          ))}
        </div>
      )}

      <section className="panel page-panel">
        <div className="panel-body">
          {shown.length === 0 ? (
            <p className="empty">
              {source.length === 0
                ? "数据抓取中（linux.do 限流较严，首轮约需半分钟）…"
                : "没有匹配的话题"}
            </p>
          ) : (
            <>
              <ol className="ld-list">
                {shown.slice(0, limit).map((topic, idx) => (
                  <LdRow
                    key={topic.link}
                    topic={topic}
                    rank={tab === "latest" ? undefined : idx + 1}
                  />
                ))}
              </ol>
              {shown.length > limit && (
                <div className="load-more">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setLimit((l) => l + PAGE_SIZE)}
                  >
                    加载更多（还有 {shown.length - limit} 条）
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </>
  );
}

/** memo：搜索输入时 200 行不整体重渲染 */
const LdRow = memo(function LdRow({
  topic,
  rank,
}: {
  topic: LdTopic;
  rank?: number;
}) {
  const { open } = useDrawer();
  return (
    <li>
      <a
        href={topic.link}
        className="ld-row"
        title={topic.summary || topic.title}
        onClick={(e) => {
          e.preventDefault();
          open({
            type: "news",
            title: topic.title,
            link: topic.link,
            summary: topic.summary,
            source: `L站 · ${topic.author || "匿名"}`,
            platform: "L站",
            publishedAt: topic.publishedAt,
          });
        }}
      >
        <span className={`ld-rank tabular ${rank !== undefined && rank <= 3 ? "top" : ""}`}>
          {rank !== undefined
            ? rank
            : topic.publishedAt
              ? dateTime(topic.publishedAt)
              : "--/-- --:--"}
        </span>
        <span className="ld-main">
          <span className="ld-title">{topic.title}</span>
          {topic.summary && <span className="ld-desc dim">{topic.summary}</span>}
        </span>
        {topic.category && <span className="ld-cat">{topic.category}</span>}
        <span className="ld-author dim">{topic.author}</span>
        {topic.posts !== undefined && (
          <span className="ld-posts tabular" title="回帖数">
            💬 {topic.posts}
          </span>
        )}
      </a>
    </li>
  );
});
