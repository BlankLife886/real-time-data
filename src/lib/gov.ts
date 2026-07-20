import { globalSingleton, politeFetch, withTimeout } from "./shared";

/**
 * 政务公开数据层：
 * - 国务院政策文件库（sousuo.www.gov.cn 公开检索接口）：国务院文件 + 部门文件；
 * - 中国气象局全国预警（weather.cma.cn 官方公开接口）；
 * - 世界银行开放数据（api.worldbank.org）：中国宏观年度指标。
 * 全部免密钥公开接口。
 */

type Slot<T> = { value: T | null; expiresAt: number; inflight: Promise<T> | null };

function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const slot = globalSingleton<Slot<T>>(`__shishi_gov_${key}`, () => ({
    value: null,
    expiresAt: 0,
    inflight: null,
  }));
  const fresh = slot.value !== null && slot.expiresAt > Date.now();
  if (fresh) return Promise.resolve(slot.value as T);
  if (!slot.inflight) {
    slot.inflight = withTimeout(fetcher(), 15_000)
      .then((v) => {
        slot.value = v;
        slot.expiresAt = Date.now() + ttlMs;
        return v;
      })
      .finally(() => {
        slot.inflight = null;
      });
    slot.inflight.catch(() => {});
  }
  if (slot.value !== null) return Promise.resolve(slot.value);
  return slot.inflight;
}

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

/* ——— 国务院政策文件库 ——— */

export interface GovPolicy {
  title: string;
  url: string;
  /** 发文字号，如 国办函〔2026〕65号 */
  pcode: string;
  /** 发文机关 */
  org: string;
  /** 主题分类 */
  topic: string;
  /** 成文/发布日期（YYYY.MM.DD） */
  date: string;
  summary: string;
}

export interface GovPolicyPayload {
  updatedAt: string;
  /** 国务院文件（国发/国办发等） */
  gw: GovPolicy[];
  /** 部门文件（各部委） */
  bm: GovPolicy[];
}

interface GovSearchItem {
  title?: string;
  url?: string;
  pcode?: string;
  puborg?: string;
  childtype?: string;
  pubtimeStr?: string;
  summary?: string;
}

async function fetchPolicyList(t: string): Promise<GovPolicy[]> {
  const url = `https://sousuo.www.gov.cn/search-gov/data?t=${t}&q=&timetype=timeqb&sort=pubtime&sortType=1&searchfield=&p=1&n=20`;
  const res = await politeFetch(url, {
    headers: {
      Referer: "https://www.gov.cn/",
      Accept: "application/json",
      "User-Agent": BROWSER_UA,
    },
  });
  if (!res.ok) throw new Error(`gov.cn HTTP ${res.status}`);
  const json = (await res.json()) as {
    code?: number;
    searchVO?: { listVO?: GovSearchItem[] };
  };
  if (json.code !== 200) throw new Error(`gov.cn code=${json.code}`);
  return (json.searchVO?.listVO ?? [])
    .filter((it) => it.title && it.url)
    .map((it) => ({
      title: (it.title ?? "").trim(),
      url: it.url!,
      pcode: it.pcode ?? "",
      org: it.puborg ?? "",
      topic: (it.childtype ?? "").split("\\")[0] ?? "",
      date: it.pubtimeStr ?? "",
      summary: (it.summary ?? "").replace(/\s+/g, " ").slice(0, 200),
    }));
}

export function getGovPolicies(): Promise<GovPolicyPayload> {
  return cached("policies", 30 * 60_000, async () => {
    const [gw, bm] = await Promise.all([
      fetchPolicyList("zhengcelibrary_gw"),
      fetchPolicyList("zhengcelibrary_bm").catch(() => [] as GovPolicy[]),
    ]);
    return { updatedAt: new Date().toISOString(), gw, bm };
  });
}

/* ——— 中国气象局全国预警 ——— */

export type AlarmLevel = "红色" | "橙色" | "黄色" | "蓝色" | "白色" | "其他";

export interface CmaAlarm {
  id: string;
  title: string;
  headline: string;
  level: AlarmLevel;
  /** 灾种，如 冰雹/暴雨/大风 */
  kind: string;
  effective: string;
  description: string;
}

export interface CmaPayload {
  updatedAt: string;
  total: number;
  byLevel: Array<{ level: AlarmLevel; count: number }>;
  alarms: CmaAlarm[];
}

const LEVELS: AlarmLevel[] = ["红色", "橙色", "黄色", "蓝色", "白色"];

