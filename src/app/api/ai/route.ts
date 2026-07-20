import { NextResponse } from "next/server";
import { assertPublicTarget, clientKey, rateLimit } from "@/lib/ssrf";

/**
 * AI 代理：浏览器把用户在设置页配置的 OpenAI 兼容接口信息随请求发来，
 * 服务端代为调用（规避浏览器直连的 CORS 限制），密钥不落盘不记录。
 */

export const dynamic = "force-dynamic";

type AiTask = "news" | "repo" | "translate" | "brief" | "digest" | "ask" | "ping";

interface AiRequest {
  task: AiTask;
  content: string;
  config: { baseUrl: string; apiKey: string; model: string };
}

const SYSTEM: Record<AiTask, string> = {
  news: [
    "你是资深新闻分析师。用户给出一条新闻的标题、来源与摘要/正文。",
    "请用中文输出结构化分析，格式：",
    "【一句话】一句话概括",
    "【要点】2-4 条关键要点",
    "【背景与影响】事件背景、可能的后续影响",
    "【可信度提示】信源类型与需要交叉验证的地方",
    "简洁、克制、不编造事实；原文未提到的内容标注为推测。",
  ].join("\n"),
  repo: [
    "你是资深工程师。用户给出一个 GitHub 仓库的名称、描述、语言与星标数据。",
    "请用中文输出：",
    "【是什么】这个项目做什么",
    "【解决什么问题】目标场景与痛点",
    "【为何热门】结合数据推测走红原因",
    "【适合谁】适用人群与上手建议",
    "若信息不足请基于名称与描述合理推断并注明是推测。",
  ].join("\n"),
  translate: [
    "你是专业译者。将用户提供的内容翻译成简体中文。",
    "要求：忠实原意、通顺自然，人名/产品名/专业术语保留英文原文并在括号内给出中文。",
    "只输出译文，不要解释。",
  ].join("\n"),
  brief: [
    "你是新闻编辑。用户给出最近24小时的一批新闻标题。",
    "请用中文写一份简报：【今日焦点】3-5 条最重要的事 + 每条一句点评；",
    "【值得关注】2-3 条次要但有潜力的动向。总长 300 字以内。",
  ].join("\n"),
  ping: "你是连通性测试助手。无论用户说什么，只回复：pong",
  /* digest / ask 的系统提示词在 lib 里维护，这里运行时注入 */
  digest: "",
  ask: "",
};

export async function POST(request: Request) {
  if (!rateLimit(`ai:${clientKey(request)}`, 20, 60_000)) {
    return NextResponse.json({ error: "请求过于频繁，请稍后再试" }, { status: 429 });
  }

  let body: AiRequest;
  try {
    body = (await request.json()) as AiRequest;
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const { task, content, config } = body;
  if (!task || !(task in SYSTEM)) {
    return NextResponse.json({ error: "未知任务类型" }, { status: 400 });
  }
  if (task === "digest") SYSTEM.digest = (await import("@/lib/brief")).DIGEST_SYSTEM;
  if (task === "ask") SYSTEM.ask = (await import("@/lib/ask")).ASK_SYSTEM;
  if (!config?.baseUrl || !config.apiKey || !config.model) {
    return NextResponse.json(
      { error: "AI 接口未配置，请先到「设置」页填写 Base URL / API Key / 模型" },
      { status: 400 },
    );
  }
  if (!/^https?:\/\//.test(config.baseUrl)) {
    return NextResponse.json({ error: "Base URL 必须以 http(s):// 开头" }, { status: 400 });
  }

  const base = config.baseUrl.replace(/\/+$/, "");
  const url = `${base}/chat/completions`;

  // SSRF 防护：上游必须是公网地址。
  // 例外：用户通过 localhost 访问本站（本机自用）时，允许连本地模型（如 Ollama）。
  const siteHost = new URL(request.url).hostname;
  const isLocalUse = ["localhost", "127.0.0.1", "[::1]"].includes(siteHost);
  if (!isLocalUse) {
    try {
      await assertPublicTarget(new URL(url));
    } catch (error) {
      const msg = error instanceof Error ? error.message : "不允许的目标地址";
      return NextResponse.json({ error: `Base URL 校验失败：${msg}` }, { status: 400 });
    }
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: SYSTEM[task] },
          { role: "user", content: String(content ?? "").slice(0, 12_000) },
        ],
        temperature: 0.3,
        max_tokens: 1200,
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: string } }[];
      error?: { message?: string };
    } | null;

    if (!res.ok || !data) {
      const msg = data?.error?.message ?? `上游返回 HTTP ${res.status}`;
      return NextResponse.json({ error: `AI 调用失败：${msg}` }, { status: 502 });
    }

    const text = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) {
      return NextResponse.json({ error: "AI 返回为空" }, { status: 502 });
    }
    return NextResponse.json({ text });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "网络错误";
    return NextResponse.json({ error: `AI 调用失败：${msg}` }, { status: 502 });
  }
}
