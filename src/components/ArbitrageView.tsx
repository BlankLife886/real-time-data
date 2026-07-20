"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArbGroup, ArbPayload } from "@/lib/arbitrage";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

const POLL_MS = 5000;
/** 触发提醒的默认机会分阈值 */
const ALERT_MIN_SCORE = 40;

const SOURCE_COLOR: Record<string, string> = {
  priceai: "#10c9a0",
  cheapai: "#9aa4ff",
};

type SortKey = "score" | "cross" | "spread" | "low";

const SORTS: Array<{ key: SortKey; label: string; hint: string }> = [
  { key: "score", label: "机会分", hint: "综合跨源价差与折让" },
  { key: "cross", label: "跨源价差", hint: "各源最低价之差，可直接搬砖" },
  { key: "spread", label: "捡漏折让", hint: "最低价低于公允价的幅度" },
  { key: "low", label: "最低价", hint: "全组最低价升序" },
];

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function GroupCard({ g }: { g: ArbGroup }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`arb-card ${g.crossSource ? "cross" : ""}`}>
      <div className="arb-card-head" onClick={() => setOpen((v) => !v)}>
        <div className="arb-card-title">
          <span className="arb-name">{g.label}</span>
          <span className="arb-badges">
            {g.crossSource && <span className="arb-chip cross">跨源</span>}
            {g.score >= ALERT_MIN_SCORE && (
              <span className="arb-chip hot">机会 {g.score}</span>
            )}
            {g.persistHours >= 1 && (
              <span
                className="arb-chip stable"
                title="该价差在落库历史中已持续的时长，越久越可能是真机会而非误配噪声"
              >
                持续 {g.persistHours >= 48 ? `${Math.round(g.persistHours / 24)}天` : `${Math.round(g.persistHours)}h`}
              </span>
            )}
          </span>
        </div>
        <div className="arb-card-metrics">
          <span className="arb-metric">
            <em>最低</em>
            <b className="tabular arb-low">¥{g.low}</b>
            <span
              className="arb-src"
              style={{ color: SOURCE_COLOR[g.lowSource] }}
            >
              {g.lowStore || g.lowSource}
            </span>
          </span>
          <span className="arb-metric">
            <em>公允价</em>
            <b className="tabular">¥{g.median}</b>
          </span>
          {g.crossSource ? (
            <span className="arb-metric">
              <em>跨源价差</em>
              <b className="tabular arb-gain">
                ¥{g.crossSpread}
                <span className="dim"> · {pct(g.crossSpreadPct)}</span>
              </b>
            </span>
          ) : (
            <span className="arb-metric">
              <em>折让</em>
              <b className="tabular arb-gain">{pct(g.spreadPct)}</b>
            </span>
          )}
          <span className="arb-metric">
            <em>报价</em>
            <b className="tabular">
              {g.offerCount}
              <span className="dim"> · {g.sourceCount}源</span>
            </b>
          </span>
        </div>
      </div>

      {g.perSourceLow.length >= 2 && (
        <div className="arb-persrc">
          {g.perSourceLow.map((s) => (
            <span key={s.source} className="arb-persrc-item">
              <i style={{ background: SOURCE_COLOR[s.source] }} />
              {s.sourceLabel}
              <b className="tabular"> ¥{s.low}</b>
            </span>
          ))}
        </div>
      )}

      {open && (
        <div className="arb-offers">
          <table className="arb-table">
            <thead>
              <tr>
                <th>源</th>
                <th>店铺 / 渠道</th>
                <th className="num">价格</th>
                <th>状态</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {g.offers.map((o, i) => (
                <tr key={`${o.url}-${i}`}>
                  <td>
                    <span
                      className="arb-dot"
                      style={{ background: SOURCE_COLOR[o.source] }}
                    />
                    {o.sourceLabel}
                  </td>
                  <td className="arb-store" title={o.title}>
                    {o.store || "—"}
                  </td>
                  <td className="num tabular arb-low">¥{o.price}</td>
                  <td className={o.inStock ? "ok" : "dim"}>
                    {o.inStock ? "有货" : "缺货"}
                  </td>
                  <td className="num">
                    {o.url && o.url !== "#" ? (
                      <a
                        href={o.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="arb-go"
                      >
                        去看
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ArbitrageView({ initial }: { initial: ArbPayload | null }) {
  const [data, setData] = useState(initial);
  const [brand, setBrand] = useState("全部");
  const [crossOnly, setCrossOnly] = useState(false);
  const [minScore, setMinScore] = useState(0);
  const [sort, setSort] = useState<SortKey>("score");
  const [shown, setShown] = useState(60);

  /* 价差提醒 */
  const [alertOn, setAlertOn] = useState(false);
  const seenRef = useRef<Set<string>>(new Set());
  const primedRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/arbitrage", { cache: "no-store" });
      const j = (await r.json()) as ArbPayload;
      setData(j);
      return j;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      const j = await refresh();
      if (!alive) return;
      if (!j || j.status === "running") timer = setTimeout(tick, POLL_MS);
    };
    if (!data || data.status === "running") timer = setTimeout(tick, POLL_MS);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.status]);

  /* 命中提醒：跨源且机会分达阈值的新 SKU 触发浏览器通知 */
  useEffect(() => {
    if (!data) return;
    const hits = data.groups.filter(
      (g) => g.crossSource && g.score >= ALERT_MIN_SCORE,
    );
    if (!primedRef.current) {
      /* 首次加载只记录基线，不轰炸历史机会 */
      hits.forEach((g) => seenRef.current.add(g.key));
      primedRef.current = true;
      return;
    }
    if (!alertOn || typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    for (const g of hits) {
      if (seenRef.current.has(g.key)) continue;
      seenRef.current.add(g.key);
      new Notification("套利机会 · " + g.label, {
        body: `最低 ¥${g.low}（${g.lowStore}）· 跨源价差 ¥${g.crossSpread} (${pct(
          g.crossSpreadPct,
        )})`,
        tag: g.key,
      });
    }
  }, [data, alertOn]);

  const toggleAlert = async () => {
    if (alertOn) {
      setAlertOn(false);
      return;
    }
    if (typeof Notification === "undefined") {
      setAlertOn(false);
      return;
    }
    let perm = Notification.permission;
    if (perm === "default") perm = await Notification.requestPermission();
    setAlertOn(perm === "granted");
  };

  const brands = useMemo(() => {
    const set = new Set<string>();
    (data?.groups ?? []).forEach((g) => set.add(g.brand));
    return ["全部", ...[...set].sort()];
  }, [data]);

  const filtered = useMemo(() => {
    let list = data?.groups ?? [];
    if (brand !== "全部") list = list.filter((g) => g.brand === brand);
    if (crossOnly) list = list.filter((g) => g.crossSource);
    if (minScore > 0) list = list.filter((g) => g.score >= minScore);
    const arr = [...list];
    if (sort === "score") arr.sort((a, b) => b.score - a.score);
    else if (sort === "cross") arr.sort((a, b) => b.crossSpread - a.crossSpread);
    else if (sort === "spread") arr.sort((a, b) => b.spreadPct - a.spreadPct);
    else if (sort === "low") arr.sort((a, b) => a.low - b.low);
    return arr;
  }, [data, brand, crossOnly, minScore, sort]);

  useEffect(() => {
    setShown(60);
  }, [brand, crossOnly, minScore, sort]);

  const running = !data || data.status === "running";

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          跨源比价套利 · PriceAI × Cheap AI 同款 AI 订阅归一比价
          {data && ` · 更新于 ${formatShanghaiDateTime(data.updatedAt)}`}
          {running && " · 后台聚合中，数据持续变准"}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            {
              label: "可比 SKU",
              value: data?.matchedSkus ?? 0,
              hint: "≥2 条报价才纳入",
              tone: "cyan",
            },
            {
              label: "跨源机会",
              value: data?.crossSourceSkus ?? 0,
              hint: "两源都有货，可直接搬砖",
              tone: "green",
            },
            {
              label: "聚合报价",
              value: data?.totalOffers ?? 0,
              hint: running ? "抓取中…" : "已归一",
              tone: "amber",
            },
            {
              label: "最高机会分",
              value: data?.groups?.[0]?.score ?? 0,
              hint: data?.groups?.[0]?.label ?? "—",
              tone: "pink",
            },
          ]}
        />

        <Panel
          title="套利机会"
          subtitle="ARBITRAGE · 跨源价差 + 捡漏折让"
          className="col-12 xy-fill"
          right={
            <span className="panel-count tabular">
              {filtered.length} / {data?.matchedSkus ?? 0}
            </span>
          }
        >
          {data?.sources && (
            <div className="arb-srcbar">
              {data.sources.map((s) => (
                <span key={s.id} className="arb-srcstat">
                  <i style={{ background: SOURCE_COLOR[s.id] }} />
                  {s.label}
                  <b className="tabular"> {s.offers}</b>
                  {s.status === "running" && <em className="dim"> 抓取中</em>}
                </span>
              ))}
            </div>
          )}

          <div className="xy-bar">
            <div className="xy-sorts">
              {SORTS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={`deal-sort ${sort === s.key ? "on" : ""}`}
                  title={s.hint}
                  onClick={() => setSort(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`chip ${crossOnly ? "on" : ""}`}
              onClick={() => setCrossOnly((v) => !v)}
              title="只看两个源都有报价、能直接比价搬砖的机会"
            >
              只看跨源
            </button>
            <button
              type="button"
              className={`chip ${minScore > 0 ? "on" : ""}`}
              onClick={() => setMinScore((v) => (v > 0 ? 0 : ALERT_MIN_SCORE))}
              title={`只看机会分 ≥ ${ALERT_MIN_SCORE} 的高价差 SKU`}
            >
              高价差
            </button>
            <button
              type="button"
              className={`chip ${alertOn ? "on" : ""}`}
              onClick={toggleAlert}
              title="出现新的跨源高价差机会时弹浏览器通知"
            >
              {alertOn ? "提醒已开" : "价差提醒"}
            </button>
          </div>

          <div className="xy-bar xy-bar-2">
            <div className="xy-cities">
              {brands.map((b) => (
                <button
                  key={b}
                  type="button"
                  className={brand === b ? "on" : ""}
                  onClick={() => setBrand(b)}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="empty">
              {running
                ? "正在聚合两源报价，请稍候…"
                : "暂无可比 SKU。两源商品命名差异较大时匹配偏少，可切换品牌或关掉筛选。"}
            </p>
          ) : (
            <>
              <div className="arb-list">
                {filtered.slice(0, shown).map((g) => (
                  <GroupCard key={g.key} g={g} />
                ))}
              </div>
              {shown < filtered.length && (
                <div className="xy-more">
                  <button
                    type="button"
                    className="chip"
                    onClick={() => setShown((n) => n + 60)}
                  >
                    展开更多（剩 {filtered.length - shown}）
                  </button>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        同款商品按「品牌·档位·周期」归一比价，价格仅取人民币报价；跨源价差 =
        各源最低价之差，是可直接搬砖的空间，折让 = 最低价低于组内公允价（中位数）的幅度。
        数据来自 PriceAI / Cheap AI 公开接口，仅供比价参考，交易请自行核验商品与店铺。
      </p>
    </>
  );
}