function parseLevel(headline: string): AlarmLevel {
  for (const l of LEVELS) if (headline.includes(l)) return l;
  return "其他";
}

function parseKind(headline: string): string {
  const m = /发布(.+?)(红色|橙色|黄色|蓝色|白色)预警/.exec(headline);
  return m ? m[1] : "";
}

export function getCmaAlarms(): Promise<CmaPayload> {
  return cached("cma", 10 * 60_000, async () => {
    const res = await politeFetch("https://weather.cma.cn/api/map/alarm", {
      headers: {
        Referer: "https://weather.cma.cn/",
        Accept: "application/json",
        "User-Agent": BROWSER_UA,
      },
    });
    if (!res.ok) throw new Error(`CMA HTTP ${res.status}`);
    const json = (await res.json()) as {
      code?: number;
      data?: Array<{
        id?: string;
        headline?: string;
        title?: string;
        effective?: string;
        description?: string;
      }>;
    };
    const rows = json.data ?? [];
    const alarms: CmaAlarm[] = rows
      .filter((r) => r.id && r.headline)
      .map((r) => ({
        id: r.id!,
        title: r.title ?? r.headline ?? "",
        headline: r.headline!,
        level: parseLevel(r.headline!),
        kind: parseKind(r.headline!),
        effective: r.effective ?? "",
        description: (r.description ?? "").slice(0, 300),
      }));
    // 等级排序：红 > 橙 > 黄 > 蓝，同级按时间新→旧
    const weight = (l: AlarmLevel) =>
      ({ 红色: 0, 橙色: 1, 黄色: 2, 蓝色: 3, 白色: 4, 其他: 5 })[l];
    alarms.sort(
      (a, b) => weight(a.level) - weight(b.level) || b.effective.localeCompare(a.effective),
    );
    const byLevel = LEVELS.map((level) => ({
      level,
      count: alarms.filter((a) => a.level === level).length,
    })).filter((x) => x.count > 0);
    return {
      updatedAt: new Date().toISOString(),
      total: alarms.length,
      byLevel,
      alarms: alarms.slice(0, 60),
    };
  });
}

/* ——— 世界银行 · 中国宏观指标 ——— */

export interface MacroIndicator {
  key: string;
  name: string;
  unit: string;
  /** 按年份升序的 { year, value } 序列（近 12 年） */
  series: Array<{ year: string; value: number }>;
  latest: { year: string; value: number } | null;
}

export interface MacroPayload {
  updatedAt: string;
  indicators: MacroIndicator[];
}

const WB_INDICATORS: Array<{ key: string; code: string; name: string; unit: string }> = [
  { key: "gdp", code: "NY.GDP.MKTP.KD.ZG", name: "GDP 增速", unit: "%" },
  { key: "cpi", code: "FP.CPI.TOTL.ZG", name: "CPI 通胀", unit: "%" },
  { key: "unemp", code: "SL.UEM.TOTL.ZS", name: "失业率", unit: "%" },
  { key: "gdppc", code: "NY.GDP.PCAP.CD", name: "人均 GDP", unit: "美元" },
  { key: "export", code: "NE.EXP.GNFS.KD.ZG", name: "出口增速", unit: "%" },
  { key: "pop", code: "SP.POP.TOTL", name: "总人口", unit: "人" },
];

interface WbRow {
  date?: string;
  value?: number | null;
}

async function fetchWbIndicator(code: string): Promise<Array<{ year: string; value: number }>> {
  const res = await politeFetch(
    `https://api.worldbank.org/v2/country/CHN/indicator/${code}?format=json&per_page=16`,
  );
  if (!res.ok) throw new Error(`WorldBank HTTP ${res.status}`);
  const json = (await res.json()) as [unknown, WbRow[] | null];
  return (json[1] ?? [])
    .filter((r): r is { date: string; value: number } => Boolean(r.date) && r.value !== null)
    .map((r) => ({ year: r.date, value: r.value }))
    .reverse();
}

export function getMacro(): Promise<MacroPayload> {
  return cached("macro", 24 * 60 * 60_000, async () => {
    const indicators = await Promise.all(
      WB_INDICATORS.map(async (def) => {
        const series = await fetchWbIndicator(def.code).catch(
          () => [] as Array<{ year: string; value: number }>,
        );
        return {
          key: def.key,
          name: def.name,
          unit: def.unit,
          series: series.slice(-12),
          latest: series.length > 0 ? series[series.length - 1] : null,
        };
      }),
    );
    return {
      updatedAt: new Date().toISOString(),
      indicators: indicators.filter((i) => i.series.length > 0),
    };
  });
}
