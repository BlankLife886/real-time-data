/**
 * 股票行情：腾讯公开行情接口（qt.gtimg.cn / web.ifzq.gtimg.cn），无需密钥。
 * 响应为 GBK 编码，用 TextDecoder("gbk") 解码。
 * 行情缓存 10s，分时/日K 缓存 60s，搜索缓存 10 分钟。
 */

import { globalSingleton } from "@/lib/shared";

const UA = "Mozilla/5.0 DailyShishi/2.1 (stock quotes; personal learning)";
const gbk = new TextDecoder("gbk");

export interface StockQuote {
  code: string;
  name: string;
  price: number;
  prevClose: number;
  open: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  /** 成交量（手/股） */
  volume: number;
  /** 成交额（万元） */
  amount: number;
  /** 换手率 % */
  turnover: number;
  /** 市盈率 */
  pe: number;
  /** 总市值（亿） */
  marketCap: number;
  /** 行情时间戳原文 */
  time: string;
}

export interface StockSearchHit {
  code: string;
  name: string;
  market: string;
}

export interface MinutePoint {
  /** HHMM */
  t: string;
  price: number;
}

export interface DayKPoint {
  date: string;
  open: number;
  close: number;
  high: number;
  low: number;
  volume: number;
}

export interface StockChart {
  code: string;
  date: string;
  prevClose: number;
  minute: MinutePoint[];
  days: DayKPoint[];
}

async function fetchGbk(url: string): Promise<string> {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
    headers: { "User-Agent": UA, Referer: "https://gu.qq.com/" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return gbk.decode(await res.arrayBuffer());
}

const num = (s: string | undefined): number => {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/** 代码白名单校验，防止把任意参数拼进上游 URL（hf_ 为外盘商品期货） */
export function isValidCode(code: string): boolean {
  return (
    /^(sh|sz|hk|us)[A-Za-z0-9.]{1,12}$/.test(code) ||
    /^hf_[A-Z]{1,8}$/.test(code)
  );
}

/**
 * 外盘商品行情（hf_GC 纽约黄金 / hf_CL 原油等）。
 * 字段与股票完全不同：price, changePct, buy, sell, high, low, time,
 * prevSettle, open, ..., date, name
 */
function parseCommodityLine(code: string, raw: string): StockQuote | null {
  const f = raw.split(",");
  if (f.length < 14 || !f[13]) return null;
  const price = num(f[0]);
  const changePct = num(f[1]);
  const prevClose = num(f[7]) || price / (1 + changePct / 100);
  return {
    code,
    name: f[13],
    price,
    prevClose,
    open: num(f[8]),
    change: Number((price - prevClose).toFixed(2)),
    changePct,
    high: num(f[4]),
    low: num(f[5]),
    volume: 0,
    amount: 0,
    turnover: 0,
    pe: 0,
    marketCap: 0,
    time: `${f[12] ?? ""} ${f[6] ?? ""}`.trim(),
  };
}

function parseQuoteLine(line: string): StockQuote | null {
  const m = /v_([A-Za-z0-9._]+)="([^"]*)"/.exec(line);
  if (!m) return null;
  const code = m[1];
  if (code.startsWith("hf_")) return parseCommodityLine(code, m[2]);
  const f = m[2].split("~");
  if (f.length < 40 || !f[1]) return null;
  return {
    code,
    name: f[1],
    price: num(f[3]),
    prevClose: num(f[4]),
    open: num(f[5]),
    volume: num(f[36]) || num(f[6]),
    change: num(f[31]),
    changePct: num(f[32]),
    high: num(f[33]),
    low: num(f[34]),
    amount: num(f[37]),
    turnover: num(f[38]),
    pe: num(f[39]),
    marketCap: num(f[45]),
    time: f[30] ?? "",
  };
}

type QuoteSlot = {
  data: StockQuote[];
  expiresAt: number;
  inflight: Promise<StockQuote[]> | null;
};
// 跨路由共享 + SWR：行情接口偶发 3-4s 慢响应，若同步等待会拖垮首页 SSR
const quoteCache = globalSingleton<Map<string, QuoteSlot>>(
  "__shishi_quotes",
  () => new Map(),
);
/** 过期行情的可用时限：盘中指数几分钟内的旧值仍可先展示 */
const QUOTE_STALE_MAX_MS = 5 * 60_000;

async function fetchQuotes(valid: string[], key: string): Promise<StockQuote[]> {
  const text = await fetchGbk(`https://qt.gtimg.cn/q=${key}`);
  const quotes: StockQuote[] = [];
  for (const line of text.split(";")) {
    const q = parseQuoteLine(line);
    if (q) quotes.push(q);
  }
  // 保持请求顺序
  quotes.sort((a, b) => valid.indexOf(a.code) - valid.indexOf(b.code));
  return quotes;
}

