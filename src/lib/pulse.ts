import fs from "node:fs";
import path from "node:path";
import { globalSingleton } from "./shared";
import { queryBuyPoints, queryRecentTitles, type BuyPoint, type RecentTitleRow } from "./db";

/**
 * 热点异动雷达：对 SQLite 里持续落库的标题做关键词速度检测。
 * 原理：把近 1 小时新增条目的关键词频次，对比过去 24 小时的每小时基线，
 * 速度倍数 × 规模 × 跨平台数 = 异动分。热点在爬上热榜之前，
 * 往往已经在多个源里同时加速出现 —— 这就是「快人一步」的数学形态。
 */

export interface PulseSpike {
  token: string;
  /** 近 1 小时命中条目数 */
  recent: number;
  /** 过去 24h 每小时基线 */
  baseline: number;
  /** 速度倍数 recent / baseline */
  velocity: number;
  /** 覆盖平台数 */
  platforms: string[];
  score: number;
  /** 近 24 小时逐小时命中数（火花线） */
  hourly: number[];
  samples: Array<{ title: string; url: string; source: string; at: number }>;
}

export interface PulsePayload {
  updatedAt: string;
  windowMinutes: number;
  itemsScanned: number;
  spikes: PulseSpike[];
  buyPoints: BuyPoint[];
}

/* ——— 分词 ———
 * 中文无空格：取 2-4 字滑窗 n-gram + 英文单词。
 * 纯统计去噪：停用词表 + 后续「长词吞并短词」规则。 */

const STOP = new Set([
  "的", "了", "是", "在", "我", "你", "他", "她", "它", "这", "那", "都", "被", "把",
  "一个", "什么", "怎么", "为什么", "可以", "自己", "没有", "现在", "已经", "还是",
  "就是", "不是", "如何", "大家", "我们", "你们", "他们", "以及", "关于", "因为",
  "所以", "但是", "如果", "这个", "那个", "有人", "有没", "一下", "为何", "哪个",
  "视频", "图片", "回复", "评论", "热搜", "热榜", "更新", "发布", "官方", "今天",
  "昨天", "明天", "今日", "每日", "最新", "突发", "快讯", "消息", "新闻", "报道",
  "以来", "官员", "政府", "表示", "记者", "当地", "时间", "地区", "进行", "开展",
  "举行", "召开", "发生", "造成", "可能", "或将", "有关", "部门", "公司", "市场",
  "项目", "问题", "服务", "平台", "用户", "数据", "系统", "技术", "产品", "行业",
  "企业", "工作", "建设", "发展", "国家", "全国", "全球", "世界", "中国", "美国",
  "宣布", "透露", "指出", "认为", "预计", "计划", "同比", "环比", "亿元", "万元",
  "the", "and", "for", "with", "from", "that", "this", "have", "has", "was", "are",
  "you", "your", "not", "but", "all", "can", "will", "how", "what", "why", "when",
  "new", "top", "via", "show", "ask", "get", "use", "using", "now", "out", "more",
  "to", "of", "in", "on", "at", "it", "is", "be", "as", "by", "we", "us", "so",
  "do", "up", "no", "if", "or", "an", "my", "me", "am", "he", "she", "his", "her",
  "its", "our", "their", "they", "them", "than", "then", "there", "here", "who",
  "which", "were", "been", "being", "had", "did", "does", "just", "like", "make",
  "makes", "made", "over", "after", "before", "about", "into", "one", "two", "first",
  "company", "people", "time", "year", "years", "day", "days", "week", "world",
  "today", "says", "said", "million", "billion", "percent", "video", "watch",
  "take", "taken", "took", "power", "behind", "south", "north", "east", "west",
  "air", "water", "home", "back", "down", "off", "own", "only", "some", "most",
  "many", "much", "very", "still", "even", "also", "well", "good", "best", "big",
  "small", "long", "short", "high", "low", "next", "last", "never", "ever",
  "again", "real", "right", "left", "open", "free", "full", "need", "needs",
  "want", "way", "ways", "come", "comes", "coming", "going", "gone", "look",
  "looking", "see", "seen", "think", "know", "known", "work", "works", "working",
  "life", "live", "man", "men", "woman", "women", "war", "end", "start", "stop",
  "run", "running", "help", "keep", "keeps", "let", "lets", "put", "say",
  "saying", "tell", "told", "asked", "call", "called", "find", "found", "give",
  "given", "getting", "got", "extension", "report", "reports", "update",
  "updates", "may", "might", "could", "should", "would", "must", "every",
  "against", "under", "between", "during", "without", "around", "through",
  "million", "state", "states", "city", "country", "government", "president",
]);

