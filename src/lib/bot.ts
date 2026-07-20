import { loadNotifyConfig } from "./notify";
import { withTimeout } from "./shared";

/**
 * 机器人指令引擎：飞书长连接机器人收到的文字都交到这里。
 * 设计原则：指令优先精确匹配；不认识的话术如果配置了 AI 就转 AI 对话，
 * 否则回帮助文案。所有数据来自本站已有聚合层，即问即答。
 */

const HELP = `我能帮你查数据、订监控、发报告：

📊 查数据
· 报告 —— 当前全站数据快照
· 简报 —— AI 分析师级简报（需配置服务端 AI）
· 异动 —— 关键词加速信号（热点提前量）
· 问 <问题> —— 对全站数据库自然语言问答
· 新闻 / 热榜 —— 最新热点
· github —— 今日 GitHub 热门
· 套利 —— 跨源套利机会 Top
· 闲鱼 <关键词> —— 闲鱼池内搜索
· 招聘 <关键词> —— 全网职位搜索
· 需求 <关键词> —— 全网客户需求线索
· 股票 <代码> —— 行情（如 股票 sh600519）

🔔 订监控（命中自动推送到所有已配置通道）
· 订阅 新闻 <关键词>
· 订阅 闲鱼 <关键词> <价格上限>
· 订阅 套利 <价差百分比>
· 订阅列表 / 删除订阅 <编号>

其他任意话术：配置了 AI 后可以直接和我聊天。`;