export async function getQuotes(codes: string[]): Promise<StockQuote[]> {
  const valid = [...new Set(codes.filter(isValidCode))].slice(0, 60);
  if (valid.length === 0) return [];
  const key = valid.join(",");
  const slot = quoteCache.get(key) ?? {
    data: [],
    expiresAt: 0,
    inflight: null,
  };
  quoteCache.set(key, slot);
  const now = Date.now();

  if (slot.expiresAt > now) return slot.data;

  const refresh = () => {
    slot.inflight ??= fetchQuotes(valid, key)
      .then((quotes) => {
        slot.data = quotes;
        slot.expiresAt = Date.now() + 10_000;
        return quotes;
      })
      .finally(() => {
        slot.inflight = null;
      });
    return slot.inflight;
  };

  // 旧值仍在可用时限内：立即返回旧值，后台刷新（SWR）
  if (slot.data.length > 0 && slot.expiresAt > now - QUOTE_STALE_MAX_MS) {
    void refresh().catch(() => {});
    return slot.data;
  }
  return refresh();
}

const searchCache = new Map<
  string,
  { data: StockSearchHit[]; expiresAt: number }
>();

function decodeUnicodeEscapes(s: string): string {
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
    String.fromCharCode(parseInt(h, 16)),
  );
}

export async function searchStocks(q: string): Promise<StockSearchHit[]> {
  const query = q.trim().slice(0, 20);
  if (!query) return [];
  const hit = searchCache.get(query);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const text = await fetchGbk(
    `https://smartbox.gtimg.cn/s3/?v=2&q=${encodeURIComponent(query)}&t=all`,
  );
  const m = /="([^"]*)"/.exec(text);
  const hits: StockSearchHit[] = [];
  if (m && m[1] && m[1] !== "N;") {
    for (const entry of m[1].split("^")) {
      const p = entry.split("~");
      if (p.length < 3) continue;
      const market = p[0];
      if (!["sh", "sz", "hk", "us"].includes(market)) continue;
      // 美股代码可能带 .OQ/.N 后缀，行情接口不需要
      const raw = p[1].split(".")[0];
      const code = `${market}${raw}`;
      if (!isValidCode(code)) continue;
      hits.push({ code, name: decodeUnicodeEscapes(p[2]), market });
    }
  }
  const data = hits.slice(0, 10);
  searchCache.set(query, { data, expiresAt: Date.now() + 10 * 60_000 });
  return data;
}

const chartCache = new Map<string, { data: StockChart; expiresAt: number }>();

interface MinuteApiResp {
  data?: Record<
    string,
    {
      data?: { date?: string; data?: string[] };
      qt?: Record<string, string[]>;
    }
  >;
}

interface KlineApiResp {
  data?: Record<
    string,
    { day?: string[][]; qfqday?: string[][] } & Record<string, unknown>
  >;
}

export async function getChart(code: string): Promise<StockChart> {
  if (!isValidCode(code)) throw new Error("非法代码");
  const hit = chartCache.get(code);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const headers = { "User-Agent": UA, Referer: "https://gu.qq.com/" };
  const [minRes, kRes] = await Promise.all([
    fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`,
      { cache: "no-store", headers, signal: AbortSignal.timeout(12_000) },
    ),
    fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,,,90,qfq`,
      { cache: "no-store", headers, signal: AbortSignal.timeout(12_000) },
    ),
  ]);

  const minute: MinutePoint[] = [];
  let date = "";
  let prevClose = 0;
  if (minRes.ok) {
    const j = (await minRes.json()) as MinuteApiResp;
    const d = j.data?.[code];
    date = d?.data?.date ?? "";
    const qt = d?.qt?.[code];
    if (qt) prevClose = num(qt[4]);
    for (const row of d?.data?.data ?? []) {
      const [t, price] = row.split(" ");
      if (t && price) minute.push({ t, price: num(price) });
    }
  }

  const days: DayKPoint[] = [];
  if (kRes.ok) {
    const j = (await kRes.json()) as KlineApiResp;
    const k = j.data?.[code];
    const rows = (k?.qfqday ?? k?.day ?? []) as string[][];
    for (const r of rows) {
      if (r.length < 6) continue;
      days.push({
        date: r[0],
        open: num(r[1]),
        close: num(r[2]),
        high: num(r[3]),
        low: num(r[4]),
        volume: num(r[5]),
      });
    }
  }

  const data: StockChart = { code, date, prevClose, minute, days };
  chartCache.set(code, { data, expiresAt: Date.now() + 60_000 });
  return data;
}

/** 默认关注列表（含黄金/原油商品行情） */
export const DEFAULT_INDICES = [
  "sh000001",
  "sz399001",
  "sz399006",
  "hkHSI",
  "usDJI",
  "usIXIC",
  "hf_GC",
  "hf_CL",
];

export const DEFAULT_WATCHLIST = [
  "sh600519",
  "sz300750",
  "sh601318",
  "hk00700",
  "hk09988",
  "usAAPL",
  "usNVDA",
  "usTSLA",
  "usMSFT",
  "usGOOG",
];
