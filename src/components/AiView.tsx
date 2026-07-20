"use client";

import { useMemo, useState } from "react";
import type { NewsItem, NewsPayload } from "@/lib/types";
import type { HfPayload } from "@/lib/extras";
import { formatShanghaiDateTime } from "@/lib/time";
import { useDrawer } from "./drawer";
import { formatCount, LiveControls, Panel, useNews } from "./ui";

type AiTopic = "Cursor" | "OpenAI" | "Claude";
type AiKind = "官方" | "CEO" | "论坛" | "社区" | "媒体";

const AI_TOPIC_COLOR: Record<AiTopic, string> = {
  Cursor: "#9aa4ff",
  OpenAI: "#10c9a0",
  Claude: "#e8845c",
};

const AI_SOURCE_META: Record<string, { topic: AiTopic; kind: AiKind }> = {
  "cursor-changelog": { topic: "Cursor", kind: "官方" },
  "cursor-forum": { topic: "Cursor", kind: "论坛" },
  "gnews-ai-cursor": { topic: "Cursor", kind: "媒体" },
  "openai-news": { topic: "OpenAI", kind: "官方" },
  "openai-forum": { topic: "OpenAI", kind: "论坛" },
  "sam-altman-blog": { topic: "OpenAI", kind: "CEO" },
  "gnews-ai-openai": { topic: "OpenAI", kind: "媒体" },
  "claude-code-releases": { topic: "Claude", kind: "官方" },
  "gnews-ai-anthropic": { topic: "Claude", kind: "媒体" },
};

const AI_TOPIC_RE: { topic: AiTopic; re: RegExp }[] = [
  { topic: "Cursor", re: /cursor|anysphere|michael truell/i },
  { topic: "Claude", re: /anthropic|claude|dario amodei/i },
  { topic: "OpenAI", re: /openai|chatgpt|sam altman|gpt-?[45o]|sora|codex/i },
];

const CEO_RE = /sam altman|dario amodei|michael truell|奥特曼|阿尔特曼|阿莫迪/i;

interface AiRadarItem {
  item: NewsItem;
  topic: AiTopic;
  kind: AiKind;
  ceo: boolean;
}

function classifyAi(item: NewsItem): AiRadarItem | null {
  if (item.kind === "hot") return null;
  const blob = `${item.title} ${item.summary}`;
  const meta = AI_SOURCE_META[item.sourceId];

  if (item.sourceId === "reddit-ai") {
    const link = item.link.toLowerCase();
    const topic: AiTopic = link.includes("/r/cursor")
      ? "Cursor"
      : link.includes("/r/claudeai")
        ? "Claude"
        : "OpenAI";
    return { item, topic, kind: "社区", ceo: CEO_RE.test(blob) };
  }

  if (meta) return { item, ...meta, ceo: meta.kind === "CEO" || CEO_RE.test(blob) };

  // 其余信源（HN、TechCrunch、The Verge 等）按标题关键词捕获
  for (const { topic, re } of AI_TOPIC_RE) {
    if (re.test(blob)) {
      const kind: AiKind =
        item.platform === "Hacker News" || item.platform === "Dev.to"
          ? "社区"
          : "媒体";
      return { item, topic, kind, ceo: CEO_RE.test(blob) };
    }
  }
  return null;
}

const AI_FILTERS = ["全部", "Cursor", "OpenAI", "Claude", "CEO动态"] as const;
type AiFilter = (typeof AI_FILTERS)[number];