/** 高频却无信息量的 2 字缩写白名单之外，过短英文词直接丢弃 */
const SHORT_EN_OK = new Set(["ai", "ar", "vr", "xr", "5g", "6g", "ip", "os", "ui"]);

function tokenize(title: string): Set<string> {
  const tokens = new Set<string>();
  const lower = title.toLowerCase();

  /* 英文/数字词（含 gpt-5、iphone17 这类型号）；两字母词只留缩写白名单 */
  for (const m of lower.matchAll(/[a-z][a-z0-9.\-]{1,23}/g)) {
    const w = m[0].replace(/[.-]+$/, "");
    if (STOP.has(w)) continue;
    /* 标题里混进的域名不是话题 */
    if (/\.(com|cn|net|org|io|co)\b/.test(w)) continue;
    if (w.length >= 3 || SHORT_EN_OK.has(w)) tokens.add(w);
  }

  /* 中文 n-gram：先切出连续汉字段，再取 2-4 字滑窗 */
  for (const seg of lower.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (let n = 2; n <= 4; n++) {
      for (let i = 0; i + n <= seg.length; i++) {
        const g = seg.slice(i, i + n);
        if (!STOP.has(g)) tokens.add(g);
      }
    }
  }
  return tokens;
}

/* ——— 异动计算 ——— */

const WINDOW_MIN = 60;
const BASELINE_HOURS = 24;

function computePulse(): PulsePayload {
  const rows = queryRecentTitles(BASELINE_HOURS + 1);
  const now = Date.now();
  const windowStart = now - WINDOW_MIN * 60_000;

  /* token → 命中条目（分近窗/基线两组，条目级去重） */
  interface Acc {
    recentRows: RecentTitleRow[];
    baseCount: number;
    hourly: number[];
  }
  const acc = new Map<string, Acc>();

  for (const row of rows) {
    const isRecent = row.firstSeen >= windowStart;
    const hourIdx = Math.min(
      BASELINE_HOURS - 1,
      Math.max(0, Math.floor((now - row.firstSeen) / 3_600_000)),
    );
    for (const token of tokenize(row.title)) {
      let a = acc.get(token);
      if (!a) {
        a = { recentRows: [], baseCount: 0, hourly: new Array(BASELINE_HOURS).fill(0) };
        acc.set(token, a);
      }
      a.hourly[hourIdx]++;
      if (isRecent) a.recentRows.push(row);
      else a.baseCount++;
    }
  }

  const spikes: PulseSpike[] = [];
  const spikeIds = new Map<string, Set<string>>();
  for (const [token, a] of acc) {
    const recent = a.recentRows.length;
    if (recent < 3) continue;
    /* 纯字母英文词天然高频，抬高门槛；带数字/连字符的型号词（gpt-5）不受限 */
    if (/^[a-z]+$/.test(token) && recent < 5) continue;
    const platforms = [...new Set(a.recentRows.map((r) => r.platform || r.source))];
    /* 单源刷屏不算全网异动 */
    const sources = new Set(a.recentRows.map((r) => r.source));
    if (sources.size < 2) continue;
    const baseline = a.baseCount / BASELINE_HOURS;
    const velocity = recent / Math.max(baseline, 0.5);
    if (velocity < 2.5) continue;
    const score = Math.round(
      velocity * Math.log2(1 + recent) * (1 + 0.25 * (platforms.length - 1)) * 10,
    );
    spikeIds.set(token, new Set(a.recentRows.map((r) => r.id)));
    spikes.push({
      token,
      recent,
      baseline: Math.round(baseline * 10) / 10,
      velocity: Math.round(velocity * 10) / 10,
      platforms: platforms.slice(0, 8),
      score,
      /* hourly[0]=最近一小时 → 翻转成时间正序画火花线 */
      hourly: [...a.hourly].reverse(),
      samples: a.recentRows
        .sort((x, y) => (y.heat ?? 0) - (x.heat ?? 0) || y.firstSeen - x.firstSeen)
        .slice(0, 3)
        .map((r) => ({ title: r.title, url: r.url, source: r.source, at: r.firstSeen })),
    });
  }

  /* 同事件去重：n-gram 分词会让「中国经济」「国经」「经济」同时上榜。
   * 不看字符串包含（跨词碎片查不出来），看命中条目集合——
   * 两个词的近窗命中重叠 ≥70% 就是同一簇事件，留分高且更长的那个。 */
  spikes.sort((a, b) => b.score - a.score || b.token.length - a.token.length);
  const kept: PulseSpike[] = [];
  for (const s of spikes) {
    const ids = spikeIds.get(s.token);
    const redundant = kept.some((k) => {
      const kids = spikeIds.get(k.token);
      if (!ids || !kids) return false;
      let shared = 0;
      for (const id of ids) if (kids.has(id)) shared++;
      return shared / Math.min(ids.size, kids.size) >= 0.7;
    });
    if (!redundant) kept.push(s);
    if (kept.length >= 40) break;
  }

  return {
    updatedAt: new Date().toISOString(),
    windowMinutes: WINDOW_MIN,
    itemsScanned: rows.length,
    spikes: kept,
    buyPoints: queryBuyPoints().slice(0, 30),
  };
}

