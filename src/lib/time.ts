/** Asia/Shanghai — 全站唯一时区基准，禁止混用本机时区。 */
export const TIMEZONE = "Asia/Shanghai";

/** 允许的时钟偏差（毫秒）：信源时间略快于本机仍可接受。 */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** 实时窗口：只保留最近 N 个整点小时内的已校验条目。 */
export const REALTIME_LOOKBACK_HOURS = 24;

/** 客户端自动刷新间隔（毫秒）。 */
export const AUTO_REFRESH_MS = 60_000;

const shanghaiParts = (date: Date) => {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
    second: parts.second!,
  };
};

/** 上海时区小时键：YYYY-MM-DDTHH */
export function hourKeyShanghai(date: Date): string {
  const p = shanghaiParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}`;
}

/** 上海日历日：YYYY-MM-DD */
export function dayKeyShanghai(date: Date): string {
  const p = shanghaiParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatShanghai(
  date: Date | string,
  opts: Intl.DateTimeFormatOptions = {},
): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: TIMEZONE,
    ...opts,
  }).format(d);
}

export function formatShanghaiClock(iso: string): string {
  return formatShanghai(iso, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
}

export function formatShanghaiDateTime(iso: string): string {
  return formatShanghai(iso, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
}

/** 该小时键对应的上海本地起止（以 ISO UTC 表示）。 */
export function hourBoundsShanghai(key: string): { start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(key);
  if (!match) {
    throw new Error(`非法小时键: ${key}`);
  }
  const [, y, m, d, h] = match;
  // 用固定偏移构造：上海无夏令时，恒为 UTC+8
  const start = new Date(`${y}-${m}-${d}T${h}:00:00+08:00`);
  const end = new Date(start.getTime() + 60 * 60 * 1000 - 1);
  return { start, end };
}

export function labelHourKey(key: string): string {
  const { start, end } = hourBoundsShanghai(key);
  const a = formatShanghai(start, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const b = formatShanghai(end, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${a}–${b}`;
}

/** 生成以当前小时为终点的最近 N 个小时键（含当前小时），新→旧。 */
export function rollingHourKeys(
  now = new Date(),
  hours = REALTIME_LOOKBACK_HOURS,
): string[] {
  const current = hourKeyShanghai(now);
  const { start } = hourBoundsShanghai(current);
  const keys: string[] = [];
  for (let i = 0; i < hours; i++) {
    const t = new Date(start.getTime() - i * 60 * 60 * 1000);
    keys.push(hourKeyShanghai(t));
  }
  return keys;
}

export type TimeParseFailReason =
  | "missing"
  | "unparseable"
  | "future"
  | "stale";

export type TimeParseResult =
  | {
      ok: true;
      iso: string;
      ms: number;
      hourKey: string;
      ageMinutes: number;
    }
  | {
      ok: false;
      reason: TimeParseFailReason;
      raw?: string;
    };

/**
 * 严格解析发布时间：
 * - 缺省 / 无法解析 → 失败（绝不回填 now）
 * - 超过时钟偏差的未来时间 → 失败
 * - 小时键不在滚动实时窗口内 → 失败（stale）
 */
export function parsePublishedAtStrict(
  raw: string | undefined | null,
  now = new Date(),
  lookbackHours = REALTIME_LOOKBACK_HOURS,
  allowedHourKeys?: Set<string>,
): TimeParseResult {
  if (!raw || !String(raw).trim()) {
    return { ok: false, reason: "missing" };
  }

  const trimmed = String(raw).trim();
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    return { ok: false, reason: "unparseable", raw: trimmed };
  }

  const nowMs = now.getTime();
  if (ms > nowMs + CLOCK_SKEW_MS) {
    return { ok: false, reason: "future", raw: trimmed };
  }

  const date = new Date(ms);
  const key = hourKeyShanghai(date);
  const allowed = allowedHourKeys ?? new Set(rollingHourKeys(now, lookbackHours));
  if (!allowed.has(key)) {
    return { ok: false, reason: "stale", raw: trimmed };
  }

  return {
    ok: true,
    iso: date.toISOString(),
    ms,
    hourKey: key,
    ageMinutes: Math.max(0, Math.round((nowMs - ms) / 60000)),
  };
}
