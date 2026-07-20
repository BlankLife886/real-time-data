"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { aiConfigured, loadSettings } from "@/lib/settings";
import { Panel } from "./ui";

type Phase = "idle" | "loading" | "done" | "error";

/** 简报正文渲染：【小节】起新块，- 列表项，其余按段落 */
function BriefText({ text }: { text: string }) {
  const blocks = text.split(/\n(?=【)/);
  return (
    <div className="brief-text">
      {blocks.map((block, i) => {
        const lines = block.split("\n").filter((l) => l.trim());
        return (
          <div key={i} className="brief-block">
            {lines.map((line, j) => {
              const m = /^【(.+?)】(.*)$/.exec(line);
              if (m)
                return (
                  <p key={j} className="brief-head">
                    <b>{m[1]}</b>
                    {m[2] && <span>{m[2]}</span>}
                  </p>
                );
              if (/^[-·•]\s*/.test(line))
                return (
                  <p key={j} className="brief-li">
                    {line.replace(/^[-·•]\s*/, "")}
                  </p>
                );
              return <p key={j}>{line}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}

export function BriefView() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [hasAi, setHasAi] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushMsg, setPushMsg] = useState("");

  useEffect(() => setHasAi(aiConfigured()), []);

  const generate = useCallback(async () => {
    setPhase("loading");
    setError("");
    try {
      /* 1. 服务端汇集素材 → 2. 浏览器 AI 配置生成 */
      const mr = await fetch("/api/brief?mode=material", { cache: "no-store" });
      const mj = (await mr.json()) as { material?: string; error?: string };
      if (!mj.material) throw new Error(mj.error ?? "素材汇集失败");

      const s = loadSettings();
      const ar = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "digest",
          content: mj.material,
          config: { baseUrl: s.aiBaseUrl, apiKey: s.aiApiKey, model: s.aiModel },
        }),
      });
      const aj = (await ar.json()) as { text?: string; error?: string };
      if (!aj.text) throw new Error(aj.error ?? "AI 生成失败");
      setText(aj.text);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "生成失败");
      setPhase("error");
    }
  }, []);

  const pushToChannels = useCallback(async () => {
    setPushing(true);
    setPushMsg("");
    try {
      const r = await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report: true }),
      });
      const j = (await r.json()) as {
        results?: Array<{ channel: string; ok: boolean }>;
      };
      setPushMsg(
        !j.results || j.results.length === 0
          ? "未配置推送通道"
          : j.results.map((x) => `${x.channel}${x.ok ? "✓" : "✗"}`).join(" "),
      );
    } catch {
      setPushMsg("推送失败");
    } finally {
      setPushing(false);
    }
  }, []);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          AI 智能简报 · 全站数据（新闻/热榜/异动/GitHub/价差）汇成分析师级早晚报
        </p>
      </div>

      <div className="screen-grid">
        <Panel
          title="今日简报"
          subtitle="DIGEST · 由你配置的 AI 生成，识别跨平台同温事件"
          className="col-12 xy-fill"
          right={
            <div className="brief-actions">
              <button
                type="button"
                className="ghost-btn"
                disabled={phase === "loading"}
                onClick={() => void generate()}
              >
                {phase === "loading" ? "生成中…" : text ? "重新生成" : "生成简报"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                disabled={pushing}
                onClick={() => void pushToChannels()}
              >
                {pushing ? "推送中…" : "推数据报告到通道"}
              </button>
              {pushMsg && <span className="dim">{pushMsg}</span>}
            </div>
          }
        >
          {!hasAi && (
            <p className="brief-hint">
              需要先在<Link href="/settings">设置页</Link>配置 AI 接口（Base URL / API Key /
              模型），密钥只存浏览器本地。
            </p>
          )}
          {phase === "idle" && hasAi && (
            <p className="brief-hint dim">
              点右上角「生成简报」：先在服务端汇集近 24 小时全站素材（新闻标题、热榜、
              关键词异动、GitHub 热门、跨源价差），再交给你的 AI 输出结构化分析。
            </p>
          )}
          {phase === "error" && <p className="brief-hint test-fail">{error}</p>}
          {phase === "loading" && (
            <p className="brief-hint dim">素材汇集 + AI 分析中，约 10-30 秒…</p>
          )}
          {text && <BriefText text={text} />}
        </Panel>
      </div>

      <p className="page-foot dim">
        素材由服务端聚合（不含任何密钥），AI 调用走浏览器本地配置经 /api/ai 代理转发。
        飞书机器人发「简报」可获得同款（用设置页的服务端 AI 配置）。
      </p>
    </>
  );
}
