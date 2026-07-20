"use client";

import { memo, useEffect, useMemo, useState } from "react";
import type { GhPayload, GhPeriod, GhRepo, GhSort } from "@/lib/github";
import { useDrawer } from "./drawer";

const GH_PERIODS: { id: GhPeriod; label: string }[] = [
  { id: "day", label: "今日" },
  { id: "week", label: "本周" },
  { id: "month", label: "本月" },
  { id: "year", label: "今年" },
];

const LANG_COLOR: Record<string, string> = {
  JavaScript: "#f1e05a",
  TypeScript: "#3178c6",
  Python: "#3572a5",
  Go: "#00add8",
  Rust: "#dea584",
  "C++": "#f34b7d",
  C: "#9b9b9b",
  "C#": "#178600",
  Java: "#b07219",
  Kotlin: "#a97bff",
  Swift: "#f05138",
  PHP: "#4f5d95",
  Ruby: "#701516",
  Shell: "#89e051",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Vue: "#41b883",
  Dart: "#00b4ab",
  Zig: "#ec915c",
  Lua: "#5666c9",
  "Jupyter Notebook": "#da5b0b",
};

function langColor(lang: string): string {
  return LANG_COLOR[lang] ?? "#8b949e";
}

function formatK(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function GithubView() {
  const [period, setPeriod] = useState<GhPeriod>("day");
  const [sort, setSort] = useState<GhSort>("stars");
  const [remoteQuery, setRemoteQuery] = useState("");
  const [input, setInput] = useState("");
  const [payload, setPayload] = useState<GhPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ period, sort });
    if (remoteQuery) params.set("q", remoteQuery);
    fetch(`/api/github?${params}`, { signal: controller.signal })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setPayload(body as GhPayload);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "获取失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [period, sort, remoteQuery]);

  // 输入即本地过滤已加载的 200 条；回车触发 GitHub 全站搜索
  const shown = useMemo(() => {
    const repos = payload?.repos ?? [];
    const kw = input.trim().toLowerCase();
    if (!kw || kw === remoteQuery.toLowerCase()) return repos;
    return repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(kw) ||
        r.description.toLowerCase().includes(kw) ||
        r.language.toLowerCase().includes(kw),
    );
  }, [payload, input, remoteQuery]);

  const searching = remoteQuery !== "";

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          {searching
            ? `全站搜索 “${remoteQuery}” · 共 ${payload?.totalCount ?? 0} 个结果`
            : "窗口内新建仓库 TOP 200 · 浏览量不公开，以 Fork 为热度替代指标"}
        </p>
      </div>

      <div className="filter-bar">
        <div className="hot-tabs gh-tabs">
          {GH_PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={!searching && p.id === period ? "on" : ""}
              style={
                !searching && p.id === period
                  ? { color: "#fff", background: "#2fbfae", borderColor: "#2fbfae" }
                  : { borderColor: "#2fbfae55" }
              }
              disabled={searching}
              onClick={() => setPeriod(p.id)}
            >
              {p.label}
            </button>
          ))}
          <span className="gh-sep" aria-hidden />
          {(
            [
              ["stars", "按星标"],
              ["forks", "按 Fork"],
            ] as const
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              className={s === sort ? "on" : ""}
              style={
                s === sort
                  ? { color: "#fff", background: "#e8845c", borderColor: "#e8845c" }
                  : { borderColor: "#e8845c55" }
              }
              onClick={() => setSort(s)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="gh-search">
          <input
            value={input}
            placeholder="过滤项目，回车全站搜索…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setRemoteQuery(input.trim());
            }}
          />
          {(input || searching) && (
            <button
              type="button"
              onClick={() => {
                setInput("");
                setRemoteQuery("");
              }}
            >
              清除
            </button>
          )}
        </div>
      </div>

      <section className="panel page-panel">
        <div className="panel-body">
          {loading ? (
            <p className="empty">正在请求 GitHub API…</p>
          ) : error ? (
            <p className="empty">{error}</p>
          ) : shown.length === 0 ? (
            <p className="empty">没有匹配的项目</p>
          ) : (
            <ol className="gh-list">
              {shown.map((repo, idx) => (
                <GhRow key={repo.id} repo={repo} rank={idx + 1} />
              ))}
            </ol>
          )}
        </div>
      </section>
    </>
  );
}

/** memo：搜索框输入时 200 行列表不整体重渲染 */
const GhRow = memo(function GhRow({ repo, rank }: { repo: GhRepo; rank: number }) {
  const { open } = useDrawer();
  return (
    <li>
      <a
        href={repo.url}
        className="gh-row"
        title={repo.description || repo.fullName}
        onClick={(e) => {
          e.preventDefault();
          open({ type: "repo", repo });
        }}
      >
        <span className={`gh-rank tabular ${rank <= 3 ? "top" : ""}`}>{rank}</span>
        <span className="gh-main">
          <span className="gh-name">
            <em>{repo.owner}/</em>
            {repo.fullName.split("/")[1] ?? repo.fullName}
          </span>
          {repo.description && (
            <span className="gh-desc dim">{repo.description}</span>
          )}
        </span>
        {repo.language && (
          <span className="gh-lang">
            <i style={{ background: langColor(repo.language) }} />
            {repo.language}
          </span>
        )}
        <span className="gh-stat tabular" title="星标">
          ★ {formatK(repo.stars)}
        </span>
        <span className="gh-stat tabular dim" title="Fork">
          ⑂ {formatK(repo.forks)}
        </span>
      </a>
    </li>
  );
});
