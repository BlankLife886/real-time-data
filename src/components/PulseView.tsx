"use client";

import { useCallback, useEffect, useState } from "react";
import type { PulsePayload, PulseSpike } from "@/lib/pulse";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

function Spark({ data }: { data: number[] }) {
  const max = Math.max(...data, 1);
  const w = 120;
  const h = 26;
  const step = w / Math.max(data.length - 1, 1);
  const pts = data
    .map((v, i) => `${(i * step).toFixed(1)},${(h - (v / max) * (h - 2) - 1).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="pulse-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} fill="none" stroke="var(--cyan)" strokeWidth="1.6" />
    </svg>
  );
}

function timeAgo(t: number): string {
  const m = Math.floor((Date.now() - t) / 60_000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m}分钟前`;
  return `${Math.floor(m / 60)}小时前`;
}

function SpikeCard({ s, rank }: { s: PulseSpike; rank: number }) {
  const [open, setOpen] = useState(rank < 3);
  return (
    <article className={`pulse-card ${rank < 3 ? "hot" : ""}`}>
      <button type="button" className="pulse-row" onClick={() => setOpen((v) => !v)}>
        <span className="pulse-rank tabular">{rank + 1}</span>
        <b className="pulse-token">{s.token}</b>
        <span className="pulse-vel tabular">{s.velocity}×</span>
        <span className="pulse-n tabular">{s.recent} 条/时</span>
        <Spark data={s.hourly} />
        <span className="pulse-score tabular">{s.score}</span>
      </button>
      {open && (
        <div className="pulse-detail">
          <div className="pulse-plats">
            {s.platforms.map((p) => (
              <i key={p}>{p}</i>
            ))}
            <em className="dim">基线 {s.baseline} 条/时 → 近 1 小时 {s.recent} 条</em>
          </div>
          <ul>
            {s.samples.map((x) => (
              <li key={x.url + x.title}>
                <a href={x.url} target="_blank" rel="noreferrer">
                  {x.title}
                </a>
                <span className="dim">
                  {x.source} · {timeAgo(x.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

export function PulseView({ initial }: { initial: PulsePayload | null }) {
  const [data, setData] = useState(initial);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/pulse", { cache: "no-store" });
      const j = (await r.json()) as PulsePayload;
      if (j.spikes) setData(j);
    } catch {
      /* 保留旧数据 */
    }
  }, []);

  useEffect(() => {
    if (!data) void refresh();
    const id = window.setInterval(() => void refresh(), 3 * 60_000);
    return () => window.clearInterval(id);
  }, [data, refresh]);

  const spikes = data?.spikes ?? [];
  const buys = data?.buyPoints ?? [];
  const top = spikes[0];

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          热点异动雷达 · 关键词速度检测（近 1 小时 vs 24h 基线）+ 价格历史低位
          {data && ` · 更新于 ${formatShanghaiDateTime(data.updatedAt)}`}
        </p>
      </div>

      <div className="screen-grid">
      <KpiStrip
        items={[
          { label: "扫描条目 24H", value: data?.itemsScanned ?? 0, hint: "SQLite 落库标题" },
          { label: "异动关键词", value: spikes.length, hint: "≥2.5× 加速且跨源" },
          {
            label: "最强异动",
            value: top ? top.token : "—",
            hint: top ? `${top.velocity}× · ${top.recent} 条/时` : "等待数据积累",
            tone: top && top.score >= 120 ? "warn" : undefined,
          },
          {
            label: "历史低位商品",
            value: buys.filter((b) => b.percentile <= 10).length,
            hint: "价格处于历史最低 10% 区间",
          },
        ]}
      />

        <Panel
          title="关键词异动"
          subtitle="PULSE · 速度倍数 × 规模 × 跨平台 = 异动分"
          className="col-8 xy-fill"
          right={<span className="panel-count tabular">{spikes.length}</span>}
        >
          {spikes.length === 0 ? (
            <p className="dim" style={{ padding: "1rem" }}>
              暂无异动信号。异动检测需要落库数据积累（新数据每轮聚合自动入库），
              运行几小时后这里会开始出现有统计意义的加速词。
            </p>
          ) : (
            <div className="pulse-list">
              {spikes.map((s, i) => (
                <SpikeCard key={s.token} s={s} rank={i} />
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title="价格买点"
          subtitle="BUY POINT · 当前价的历史分位（越低越值得买）"
          className="col-4 xy-fill"
          right={<span className="panel-count tabular">{buys.length}</span>}
        >
          {buys.length === 0 ? (
            <p className="dim" style={{ padding: "1rem" }}>
              需要 2 天以上的价格历史（卡网数据每 20 分钟落一个点）才能算分位数。
            </p>
          ) : (
            <div className="buy-list">
              {buys.map((b) => (
                <div key={b.productId} className="buy-card">
                  <div className="buy-head">
                    <b>{b.name}</b>
                    <span className={`buy-pct tabular ${b.percentile <= 5 ? "best" : b.percentile <= 20 ? "good" : ""}`}>
                      P{b.percentile}
                    </span>
                  </div>
                  <div className="buy-bar" aria-hidden>
                    <i
                      style={{
                        left: `${b.max > b.min ? ((b.current - b.min) / (b.max - b.min)) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <div className="buy-meta dim tabular">
                    <span>¥{b.min}</span>
                    <span>
                      现 ¥{b.current} · {b.spanDays}天 · {b.samples}点
                    </span>
                    <span>¥{b.max}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        原理：把近 1 小时新增条目的关键词频次与过去 24 小时的每小时基线对比，
        跨 2 个以上信源且加速 ≥2.5× 才算异动 —— 热点通常在登上热榜前 1-2 小时就在这里冒头。
        异动分 ≥120 的信号和跌到历史最低 3% 的价格会自动推送到你配置的通道。
      </p>
    </>
  );
}