function fmtNum(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}w` : String(n);
}

/* ——— 各指令实现 ——— */

async function cmdNews(): Promise<string> {
  const { getNews } = await import("./news");
  const news = await getNews();
  const arts = news.items.filter((i) => i.kind === "article").slice(0, 10);
  if (!arts.length) return "暂时没有新闻数据，稍后再试。";
  return [
    "📰 最新热点：",
    ...arts.map((i, n) => `${n + 1}. ${i.title.slice(0, 44)}（${i.source}）\n${i.link}`),
  ].join("\n");
}

async function cmdGithub(): Promise<string> {
  const { getGithub } = await import("./github");
  const gh = await getGithub("day", "stars");
  if (!gh.repos.length) return "GitHub 数据暂不可用。";
  return [
    "⭐ GitHub 今日热门：",
    ...gh.repos
      .slice(0, 8)
      .map(
        (r, n) =>
          `${n + 1}. ${r.fullName} ★${fmtNum(r.stars)}${r.language ? ` · ${r.language}` : ""}\n${r.description?.slice(0, 50) ?? ""}\n${r.url}`,
      ),
  ].join("\n");
}

async function cmdArb(): Promise<string> {
  const { getArbitrage } = await import("./arbitrage");
  const arb = await getArbitrage();
  const top = arb.groups.filter((g) => g.crossSource).slice(0, 6);
  if (!top.length) return "当前没有明显的跨源套利机会。";
  return [
    "💰 跨源套利机会：",
    ...top.map(
      (g, n) =>
        `${n + 1}. ${g.label}\n   最低 ¥${g.low}（${g.lowStore}）· 跨源差 ${Math.round(g.crossSpreadPct * 100)}% · 机会分 ${g.score}${g.persistHours > 0 ? ` · 已持续 ${g.persistHours}h` : ""}`,
    ),
    "详情看 /arb 页面",
  ].join("\n");
}

async function cmdXianyu(kw: string): Promise<string> {
  const { getXianyu } = await import("./xianyu");
  const payload = getXianyu();
  const kwLower = kw.toLowerCase();
  const hits = payload.items
    .filter((i) => i.title.toLowerCase().includes(kwLower))
    .sort((a, b) => b.want - a.want)
    .slice(0, 8);
  if (!hits.length)
    return `闲鱼池（${payload.items.length} 件）里没有「${kw}」，池子来自首页推荐流，冷门词建议去网页端用全站搜索。`;
  return [
    `🐟 闲鱼「${kw}」（池内 ${hits.length} 件命中）：`,
    ...hits.map(
      (i, n) =>
        `${n + 1}. ${i.title.slice(0, 30)}\n   ¥${i.price ?? "?"}${i.area ? ` · ${i.area}` : ""}${i.heat ? ` · ${i.heat}` : ""}\n${i.url}`,
    ),
  ].join("\n");
}

async function cmdJobs(kw: string): Promise<string> {
  const { getJobs } = await import("./jobs");
  const jobs = await getJobs();
  const kwLower = kw.toLowerCase();
  const hits = jobs.jobs
    .filter(
      (j) =>
        j.title.toLowerCase().includes(kwLower) ||
        j.company.toLowerCase().includes(kwLower) ||
        j.tags.some((t) => t.toLowerCase().includes(kwLower)),
    )
    .slice(0, 8);
  if (!hits.length) return `${jobs.total} 个职位里没有匹配「${kw}」的。`;
  return [
    `💼 招聘「${kw}」（${hits.length} 条）：`,
    ...hits.map(
      (j, n) =>
        `${n + 1}. ${j.title.slice(0, 36)}\n   ${j.company}${j.salary ? ` · ${j.salary}` : ""} · ${j.location.slice(0, 20)}\n${j.url}`,
    ),
  ].join("\n");
}

async function cmdLeads(kw: string): Promise<string> {
  const { searchLeads } = await import("./leads");
  const res = await searchLeads(kw);
  const hits = res.leads.slice(0, 8);
  if (!hits.length) return `没搜到「${kw}」相关的需求线索，换个更宽泛的词试试。`;
  return [
    `🎯 需求线索「${kw}」（共 ${res.total} 条）：`,
    ...hits.map(
      (l, n) =>
        `${n + 1}. [${l.intent}] ${l.title.slice(0, 40)}\n   ${l.source}${l.replies ? ` · ${l.replies}回复` : ""}\n${l.url}`,
    ),
  ].join("\n");
}

async function cmdStock(code: string): Promise<string> {
  const { getQuotes, isValidCode } = await import("./stocks");
  if (!isValidCode(code)) return `「${code}」不是有效代码，试试 sh600519 / sz000001 / hk00700 / usAAPL`;
  const [q] = await getQuotes([code]);
  if (!q) return "没拿到行情，稍后再试。";
  const arrow = q.changePct >= 0 ? "📈" : "📉";
  return `${arrow} ${q.name}（${q.code}）\n现价 ${q.price} ${q.changePct >= 0 ? "+" : ""}${q.changePct.toFixed(2)}%\n今开 ${q.open} · 最高 ${q.high} · 最低 ${q.low}`;
}

async function cmdSubList(): Promise<string> {
  const { listWatch, ruleLabel } = await import("./watch");
  const w = listWatch();
  if (!w.rules.length) return "还没有订阅规则。发「订阅 新闻 AI」这样的指令来创建。";
  return [
    `🔔 订阅规则（${w.rules.length} 条）：`,
    ...w.rules.map(
      (r, n) => `${n + 1}. ${ruleLabel(r)}${r.enabled ? "" : "（已停用）"}`,
    ),
    "发「删除订阅 <编号>」可删除",
  ].join("\n");
}

async function cmdSubAdd(rest: string): Promise<string> {
  const { addRule, ruleLabel } = await import("./watch");
  const parts = rest.trim().split(/\s+/);
  const kind = parts[0] ?? "";
  let result: ReturnType<typeof addRule>;
  if (kind === "新闻") {
    result = addRule({ type: "news", keyword: parts.slice(1).join(" ") });
  } else if (kind === "闲鱼") {
    const maybePrice = Number(parts[parts.length - 1]);
    const hasPrice = parts.length >= 3 && Number.isFinite(maybePrice);
    result = addRule({
      type: "xianyu",
      keyword: (hasPrice ? parts.slice(1, -1) : parts.slice(1)).join(" "),
      maxPrice: hasPrice ? maybePrice : null,
    });
  } else if (kind === "套利") {
    const pct = Number(parts[1]);
    result = addRule({
      type: "arb",
      minSpreadPct: Number.isFinite(pct) ? pct / 100 : null,
      keyword: parts.slice(2).join(" "),
    });
  } else {
    return "订阅格式：\n· 订阅 新闻 <关键词>\n· 订阅 闲鱼 <关键词> <价格上限>\n· 订阅 套利 <价差百分比>";
  }
  if ("error" in result) return `创建失败：${result.error}`;
  return `✅ 已创建订阅：${ruleLabel(result)}\n命中后会推送到你配置的全部通道。`;
}

async function cmdSubDel(idxText: string): Promise<string> {
  const { listWatch, deleteRule, ruleLabel } = await import("./watch");
  const w = listWatch();
  const idx = Number(idxText) - 1;
  const rule = w.rules[idx];
  if (!rule) return `编号无效，当前共 ${w.rules.length} 条，发「订阅列表」查看。`;
  deleteRule(rule.id);
  return `🗑 已删除：${ruleLabel(rule)}`;
}

/* ——— AI 自由对话 ——— */

async function chatAi(text: string): Promise<string | null> {
  const cfg = loadNotifyConfig();
  const base = cfg.aiBase.trim().replace(/\/+$/, "");
  if (!base || !cfg.aiKey.trim()) return null;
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
          {
            role: "system",
            content:
              "你是「时事数据站」的飞书助手，回答简洁、直接、中文。用户也可以用指令查数据（新闻/闲鱼/套利/招聘/需求/股票/订阅），必要时提醒他们发「帮助」。",
          },
          { role: "user", content: text },
        ],
        max_tokens: 800,
      }),
    }),
    30_000,
  );
  if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return json.choices?.[0]?.message?.content?.trim() || null;
}

/* ——— 入口 ——— */

export async function handleBotCommand(input: string): Promise<string> {
  const text = input.trim();
  const lower = text.toLowerCase();

  if (/^(帮助|help|\?|？)$/i.test(text)) return HELP;
  if (/^报告$/.test(text)) {
    const { buildReport } = await import("./report");
    return buildReport();
  }
  if (/^简报$/.test(text)) {
    const { serverBrief } = await import("./brief");
    return serverBrief();
  }
  if (/^异动$/.test(text)) {
    const { getPulse } = await import("./pulse");
    const p = getPulse();
    const top = p.spikes.slice(0, 8);
    if (!top.length) return "当前没有显著的关键词异动信号（需要几小时数据积累）。";
    return [
      "🚨 关键词异动 Top：",
      ...top.map(
        (s, n) =>
          `${n + 1}. ${s.token} —— ${s.velocity}× 加速，${s.recent} 条/时，覆盖 ${s.platforms.slice(0, 4).join("/")}（分 ${s.score}）`,
      ),
      "详情看 /pulse 页面",
    ].join("\n");
  }
  const ask = /^问\s+(.+)$/.exec(text);
  if (ask) {
    const { serverAsk } = await import("./ask");
    return serverAsk(ask[1]);
  }
  if (/^(新闻|热榜|热点)$/.test(text)) return cmdNews();
  if (/^(github|gh)$/i.test(lower)) return cmdGithub();
  if (/^套利$/.test(text)) return cmdArb();

  const xy = /^闲鱼\s+(.+)$/.exec(text);
  if (xy) return cmdXianyu(xy[1]);

  const job = /^(招聘|职位)\s+(.+)$/.exec(text);
  if (job) return cmdJobs(job[2]);

  const lead = /^(需求|线索)\s+(.+)$/.exec(text);
  if (lead) return cmdLeads(lead[2]);

  const stock = /^(股票|行情)\s+(\S+)$/.exec(text);
  if (stock) return cmdStock(stock[2]);

  if (/^订阅列表$/.test(text)) return cmdSubList();
  const subDel = /^删除订阅\s+(\d+)$/.exec(text);
  if (subDel) return cmdSubDel(subDel[1]);
  const subAdd = /^订阅\s+(.+)$/.exec(text);
  if (subAdd) return cmdSubAdd(subAdd[1]);

  /* 自由话术 → AI；没配 AI 就回帮助 */
  try {
    const ai = await chatAi(text);
    if (ai) return ai;
  } catch (e) {
    return `AI 对话出错：${e instanceof Error ? e.message : "未知错误"}\n\n${HELP}`;
  }
  return `没听懂这条指令。\n\n${HELP}`;
}