/* ——— 缓存 ——— */

interface Slot {
  value: PulsePayload | null;
  expiresAt: number;
}

function slot(): Slot {
  return globalSingleton<Slot>("__shishi_pulse", () => ({ value: null, expiresAt: 0 }));
}

export function getPulse(): PulsePayload {
  const s = slot();
  const now = Date.now();
  if (s.value && s.expiresAt > now) return s.value;
  s.value = computePulse();
  s.expiresAt = now + 3 * 60_000;
  return s.value;
}

/* ——— 异动推送（keep-warm 周期里调用） ——— */

const SEEN_FILE = path.join(process.cwd(), ".data", "pulse-seen.json");
/** 同一个词 12 小时内只推一次 */
const COOLDOWN_MS = 12 * 3_600_000;
/** 达到这个分才值得打扰用户 */
const PUSH_SCORE = 120;
/** 价格分位低于该值且当前价 < 历史最低 ×1.02 时推送 */
const PUSH_PERCENTILE = 3;

function loadSeen(): Record<string, number> {
  try {
    return JSON.parse(fs.readFileSync(SEEN_FILE, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

function saveSeen(seen: Record<string, number>): void {
  try {
    fs.mkdirSync(path.dirname(SEEN_FILE), { recursive: true });
    fs.writeFileSync(SEEN_FILE, JSON.stringify(seen));
  } catch {
    /* 写盘失败下轮重推，可接受 */
  }
}

export async function scanPulseAlerts(): Promise<void> {
  const { notifyChannels, notify } = await import("./notify");
  if (notifyChannels().length === 0) return;

  const payload = getPulse();
  const now = Date.now();
  const seen = loadSeen();
  for (const k of Object.keys(seen)) if (now - seen[k] > COOLDOWN_MS) delete seen[k];

  /* 关键词异动 */
  for (const s of payload.spikes.slice(0, 10)) {
    if (s.score < PUSH_SCORE) continue;
    const key = `kw:${s.token}`;
    if (seen[key]) continue;
    seen[key] = now;
    await notify(
      `🚨 热点异动：${s.token}`,
      `1 小时内 ${s.recent} 条提及（基线 ${s.baseline}/h，${s.velocity}× 加速）\n` +
        `覆盖：${s.platforms.slice(0, 5).join(" / ")}\n` +
        s.samples.map((x) => `· ${x.title.slice(0, 40)}`).join("\n"),
      "http://localhost:3008/pulse",
    ).catch(() => {});
  }

  /* 历史低价买点 */
  for (const b of payload.buyPoints.slice(0, 10)) {
    if (b.percentile > PUSH_PERCENTILE || b.current > b.min * 1.02) continue;
    const key = `bp:${b.productId}`;
    if (seen[key]) continue;
    seen[key] = now;
    await notify(
      `💎 历史低价：${b.name}`,
      `当前 ¥${b.current}，处于 ${b.spanDays} 天历史区间最低 ${b.percentile}%（区间 ¥${b.min} ~ ¥${b.max}，${b.samples} 个样本）`,
      "http://localhost:3008/pulse",
    ).catch(() => {});
  }

  saveSeen(seen);
}
