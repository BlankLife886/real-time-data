"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import type { GhRepo } from "@/lib/github";
import { aiConfigured, loadSettings } from "@/lib/settings";
import { formatShanghaiDateTime } from "@/lib/time";
import { platformColor } from "./ui";

export type DrawerPayload =
  | {
      type: "news";
      title: string;
      link: string;
      summary?: string;
      source?: string;
      platform?: string;
      publishedAt?: string;
    }
  | { type: "repo"; repo: GhRepo }
  | { type: "video"; id: string; title: string; channel: string; url: string };

interface DrawerCtx {
  /** 按用户设置决定：站内抽屉打开，或直接新窗口 */
  open: (payload: DrawerPayload) => void;
}

const Ctx = createContext<DrawerCtx>({ open: () => {} });

export function useDrawer(): DrawerCtx {
  return useContext(Ctx);
}

function payloadLink(p: DrawerPayload): string {
  if (p.type === "news") return p.link;
  if (p.type === "repo") return p.repo.url;
  return p.url;
}

export function DrawerProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<DrawerPayload | null>(null);

  const open = useCallback((p: DrawerPayload) => {
    if (!loadSettings().openInSite) {
      window.open(payloadLink(p), "_blank", "noopener");
      return;
    }
    setPayload(p);
  }, []);

  useEffect(() => {
    if (!payload) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPayload(null);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [payload]);

  return (
    <Ctx.Provider value={{ open }}>
      {children}
      {payload && (
        <DrawerShell payload={payload} onClose={() => setPayload(null)} />
      )}
    </Ctx.Provider>
  );
}

function DrawerShell({
  payload,
  onClose,
}: {
  payload: DrawerPayload;
  onClose: () => void;
}) {
  return (
    <div className="drawer-mask" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-head">
          <span className="drawer-kind">
            {payload.type === "news"
              ? "资讯详情"
              : payload.type === "repo"
                ? "项目详情"
                : "视频播放"}
          </span>
          <div className="drawer-actions">
            <a
              className="ghost-btn"
              href={payloadLink(payload)}
              target="_blank"
              rel="noreferrer"
            >
              打开原文 ↗
            </a>
            <button type="button" className="ghost-btn" onClick={onClose}>
              关闭 ✕
            </button>
          </div>
        </header>
        <div className="drawer-body">
          {payload.type === "news" && <NewsDetail payload={payload} />}
          {payload.type === "repo" && <RepoDetail repo={payload.repo} />}
          {payload.type === "video" && <VideoDetail payload={payload} />}
        </div>
      </aside>
    </div>
  );
}

/* ——— AI 调用 ——— */

async function callAi(task: string, content: string): Promise<string> {
  const s = loadSettings();
  const res = await fetch("/api/ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      task,
      content,
      config: { baseUrl: s.aiBaseUrl, apiKey: s.aiApiKey, model: s.aiModel },
    }),
  });
  const data = (await res.json()) as { text?: string; error?: string };
  if (!res.ok || !data.text) throw new Error(data.error ?? "AI 调用失败");
  return data.text;
}

function AiHint() {
  return (
    <p className="drawer-hint">
      尚未配置 AI 接口。请先到 <Link href="/settings">设置页</Link> 填写
      OpenAI 兼容接口的 Base URL / API Key / 模型。
    </p>
  );
}