export function AiView({
  initial,
  hf,
}: {
  initial: NewsPayload;
  hf: HfPayload | null;
}) {
  const { data, auto, setAuto, pending, lastError, refresh } = useNews(initial);
  const { open } = useDrawer();

  const papers = useMemo(
    () => data.items.filter((i) => i.sourceId === "arxiv-ai").slice(0, 14),
    [data.items],
  );

  const radar = useMemo(() => {
    const out: AiRadarItem[] = [];
    for (const item of data.items) {
      const hit = classifyAi(item);
      if (hit) out.push(hit);
    }
    out.sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt));
    return out;
  }, [data.items]);

  const [filter, setFilter] = useState<AiFilter>("全部");

  const counts = useMemo(() => {
    const c: Record<AiFilter, number> = {
      全部: radar.length,
      Cursor: 0,
      OpenAI: 0,
      Claude: 0,
      CEO动态: 0,
    };
    for (const r of radar) {
      c[r.topic] += 1;
      if (r.ceo) c["CEO动态"] += 1;
    }
    return c;
  }, [radar]);

  const list = useMemo(() => {
    const filtered =
      filter === "全部"
        ? radar
        : filter === "CEO动态"
          ? radar.filter((r) => r.ceo)
          : radar.filter((r) => r.topic === filter);
    return filtered.slice(0, 120);
  }, [radar, filter]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          Cursor · OpenAI · Claude Code — 官方 / CEO / 论坛 / 社区 / 媒体 · 共{" "}
          {radar.length} 条
        </p>
        <LiveControls
          pending={pending}
          auto={auto}
          setAuto={setAuto}
          onRefresh={() => refresh(true)}
        />
      </div>

      {lastError && <p className="banner-error">{lastError}</p>}

      <div className="screen-grid">
        <Panel
          title="HuggingFace · 模型趋势"
          subtitle="TRENDING MODELS · 官方公开 API"
          className="col-6 tall"
        >
          {!hf || hf.models.length === 0 ? (
            <p className="empty">数据抓取中…</p>
          ) : (
            <ol className="mini-rank">
              {hf.models.slice(0, 14).map((m, i) => (
                <li key={m.id}>
                  <a
                    href={m.url}
                    target="_blank"
                    rel="noreferrer"
                    title={`${m.id} · ${m.pipeline}`}
                  >
                    <span className={`mini-no tabular ${i < 3 ? "top" : ""}`}>
                      {i + 1}
                    </span>
                    <span className="mini-name">{m.id}</span>
                    {m.pipeline && (
                      <span className="mini-badge">{m.pipeline}</span>
                    )}
                    <span className="mini-val tabular">
                      ♥ {formatCount(m.likes)} · ↓ {formatCount(m.downloads)}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel
          title="arXiv · AI 论文"
          subtitle="CS.AI · 每个工作日更新"
          className="col-6 tall"
        >
          {papers.length === 0 ? (
            <p className="empty">窗口内暂无论文（arXiv 周末不发布新论文）。</p>
          ) : (
            <ul className="mini-list">
              {papers.map((p) => (
                <li key={p.id}>
                  <a
                    href={p.link}
                    className="mini-row"
                    title={p.summary || p.title}
                    onClick={(e) => {
                      e.preventDefault();
                      open({
                        type: "news",
                        title: p.title,
                        link: p.link,
                        summary: p.summary,
                        source: p.source,
                        platform: p.platform,
                        publishedAt: p.publishedAt,
                      });
                    }}
                  >
                    <span className="mini-title">{p.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="filter-bar">
        <div className="hot-tabs gh-tabs">
          {AI_FILTERS.map((f) => {
            const color =
              f === "全部" || f === "CEO动态" ? "#2fbfae" : AI_TOPIC_COLOR[f];
            const on = f === filter;
            return (
              <button
                key={f}
                type="button"
                className={on ? "on" : ""}
                style={
                  on
                    ? { color: "#fff", background: color, borderColor: color }
                    : { borderColor: `${color}55` }
                }
                onClick={() => setFilter(f)}
              >
                {f} <b className="tabular">{counts[f]}</b>
              </button>
            );
          })}
        </div>
      </div>

      <section className="panel page-panel">
        <div className="panel-body">
          {list.length === 0 ? (
            <p className="empty">窗口内暂无该类目条目，等待下一轮抓取。</p>
          ) : (
            <div className="radar">
              {list.map(({ item, topic, kind, ceo }) => (
                <a
                  key={item.id}
                  href={item.link}
                  className="radar-item"
                  title={item.summary || item.title}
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
                  <span className="radar-time tabular">
                    {formatShanghaiDateTime(item.publishedAt).slice(-8, -3)}
                  </span>
                  <span
                    className="radar-topic"
                    style={{
                      color: AI_TOPIC_COLOR[topic],
                      borderColor: `${AI_TOPIC_COLOR[topic]}66`,
                      background: `${AI_TOPIC_COLOR[topic]}14`,
                    }}
                  >
                    {topic}
                  </span>
                  <span className={`radar-kind ${ceo ? "ceo" : ""}`}>
                    {ceo ? "CEO" : kind}
                  </span>
                  <span className="radar-main">
                    <span className="radar-title">{item.title}</span>
                  </span>
                  <span className="radar-src dim">{item.source}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
