"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SearchRow } from "@/lib/db";
import { useDrawer } from "./drawer";
import { Panel } from "./ui";

interface SearchResp {
  q: string;
  total: number;
  rows: SearchRow[];
  platforms: Array<{ platform: string; n: number }>;
}

const DAY_OPTIONS = [
  { v: 0, label: "全部时间" },
  { v: 1, label: "24 小时" },
  { v: 7, label: "7 天" },
  { v: 30, label: "30 天" },
];

const KIND_OPTIONS = [
  { v: "", label: "全部类型" },
  { v: "article", label: "新闻" },
  { v: "hot", label: "热榜" },
];

function timeText(ms: number): string {
  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

function heatText(heat: number | null): string {
  if (heat === null || heat <= 0) return "";
  if (heat >= 1e8) return `${(heat / 1e8).toFixed(1)}亿`;
  if (heat >= 1e4) return `${(heat / 1e4).toFixed(1)}万`;
  return String(heat);
}

/** 结果标题中高亮命中的关键词 */
function Highlight({ text, kws }: { text: string; kws: string[] }) {
  if (kws.length === 0) return <>{text}</>;
  const pattern = kws
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const parts = text.split(new RegExp(`(${pattern})`, "gi"));
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? <mark key={`${i}-${p}`}>{p}</mark> : p,
      )}
    </>
  );
}

export function SearchView({ initialPlatforms }: { initialPlatforms: Array<{ platform: string; n: number }> }) {
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("");
  const [kind, setKind] = useState("");
  const [days, setDays] = useState(0);
  const [resp, setResp] = useState<SearchResp | null>(null);
  const [loading, setLoading] = useState(false);
  const timer = useRef(0);
  const seq = useRef(0);
  const { open } = useDrawer();

  /* 搜索条件同步到 URL：可分享、刷新后保留 */
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("q")) setQ(sp.get("q") ?? "");
    if (sp.get("platform")) setPlatform(sp.get("platform") ?? "");
    if (sp.get("kind")) setKind(sp.get("kind") ?? "");
    if (sp.get("days")) setDays(Number(sp.get("days")) || 0);
  }, []);

  useEffect(() => {
    const sp = new URLSearchParams();
    if (q.trim()) sp.set("q", q.trim());
    if (platform) sp.set("platform", platform);
    if (kind) sp.set("kind", kind);
    if (days) sp.set("days", String(days));
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `/search?${qs}` : "/search");
  }, [q, platform, kind, days]);

  const runSearch = useCallback(async () => {
    const mySeq = ++seq.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ q });
      if (platform) params.set("platform", platform);
      if (kind) params.set("kind", kind);
      if (days) params.set("days", String(days));
      const res = await fetch(`/api/search?${params}`, { cache: "no-store" });
      /* 丢弃乱序返回的旧响应，避免快速输入时旧结果覆盖新结果 */
      if (res.ok && mySeq === seq.current) setResp((await res.json()) as SearchResp);
    } catch {
      /* 保留上次结果 */
    } finally {
      if (mySeq === seq.current) setLoading(false);
    }
  }, [q, platform, kind, days]);

  /* 输入防抖 350ms 自动搜；回车立即搜 */
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!q.trim()) {
      setResp(null);
      return;
    }
    timer.current = window.setTimeout(() => void runSearch(), 350);
    return () => window.clearTimeout(timer.current);
  }, [q, runSearch]);

  const kws = useMemo(
    () => q.trim().split(/\s+/).filter(Boolean).slice(0, 5),
    [q],
  );

  const platforms = resp?.platforms ?? initialPlatforms;

  const exportUrl = useMemo(() => {
    const params = new URLSearchParams({ type: "news" });
    if (q.trim()) params.set("q", q);
    if (platform) params.set("platform", platform);
    if (kind) params.set("kind", kind);
    if (days) params.set("days", String(days));
    return params;
  }, [q, platform, kind, days]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          全局搜索 · 跨全部信源的历史条目（SQLite 落库，随运行积累，保留 90 天）
        </p>
        <div className="filter-bar">
          <a className="ghost-btn" href={`/api/export?${exportUrl}&format=csv`} download>
            导出 CSV
          </a>
          <a className="ghost-btn" href={`/api/export?${exportUrl}&format=json`} download>
            导出 JSON
          </a>
        </div>
      </div>

      <Panel title="搜索" subtitle="GLOBAL SEARCH" className="col-12 page-panel search-panel">
        <div className="search-bar">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && q.trim()) {
                window.clearTimeout(timer.current);
                void runSearch();
              }
            }}
            placeholder="搜索标题 / 来源，空格分隔多个关键词…"
            spellCheck={false}
            autoFocus
          />
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="pa-sort">
            {KIND_OPTIONS.map((o) => (
              <option key={o.v} value={o.v}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="pa-sort"
          >
            {DAY_OPTIONS.map((o) => (
              <option key={o.v} value={o.v}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="ldxp-bar">
          <button type="button" className={platform === "" ? "on" : ""} onClick={() => setPlatform("")}>
            全部平台
          </button>
          {platforms.slice(0, 14).map((p) => (
            <button
              key={p.platform}
              type="button"
              className={platform === p.platform ? "on" : ""}
              onClick={() => setPlatform(platform === p.platform ? "" : p.platform)}
            >
              {p.platform} {p.n}
            </button>
          ))}
        </div>

        {!q.trim() ? (
          <div className="search-empty">
            <p className="empty">
              输入关键词开始搜索。库内已积累 {platforms.reduce((s, p) => s + p.n, 0)} 条历史条目。
            </p>
            <div className="ldxp-bar search-suggest">
              <span className="dim">试试：</span>
              {["OpenAI", "Claude", "Cursor", "Gemini", "开源", "苹果", "马斯克", "A股"].map(
                (kw) => (
                  <button key={kw} type="button" onClick={() => setQ(kw)}>
                    {kw}
                  </button>
                ),
              )}
            </div>
          </div>
        ) : loading && !resp ? (
          <p className="empty">搜索中…</p>
        ) : resp && resp.rows.length === 0 ? (
          <p className="empty">没有匹配「{q}」的条目（历史数据随运行时间积累）</p>
        ) : resp ? (
          <>
            <p className="pa-progress dim tabular">
              命中 {resp.total} 条{resp.total >= 300 ? "（已截断前 300）" : ""}
              {loading ? " · 更新中…" : ""}
            </p>
            <ul className="search-list">
              {resp.rows.map((r) => (
                <li key={r.id}>
                  <a
                    href={r.url}
                    rel="noopener noreferrer nofollow"
                    onClick={(e) => {
                      e.preventDefault();
                      open({
                        type: "news",
                        title: r.title,
                        link: r.url,
                        source: r.source,
                        platform: r.platform,
                        publishedAt: r.publishedAt,
                      });
                    }}
                  >
                    <span className="search-time tabular dim">{timeText(r.lastSeen)}</span>
                    <em className={`search-kind ${r.kind === "hot" ? "hot" : ""}`}>
                      {r.kind === "hot" ? "热榜" : "新闻"}
                    </em>
                    <b className="search-title">
                      <Highlight text={r.title} kws={kws} />
                    </b>
                    <span className="search-meta dim">
                      {r.source}
                      {heatText(r.heat) && ` · ${heatText(r.heat)}`}
                      {r.rank !== null && r.kind === "hot" && ` · #${r.rank}`}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Panel>

      <p className="page-foot dim">
        搜索范围为落库的历史条目（标题与来源名），支持多关键词与平台 / 类型 / 时间过滤；
        导出按钮会带上当前过滤条件（最多 5000 条）。
      </p>
    </>
  );
}
