"use client";

import { memo, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { NewsItem, NewsPayload } from "@/lib/types";
import type { LdPayload } from "@/lib/linuxdo";
import type { GhPayload } from "@/lib/github";
import type { BskyPayload } from "@/lib/bluesky";
import type { YtPayload } from "@/lib/youtube";
import type { StockQuote } from "@/lib/stocks";
import type { FxPayload, WeatherPayload } from "@/lib/extras";
import { formatShanghai, formatShanghaiDateTime } from "@/lib/time";
import { useDrawer } from "./drawer";
import {
  formatCount,
  LiveControls,
  Panel,
  platformColor,
  REJECT_LABEL,
  useNews,
} from "./ui";

interface OverviewProps {
  initial: NewsPayload;
  ld: LdPayload | null;
  gh: GhPayload | null;
  bsky: BskyPayload | null;
  yt: YtPayload | null;
  indices: StockQuote[];
  fx: FxPayload | null;
  weather: WeatherPayload | null;
  dbItems: number;
}

export function OverviewView({
  initial,
  ld,
  gh,
  bsky,
  yt,
  indices,
  fx,
  weather,
  dbItems,
}: OverviewProps) {
  const { data, auto, setAuto, pending, lastError, refresh } = useNews(initial);

  const platformDist = useMemo(
    () => data.stats.platforms.filter((p) => p.count > 0),
    [data.stats.platforms],
  );
  const maxPlat = Math.max(...platformDist.map((p) => p.count), 1);
  const okFeeds = data.feeds.filter((f) => f.ok).length;
  const verifiedPct = Math.round(data.stats.verifiedRate * 100);
  const onlinePct =
    data.feeds.length > 0 ? Math.round((okFeeds / data.feeds.length) * 100) : 0;

  const latest = useMemo(
    () => data.items.filter((i) => i.kind === "article").slice(0, 16),
    [data.items],
  );

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          全网聚合总览 · 更新于 {formatShanghaiDateTime(data.updatedAt)}
        </p>
        <LiveControls
          pending={pending}
          auto={auto}
          setAuto={setAuto}
          onRefresh={() => refresh(true)}
        />
      </div>

      {lastError && <p className="banner-error">{lastError}</p>}

      {(indices.length > 0 || fx || weather) && (
        <IndexTicker quotes={indices} fx={fx} weather={weather} />
      )}

      <div className="screen-grid">
        {/* ——— 第一行：分层面积图 | 居中主指标 | 信源健康 ——— */}
        <Panel
          title="24 小时 · 新闻/热榜"
          subtitle="ARTICLES × HOT"
          className="col-3 tall hero-side"
        >
          <LayeredArea items={data.items} hours={data.hours} />
        </Panel>

        <section className="hero-center col-6 tall">
          <p className="hero-eyebrow">REALTIME INTELLIGENCE · 全网聚合</p>
          <div className="hero-num">
            <b className="tabular">{data.stats.total}</b>
            <em>条 · 24H</em>
          </div>
          {dbItems > 0 && (
            <Link href="/search" className="hero-db dim">
              已落库 <b className="tabular">{formatCount(dbItems)}</b> 条历史 · 可搜索 / 导出
            </Link>
          )}
          <div className="hero-stats">
            <HeroStat label="实时新闻" value={data.stats.articleCount} color="var(--cyan)" />
            <HeroStat label="热榜条目" value={data.stats.hotCount} color="var(--pink)" />
            <HeroStat label="覆盖平台" value={data.stats.platformCount} color="var(--amber)" />
            <HeroStat label="在线信源" value={okFeeds} color="var(--green)" />
            <HeroStat label="L站话题" value={ld?.totalCollected ?? 0} color="#ffb003" />
            <HeroStat label="GitHub" value={gh?.repos.length ?? 0} color="var(--violet)" />
            <HeroStat label="热门视频" value={yt?.videos.length ?? 0} color="#ff5252" />
            <HeroStat label="Bluesky" value={bsky?.posts.length ?? 0} color="#1185fe" />
          </div>
        </section>

        <Panel title="信源健康" subtitle="SOURCE HEALTH" className="col-3 tall hero-side">
          <FeedHealth data={data} />
        </Panel>

        {/* ——— 中央波形地形 ——— */}
        <section className="hero-wave col-12" aria-label="24 小时新闻量地形图">
          <WaveHero hours={data.hours} />
        </section>

        {/* ——— 第三行：平台分布 | 最新快讯 | 仪表盘 ——— */}
        <Panel title="平台分布" subtitle="PLATFORM SHARE" className="col-3 tall">
          <div className="dist">
            {platformDist.map((p) => (
              <div key={p.platform} className="dist-row">
                <span className="dist-name">{p.platform}</span>
                <span className="dist-track">
                  <i
                    style={{
                      width: `${(p.count / maxPlat) * 100}%`,
                      background: `linear-gradient(90deg, ${platformColor(
                        p.platform,
                      )}88, ${platformColor(p.platform)})`,
                      boxShadow: `0 0 10px ${platformColor(p.platform)}66`,
                    }}
                  />
                </span>
                <span className="dist-val tabular">{p.count}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel
          title="最新快讯"
          subtitle="LATEST VERIFIED"
          className="col-6 tall"
          right={
            <Link className="panel-link" href="/live">
              查看全部 →
            </Link>
          }
        >
          <div className="flow">
            {latest.map((item) => (
              <FlowRow key={item.id} item={item} />
            ))}
          </div>
        </Panel>

        <Panel title="数据质量" subtitle="QUALITY GAUGE" className="col-3 tall">
          <div className="gauge-wrap">
            <RingGauge
              value={onlinePct}
              label="在线信源"
              sub={`${okFeeds} / ${data.feeds.length}`}
            />
            <div className="gauge-bars">
              <GaugeBar label="校验通过" pct={verifiedPct} color="var(--cyan)" />
              <GaugeBar
                label="RSS 通道"
                pct={
                  data.stats.total > 0
                    ? Math.round((data.stats.rssCount / data.stats.total) * 100)
                    : 0
                }
                color="var(--amber)"
              />
              <GaugeBar
                label="爬虫通道"
                pct={
                  data.stats.total > 0
                    ? Math.round((data.stats.crawlCount / data.stats.total) * 100)
                    : 0
                }
                color="var(--pink)"
              />
            </div>
          </div>
        </Panel>

        {/* ——— 第四行：L站 | GitHub | 关键词 ——— */}
        <Panel
          title="L站 · 最新话题"
          subtitle="LINUX.DO LATEST"
          className="col-4 tall"
          right={
            <Link className="panel-link" href="/linuxdo">
              进入 L站 →
            </Link>
          }
        >
          {!ld || ld.latest.length === 0 ? (
            <p className="empty">数据抓取中…</p>
          ) : (
            <ul className="mini-list">
              {ld.latest.slice(0, 16).map((t) => (
                <MiniNewsRow
                  key={t.link}
                  time={t.publishedAt}
                  title={t.title}
                  link={t.link}
                  summary={t.summary}
                  source={`L站 · ${t.author || "匿名"}`}
                  badge={t.category}
                  badgeColor="#ffb003"
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="GitHub 今日榜"
          subtitle="TRENDING TODAY"
          className="col-4 tall"
          right={
            <Link className="panel-link" href="/github">
              完整榜单 →
            </Link>
          }
        >
          {!gh || gh.repos.length === 0 ? (
            <p className="empty">数据抓取中…</p>
          ) : (
            <ol className="mini-rank">
              {gh.repos.slice(0, 14).map((r, i) => (
                <li key={r.id}>
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noreferrer"
                    title={r.description || r.fullName}
                  >
                    <span className={`mini-no tabular ${i < 3 ? "top" : ""}`}>
                      {i + 1}
                    </span>
                    <span className="mini-name">{r.fullName}</span>
                    <span className="mini-val tabular">★ {formatCount(r.stars)}</span>
                  </a>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="热点关键词" subtitle="KEYWORDS" className="col-4 tall">
          <div className="kw-cloud">
            {data.stats.keywords.slice(0, 24).map((k) => (
              <span key={k.keyword} className="kw">
                {k.keyword}
                <b className="tabular">{k.count}</b>
              </span>
            ))}
          </div>
        </Panel>

        {/* ——— 第五行：Bluesky | 视频 ——— */}
        <Panel
          title="Bluesky · 全站热帖"
          subtitle="WHAT'S HOT"
          className="col-6 tall"
          right={
            <Link className="panel-link" href="/hot">
              热榜页 →
            </Link>
          }
        >
          {!bsky || bsky.posts.length === 0 ? (
            <p className="empty">数据抓取中…</p>
          ) : (
            <ul className="mini-list">
              {bsky.posts.slice(0, 12).map((p) => (
                <MiniNewsRow
                  key={p.uri}
                  title={p.text}
                  link={p.url}
                  summary={p.text}
                  source={`Bluesky · ${p.displayName}`}
                  badge={`♥ ${formatCount(p.likes)}`}
                  badgeColor="#1185fe"
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="热门视频"
          subtitle="YOUTUBE"
          className="col-6 tall"
          right={
            <Link className="panel-link" href="/video">
              视频页 →
            </Link>
          }
        >
          {!yt || yt.videos.length === 0 ? (
            <p className="empty">数据抓取中…</p>
          ) : (
            <ul className="mini-list">
              {[...yt.videos]
                .sort((a, b) => b.views - a.views)
                .slice(0, 12)
                .map((v) => (
                  <MiniNewsRow
                    key={v.id}
                    title={v.title}
                    link={v.url}
                    source={v.channel}
                    badge={`▶ ${formatCount(v.views)}`}
                    badgeColor="#ff5252"
                  />
                ))}
            </ul>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        本轮剔除：
        {data.stats.rejected.length === 0
          ? "0"
          : data.stats.rejected
              .map((r) => `${REJECT_LABEL[r.reason] ?? r.reason} ${r.count}`)
              .join(" · ")}
      </p>
    </>
  );
}

/* ——— 曲线工具 ——— */

type Pt = { x: number; y: number };

/** 中点二次贝塞尔平滑折线 */
function smoothLine(pts: Pt[]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q${pts[i].x.toFixed(1)},${pts[i].y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L${last.x.toFixed(1)},${last.y.toFixed(1)}`;
  return d;
}

/** SSR/CSR 一致的伪随机（粒子布点不能用 Math.random，否则 hydration 不匹配） */
function seeded(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/* ——— 中央波形地形图 ——— */

const WW = 1600;
const WH = 300;

function WaveHero({ hours }: { hours: NewsPayload["hours"] }) {
  const { layers, area, labels, peak, main } = useMemo(() => {
    const ordered = [...hours].reverse(); // 旧 → 新
    const counts = ordered.map((h) => h.count);
    const max = Math.max(...counts, 1);
    const base = WH * 0.82;
    const amp = WH * 0.62;
    const pts: Pt[] = counts.map((c, i) => ({
      x: (i / Math.max(counts.length - 1, 1)) * WW,
      y: base - (c / max) * amp,
    }));
    const main = smoothLine(pts);
    // 回声层：向下位移形成线框地形
    const echo = [1, 2, 3, 4, 5].map((k) => ({
      d: main,
      dy: k * 11,
      opacity: 0.55 - k * 0.09,
      width: 1.4 - k * 0.18,
    }));
    const areaPath = `${main} L${WW},${WH} L0,${WH} Z`;
    const lbls = ordered
      .map((h, i) => ({ key: h.key.slice(11), i }))
      .filter((_, i) => i % 3 === 0);
    const peakIdx = counts.indexOf(Math.max(...counts));
    return {
      layers: echo,
      area: areaPath,
      labels: lbls,
      peak: { ...pts[peakIdx], count: counts[peakIdx], label: ordered[peakIdx]?.key.slice(11) },
      main,
    };
  }, [hours]);

  const particles = useMemo(
    () =>
      Array.from({ length: 46 }, (_, i) => ({
        cx: seeded(i, 1) * WW,
        cy: seeded(i, 2) * WH * 0.75,
        r: 0.7 + seeded(i, 3) * 1.7,
        teal: seeded(i, 4) > 0.45,
        o: 0.15 + seeded(i, 5) * 0.5,
      })),
    [],
  );

  return (
    <div className="wave-box">
      <span className="wave-cap dim">HOURLY VOLUME TERRAIN · 上海时区 · 24H</span>
      <svg
        viewBox={`0 0 ${WW} ${WH}`}
        preserveAspectRatio="none"
        className="wave-svg"
        aria-hidden
      >
        <defs>
          <linearGradient id="wave-stroke" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#3ee6d8" />
            <stop offset="55%" stopColor="#5bd9c0" />
            <stop offset="100%" stopColor="#ff8a5c" />
          </linearGradient>
          <linearGradient id="wave-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(255, 138, 92, 0.3)" />
            <stop offset="55%" stopColor="rgba(255, 106, 85, 0.1)" />
            <stop offset="100%" stopColor="rgba(255, 106, 85, 0)" />
          </linearGradient>
        </defs>

        {particles.map((p, i) => (
          <circle
            key={i}
            cx={p.cx}
            cy={p.cy}
            r={p.r}
            fill={p.teal ? "#3ee6d8" : "#ff8a5c"}
            opacity={p.o}
          />
        ))}

        <path d={area} fill="url(#wave-fill)" stroke="none" />

        {layers.map((l, i) => (
          <g key={i} transform={`translate(0 ${l.dy})`}>
            <path
              d={l.d}
              fill="none"
              stroke="url(#wave-stroke)"
              strokeWidth={l.width}
              opacity={l.opacity}
            />
          </g>
        ))}

        <path
          d={main}
          fill="none"
          stroke="url(#wave-stroke)"
          strokeWidth={2.2}
          className="wave-main"
        />

        {peak && (
          <g>
            <circle cx={peak.x} cy={peak.y} r={4} fill="#fff" />
            <circle cx={peak.x} cy={peak.y} r={9} fill="none" stroke="#3ee6d8" opacity={0.5} />
          </g>
        )}
      </svg>
      {peak && (
        <span
          className="wave-peak tabular"
          style={{
            left: `${Math.min(93, Math.max(7, (peak.x / WW) * 100))}%`,
            top: `${Math.max(12, (peak.y / WH) * 100)}%`,
          }}
        >
          {peak.label} · {peak.count} 条
        </span>
      )}
      <div className="wave-axis tabular" aria-hidden>
        {labels.map((l) => (
          <span key={l.key}>{l.key}</span>
        ))}
      </div>
    </div>
  );
}

/* ——— 圆环仪表盘 ——— */

function RingGauge({
  value,
  label,
  sub,
}: {
  value: number;
  label: string;
  sub?: string;
}) {
  const R = 62;
  const C = 2 * Math.PI * R;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="gauge">
      <svg viewBox="0 0 160 160" className="gauge-svg" aria-hidden>
        <defs>
          <linearGradient id="gauge-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#3ee6d8" />
            <stop offset="100%" stopColor="#ff6a55" />
          </linearGradient>
        </defs>
        {/* 刻度环 */}
        <circle
          cx="80"
          cy="80"
          r="74"
          fill="none"
          stroke="rgba(148, 163, 184, 0.25)"
          strokeWidth="3"
          strokeDasharray="1.5 6.2"
        />
        {/* 轨道 */}
        <circle
          cx="80"
          cy="80"
          r={R}
          fill="none"
          stroke="rgba(148, 163, 184, 0.14)"
          strokeWidth="9"
        />
        {/* 数值弧 */}
        <circle
          cx="80"
          cy="80"
          r={R}
          fill="none"
          stroke="url(#gauge-grad)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * C} ${C}`}
          transform="rotate(-90 80 80)"
          className="gauge-arc"
        />
      </svg>
      <div className="gauge-txt">
        <b className="tabular">
          {pct}
          <i>%</i>
        </b>
        <span>{label}</span>
        {sub && <em className="tabular dim">{sub}</em>}
      </div>
    </div>
  );
}

function GaugeBar({
  label,
  pct,
  color,
}: {
  label: string;
  pct: number;
  color: string;
}) {
  return (
    <div className="gauge-bar">
      <span className="gauge-bar-label">{label}</span>
      <span className="gauge-bar-track">
        <i style={{ width: `${pct}%`, background: color, boxShadow: `0 0 8px ${color}` }} />
      </span>
      <span className="gauge-bar-val tabular">{pct}%</span>
    </div>
  );
}

/* ——— 分层面积图（新闻 vs 热榜 每小时）——— */

const LW = 320;
const LH = 150;

interface WeekPoint {
  hour: string;
  article: number;
  hot: number;
}

function LayeredArea({
  items,
  hours,
}: {
  items: NewsItem[];
  hours: NewsPayload["hours"];
}) {
  const [range, setRange] = useState<"24h" | "7d">("24h");
  const [week, setWeek] = useState<WeekPoint[] | null>(null);

  /* 7 日数据来自 SQLite 落库积累，切换时按需拉取 */
  useEffect(() => {
    if (range !== "7d" || week) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/history/overview?hours=168", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { trend?: WeekPoint[] };
        if (!cancelled) setWeek(json.trend ?? []);
      } catch {
        /* 保持 24h 视图可用 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [range, week]);

  const { artPath, hotPath, artLine, hotLine, maxV } = useMemo(() => {
    let a: number[];
    let h: number[];
    if (range === "7d" && week && week.length > 0) {
      a = week.map((p) => p.article);
      h = week.map((p) => p.hot);
    } else {
      const keys = [...hours].reverse().map((k) => k.key);
      const art = new Map<string, number>();
      const hot = new Map<string, number>();
      for (const it of items) {
        const m = it.kind === "article" ? art : hot;
        m.set(it.hourKey, (m.get(it.hourKey) ?? 0) + 1);
      }
      a = keys.map((k) => art.get(k) ?? 0);
      h = keys.map((k) => hot.get(k) ?? 0);
    }
    const max = Math.max(...a, ...h, 1);
    const toPts = (arr: number[]): Pt[] =>
      arr.map((v, i) => ({
        x: (i / Math.max(arr.length - 1, 1)) * LW,
        y: LH - 8 - (v / max) * (LH - 26),
      }));
    const la = smoothLine(toPts(a));
    const lh = smoothLine(toPts(h));
    return {
      artLine: la,
      hotLine: lh,
      artPath: `${la} L${LW},${LH} L0,${LH} Z`,
      hotPath: `${lh} L${LW},${LH} L0,${LH} Z`,
      maxV: max,
    };
  }, [range, week, items, hours]);

  return (
    <div className="layered">
      <div className="mini-toggle">
        <button
          type="button"
          className={range === "24h" ? "on" : ""}
          onClick={() => setRange("24h")}
        >
          24H
        </button>
        <button
          type="button"
          className={range === "7d" ? "on" : ""}
          onClick={() => setRange("7d")}
        >
          7D
        </button>
        {range === "7d" && (!week || week.every((p) => p.article + p.hot === 0)) && (
          <em className="dim">历史随运行积累</em>
        )}
      </div>
      <svg viewBox={`0 0 ${LW} ${LH}`} preserveAspectRatio="none" className="layered-svg">
        <path d={hotPath} fill="rgba(255, 106, 85, 0.16)" />
        <path d={hotLine} fill="none" stroke="#ff8a5c" strokeWidth="1.4" opacity="0.85" />
        <path d={artPath} fill="rgba(62, 230, 216, 0.14)" />
        <path d={artLine} fill="none" stroke="#3ee6d8" strokeWidth="1.6" />
      </svg>
      <div className="layered-legend">
        <span>
          <i style={{ background: "#3ee6d8" }} /> 实时新闻
        </span>
        <span>
          <i style={{ background: "#ff8a5c" }} /> 热榜快照
        </span>
        <em className="tabular dim">峰值 {maxV}/时</em>
      </div>
    </div>
  );
}

/* ——— 居中主指标 ——— */

function HeroStat({
  label,
  value,
  color,
}: {
  label: string;
  value: number;
  color: string;
}) {
  return (
    <span className="hero-stat">
      <i style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
      <em>{label}</em>
      <b className="tabular">{value}</b>
    </span>
  );
}

/* ——— 指数 + 汇率 + 天气走马灯 ——— */
function IndexTicker({
  quotes,
  fx,
  weather,
}: {
  quotes: StockQuote[];
  fx: FxPayload | null;
  weather: WeatherPayload | null;
}) {
  return (
    <Link href="/stocks" className="ticker">
      {weather && (
        <span className="ticker-item flat">
          <em>{weather.city}</em>
          <b className="tabular">{weather.tempC.toFixed(1)}°C</b>
          <i>{weather.text}</i>
        </span>
      )}
      {quotes.map((q) => {
        const up = q.change >= 0;
        return (
          <span key={q.code} className={`ticker-item ${up ? "up" : "down"}`}>
            <em>{q.name}</em>
            <b className="tabular">{q.price.toFixed(2)}</b>
            <i className="tabular">
              {up ? "▲" : "▼"} {Math.abs(q.changePct).toFixed(2)}%
            </i>
          </span>
        );
      })}
      {fx?.rates.map((r) => (
        <span key={r.pair} className="ticker-item flat">
          <em>{r.pair}</em>
          <b className="tabular">{r.value.toFixed(r.digits)}</b>
        </span>
      ))}
      <span className="ticker-more dim">股票页 →</span>
    </Link>
  );
}

/* ——— 通用迷你行 ——— */
const MiniNewsRow = memo(function MiniNewsRow({
  time,
  title,
  link,
  summary,
  source,
  badge,
  badgeColor,
}: {
  time?: string;
  title: string;
  link: string;
  summary?: string;
  source?: string;
  badge?: string;
  badgeColor?: string;
}) {
  const { open } = useDrawer();
  return (
    <li>
      <a
        href={link}
        className="mini-row"
        title={summary || title}
        onClick={(e) => {
          e.preventDefault();
          open({
            type: "news",
            title,
            link,
            summary,
            source,
            publishedAt: time,
          });
        }}
      >
        {time && (
          <span className="mini-time tabular">
            {formatShanghai(time, {
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            })}
          </span>
        )}
        <span className="mini-title">{title}</span>
        {badge && (
          <span
            className="mini-badge tabular"
            style={badgeColor ? { color: badgeColor, borderColor: `${badgeColor}55` } : undefined}
          >
            {badge}
          </span>
        )}
      </a>
    </li>
  );
});

/** memo：搜索/筛选输入时长列表不整体重渲染 */
export const FlowRow = memo(function FlowRow({ item }: { item: NewsItem }) {
  const { open } = useDrawer();
  return (
    <a
      href={item.link}
      className="flow-item"
      title={item.summary || item.title}
      onClick={(e) => {
        e.preventDefault();
        open({
          type: "news",
          title: item.title,
          link: item.link,
          summary: item.summary,
          source: item.source,
          platform: item.platform,
          publishedAt: item.publishedAt,
        });
      }}
    >
      <span className="flow-time tabular">
        {formatShanghaiDateTime(item.publishedAt).slice(-8)}
      </span>
      <span
        className="flow-plat"
        style={{
          color: platformColor(item.platform),
          borderColor: `${platformColor(item.platform)}66`,
          background: `${platformColor(item.platform)}1a`,
        }}
      >
        {item.platform}
      </span>
      <span className="flow-title">{item.title}</span>
      <span className="flow-age tabular dim">{item.ageMinutes}′</span>
    </a>
  );
});

function FeedHealth({ data }: { data: NewsPayload }) {
  const feeds = useMemo(
    () => [...data.feeds].sort((a, b) => Number(a.ok) - Number(b.ok)),
    [data.feeds],
  );
  return (
    <ul className="health">
      {feeds.map((f) => (
        <li key={f.sourceId} className={f.ok ? "" : "down"}>
          <span className={`health-dot ${f.ok ? "up" : "down"}`} />
          <span className="health-name">{f.source}</span>
          <span className="health-lat tabular dim">{f.latencyMs}ms</span>
          <span className="health-acc tabular">{f.accepted}</span>
        </li>
      ))}
    </ul>
  );
}
