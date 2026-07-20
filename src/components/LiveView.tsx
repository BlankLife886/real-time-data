"use client";

import { useMemo, useState } from "react";
import type { NewsPayload, Platform } from "@/lib/types";
import { sortPlatforms } from "@/lib/platform";
import { formatShanghaiDateTime } from "@/lib/time";
import { LiveControls, platformColor, useNews } from "./ui";
import { FlowRow } from "./OverviewView";

const PAGE_SIZE = 150;

export function LiveView({ initial }: { initial: NewsPayload }) {
  const { data, auto, setAuto, pending, lastError, refresh } = useNews(initial);
  const [platform, setPlatform] = useState<Platform | "全部">("全部");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);

  const articles = useMemo(
    () => data.items.filter((i) => i.kind === "article"),
    [data.items],
  );

  const platforms = useMemo(() => {
    const set = new Set<Platform>();
    for (const a of articles) set.add(a.platform);
    return sortPlatforms([...set]);
  }, [articles]);

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return articles.filter((a) => {
      if (platform !== "全部" && a.platform !== platform) return false;
      if (kw && !`${a.title} ${a.summary} ${a.source}`.toLowerCase().includes(kw))
        return false;
      return true;
    });
  }, [articles, platform, q]);

  // 分批渲染：一次性挂载 500+ 行是卡顿主因
  const visible = useMemo(() => shown.slice(0, limit), [shown, limit]);

  // 按上海时区小时分组，插入时间分隔线
  const grouped = useMemo(() => {
    const out: { hourKey: string; label: string; items: typeof visible }[] = [];
    for (const item of visible) {
      const last = out[out.length - 1];
      if (last && last.hourKey === item.hourKey) {
        last.items.push(item);
      } else {
        out.push({
          hourKey: item.hourKey,
          label: `${item.hourKey.slice(5, 10).replace("-", "/")} ${item.hourKey.slice(11)}:00`,
          items: [item],
        });
      }
    }
    return out;
  }, [visible]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          最近 {data.lookbackHours} 小时已校验新闻 · 共 {articles.length} 条 · 更新于{" "}
          {formatShanghaiDateTime(data.updatedAt)}
        </p>
        <LiveControls
          pending={pending}
          auto={auto}
          setAuto={setAuto}
          onRefresh={() => refresh(true)}
        />
      </div>

      {lastError && <p className="banner-error">{lastError}</p>}

      <div className="filter-bar">
        <div className="hot-tabs gh-tabs">
          <button
            type="button"
            className={platform === "全部" ? "on" : ""}
            style={
              platform === "全部"
                ? { color: "#fff", background: "#2fbfae", borderColor: "#2fbfae" }
                : { borderColor: "#2fbfae55" }
            }
            onClick={() => {
              setPlatform("全部");
              setLimit(PAGE_SIZE);
            }}
          >
            全部 <b className="tabular">{articles.length}</b>
          </button>
          {platforms.map((p) => (
            <button
              key={p}
              type="button"
              className={p === platform ? "on" : ""}
              style={
                p === platform
                  ? { color: "#fff", background: platformColor(p), borderColor: platformColor(p) }
                  : { borderColor: `${platformColor(p)}55` }
              }
              onClick={() => {
                setPlatform(p);
                setLimit(PAGE_SIZE);
              }}
            >
              {p}
            </button>
          ))}
        </div>
        <div className="gh-search">
          <input
            value={q}
            placeholder="搜索标题 / 摘要 / 来源…"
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

      <section className="panel page-panel">
        <div className="panel-body">
          {shown.length === 0 ? (
            <p className="empty">没有匹配的快讯</p>
          ) : (
            <>
              {grouped.map((g) => (
                <div key={g.hourKey}>
                  <div className="hour-divider">
                    <span className="tabular">{g.label}</span>
                    <i />
                    <b className="tabular">{g.items.length} 条</b>
                  </div>
                  <div className="flow">
                    {g.items.map((item) => (
                      <FlowRow key={item.id} item={item} />
                    ))}
                  </div>
                </div>
              ))}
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
