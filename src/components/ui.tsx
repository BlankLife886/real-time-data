"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import type { NewsPayload } from "@/lib/types";
import { loadSettings } from "@/lib/settings";

export const PLATFORM_COLOR: Record<string, string> = {
  抖音: "#fe2c55",
  小红书: "#ff2442",
  今日头条: "#ff5f15",
  百度: "#2932e1",
  哔哩哔哩: "#00aeec",
  微博: "#ff8200",
  知乎: "#2f6be0",
  掘金: "#1e80ff",
  IT之家: "#d22222",
  V2EX: "#94a3b8",
  "36氪": "#4285f4",
  少数派: "#d71a1b",
  爱范儿: "#f5b800",
  "Product Hunt": "#da552f",
  arXiv: "#b31b1b",
  Google趋势: "#4285f4",
  维基百科: "#c8ccd1",
  OpenAI: "#10c9a0",
  Anthropic: "#e8845c",
  Cursor: "#9aa4ff",
  Reddit: "#ff4500",
  YouTube: "#ff0000",
  Bluesky: "#1185fe",
  华尔街见闻: "#e0a52b",
  谷歌新闻: "#4285f4",
  中央社: "#00b48a",
  BBC: "#ff4d4d",
  纽约时报: "#c9d1e0",
  卫报: "#3aa0ff",
  CNBC: "#8f5bff",
  NPR: "#e050b0",
  德国之声: "#12a5e5",
  法广: "#ff6b4a",
  自由亚洲: "#4ad0c0",
  半岛电视台: "#e0a13b",
  "Hacker News": "#ff6600",
  "Dev.to": "#6d8bff",
  L站: "#ffb003",
  TechCrunch: "#26d07c",
  "The Verge": "#e5308a",
  "Ars Technica": "#ff7a2f",
  其他: "#6b7fa8",
};

export function platformColor(p: string): string {
  return PLATFORM_COLOR[p] ?? PLATFORM_COLOR["其他"];
}

export const REJECT_LABEL: Record<string, string> = {
  missing: "缺时间",
  unparseable: "无法解析",
  future: "未来时间",
  stale: "超窗口",
  fetch_error: "抓取失败",
  incomplete: "不完整",
};

export function formatCount(n: number): string {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}亿`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function useLiveClock(): string {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (!now) return "--:--:--";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

function liveHourKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}`;
}

/** 新闻数据 + 每分钟自动刷新（整点跨越时强制重抓） */
export function useNews(initial: NewsPayload) {
  const [data, setData] = useState(initial);
  const [auto, setAuto] = useState(true);
  const [pending, startTransition] = useTransition();
  const [lastError, setLastError] = useState<string | null>(null);

  function refresh(force = false) {
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/news?${force ? "force=1&" : ""}t=${Date.now()}`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          setLastError(`刷新失败 HTTP ${res.status}`);
          return;
        }
        setData((await res.json()) as NewsPayload);
        setLastError(null);
      } catch (e) {
        setLastError(e instanceof Error ? e.message : "网络错误");
      }
    });
  }

  useEffect(() => {
    if (!auto) return;
    const ms = Math.max(15, loadSettings().refreshSec) * 1000;
    const id = window.setInterval(() => {
      refresh(liveHourKey() !== data.currentHourKey);
    }, ms);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, data.currentHourKey]);

  return { data, auto, setAuto, pending, lastError, refresh };
}

/** 页面右上角的 LIVE/自动/刷新 控制条 */
export function LiveControls({
  pending,
  auto,
  setAuto,
  onRefresh,
}: {
  pending: boolean;
  auto: boolean;
  setAuto: (v: boolean) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="screen-ctrl">
      <span className={`live-badge ${pending ? "busy" : ""}`}>
        <span className="live-dot" />
        {pending ? "同步中" : "LIVE"}
      </span>
      <label className="auto">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => setAuto(e.target.checked)}
        />
        自动
      </label>
      <button
        type="button"
        className="ghost-btn"
        onClick={onRefresh}
        disabled={pending}
      >
        刷新
      </button>
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  className = "",
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  className?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <div className="panel-title">
          <span className="panel-bar" aria-hidden />
          <h2>{title}</h2>
          {subtitle && <span className="panel-sub">{subtitle}</span>}
        </div>
        {right}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

/** 由数值确定性生成迷你趋势，卡片有浮动感且刷新时不乱跳 */
function sparkFromSeed(seed: number, n = 10): number[] {
  let x = Math.abs(Math.floor(seed * 1000)) || 1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out.push(28 + (x % 62));
  }
  /* 末柱贴近当前值强度，形成「落地」感 */
  const last = Math.max(40, Math.min(96, 50 + (Math.abs(seed) % 47)));
  out[n - 1] = last;
  return out;
}

export function Kpi({
  label,
  value,
  unit = "",
  hint,
  tone = "cyan",
  series,
}: {
  label: string;
  /** 主数值：数字或已格式化字符串（如 ¥71） */
  value: number | string;
  unit?: string;
  hint?: string;
  tone?: string;
  /** 可选真实序列；缺省时按 value 生成确定性迷你趋势 */
  series?: number[];
}) {
  const numeric =
    typeof value === "number"
      ? value
      : Number(String(value).replace(/[^\d.-]/g, "")) || 0;
  const bars = series && series.length >= 3 ? series : sparkFromSeed(numeric + label.length);
  const max = Math.max(...bars, 1);

  return (
    <div className={`kpi tone-${tone}`}>
      <div className="kpi-main">
        <span className="kpi-label">{label}</span>
        <span className="kpi-value">
          <b className="tabular">{value}</b>
          {unit ? <em>{unit}</em> : null}
        </span>
        {hint ? <span className="kpi-hint dim tabular">{hint}</span> : null}
      </div>
      <span className="kpi-spark" aria-hidden>
        {bars.map((h, i) => (
          <i
            key={i}
            className={i === bars.length - 1 ? "now" : undefined}
            style={{ height: `${Math.max(12, (h / max) * 100)}%` }}
          />
        ))}
      </span>
      <span className="kpi-glow" aria-hidden />
    </div>
  );
}

export function KpiStrip({
  items,
}: {
  items: Array<{
    label: string;
    value: number | string;
    unit?: string;
    hint?: string;
    tone?: string;
    series?: number[];
  }>;
}) {
  return (
    <div className="kpi-strip">
      {items.map((it) => (
        <Kpi key={it.label} {...it} />
      ))}
    </div>
  );
}
