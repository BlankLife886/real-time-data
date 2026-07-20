"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  MinutePoint,
  StockChart,
  StockQuote,
  StockSearchHit,
} from "@/lib/stocks";
import type { CryptoPayload } from "@/lib/extras";
import { DEFAULT_INDICES } from "@/lib/stocks";
import { loadSettings, saveSettings } from "@/lib/settings";
import { Panel } from "./ui";

/** 中国市场惯例：红涨绿跌 */
function toneOf(pct: number): string {
  if (pct > 0) return "up";
  if (pct < 0) return "down";
  return "flat";
}

function fmtPrice(n: number): string {
  return n >= 1000 ? n.toFixed(2) : n.toFixed(n >= 100 ? 2 : 3).replace(/0$/, "");
}

function fmtPct(n: number): string {
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function marketLabel(code: string): string {
  if (code.startsWith("sh") || code.startsWith("sz")) return "A股";
  if (code.startsWith("hk")) return "港股";
  return "美股";
}

export function StocksView() {
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<StockQuote[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string>("sh000001");
  const watchRef = useRef<string[]>([]);

  useEffect(() => {
    const list = loadSettings().watchlist;
    setWatchlist(list);
    watchRef.current = list;
  }, []);

  const fetchQuotes = useCallback(async () => {
    try {
      const codes = [...DEFAULT_INDICES, ...watchRef.current].join(",");
      const res = await fetch(`/api/stocks?codes=${codes}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        quotes?: StockQuote[];
        updatedAt?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setQuotes(data.quotes ?? []);
      setUpdatedAt(data.updatedAt ?? "");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "行情获取失败");
    } finally {
      setLoading(false);
    }
  }, []);

  // 首次 + 每 15 秒自动刷新（自选为空也要拉指数）
  useEffect(() => {
    fetchQuotes();
    const id = window.setInterval(fetchQuotes, 15_000);
    return () => window.clearInterval(id);
  }, [watchlist, fetchQuotes]);

  const byCode = useMemo(() => {
    const m = new Map<string, StockQuote>();
    for (const q of quotes) m.set(q.code, q);
    return m;
  }, [quotes]);

  const indices = DEFAULT_INDICES.map((c) => byCode.get(c)).filter(
    (q): q is StockQuote => Boolean(q),
  );
  const watchQuotes = watchlist
    .map((c) => byCode.get(c))
    .filter((q): q is StockQuote => Boolean(q));

  const addStock = (code: string) => {
    if (watchlist.includes(code)) return;
    const next = [...watchlist, code];
    setWatchlist(next);
    watchRef.current = next;
    saveSettings({ watchlist: next });
  };

  const removeStock = (code: string) => {
    const next = watchlist.filter((c) => c !== code);
    setWatchlist(next);
    watchRef.current = next;
    saveSettings({ watchlist: next });
  };

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          腾讯公开行情 · 15 秒自动刷新 · 红涨绿跌
          {updatedAt && (
            <span className="dim tabular">
              {" "}
              · 更新 {new Date(updatedAt).toLocaleTimeString("zh-CN", { hour12: false })}
            </span>
          )}
        </p>
        <StockSearch onAdd={addStock} />
      </div>

      {error && <p className="banner-error">{error}</p>}

      <section className="index-row">
        {indices.map((q) => (
          <button
            key={q.code}
            type="button"
            className={`index-card ${toneOf(q.changePct)} ${selected === q.code ? "sel" : ""}`}
            onClick={() => setSelected(q.code)}
          >
            <span className="index-name">{q.name}</span>
            <b className="index-price tabular">{fmtPrice(q.price)}</b>
            <span className="index-chg tabular">
              {q.change > 0 ? "+" : ""}
              {q.change.toFixed(2)} · {fmtPct(q.changePct)}
            </span>
          </button>
        ))}
        {indices.length === 0 && !loading && (
          <p className="empty">暂无指数数据（休市时段接口也会返回最近收盘价）</p>
        )}
      </section>

      <div className="screen-grid">
        <Panel
          title="走势图"
          subtitle={`${byCode.get(selected)?.name ?? selected} · 分时 + 近90日`}
          className="col-7 xtall"
        >
          <ChartPane code={selected} quote={byCode.get(selected)} />
        </Panel>

        <Panel
          title="自选股"
          subtitle="WATCHLIST · 点击行查看走势"
          className="col-5 xtall"
          right={<span className="panel-count tabular">{watchQuotes.length}</span>}
        >
          <table className="stock-table">
            <thead>
              <tr>
                <th>名称</th>
                <th className="num">现价</th>
                <th className="num">涨跌幅</th>
                <th className="num">最高/最低</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {watchQuotes.map((q) => (
                <tr
                  key={q.code}
                  className={selected === q.code ? "sel" : ""}
                  onClick={() => setSelected(q.code)}
                >
                  <td>
                    <span className="stock-name">{q.name}</span>
                    <span className="stock-code dim">
                      {marketLabel(q.code)} {q.code.replace(/^(sh|sz|hk|us)/, "")}
                    </span>
                  </td>
                  <td className={`num tabular ${toneOf(q.changePct)}`}>
                    {fmtPrice(q.price)}
                  </td>
                  <td className={`num tabular ${toneOf(q.changePct)}`}>
                    {fmtPct(q.changePct)}
                  </td>
                  <td className="num tabular dim">
                    {fmtPrice(q.high)} / {fmtPrice(q.low)}
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="stock-del"
                      title="从自选中移除"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeStock(q.code);
                      }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
              {watchQuotes.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty">
                    {loading ? "加载中…" : "自选为空，用右上角搜索添加"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      </div>

      <CryptoPanel />

      <p className="page-foot dim">
        股票数据来自腾讯公开行情接口（约 1-15 秒延迟），加密货币数据来自
        CoinGecko 公开 API。仅供学习参考，不构成投资建议。
      </p>
    </>
  );
}

/* ——— 加密货币 ——— */

function CryptoPanel() {
  const [data, setData] = useState<CryptoPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/extras?include=crypto", { cache: "no-store" });
        const json = (await res.json()) as { crypto?: CryptoPayload | null };
        if (cancelled) return;
        if (!json.crypto) throw new Error("加密货币行情暂不可用");
        setData(json.crypto);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "获取失败");
      }
    };
    load();
    const id = window.setInterval(load, 180_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  return (
    <div className="screen-grid">
      <Panel
        title="加密货币"
        subtitle="COINGECKO · 市值前 20 · 3 分钟刷新"
        className="col-12 xtall"
        right={<span className="panel-count tabular">{data?.coins.length ?? 0}</span>}
      >
        {error && !data ? (
          <p className="empty">{error}</p>
        ) : !data ? (
          <p className="empty">加载中…</p>
        ) : (
          <table className="stock-table">
            <thead>
              <tr>
                <th>#</th>
                <th>币种</th>
                <th className="num">价格（USD）</th>
                <th className="num">24h 涨跌</th>
                <th className="num">24h 高/低</th>
                <th className="num">市值</th>
                <th className="num">24h 成交</th>
              </tr>
            </thead>
            <tbody>
              {data.coins.map((c) => (
                <tr key={c.id}>
                  <td className="tabular dim">{c.rank}</td>
                  <td>
                    <span className="stock-name">{c.name}</span>
                    <span className="stock-code dim">{c.symbol}</span>
                  </td>
                  <td className="num tabular">
                    {c.price >= 1 ? c.price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : c.price.toPrecision(4)}
                  </td>
                  <td className={`num tabular ${toneOf(c.changePct24h)}`}>
                    {fmtPct(c.changePct24h)}
                  </td>
                  <td className="num tabular dim">
                    {c.high24h.toLocaleString("en-US", { maximumFractionDigits: 2 })} /{" "}
                    {c.low24h.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                  </td>
                  <td className="num tabular dim">
                    ${(c.marketCap / 1e9).toFixed(1)}B
                  </td>
                  <td className="num tabular dim">
                    ${(c.volume24h / 1e9).toFixed(2)}B
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

/* ——— 搜索添加 ——— */

function StockSearch({ onAdd }: { onAdd: (code: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<StockSearchHit[]>([]);
  const [openList, setOpenList] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    const query = q.trim();
    if (!query) {
      setHits([]);
      return;
    }
    timer.current = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(query)}`);
        const data = (await res.json()) as { hits?: StockSearchHit[] };
        setHits(data.hits ?? []);
        setOpenList(true);
      } catch {
        setHits([]);
      }
    }, 350);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [q]);

  return (
    <div className="stock-search">
      <input
        value={q}
        placeholder="搜索股票加自选：如 茅台 / AAPL / 腾讯…"
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => hits.length > 0 && setOpenList(true)}
        onBlur={() => window.setTimeout(() => setOpenList(false), 200)}
      />
      {openList && hits.length > 0 && (
        <ul className="stock-hits">
          {hits.map((h) => (
            <li key={h.code}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onAdd(h.code);
                  setQ("");
                  setHits([]);
                  setOpenList(false);
                }}
              >
                <b>{h.name}</b>
                <span className="dim">
                  {marketLabel(h.code)} · {h.code}
                </span>
                <em>+ 自选</em>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ——— 走势图 ——— */

function ChartPane({ code, quote }: { code: string; quote?: StockQuote }) {
  const [chart, setChart] = useState<StockChart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"minute" | "day">("minute");

  useEffect(() => {
    let cancelled = false;
    setChart(null);
    setError(null);
    fetch(`/api/stocks/chart?code=${code}`)
      .then(async (res) => {
        const data = (await res.json()) as StockChart & { error?: string };
        if (cancelled) return;
        if (!res.ok) setError(data.error ?? "图表获取失败");
        else setChart(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "图表获取失败");
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  const prevClose = chart?.prevClose || quote?.prevClose || 0;

  return (
    <div className="chart-pane">
      <div className="chart-toolbar">
        <div className="hot-tabs gh-tabs">
          <button
            type="button"
            className={mode === "minute" ? "on" : ""}
            style={
              mode === "minute"
                ? { color: "#fff", background: "#2fbfae", borderColor: "#2fbfae" }
                : { borderColor: "#2fbfae55" }
            }
            onClick={() => setMode("minute")}
          >
            分时
          </button>
          <button
            type="button"
            className={mode === "day" ? "on" : ""}
            style={
              mode === "day"
                ? { color: "#fff", background: "#2fbfae", borderColor: "#2fbfae" }
                : { borderColor: "#2fbfae55" }
            }
            onClick={() => setMode("day")}
          >
            日K（90天）
          </button>
        </div>
        {quote && (
          <div className={`chart-quote tabular ${toneOf(quote.changePct)}`}>
            {fmtPrice(quote.price)}
            <em>{fmtPct(quote.changePct)}</em>
          </div>
        )}
      </div>

      {error && <p className="empty">{error}</p>}
      {!error && !chart && <p className="empty">加载走势中…</p>}
      {chart && mode === "minute" && (
        <MinuteChart points={chart.minute} prevClose={prevClose} />
      )}
      {chart && mode === "day" && <DayChart days={chart.days} />}

      {quote && (
        <div className="chart-stats">
          <span>
            今开 <b className="tabular">{fmtPrice(quote.open)}</b>
          </span>
          <span>
            昨收 <b className="tabular">{fmtPrice(quote.prevClose)}</b>
          </span>
          <span>
            最高 <b className="tabular up">{fmtPrice(quote.high)}</b>
          </span>
          <span>
            最低 <b className="tabular down">{fmtPrice(quote.low)}</b>
          </span>
          {quote.turnover > 0 && (
            <span>
              换手 <b className="tabular">{quote.turnover}%</b>
            </span>
          )}
          {quote.pe > 0 && (
            <span>
              市盈率 <b className="tabular">{quote.pe}</b>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const W = 800;
const H = 300;

function MinuteChart({
  points,
  prevClose,
}: {
  points: MinutePoint[];
  prevClose: number;
}) {
  if (points.length < 2) return <p className="empty">暂无分时数据（可能休市）</p>;

  const prices = points.map((p) => p.price);
  let min = Math.min(...prices, prevClose || Infinity);
  let max = Math.max(...prices, prevClose || -Infinity);
  if (max - min < 1e-6) {
    max += 1;
    min -= 1;
  }
  const pad = (max - min) * 0.06;
  min -= pad;
  max += pad;

  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - ((v - min) / (max - min)) * H;

  const path = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`)
    .join(" ");
  const area = `${path} L${W},${H} L0,${H} Z`;

  const last = points[points.length - 1].price;
  const up = prevClose > 0 ? last >= prevClose : true;
  const color = up ? "#ff5c6c" : "#34e39b";

  return (
    <div className="chart-svg-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="chart-svg">
        {prevClose > 0 && (
          <line
            x1={0}
            x2={W}
            y1={y(prevClose)}
            y2={y(prevClose)}
            className="chart-baseline"
          />
        )}
        <path d={area} fill={`${color}22`} stroke="none" />
        <path d={path} fill="none" stroke={color} strokeWidth={1.8} />
      </svg>
      <div className="chart-axis tabular">
        <span>{points[0].t.slice(0, 2)}:{points[0].t.slice(2)}</span>
        <span className="dim">
          区间 {min.toFixed(2)} ~ {max.toFixed(2)}
        </span>
        <span>
          {points[points.length - 1].t.slice(0, 2)}:
          {points[points.length - 1].t.slice(2)}
        </span>
      </div>
    </div>
  );
}

function DayChart({ days }: { days: StockChart["days"] }) {
  if (days.length < 2) return <p className="empty">暂无日K数据</p>;

  let min = Math.min(...days.map((d) => d.low));
  let max = Math.max(...days.map((d) => d.high));
  const pad = (max - min) * 0.05;
  min -= pad;
  max += pad;

  const bw = W / days.length;
  const y = (v: number) => H - ((v - min) / (max - min)) * H;

  return (
    <div className="chart-svg-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="chart-svg">
        {days.map((d, i) => {
          const cx = i * bw + bw / 2;
          const up = d.close >= d.open;
          const color = up ? "#ff5c6c" : "#34e39b";
          const bodyTop = y(Math.max(d.open, d.close));
          const bodyH = Math.max(1, Math.abs(y(d.open) - y(d.close)));
          return (
            <g key={d.date}>
              <line x1={cx} x2={cx} y1={y(d.high)} y2={y(d.low)} stroke={color} strokeWidth={1} />
              <rect
                x={cx - bw * 0.32}
                width={bw * 0.64}
                y={bodyTop}
                height={bodyH}
                fill={up ? color : color}
                opacity={up ? 0.9 : 0.75}
              />
            </g>
          );
        })}
      </svg>
      <div className="chart-axis tabular">
        <span>{days[0].date}</span>
        <span className="dim">
          区间 {min.toFixed(2)} ~ {max.toFixed(2)}
        </span>
        <span>{days[days.length - 1].date}</span>
      </div>
    </div>
  );
}
