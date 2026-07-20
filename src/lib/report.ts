import { withTimeout } from "./shared";

/**
 * 数据报告生成器：汇总各聚合源的当前快照，产出纯文本报告，
 * 供飞书/邮件定时推送和机器人「报告」指令复用。
 * 各源独立容错，谁挂了就跳过谁。
 */

function fmtTime(): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

async function safe<T>(p: Promise<T>): Promise<T | null> {
  return withTimeout(p, 15_000).catch(() => null);
}

export async function buildReport(): Promise<string> {
  const [news, github, arb, xianyu] = await Promise.all([
    safe(import("./news").then((m) => m.getNews())),
    safe(import("./github").then((m) => m.getGithub("day", "stars"))),
    safe(import("./arbitrage").then((m) => m.getArbitrage())),
    safe(import("./xianyu").then(async (m) => m.getXianyu())),
  ]);

  const parts: string[] = [`【时事数据报告】${fmtTime()}`];

  if (news?.items.length) {
    const top = news.items
      .filter((i) => i.kind === "article")
      .slice(0, 8);
    parts.push(
      "── 热点新闻 ──",
      ...top.map((i, n) => `${n + 1}. ${i.title.slice(0, 40)}（${i.source}）`),
    );
  }

  if (github?.repos?.length) {
    parts.push(
      "── GitHub 今日热门 ──",
      ...github.repos
        .slice(0, 5)
        .map(
          (r, n) =>
            `${n + 1}. ${r.fullName} ★${r.stars >= 1000 ? `${(r.stars / 1000).toFixed(1)}k` : r.stars}${r.language ? ` · ${r.language}` : ""}`,
        ),
    );
  }

  if (arb?.groups?.length) {
    const cross = arb.groups.filter((g) => g.crossSource).slice(0, 5);
    if (cross.length) {
      parts.push(
        "── 跨源套利机会 ──",
        ...cross.map(
          (g, n) =>
            `${n + 1}. ${g.label} 低¥${g.low} 跨源差${Math.round(g.crossSpreadPct * 100)}% 分${g.score}`,
        ),
      );
    }
  }

  if (xianyu?.items?.length) {
    const hot = [...xianyu.items]
      .filter((i) => i.price !== null)
      .sort((a, b) => b.want - a.want)
      .slice(0, 5);
    if (hot.length) {
      parts.push(
        "── 闲鱼热度榜 ──",
        ...hot.map(
          (i, n) => `${n + 1}. ${i.title.slice(0, 26)} ¥${i.price} ${i.heat || ""}`,
        ),
      );
    }
  }

  if (parts.length === 1) parts.push("（各数据源暂时无数据，稍后再试）");
  return parts.join("\n");
}
