import { globalSingleton, withTimeout } from "./shared";
import { loadNotifyConfig } from "./notify";

/**
 * AI 智能简报：把全站各源快照压缩成一份「素材」，
 * 交给 AI 输出分析师级早晚报（识别跨平台传播的同一事件、给出为什么值得关注）。
 * 页面端用浏览器里配置的 AI（走 /api/ai digest 任务），
 * 机器人和定时推送用服务端 AI 配置（设置页「机器人 AI 对话」）。
 */

async function safe<T>(p: Promise<T>): Promise<T | null> {
  return withTimeout(p, 15_000).catch(() => null);
}

/** 汇集素材：新闻标题 + 异动词 + GitHub + 套利 + 价格急跌，压到 8K 字内 */
export async function buildBriefMaterial(): Promise<string> {
  const [news, pulse, github, arb] = await Promise.all([
    safe(import("./news").then((m) => m.getNews())),
    safe(Promise.resolve().then(async () => (await import("./pulse")).getPulse())),
    safe(import("./github").then((m) => m.getGithub("day", "stars"))),
    safe(import("./arbitrage").then((m) => m.getArbitrage())),
  ]);

  const parts: string[] = [];

  if (news?.items.length) {
    const arts = news.items.filter((i) => i.kind === "article").slice(0, 30);
    parts.push(
      "## 近24小时新闻标题",
      ...arts.map((i) => `- ${i.title}（${i.source}）`),
    );
    const hots = news.items.filter((i) => i.kind === "hot").slice(0, 15);
    if (hots.length)
      parts.push("## 各平台热榜", ...hots.map((i) => `- ${i.title}（${i.source}）`));
  }

  if (pulse?.spikes.length) {
    parts.push(
      "## 关键词异动（近1小时相对24h基线的加速词）",
      ...pulse.spikes
        .slice(0, 10)
        .map(
          (s) =>
            `- ${s.token}：${s.velocity}× 加速，${s.recent} 条/时，覆盖 ${s.platforms.slice(0, 4).join("/")}`,
        ),
    );
  }

  if (github?.repos.length) {
    parts.push(
      "## GitHub 今日热门",
      ...github.repos
        .slice(0, 10)
        .map((r) => `- ${r.fullName}（★${r.stars}，${r.language || "N/A"}）：${r.description.slice(0, 60)}`),
    );
  }

  if (arb?.groups.length) {
    const cross = arb.groups.filter((g) => g.crossSource).slice(0, 5);
    if (cross.length)
      parts.push(
        "## AI订阅卡跨源价差",
        ...cross.map(
          (g) => `- ${g.label}：最低¥${g.low}，跨源差 ${Math.round(g.crossSpreadPct * 100)}%`,
        ),
      );
  }

  return parts.join("\n").slice(0, 8000);
}

export const DIGEST_SYSTEM = [
  "你是一位每天为投资人和技术从业者写晨报的资深分析师。",
  "用户给出全网数据快照：新闻标题、各平台热榜、关键词异动（统计学加速信号）、GitHub 热门、AI订阅卡价差。",
  "请用中文输出一份简报，结构：",
  "【今日大势】一段话概括当天最重要的 1-2 条主线",
  "【焦点事件】3-5 条：每条一行标题 + 两三句为什么重要/可能怎么发展；如果多个来源/异动词指向同一事件，请合并并指出「多平台同时升温」",
  "【异动信号】从关键词异动里挑 2-3 个值得盯的，说明可能对应什么事件",
  "【技术风向】GitHub 热门里值得关注的 1-2 个项目",
  "【捡漏提示】如有明显价差机会提一句",
  "总长 500 字以内。克制、具体、不编造素材里没有的事实。",
].join("\n");

/* ——— 服务端生成（机器人 / 定时推送用） ——— */

interface Slot {
  value: { text: string; at: number } | null;
  inflight: Promise<string> | null;
}

function slot(): Slot {
  return globalSingleton<Slot>("__shishi_brief", () => ({ value: null, inflight: null }));
}

export function serverAiConfigured(): boolean {
  const cfg = loadNotifyConfig();
  return Boolean(cfg.aiBase.trim() && cfg.aiKey.trim());
}

/** 用服务端 AI 配置生成简报，30 分钟缓存；未配置 AI 时抛错 */
export async function serverBrief(): Promise<string> {
  const s = slot();
  const now = Date.now();
  if (s.value && now - s.value.at < 30 * 60_000) return s.value.text;
  if (s.inflight) return s.inflight;

  s.inflight = (async () => {
    const cfg = loadNotifyConfig();
    const base = cfg.aiBase.trim().replace(/\/+$/, "");
    if (!base || !cfg.aiKey.trim())
      throw new Error("服务端 AI 未配置（设置页「机器人 AI 对话」）");
    const material = await buildBriefMaterial();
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
            { role: "system", content: DIGEST_SYSTEM },
            { role: "user", content: material },
          ],
          temperature: 0.3,
          max_tokens: 1200,
        }),
      }),
      60_000,
    );
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("AI 返回为空");
    s.value = { text, at: Date.now() };
    return text;
  })().finally(() => {
    s.inflight = null;
  });
  return s.inflight;
}