function AiOutput({ text }: { text: string }) {
  return (
    <div className="ai-output">
      {text.split(/\n+/).map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </div>
  );
}

/* ——— 资讯详情 ——— */

interface ExtractResult {
  title: string;
  paragraphs: string[];
}

function NewsDetail({
  payload,
}: {
  payload: Extract<DrawerPayload, { type: "news" }>;
}) {
  const [extract, setExtract] = useState<ExtractResult | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(true);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState<"news" | "translate" | null>(null);
  const configured = aiConfigured();

  // 打开即自动尝试提取正文（L站话题走评论区，不做正文提取）
  useEffect(() => {
    let cancelled = false;
    setExtract(null);
    setExtractError(null);
    setAiText(null);
    setAiError(null);
    if (isLinuxdo(payload.link)) {
      setExtracting(false);
      return;
    }
    setExtracting(true);
    fetch(`/api/extract?url=${encodeURIComponent(payload.link)}`)
      .then(async (res) => {
        const data = (await res.json()) as ExtractResult & { error?: string };
        if (cancelled) return;
        if (!res.ok) setExtractError(data.error ?? "提取失败");
        else setExtract(data);
      })
      .catch((e) => {
        if (!cancelled) setExtractError(e instanceof Error ? e.message : "提取失败");
      })
      .finally(() => {
        if (!cancelled) setExtracting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [payload.link]);

  const articleText = () => {
    const body = extract?.paragraphs.join("\n") ?? payload.summary ?? "";
    return `标题：${payload.title}\n来源：${payload.source ?? "未知"}\n${body}`.slice(0, 9000);
  };

  const runAi = async (task: "news" | "translate") => {
    setAiBusy(task);
    setAiError(null);
    try {
      setAiText(await callAi(task, articleText()));
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "AI 调用失败");
    } finally {
      setAiBusy(null);
    }
  };

  return (
    <>
      <h3 className="drawer-title">{payload.title}</h3>
      <div className="drawer-meta">
        {payload.platform && (
          <span
            className="flow-plat"
            style={{
              color: platformColor(payload.platform),
              borderColor: `${platformColor(payload.platform)}66`,
              background: `${platformColor(payload.platform)}1a`,
            }}
          >
            {payload.platform}
          </span>
        )}
        {payload.source && <span className="dim">{payload.source}</span>}
        {payload.publishedAt && (
          <span className="dim tabular">
            {formatShanghaiDateTime(payload.publishedAt)}
          </span>
        )}
      </div>

      {payload.summary && <p className="drawer-summary">{payload.summary}</p>}

      <div className="drawer-btns">
        <button
          type="button"
          className="ghost-btn"
          disabled={!configured || aiBusy !== null}
          onClick={() => runAi("news")}
        >
          {aiBusy === "news" ? "分析中…" : "AI 分析"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          disabled={!configured || aiBusy !== null}
          onClick={() => runAi("translate")}
        >
          {aiBusy === "translate" ? "翻译中…" : "翻译为中文"}
        </button>
      </div>
      {!configured && <AiHint />}
      {aiError && <p className="banner-error">{aiError}</p>}
      {aiText && <AiOutput text={aiText} />}

      {isLinuxdo(payload.link) ? (
        <LinuxdoComments link={payload.link} />
      ) : (
        <div className="drawer-article">
          <h4>正文（站内阅读模式）</h4>
          {extracting && <p className="dim">正在提取正文…</p>}
          {extractError && (
            <p className="drawer-hint">
              {extractError}（可点击右上角「打开原文」查看）
            </p>
          )}
          {extract?.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </div>
      )}
    </>
  );
}

/* ——— L站话题评论 ——— */

function isLinuxdo(link: string): boolean {
  return /linux\.do\/t\//.test(link);
}

interface LdComment {
  floor: number;
  author: string;
  avatar: string;
  content: string;
  publishedAt?: string;
  likes: number;
  replyTo?: number;
}

interface LdCommentPayload {
  postsCount: number;
  comments: LdComment[];
}

function LinuxdoComments({ link }: { link: string }) {
  const [data, setData] = useState<LdCommentPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [limit, setLimit] = useState(20);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    setLoading(true);
    setLimit(20);
    fetch(`/api/linuxdo/comments?link=${encodeURIComponent(link)}`)
      .then(async (res) => {
        const json = (await res.json()) as LdCommentPayload & { error?: string };
        if (cancelled) return;
        if (!res.ok) setError(json.error ?? "评论加载失败");
        else setData(json);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "评论加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [link]);

  return (
    <div className="drawer-article">
      <h4>
        L站评论
        {data && (
          <span className="dim tabular" style={{ fontWeight: 400 }}>
            {" "}
            · 共 {data.postsCount} 楼
          </span>
        )}
      </h4>
      {loading && <p className="dim">正在加载评论…</p>}
      {error && (
        <p className="drawer-hint">{error}（可点击右上角「打开原文」查看）</p>
      )}
      {data && data.comments.length === 0 && !loading && (
        <p className="dim">该话题暂无评论</p>
      )}
      <ul className="ld-comments">
        {data?.comments.slice(0, limit).map((c) => (
          <li key={c.floor} className="ld-comment">
            <div className="ld-comment-head">
              {c.avatar && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.avatar} alt="" className="ld-comment-avatar" loading="lazy" />
              )}
              <span className="ld-comment-author">{c.author}</span>
              <span className="ld-comment-floor tabular dim">#{c.floor}</span>
              {c.replyTo && (
                <span className="ld-comment-reply dim tabular">↳ #{c.replyTo}</span>
              )}
              {c.likes > 0 && (
                <span className="ld-comment-like tabular">♥ {c.likes}</span>
              )}
              {c.publishedAt && (
                <span className="ld-comment-time dim tabular">
                  {formatShanghaiDateTime(c.publishedAt)}
                </span>
              )}
            </div>
            <div className="ld-comment-body">
              {c.content.split(/\n+/).map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {data && data.comments.length > limit && (
        <div className="load-more">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setLimit((l) => l + 20)}
          >
            加载更多评论（还有 {data.comments.length - limit} 条）
          </button>
        </div>
      )}
    </div>
  );
}

/* ——— 项目详情 ——— */

function RepoDetail({ repo }: { repo: GhRepo }) {
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const configured = aiConfigured();

  const runAi = async () => {
    setBusy(true);
    setAiError(null);
    try {
      const content = [
        `仓库：${repo.fullName}`,
        `描述：${repo.description || "（无描述）"}`,
        `语言：${repo.language || "未知"}`,
        `星标：${repo.stars} · Fork：${repo.forks} · 开放 issue：${repo.openIssues}`,
        `创建于：${repo.createdAt.slice(0, 10)} · 最近推送：${repo.pushedAt.slice(0, 10)}`,
      ].join("\n");
      setAiText(await callAi("repo", content));
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "AI 调用失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3 className="drawer-title">{repo.fullName}</h3>
      <div className="drawer-meta">
        {repo.language && <span className="dim">{repo.language}</span>}
        <span className="tabular">★ {repo.stars}</span>
        <span className="tabular dim">⑂ {repo.forks}</span>
        <span className="dim tabular">创建 {repo.createdAt.slice(0, 10)}</span>
      </div>
      {repo.description && <p className="drawer-summary">{repo.description}</p>}

      <div className="drawer-btns">
        <button
          type="button"
          className="ghost-btn"
          disabled={!configured || busy}
          onClick={runAi}
        >
          {busy ? "解读中…" : "AI 解读该项目"}
        </button>
      </div>
      {!configured && <AiHint />}
      {aiError && <p className="banner-error">{aiError}</p>}
      {aiText && <AiOutput text={aiText} />}
    </>
  );
}

/* ——— 视频播放 ——— */

function VideoDetail({
  payload,
}: {
  payload: Extract<DrawerPayload, { type: "video" }>;
}) {
  return (
    <>
      <h3 className="drawer-title">{payload.title}</h3>
      <div className="drawer-meta">
        <span className="dim">{payload.channel}</span>
      </div>
      <div className="drawer-player">
        <iframe
          src={`https://www.youtube.com/embed/${payload.id}?autoplay=1`}
          title={payload.title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
      <p className="drawer-hint">
        视频通过 YouTube 官方嵌入播放器播放（需要能访问 YouTube 的网络）。
      </p>
    </>
  );
}
