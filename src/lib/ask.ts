import { searchItems, type SearchRow } from "./db";
import { loadNotifyConfig } from "./notify";
import { withTimeout } from "./shared";

/**
 * 问数据（RAG-lite）：自然语言问题 → 关键词检索 SQLite 落库 →
 * 命中条目作为上下文交给 AI 回答，答案带来源引用。
 * 检索永远在服务端；回答由页面端（浏览器 AI 配置）或服务端（机器人）完成。
 */

const QUESTION_WORDS = new Set([
  "最近", "有哪些", "哪些", "什么", "怎么", "如何", "为什么", "关于", "有没有",
  "一周", "一天", "今天", "昨天", "本周", "上周", "这周", "消息", "新闻", "动态",
  "情况", "进展", "相关", "的", "了", "吗", "呢", "请问", "帮我", "查一下", "看看",
]);

/** 从问题里抽检索关键词：中文连续段 + 英文词，去问句虚词 */
export function extractKeywords(q: string): string[] {
  const out: string[] = [];
  const lower = q.toLowerCase();

  for (const m of lower.matchAll(/[a-z][a-z0-9.\-]{1,23}/g)) {
    const w = m[0].replace(/[.-]+$/, "");
    if (w.length >= 2 && !QUESTION_WORDS.has(w)) out.push(w);
  }
  for (const seg of lower.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    /* 先把整段里的虚词剔掉再收剩余块 */
    let rest = seg;
    for (const w of QUESTION_WORDS) rest = rest.split(w).join(" ");
    for (const chunk of rest.split(/\s+/)) {
      if (chunk.length >= 2) out.push(chunk);
    }
  }
  return [...new Set(out)].slice(0, 4);
}

export interface AskRetrieval {
  keywords: string[];
  rows: SearchRow[];
}

export function retrieve(q: string): AskRetrieval {
  const keywords = extractKeywords(q);
  if (keywords.length === 0) return { keywords, rows: [] };

  const seen = new Set<string>();
  const rows: SearchRow[] = [];
  for (const kw of keywords) {
    for (const r of searchItems(kw, { days: 14, limit: 30 })) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      rows.push(r);
    }
  }
  rows.sort((a, b) => b.lastSeen - a.lastSeen);
  return { keywords, rows: rows.slice(0, 40) };
}

export const ASK_SYSTEM = [
  "你是「时事数据站」的数据问答助手。用户提出问题，并附上从本站数据库检索到的条目",
  "（编号、标题、来源、时间）。请只基于这些条目回答，用中文：",
  "1. 先直接回答问题（几句话综合概括）；",
  "2. 然后列出支撑答案的关键条目，格式「[编号] 标题（来源，时间）」；",
  "3. 检索结果与问题无关或不足以回答时，明确说数据库里没有相关记录，不要编造。",
].join("\n");

export function buildAskPrompt(q: string, rows: SearchRow[]): string {
  const fmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const ctx = rows
    .map(
      (r, i) =>
        `[${i + 1}] ${r.title}（${r.source} · ${fmt.format(new Date(r.lastSeen))}）`,
    )
    .join("\n");
  return `问题：${q}\n\n检索到的数据库条目：\n${ctx || "（无命中）"}`;
}

/** 服务端问答（机器人用，走设置页的服务端 AI 配置） */
export async function serverAsk(q: string): Promise<string> {
  const { keywords, rows } = retrieve(q);
  if (rows.length === 0)
    return `数据库里没有和「${keywords.join(" / ") || q}」相关的记录（近14天）。`;

  const cfg = loadNotifyConfig();
  const base = cfg.aiBase.trim().replace(/\/+$/, "");
  if (!base || !cfg.aiKey.trim()) {
    /* 没配 AI 就退化成纯检索结果 */
    return [
      `「${keywords.join(" / ")}」检索到 ${rows.length} 条（配置服务端 AI 后可直接总结回答）：`,
      ...rows.slice(0, 10).map((r) => `· ${r.title}（${r.source}）`),
    ].join("\n");
  }

  const res = await withTimeout(
    fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.aiKey.trim()}`,
      },
      body: JSON.stringify({
        model: cfg.aiModel.trim() || "gpt-4o-mini",
        messages: [
          { role: "system", content: ASK_SYSTEM },
          { role: "user", content: buildAskPrompt(q, rows) },
        ],
        temperature: 0.2,
        max_tokens: 900,
      }),
    }),
    45_000,
  );
  if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return json.choices?.[0]?.message?.content?.trim() || "AI 返回为空";
}
