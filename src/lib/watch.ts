import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { globalSingleton, withTimeout } from "./shared";
import { notify, notifyChannels } from "./notify";

/**
 * 订阅规则引擎：用户自定义监控条件，后台定期扫描已聚合的数据，
 * 命中即走统一推送通道（notify.ts），并记录到命中日志。
 *
 * 三类规则：
 *  - news   新闻/热榜标题含关键词
 *  - xianyu 闲鱼池内商品：标题含关键词 且 价格 ≤ 上限
 *  - arb    套利：跨源价差比例 ≥ 阈值（可限定品牌）
 *
 * 扫描只读各数据层的内存缓存（不额外回源），每 3 分钟一轮；
 * 规则/命中/去重集持久化在 .data/，跨重启不重复轰炸。
 */

export type WatchType = "news" | "xianyu" | "arb";

export interface WatchRule {
  id: string;
  type: WatchType;
  enabled: boolean;
  /** news/xianyu：标题关键词（必填）；arb：可选品牌名 */
  keyword: string;
  /** xianyu：价格上限（元） */
  maxPrice: number | null;
  /** arb：跨源价差比例阈值（0.2 = 20%） */
  minSpreadPct: number | null;
  createdAt: string;
  lastHitAt: string | null;
  hitCount: number;
}

export interface WatchHit {
  at: string;
  ruleId: string;
  ruleLabel: string;
  type: WatchType;
  title: string;
  detail: string;
  url: string;
  /** 推送结果摘要，如 bark✓ tg✗；空 = 未配置通道 */
  pushed: string;
}

export interface WatchPayload {
  rules: WatchRule[];
  hits: WatchHit[];
  channels: string[];
  lastScanAt: string | null;
  scanning: boolean;
}

/* ——— 持久化 ——— */

const DIR = path.join(process.cwd(), ".data");
const RULES_FILE = path.join(DIR, "watch-rules.json");
const SEEN_FILE = path.join(DIR, "watch-seen.json");
const HITS_FILE = path.join(DIR, "watch-hits.json");

const MAX_RULES = 50;
const MAX_HITS = 200;
const MAX_SEEN_PER_RULE = 800;

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}

interface WatchState {
  rules: WatchRule[];
  /** ruleId -> 已提醒过的条目 id 列表 */
  seen: Record<string, string[]>;
  hits: WatchHit[];
  lastScanAt: string | null;
  scanning: boolean;
  timer: ReturnType<typeof setInterval> | null;
}

function state(): WatchState {
  return globalSingleton<WatchState>("__shishi_watch", () => ({
    rules: readJson<WatchRule[]>(RULES_FILE, []),
    seen: readJson<Record<string, string[]>>(SEEN_FILE, {}),
    hits: readJson<WatchHit[]>(HITS_FILE, []),
    lastScanAt: null,
    scanning: false,
    timer: null,
  }));
}

function persist(st: WatchState): void {
  writeJson(RULES_FILE, st.rules);
  writeJson(SEEN_FILE, st.seen);
  writeJson(HITS_FILE, st.hits.slice(0, MAX_HITS));
}

/* ——— 规则 CRUD ——— */

export function listWatch(): WatchPayload {
  const st = state();
  return {
    rules: st.rules,
    hits: st.hits.slice(0, MAX_HITS),
    channels: notifyChannels(),
    lastScanAt: st.lastScanAt,
    scanning: st.scanning,
  };
}

export function addRule(input: {
  type: WatchType;
  keyword?: string;
  maxPrice?: number | null;
  minSpreadPct?: number | null;
}): WatchRule | { error: string } {
  const st = state();
  if (st.rules.length >= MAX_RULES) return { error: `规则上限 ${MAX_RULES} 条` };
  const keyword = (input.keyword ?? "").trim().slice(0, 40);
  if ((input.type === "news" || input.type === "xianyu") && !keyword)
    return { error: "该类型规则需要关键词" };
  if (input.type === "arb" && !(typeof input.minSpreadPct === "number" && input.minSpreadPct > 0))
    return { error: "套利规则需要价差比例阈值" };
  const rule: WatchRule = {
    id: randomUUID().slice(0, 8),
    type: input.type,
    enabled: true,
    keyword,
    maxPrice:
      typeof input.maxPrice === "number" && input.maxPrice > 0 ? input.maxPrice : null,
    minSpreadPct:
      typeof input.minSpreadPct === "number" && input.minSpreadPct > 0
        ? Math.min(5, input.minSpreadPct)
        : null,
    createdAt: new Date().toISOString(),
    lastHitAt: null,
    hitCount: 0,
  };
  st.rules.unshift(rule);
  persist(st);
  return rule;
}

export function toggleRule(id: string): boolean {
  const st = state();
  const r = st.rules.find((x) => x.id === id);
  if (!r) return false;
  r.enabled = !r.enabled;
  persist(st);
  return true;
}

export function deleteRule(id: string): boolean {
  const st = state();
  const before = st.rules.length;
  st.rules = st.rules.filter((x) => x.id !== id);
  delete st.seen[id];
  persist(st);
  return st.rules.length < before;
}

/* ——— 扫描 ——— */

