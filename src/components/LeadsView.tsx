"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Lead, LeadsPayload } from "@/lib/leads";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

const INTENT_COLOR: Record<string, string> = {
  求外包: "#3ee6d8",
  招聘: "#ffb454",
  求推荐: "#b18cff",
  合作: "#3ddba4",
  采购: "#ff6a55",
  需求: "#8b95a5",
};

function timeAgo(iso: string): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const h = Math.floor((Date.now() - t) / 3_600_000);
  if (h < 1) return "刚刚";
  if (h < 24) return `${h}h前`;
  return `${Math.floor(h / 24)}天前`;
}

export function LeadsView({ initial }: { initial: LeadsPayload | null }) {
  const [data, setData] = useState(initial);
  const [q, setQ] = useState("");
  const [intent, setIntent] = useState("全部");
  const [searching, setSearching] = useState(false);
  const [mode, setMode] = useState<"pool" | "search">("pool");
  const [shown, setShown] = useState(60);
  const poolRef = useRef<LeadsPayload | null>(initial);

  const loadPool = useCallback(async () => {
    try {
      const r = await fetch("/api/leads", { cache: "no-store" });
      const j = (await r.json()) as LeadsPayload;
      poolRef.current = j;
      if (mode === "pool") setData(j);
    } catch {
      /* 保留旧数据 */
    }
  }, [mode]);

  useEffect(() => {
    if (!poolRef.current) void loadPool();
    const id = window.setInterval(() => void loadPool(), 10 * 60_000);
    return () => window.clearInterval(id);
  }, [loadPool]);

  const runSearch = useCallback(async () => {
    const kw = q.trim();
    if (!kw) {
      setMode("pool");
      setData(poolRef.current);
      return;
    }
    setSearching(true);
    try {
      const r = await fetch(`/api/leads?q=${encodeURIComponent(kw)}`, { cache: "no-store" });
      const j = (await r.json()) as LeadsPayload;
      setData(j);
      setMode("search");
    } catch {
      /* 忽略 */
    } finally {
      setSearching(false);
    }
  }, [q]);

  const exitSearch = () => {
    setQ("");
    setMode("pool");
    setData(poolRef.current);
  };

  const leads = data?.leads ?? [];

  const intents = useMemo(() => {
    const set = new Set(leads.map((l) => l.intent));
    return ["全部", ...set];
  }, [leads]);

  const filtered = useMemo(() => {
    let list = leads;
    if (intent !== "全部") list = list.filter((l) => l.intent === intent);
    /* 池模式下输入框做本地筛选；搜索模式下已是全网结果不再二次过滤 */
    if (mode === "pool") {
      const kw = q.trim().toLowerCase();
      if (kw)
        list = list.filter(
          (l) => l.title.toLowerCase().includes(kw) || l.snippet.toLowerCase().includes(kw),
        );
    }
    return list;
  }, [leads, intent, q, mode]);

  useEffect(() => setShown(60), [intent, mode, q]);

  const byIntent = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of leads) m.set(l.intent, (m.get(l.intent) ?? 0) + 1);
    return m;
  }, [leads]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          {mode === "search"
            ? `全网搜索「${data?.keyword ?? q}」· ${leads.length} 条线索`
            : "客户需求 · V2EX 外包/酷工作 实时需求池 · 输入关键词可全网搜索"}
          {data && ` · 更新于 ${formatShanghaiDateTime(data.updatedAt)}`}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            { label: "线索总数", value: leads.length, hint: `${filtered.length} 条匹配`, tone: "cyan" },
            { label: "求外包", value: byIntent.get("求外包") ?? 0, hint: "客户直接需求", tone: "green" },
            { label: "招聘", value: byIntent.get("招聘") ?? 0, hint: "用人需求", tone: "amber" },
            { label: "求推荐/采购", value: (byIntent.get("求推荐") ?? 0) + (byIntent.get("采购") ?? 0), hint: "选型/购买意向", tone: "violet" },
          ]}
        />

        <Panel
          title={mode === "search" ? "全网搜索结果" : "需求线索"}
          subtitle="LEADS · 找到正在表达需求的人"
          className="col-12 xy-fill"
          right={<span className="panel-count tabular">{filtered.length}</span>}
        >
          {data?.sources && (
            <div className="arb-srcbar">
              {data.sources.map((s) => (
                <span key={s.name} className="arb-srcstat">
                  {s.name}
                  <b className="tabular"> {s.count}</b>
                  {!s.ok && <em className="dim"> 失败</em>}
                </span>
              ))}
            </div>
          )}

          <div className="xy-bar">
            <input
              className="xy-input"
              placeholder="输入你的产品/服务关键词，回车全网搜索需求（如 小程序 / CRM / SaaS）"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runSearch();
                }
              }}
              spellCheck={false}
            />
            <button
              type="button"
              className={`chip ${mode === "search" ? "on" : ""}`}
              onClick={() => void runSearch()}
              disabled={searching || !q.trim()}
              title="用 Hacker News 全网 + V2EX 池匹配关键词"
            >
              {searching ? "搜索中…" : "全网搜索"}
            </button>
            {mode === "search" && (
              <button type="button" className="chip" onClick={exitSearch}>
                返回需求池
              </button>
            )}
          </div>

          <div className="xy-bar xy-bar-2">
            <div className="xy-cities">
              {intents.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={intent === t ? "on" : ""}
                  onClick={() => setIntent(t)}
                >
                  {t}
                  {t !== "全部" && byIntent.get(t) ? ` ${byIntent.get(t)}` : ""}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="empty">
              {searching
                ? "正在全网搜索…"
                : mode === "search"
                  ? "没搜到相关需求，换个更宽泛的关键词试试。"
                  : "需求池加载中或暂无数据。"}
            </p>
          ) : (
            <>
              <div className="lead-list">
                {filtered.slice(0, shown).map((l: Lead) => (
                  <a
                    key={l.id}
                    className="lead-card"
                    href={l.url || "#"}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <div className="lead-head">
                      <span
                        className="lead-intent"
                        style={{ color: INTENT_COLOR[l.intent] ?? INTENT_COLOR["需求"] }}
                      >
                        {l.intent}
                      </span>
                      <span className="lead-title">{l.title}</span>
                    </div>
                    {l.snippet && <p className="lead-snippet dim">{l.snippet}</p>}
                    <div className="lead-meta dim tabular">
                      {l.source}
                      {l.author && ` · ${l.author}`}
                      {l.replies > 0 && ` · ${l.replies} 回复`}
                      {l.publishedAt && ` · ${timeAgo(l.publishedAt)}`}
                    </div>
                  </a>
                ))}
              </div>
              {shown < filtered.length && (
                <div className="xy-more">
                  <button type="button" className="chip" onClick={() => setShown((n) => n + 60)}>
                    展开更多（剩 {filtered.length - shown}）
                  </button>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        需求线索来自 V2EX 外包/酷工作节点（中文客户需求）与 Hacker News 全网搜索（英文技术社区）；
        意图标签为自动识别，仅供快速筛选，点击卡片查看原帖并自行联系。
      </p>
    </>
  );
}
