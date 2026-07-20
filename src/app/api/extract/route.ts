import { NextResponse } from "next/server";
import { clientKey, rateLimit, safePublicFetch } from "@/lib/ssrf";

/**
 * 正文提取（阅读模式）：服务端抓取目标网页，粗提取正文文本供站内阅读。
 * 仅允许公网 http(s)（DNS/IPv6/重定向逐跳校验），流式读取限制 3MB / 12s。
 */

export const dynamic = "force-dynamic";

const MAX_BYTES = 3 * 1024 * 1024;

function safeCodePoint(n: number): string {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return "\ufffd";
  try {
    return String.fromCodePoint(n);
  } catch {
    return "\ufffd";
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => safeCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)));
}

/** 流式读取响应体，超过 maxBytes 立即中断。 */
async function readCapped(res: Response, maxBytes: number): Promise<ArrayBuffer | null> {
  const reader = res.body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

function extractText(html: string): { title: string; paragraphs: string[] } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1]).trim() : "";

  let body = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  // 优先取 <article>，否则全文找段落
  const articleMatch = /<article[\s\S]*?<\/article>/i.exec(body);
  if (articleMatch) body = articleMatch[0];

  const paragraphs: string[] = [];
  for (const m of body.matchAll(/<(p|h1|h2|h3|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    // 过滤导航碎屑
    if (text.length >= 20 || /[。！？.!?]$/.test(text)) {
      if (text) paragraphs.push(text);
    }
  }

  // 去重（有些站点段落重复渲染）
  const seen = new Set<string>();
  const unique = paragraphs.filter((p) => {
    if (seen.has(p)) return false;
    seen.add(p);
    return true;
  });

  return { title, paragraphs: unique.slice(0, 60) };
}

export async function GET(request: Request) {
  if (!rateLimit(`extract:${clientKey(request)}`, 30, 60_000)) {
    return NextResponse.json({ error: "请求过于频繁，请稍后再试" }, { status: 429 });
  }

  const raw = new URL(request.url).searchParams.get("url") ?? "";
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return NextResponse.json({ error: "非法 URL" }, { status: 400 });
  }

  try {
    const res = await safePublicFetch(target.toString(), {
      signal: AbortSignal.timeout(12_000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 DailyShishi-Reader/1.0",
        Accept: "text/html,application/xhtml+xml,*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `目标站点返回 HTTP ${res.status}` },
        { status: 502 },
      );
    }
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("html") && !type.includes("xml") && type !== "") {
      return NextResponse.json({ error: "目标不是网页内容" }, { status: 415 });
    }

    const buf = await readCapped(res, MAX_BYTES);
    if (buf === null) {
      return NextResponse.json({ error: "页面过大" }, { status: 413 });
    }

    // 编码探测：默认 utf-8，若 meta 声明 gbk/gb2312 则按 gbk 解码
    let html = new TextDecoder("utf-8").decode(buf);
    const charsetMatch = /charset=["']?(gbk|gb2312|gb18030)/i.exec(
      html.slice(0, 2000),
    );
    if (charsetMatch) {
      html = new TextDecoder("gb18030").decode(buf);
    }

    const { title, paragraphs } = extractText(html);
    if (paragraphs.length === 0) {
      return NextResponse.json(
        { error: "该页面无法提取正文（可能是动态渲染或有反爬），请打开原文查看" },
        { status: 422 },
      );
    }
    return NextResponse.json({ title, paragraphs });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "抓取失败";
    return NextResponse.json({ error: `抓取失败：${msg}` }, { status: 502 });
  }
}
