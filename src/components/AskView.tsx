"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { aiConfigured, loadSettings } from "@/lib/settings";
import { Panel } from "./ui";

interface AskRow {
  n: number;
  id: string;
  title: string;
  url: string;
  source: string;
  platform: string;
  lastSeen: number;
}

interface Turn {
  q: string;
  answer?: string;
  rows?: AskRow[];
  keywords?: string[];
  error?: string;
  pending?: boolean;
}

function timeLabel(t: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(t));
}

const EXAMPLES = [
  "最近关于 Cursor 的动态有哪些",
  "这两天 AI 模型降价的消息",
  "GPT 相关最热的讨论是什么",
  "最近有什么开源项目值得看",
];

export function AskView() {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [hasAi, setHasAi] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => setHasAi(aiConfigured()), []);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  const submit = useCallback(
    async (question: string) => {
      const query = question.trim();
      if (!query || busy) return;
      setBusy(true);
      setQ("");
      setTurns((ts) => [...ts, { q: query, pending: true }]);
      try {
        /* 1. 服务端检索落库数据 */
        const rr = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q: query }),
        });
        const rj = (await rr.json()) as {
          keywords?: string[];
          rows?: AskRow[];
          prompt?: string;
          error?: string;
        };
        if (rj.error) throw new Error(rj.error);
        const rows = rj.rows ?? [];

        /* 2. 浏览器 AI 总结（未配置 AI 或无命中时只展示检索结果） */
        let answer: string | undefined;
        if (rows.length > 0 && aiConfigured()) {
          const s = loadSettings();
          const ar = await fetch("/api/ai", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              task: "ask",
              content: rj.prompt,
              config: { baseUrl: s.aiBaseUrl, apiKey: s.aiApiKey, model: s.aiModel },
            }),
          });
          const aj = (await ar.json()) as { text?: string; error?: string };
          if (aj.text) answer = aj.text;
          else if (aj.error) answer = `AI 总结失败：${aj.error}（下方为原始检索结果）`;
        }
        setTurns((ts) =>
          ts.map((t, i) =>
            i === ts.length - 1
              ? { q: query, answer, rows, keywords: rj.keywords }
              : t,
          ),
        );
      } catch (e) {
        setTurns((ts) =>
          ts.map((t, i) =>
            i === ts.length - 1
              ? { q: query, error: e instanceof Error ? e.message : "查询失败" }
              : t,
          ),
        );
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          问数据 · 用自然语言查询全站落库数据（近 14 天），AI 基于检索结果作答并给出来源
        </p>
      </div>

      <div className="screen-grid">
        <Panel
          title="数据问答"
          subtitle="ASK · 检索在服务端，总结用你浏览器配置的 AI"
          className="col-12 xy-fill ask-panel"
        >
          <div className="ask-thread">
            {turns.length === 0 && (
              <div className="ask-empty">
                <p className="dim">对全站数据库提问，比如：</p>
                <div className="ask-examples">
                  {EXAMPLES.map((ex) => (
                    <button key={ex} type="button" className="chip" onClick={() => void submit(ex)}>
                      {ex}
                    </button>
                  ))}
                </div>
                {!hasAi && (
                  <p className="dim">
                    未配置 AI 时只返回检索结果；到<Link href="/settings">设置页</Link>
                    配置后可获得综合回答。
                  </p>
                )}
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className="ask-turn">
                <div className="ask-q">{t.q}</div>
                {t.pending && <div className="ask-a dim">检索 + 分析中…</div>}
                {t.error && <div className="ask-a test-fail">{t.error}</div>}
                {t.answer && <div className="ask-a">{t.answer}</div>}
                {t.rows && t.rows.length === 0 && !t.pending && (
                  <div className="ask-a dim">
                    数据库里没有和「{t.keywords?.join(" / ") || t.q}」相关的记录。
                  </div>
                )}
                {t.rows && t.rows.length > 0 && (
                  <details className="ask-src" open={!t.answer}>
                    <summary>
                      检索命中 {t.rows.length} 条（关键词：{t.keywords?.join(" / ")}）
                    </summary>
                    <ul>
                      {t.rows.map((r) => (
                        <li key={r.id}>
                          <span className="tabular dim">[{r.n}]</span>
                          <a href={r.url} target="_blank" rel="noreferrer">
                            {r.title}
                          </a>
                          <span className="dim">
                            {r.source} · {timeLabel(r.lastSeen)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
          <form
            className="ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(q);
            }}
          >
            <input
              value={q}
              placeholder="问点什么…（回车发送）"
              onChange={(e) => setQ(e.target.value)}
            />
            <button type="submit" className="ghost-btn" disabled={busy || !q.trim()}>
              {busy ? "…" : "提问"}
            </button>
          </form>
        </Panel>
      </div>

      <p className="page-foot dim">
        检索范围是 SQLite 落库的全部标题（新闻/热榜/社交，近 14 天，90 天保留期）。
        飞书机器人发「问 你的问题」可用同款问答（走服务端 AI 配置）。
      </p>
    </>
  );
}
