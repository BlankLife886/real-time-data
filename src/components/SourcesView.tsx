"use client";

import { useEffect, useState } from "react";
import type { SourceReportRow } from "@/lib/db";
import { Panel } from "./ui";

const PERIODS = [
  { v: 1, label: "24 小时" },
  { v: 7, label: "7 天" },
  { v: 30, label: "30 天" },
];

function rateColor(rate: number): string {
  if (rate >= 99) return "var(--green)";
  if (rate >= 90) return "var(--cyan)";
  if (rate >= 70) return "var(--amber)";
  return "var(--danger)";
}

function lastOkText(t: number | null): string {
  if (!t) return "从未成功";
  const mins = Math.round((Date.now() - t) / 60_000);
  if (mins < 60) return `${mins} 分钟前`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} 小时前`;
  return `${Math.round(mins / 1440)} 天前`;
}

/** 超过 2 小时没成功过的信源标红提醒 */
function lastOkStale(t: number | null): boolean {
  return !t || Date.now() - t > 2 * 3_600_000;
}

export function SourcesView({ initial }: { initial: SourceReportRow[] }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<SourceReportRow[]>(initial);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/sources?days=${days}`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { rows: SourceReportRow[] };
        if (!cancelled) setRows(json.rows);
      } catch {
        /* 保留旧数据 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [days]);

  const problem = rows.filter((r) => r.okRate < 90).length;

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          信源可用率 · 每轮聚合的成功率 / 延迟 / 产出日志（SQLite 落库积累）
          {rows.length > 0 && ` · ${rows.length} 个信源，${problem} 个低于 90%`}
        </p>
        <div className="filter-bar">
          <div className="ldxp-bar">
            {PERIODS.map((p) => (
              <button
                key={p.v}
                type="button"
                className={days === p.v ? "on" : ""}
                onClick={() => setDays(p.v)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <a className="ghost-btn" href={`/api/export?type=sources&days=${days}&format=csv`} download>
            导出 CSV
          </a>
        </div>
      </div>

      <Panel title="信源健康报表" subtitle="SOURCE RELIABILITY" className="col-12 page-panel">
        {rows.length === 0 ? (
          <p className="empty">暂无健康日志（每轮新闻聚合会自动记录，运行几分钟后刷新）</p>
        ) : (
          <table className="ldxp-table pa-table">
            <thead>
              <tr>
                <th>信源</th>
                <th>可用率</th>
                <th className="num">成功/总轮次</th>
                <th className="num">平均延迟</th>
                <th className="num">平均产出</th>
                <th className="num">最近成功</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.source}>
                  <td className="pa-source">{r.source}</td>
                  <td>
                    <div className="src-rate">
                      <span className="pa-plat-track">
                        <i
                          style={{
                            width: `${Math.max(2, r.okRate)}%`,
                            background: rateColor(r.okRate),
                          }}
                        />
                      </span>
                      <b className="tabular" style={{ color: rateColor(r.okRate) }}>
                        {r.okRate.toFixed(1)}%
                      </b>
                    </div>
                  </td>
                  <td className="num tabular">
                    {r.okCount}/{r.total}
                  </td>
                  <td
                    className="num tabular"
                    style={r.avgMs > 5000 ? { color: "var(--amber)" } : undefined}
                  >
                    {r.avgMs}ms
                  </td>
                  <td
                    className="num tabular"
                    style={r.avgItems === 0 ? { color: "var(--amber)" } : undefined}
                    title={r.avgItems === 0 ? "请求成功但没有条目通过校验，可能是时间窗口或解析问题" : undefined}
                  >
                    {r.avgItems} 条
                  </td>
                  <td
                    className={`num tabular ${lastOkStale(r.lastOkAt) ? "" : "dim"}`}
                    style={lastOkStale(r.lastOkAt) ? { color: "var(--danger)" } : undefined}
                  >
                    {lastOkText(r.lastOkAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <p className="page-foot dim">
        可用率 = 成功轮次 / 总轮次；平均产出为每轮通过校验入库的条目数。
        低于 90% 的信源排在最前，便于发现悄悄失效的抓取链路。
      </p>
    </>
  );
}
