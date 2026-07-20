"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  CmaPayload,
  GovPolicy,
  GovPolicyPayload,
  MacroPayload,
} from "@/lib/gov";
import { formatShanghaiDateTime } from "@/lib/time";
import { Panel } from "./ui";

/**
 * 政务页：国务院/部委政策文件 + 全国气象预警 + 中国宏观指标（世界银行开放数据）。
 */

const LEVEL_COLOR: Record<string, string> = {
  红色: "#ff4d4f",
  橙色: "#ff9a3c",
  黄色: "#ffd23f",
  蓝色: "#56a8ff",
  白色: "#e9edf3",
  其他: "#8b95a5",
};

interface GovProps {
  policies: GovPolicyPayload | null;
  cma: CmaPayload | null;
  macro: MacroPayload | null;
}

export function GovView({ policies: p0, cma: c0, macro: m0 }: GovProps) {
  const [policies, setPolicies] = useState(p0);
  const [cma, setCma] = useState(c0);
  const [macro, setMacro] = useState(m0);
  const [alarmFilter, setAlarmFilter] = useState<string>("全部");

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/gov", { cache: "no-store" });
        const json = (await res.json()) as {
          policies?: GovPolicyPayload | null;
          cma?: CmaPayload | null;
          macro?: MacroPayload | null;
        };
        if (json.policies) setPolicies(json.policies);
        if (json.cma) setCma(json.cma);
        if (json.macro) setMacro(json.macro);
      } catch {
        /* 保留旧数据 */
      }
    };
    const id = window.setInterval(load, 10 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const shownAlarms = useMemo(() => {
    if (!cma) return [];
    const list =
      alarmFilter === "全部"
        ? cma.alarms
        : cma.alarms.filter((a) => a.level === alarmFilter);
    return list.slice(0, 40);
  }, [cma, alarmFilter]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          国务院政策 · 部委文件 · 全国气象预警 · 宏观指标
          {policies && ` · 更新于 ${formatShanghaiDateTime(policies.updatedAt)}`}
        </p>
      </div>

      {/* ——— 宏观指标卡 ——— */}
      {macro && macro.indicators.length > 0 && (
        <section className="macro-row">
          {macro.indicators.map((ind) => (
            <div key={ind.key} className="macro-card">
              <span className="macro-name">{ind.name}</span>
              <b className="macro-value tabular">
                {formatMacro(ind.latest?.value ?? 0, ind.unit)}
                <i>{ind.unit === "人" || ind.unit === "美元" ? "" : ind.unit}</i>
              </b>
              <MacroSpark series={ind.series} />
              <span className="macro-year dim tabular">
                {ind.series[0]?.year}–{ind.latest?.year} · 世界银行
              </span>
            </div>
          ))}
        </section>
      )}

      <div className="screen-grid">
        {/* ——— 政策文件 ——— */}
        <Panel
          title="国务院文件"
          subtitle="国发 / 国办发 · 政策文件库"
          className="col-6 xtall"
          right={
            <a
              className="panel-link"
              href="https://www.gov.cn/zhengce/zhengceku/"
              target="_blank"
              rel="noreferrer"
            >
              文件库 →
            </a>
          }
        >
          <PolicyList list={policies?.gw ?? []} />
        </Panel>

        <Panel
          title="部委文件"
          subtitle="各部门最新发文"
          className="col-6 xtall"
        >
          <PolicyList list={policies?.bm ?? []} />
        </Panel>

        {/* ——— 气象预警 ——— */}
        <Panel
          title="全国气象预警"
          subtitle="中国气象局 · 生效中"
          className="col-12 xtall"
          right={
            cma ? <span className="panel-count tabular">{cma.total}</span> : undefined
          }
        >
          {!cma ? (
            <p className="empty">气象预警数据暂不可用</p>
          ) : (
            <>
              <div className="alarm-chips">
                <button
                  type="button"
                  className={`alarm-chip ${alarmFilter === "全部" ? "on" : ""}`}
                  onClick={() => setAlarmFilter("全部")}
                >
                  全部 <b className="tabular">{cma.total}</b>
                </button>
                {cma.byLevel.map(({ level, count }) => (
                  <button
                    key={level}
                    type="button"
                    className={`alarm-chip ${alarmFilter === level ? "on" : ""}`}
                    style={{ "--chip": LEVEL_COLOR[level] } as React.CSSProperties}
                    onClick={() => setAlarmFilter(level)}
                  >
                    <i style={{ background: LEVEL_COLOR[level] }} />
                    {level} <b className="tabular">{count}</b>
                  </button>
                ))}
              </div>
              <ul className="alarm-list">
                {shownAlarms.map((a) => (
                  <li key={a.id} title={a.description}>
                    <span
                      className="alarm-level"
                      style={{
                        color: LEVEL_COLOR[a.level],
                        borderColor: `${LEVEL_COLOR[a.level]}66`,
                        background: `${LEVEL_COLOR[a.level]}1a`,
                      }}
                    >
                      {a.kind || "预警"}
                    </span>
                    <span className="alarm-title">{a.title}</span>
                    <span className="alarm-time tabular dim">{a.effective.slice(5)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        政策文件来自中国政府网政策文件库公开检索接口；气象预警来自中国气象局官方接口；
        宏观指标来自世界银行开放数据（年度口径）。
      </p>
    </>
  );
}

function formatMacro(v: number, unit: string): string {
  if (unit === "人") {
    return v >= 100_000_000 ? `${(v / 100_000_000).toFixed(2)}亿` : `${(v / 10_000).toFixed(0)}万`;
  }
  if (unit === "美元") {
    return v >= 10_000 ? `$${(v / 1_000).toFixed(1)}k` : `$${v.toFixed(0)}`;
  }
  return v.toFixed(1);
}

function MacroSpark({ series }: { series: Array<{ year: string; value: number }> }) {
  const W = 120;
  const H = 30;
  if (series.length < 2) return null;
  const vals = series.map((s) => s.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const pts = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * W;
      const y = H - 3 - ((v - min) / span) * (H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const up = vals[vals.length - 1] >= vals[0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="macro-spark" aria-hidden>
      <polyline
        points={pts}
        fill="none"
        stroke={up ? "#3ee6d8" : "#ff8a5c"}
        strokeWidth="1.6"
      />
    </svg>
  );
}

function PolicyList({ list }: { list: GovPolicy[] }) {
  if (list.length === 0) return <p className="empty">数据获取中…</p>;
  return (
    <ul className="policy-list">
      {list.map((p) => (
        <li key={p.url}>
          <a href={p.url} target="_blank" rel="noreferrer" title={p.summary || p.title}>
            <span className="policy-date tabular">{p.date}</span>
            <span className="policy-body">
              <span className="policy-title">{p.title}</span>
              <span className="policy-meta dim">
                {p.pcode && <em className="tabular">{p.pcode}</em>}
                {p.org && <em>{p.org.split(" ")[0]}</em>}
                {p.topic && <em>{p.topic}</em>}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