export function ruleLabel(r: WatchRule): string {
  if (r.type === "news") return `新闻 ·「${r.keyword}」`;
  if (r.type === "xianyu")
    return `闲鱼 ·「${r.keyword}」${r.maxPrice ? ` ≤ ¥${r.maxPrice}` : ""}`;
  return `套利 · 价差 ≥ ${Math.round((r.minSpreadPct ?? 0) * 100)}%${
    r.keyword ? ` ·「${r.keyword}」` : ""
  }`;
}

interface Candidate {
  id: string;
  title: string;
  detail: string;
  url: string;
}

async function candidatesFor(rule: WatchRule): Promise<Candidate[]> {
  const kw = rule.keyword.toLowerCase();

  if (rule.type === "news") {
    const { getNews } = await import("./news");
    const payload = await withTimeout(getNews(), 20_000);
    return payload.items
      .filter((it) => it.title.toLowerCase().includes(kw))
      .slice(0, 30)
      .map((it) => ({
        id: it.id,
        title: it.title,
        detail: `${it.source} · ${it.kind === "hot" ? "热榜" : "新闻"}`,
        url: it.link,
      }));
  }

  if (rule.type === "xianyu") {
    const { getXianyu } = await import("./xianyu");
    const payload = getXianyu();
    return payload.items
      .filter(
        (it) =>
          it.title.toLowerCase().includes(kw) &&
          (rule.maxPrice === null || (it.price !== null && it.price <= rule.maxPrice)),
      )
      .slice(0, 30)
      .map((it) => ({
        id: it.id,
        title: it.title.slice(0, 60),
        detail: `¥${it.price ?? "?"} · ${it.area || "未知"} · ${it.want} 想要`,
        url: it.url,
      }));
  }

  /* arb：跨源价差达到阈值 */
  const { getArbitrage } = await import("./arbitrage");
  const payload = await withTimeout(getArbitrage(), 20_000);
  const min = rule.minSpreadPct ?? 0.2;
  return payload.groups
    .filter(
      (g) =>
        g.crossSource &&
        g.crossSpreadPct >= min &&
        (!rule.keyword || g.brand.toLowerCase().includes(kw)),
    )
    .slice(0, 20)
    .map((g) => ({
      /* 价差每上一个 5% 台阶允许再次提醒 */
      id: `${g.key}|${Math.floor(g.crossSpreadPct * 20)}`,
      title: g.label,
      detail: `最低 ¥${g.low}（${g.lowStore}）· 跨源价差 ¥${g.crossSpread}（${(
        g.crossSpreadPct * 100
      ).toFixed(0)}%）`,
      url: "http://localhost:3008/arb",
    }));
}

/** 扫一轮所有启用规则；首轮只记基线不推送（避免开机轰炸历史数据） */
export async function scanWatchRules(): Promise<{ hits: number }> {
  const st = state();
  if (st.scanning) return { hits: 0 };
  st.scanning = true;
  let hitCount = 0;
  try {
    for (const rule of st.rules) {
      if (!rule.enabled) continue;
      let candidates: Candidate[] = [];
      try {
        candidates = await candidatesFor(rule);
      } catch {
        continue;
      }
      const seen = st.seen[rule.id] ?? [];
      const seenSet = new Set(seen);
      /* 该规则第一次扫描：只记基线 */
      const baseline = !(rule.id in st.seen);
      const fresh = candidates.filter((c) => !seenSet.has(c.id));
      for (const c of candidates) if (!seenSet.has(c.id)) seen.push(c.id);
      st.seen[rule.id] = seen.slice(-MAX_SEEN_PER_RULE);
      if (baseline || fresh.length === 0) continue;

      for (const c of fresh.slice(0, 5)) {
        const label = ruleLabel(rule);
        let pushed = "";
        try {
          const results = await notify(`订阅命中 · ${label}`, `${c.title}\n${c.detail}`, c.url);
          pushed = results.map((r) => `${r.channel}${r.ok ? "✓" : "✗"}`).join(" ");
        } catch {
          pushed = "推送失败";
        }
        st.hits.unshift({
          at: new Date().toISOString(),
          ruleId: rule.id,
          ruleLabel: label,
          type: rule.type,
          title: c.title,
          detail: c.detail,
          url: c.url,
          pushed,
        });
        hitCount += 1;
      }
      rule.hitCount += fresh.length;
      rule.lastHitAt = new Date().toISOString();
    }
    st.hits = st.hits.slice(0, MAX_HITS);
    st.lastScanAt = new Date().toISOString();
    persist(st);
  } finally {
    st.scanning = false;
  }
  return { hits: hitCount };
}

const SCAN_INTERVAL = 3 * 60_000;

/** 启动周期扫描（instrumentation 调用，一进程一次） */
export function startWatchScanner(): void {
  const st = state();
  if (st.timer) return;
  st.timer = setInterval(() => {
    void scanWatchRules().catch(() => {});
  }, SCAN_INTERVAL);
  st.timer.unref();
  /* 开机 90 秒后先扫一轮建立基线（等预热把缓存填上） */
  const t = setTimeout(() => {
    void scanWatchRules().catch(() => {});
  }, 90_000);
  t.unref();
}
