"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type {
  AllOffersPayload,
  FlatOffer,
  OfficialApiPayload,
  OfficialPricesPayload,
  PriceaiOffer,
  PriceaiOffersPayload,
  PriceaiPayload,
  PriceaiProduct,
  PriceaiStats,
  TransitPayload,
} from "@/lib/priceai";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

const PLATFORM_COLOR: Record<string, string> = {
  ChatGPT: "#10c9a0",
  Claude: "#e8845c",
  Gemini: "#4285f4",
  Grok: "#c9d1e0",
  接码: "#9aa4ff",
  邮箱: "#f5b800",
  其他: "#6b7fa8",
};

const APP_LABEL: Record<string, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  grok: "Grok",
  perplexity: "Perplexity",
  cursor: "Cursor",
};

function tint(p: string): string {
  return PLATFORM_COLOR[p] ?? PLATFORM_COLOR["其他"];
}

function shortTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

function priceText(p: PriceaiProduct): string {
  if (p.lowestPrice === null) return "—";
  const symbol = p.currency === "CNY" ? "¥" : `${p.currency} `;
  return `${symbol}${p.lowestPrice}`;
}

/* ——— 逐商品完整报价（行内展开） ——— */

function OfferList({ productId }: { productId: string }) {
  const [data, setData] = useState<PriceaiOffersPayload | null>(null);
  const [offers, setOffers] = useState<PriceaiOffer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = async (offset: number) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        `/api/priceai/offers?id=${encodeURIComponent(productId)}&offset=${offset}&limit=50`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as PriceaiOffersPayload;
      setData(json);
      setOffers((prev) => (offset === 0 ? json.offers : [...prev, ...json.offers]));
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  if (error && offers.length === 0) {
    return <p className="empty">报价加载失败：{error}</p>;
  }
  if (offers.length === 0) {
    return <p className="empty">正在加载全部报价…</p>;
  }
  return (
    <div className="pa-offers">
      <table className="ldxp-table">
        <thead>
          <tr>
            <th>店铺</th>
            <th>商品原始标题</th>
            <th className="num">价格</th>
            <th className="num">库存</th>
            <th>状态</th>
            <th className="num">最近确认</th>
            <th>链接</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((o) => (
            <tr key={o.id}>
              <td className="pa-source">{o.sourceName || "—"}</td>
              <td className="pa-offer-title" title={o.sourceTitle}>
                {o.sourceTitle || "—"}
                {o.tags.length > 0 && (
                  <span className="pa-tags">
                    {o.tags.slice(0, 3).map((t) => (
                      <em key={t}>{t}</em>
                    ))}
                  </span>
                )}
              </td>
              <td className="num tabular">
                {o.price === null ? "—" : `${o.currency === "CNY" ? "¥" : `${o.currency} `}${o.price}`}
              </td>
              <td className="num tabular">{o.stockCount ?? "—"}</td>
              <td>
                <span className={`pa-status ${o.status === "in_stock" ? "ok" : "no"}`}>
                  {o.status === "in_stock" ? "有货" : "缺货"}
                </span>
              </td>
              <td className="num tabular dim">{shortTime(o.lastSeenAt)}</td>
              <td>
                {o.url ? (
                  <a
                    className="panel-link"
                    href={o.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    原站 ↗
                  </a>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pa-offers-foot">
        <span className="dim tabular">
          已加载 {offers.length} / {data?.total ?? offers.length} 条报价
        </span>
        {data && offers.length < data.total && (
          <button
            type="button"
            className="ghost-btn"
            disabled={loading}
            onClick={() => void load(offers.length)}
          >
            {loading ? "加载中…" : "加载更多报价"}
          </button>
        )}
      </div>
    </div>
  );
}

/* ——— 模块一：卡网订阅比价 ——— */

function ChannelsTab({
  data,
  q,
}: {
  data: PriceaiPayload | null;
  q: string;
}) {
  const [platform, setPlatform] = useState("全部");
  const [expanded, setExpanded] = useState<string | null>(null);

  const products = useMemo(() => {
    let list = data?.products ?? [];
    if (platform !== "全部") list = list.filter((p) => p.platform === platform);
    const kw = q.trim().toLowerCase();
    if (kw) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(kw) ||
          p.summary.toLowerCase().includes(kw) ||
          p.sourceName.toLowerCase().includes(kw) ||
          p.sourceTitle.toLowerCase().includes(kw),
      );
    }
    return list;
  }, [data, platform, q]);

  const tabs = useMemo(
    () => ["全部", ...(data?.platforms.map((p) => p.name) ?? [])],
    [data],
  );

  if (!data) {
    return <p className="empty">正在从 PriceAI 拉取比价数据…（首次约 5-10 秒）</p>;
  }

  return (
    <>
      <div className="ldxp-bar">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            className={platform === t ? "on" : ""}
            onClick={() => setPlatform(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {products.length === 0 ? (
        <p className="empty">没有匹配的商品</p>
      ) : (
        <table className="ldxp-table pa-table">
          <thead>
            <tr>
              <th>商品（点击展开全部报价）</th>
              <th>平台</th>
              <th className="num">最低价</th>
              <th className="num">有货/报价</th>
              <th className="num">质保</th>
              <th>最低价来源</th>
              <th className="num">最近确认</th>
              <th>原站</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <Fragment key={p.id}>
                <tr
                  className={`pa-row ${expanded === p.id ? "open" : ""}`}
                  onClick={() => setExpanded(expanded === p.id ? null : p.id)}
                >
                  <td className="pa-name">
                    <b>
                      <span className="pa-caret" aria-hidden>
                        {expanded === p.id ? "▾" : "▸"}
                      </span>
                      {p.name}
                    </b>
                    {p.summary && <span className="pa-sub">{p.summary}</span>}
                  </td>
                  <td>
                    <em
                      className="hot-tag"
                      style={{ color: tint(p.platform), borderColor: `${tint(p.platform)}55` }}
                    >
                      {p.platform}
                    </em>
                  </td>
                  <td className="num">
                    <b className={`tabular pa-price ${p.priceTone === "good" ? "good" : ""}`}>
                      {priceText(p)}
                    </b>
                    {p.priceLabel && p.priceLabel !== "有货" && (
                      <span className="pa-label">{p.priceLabel}</span>
                    )}
                  </td>
                  <td className="num tabular">
                    {p.inStockCount}/{p.offerCount}
                  </td>
                  <td className="num tabular">
                    {p.warrantyOfferCount > 0 ? p.warrantyOfferCount : "—"}
                  </td>
                  <td className="pa-source" title={p.sourceTitle}>
                    {p.sourceName || "—"}
                  </td>
                  <td className="num tabular dim">{shortTime(p.latestSeenAt)}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {p.buyUrl && p.buyUrl !== "#" ? (
                      <a
                        className="panel-link"
                        href={p.buyUrl}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                      >
                        购买 ↗
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
                {expanded === p.id && (
                  <tr className="pa-expand">
                    <td colSpan={8}>
                      <OfferList productId={p.id} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/* ——— 模块一B：全部报价平铺 ——— */

type AllOffersMeta = Omit<AllOffersPayload, "offers"> & { offset: number; offers: FlatOffer[] };

function AllOffersTab({ q }: { q: string }) {
  const [offers, setOffers] = useState<FlatOffer[]>([]);
  const [meta, setMeta] = useState<AllOffersMeta | null>(null);
  const [platform, setPlatform] = useState("全部");
  const [sort, setSort] = useState<"default" | "asc" | "desc" | "stock">("default");
  const [shown, setShown] = useState(500);

  /* 分块拉全量 + 聚合进行中每 8 秒轮询进度 */
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const loadAll = async () => {
      try {
        const first = await fetch("/api/priceai/all-offers?offset=0&limit=3000", {
          cache: "no-store",
        });
        if (!first.ok || cancelled) return;
        const head = (await first.json()) as AllOffersMeta;
        const acc = [...head.offers];
        while (acc.length < head.collected && !cancelled) {
          const res = await fetch(
            `/api/priceai/all-offers?offset=${acc.length}&limit=3000`,
            { cache: "no-store" },
          );
          if (!res.ok) break;
          const page = (await res.json()) as AllOffersMeta;
          if (page.offers.length === 0) break;
          acc.push(...page.offers);
        }
        if (cancelled) return;
        setMeta(head);
        setOffers(acc);
        timer = window.setTimeout(loadAll, head.status === "running" ? 8_000 : 5 * 60_000);
      } catch {
        if (!cancelled) timer = window.setTimeout(loadAll, 15_000);
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const platforms = useMemo(() => {
    const set = new Set(offers.map((o) => o.platform));
    return ["全部", ...set];
  }, [offers]);

  const list = useMemo(() => {
    let l = offers;
    if (platform !== "全部") l = l.filter((o) => o.platform === platform);
    const kw = q.trim().toLowerCase();
    if (kw) {
      l = l.filter(
        (o) =>
          o.productName.toLowerCase().includes(kw) ||
          o.sourceName.toLowerCase().includes(kw) ||
          o.sourceTitle.toLowerCase().includes(kw),
      );
    }
    if (sort === "asc") l = [...l].sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12));
    else if (sort === "desc") l = [...l].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    else if (sort === "stock")
      l = [...l].sort((a, b) => (b.stockCount ?? -1) - (a.stockCount ?? -1));
    return l;
  }, [offers, platform, q, sort]);

  if (offers.length === 0) {
    return (
      <p className="empty">
        正在后台聚合全部报价（45 个商品 × 全部渠道，首轮约 1-2 分钟，期间已抓到的部分会先显示）…
      </p>
    );
  }

  return (
    <>
      <div className="ldxp-bar">
        {platforms.map((t) => (
          <button
            key={t}
            type="button"
            className={platform === t ? "on" : ""}
            onClick={() => {
              setPlatform(t);
              setShown(500);
            }}
          >
            {t}
          </button>
        ))}
        <select
          className="pa-sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
        >
          <option value="default">默认排序（按商品 · 有货优先）</option>
          <option value="asc">价格从低到高</option>
          <option value="desc">价格从高到低</option>
          <option value="stock">库存从多到少</option>
        </select>
      </div>
      <p className="pa-progress dim tabular">
        已聚合 {meta?.collected ?? offers.length} 条报价（上游约 {meta?.estimate ?? "—"} 条）
        {meta?.status === "running"
          ? ` · 后台抓取中 ${meta.fetchedProducts}/${meta.productTotal} 个商品…`
          : " · 本轮已抓全，15 分钟自动重聚合"}
        {` · 当前筛选 ${list.length} 条`}
      </p>
      <table className="ldxp-table pa-table">
        <thead>
          <tr>
            <th>商品</th>
            <th>店铺</th>
            <th>渠道原始标题</th>
            <th className="num">价格</th>
            <th className="num">库存</th>
            <th>状态</th>
            <th className="num">最近确认</th>
            <th>链接</th>
          </tr>
        </thead>
        <tbody>
          {list.slice(0, shown).map((o) => (
            <tr key={o.id || `${o.productId}-${o.url}`}>
              <td className="pa-source">
                <em
                  className="hot-tag"
                  style={{ color: tint(o.platform), borderColor: `${tint(o.platform)}55` }}
                >
                  {o.productName}
                </em>
              </td>
              <td className="pa-source">{o.sourceName || "—"}</td>
              <td className="pa-offer-title" title={o.sourceTitle}>
                {o.sourceTitle || "—"}
                {o.tags.length > 0 && (
                  <span className="pa-tags">
                    {o.tags.slice(0, 2).map((t) => (
                      <em key={t}>{t}</em>
                    ))}
                  </span>
                )}
              </td>
              <td className="num">
                <b className="tabular pa-price">
                  {o.price === null
                    ? "—"
                    : `${o.currency === "CNY" ? "¥" : `${o.currency} `}${o.price}`}
                </b>
              </td>
              <td className="num tabular">{o.stockCount ?? "—"}</td>
              <td>
                <span className={`pa-status ${o.status === "in_stock" ? "ok" : "no"}`}>
                  {o.status === "in_stock" ? "有货" : "缺货"}
                </span>
              </td>
              <td className="num tabular dim">{shortTime(o.lastSeenAt)}</td>
              <td>
                {o.url ? (
                  <a
                    className="panel-link"
                    href={o.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    原站 ↗
                  </a>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > shown && (
        <div className="pa-offers-foot">
          <span className="dim tabular">
            已显示 {shown} / {list.length} 条
          </span>
          <button type="button" className="ghost-btn" onClick={() => setShown(shown + 500)}>
            显示更多
          </button>
        </div>
      )}
    </>
  );
}

/* ——— 模块一C：Cheap AI 聚合导航 ——— */

interface CheapaiItem {
  name: string;
  category: string;
  status: string;
  price: number | null;
  storeName: string;
  imageUrl: string;
  productUrl: string;
}

interface CheapaiResp {
  updatedAt: string;
  status: "running" | "done";
  fetchedPages: number;
  pageTotal: number;
  total: number;
  categories: string[];
  collected: number;
  offset: number;
  items: CheapaiItem[];
}

function CheapaiTab({ q }: { q: string }) {
  const [items, setItems] = useState<CheapaiItem[]>([]);
  const [meta, setMeta] = useState<CheapaiResp | null>(null);
  const [cat, setCat] = useState("全部");
  const [sort, setSort] = useState<"default" | "asc" | "desc">("default");
  const [shown, setShown] = useState(500);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const loadAll = async () => {
      try {
        const first = await fetch("/api/cheapai?offset=0&limit=3000", { cache: "no-store" });
        if (!first.ok || cancelled) return;
        const head = (await first.json()) as CheapaiResp;
        const acc = [...head.items];
        while (acc.length < head.collected && !cancelled) {
          const res = await fetch(`/api/cheapai?offset=${acc.length}&limit=3000`, {
            cache: "no-store",
          });
          if (!res.ok) break;
          const page = (await res.json()) as CheapaiResp;
          if (page.items.length === 0) break;
          acc.push(...page.items);
        }
        if (cancelled) return;
        setMeta(head);
        setItems(acc);
        timer = window.setTimeout(loadAll, head.status === "running" ? 6_000 : 5 * 60_000);
      } catch {
        if (!cancelled) timer = window.setTimeout(loadAll, 15_000);
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const cats = useMemo(() => {
    const set = new Set(items.map((i) => i.category).filter(Boolean));
    return ["全部", ...set];
  }, [items]);

  const list = useMemo(() => {
    let l = items;
    if (cat !== "全部") l = l.filter((i) => i.category === cat);
    const kw = q.trim().toLowerCase();
    if (kw) {
      l = l.filter(
        (i) => i.name.toLowerCase().includes(kw) || i.storeName.toLowerCase().includes(kw),
      );
    }
    if (sort === "asc") l = [...l].sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12));
    else if (sort === "desc") l = [...l].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    return l;
  }, [items, cat, q, sort]);

  if (items.length === 0) {
    return <p className="empty">正在聚合 Cheap AI 商品库（1300+ 商品，首轮约 20 秒）…</p>;
  }

  return (
    <>
      <div className="ldxp-bar">
        {cats.map((t) => (
          <button
            key={t}
            type="button"
            className={cat === t ? "on" : ""}
            onClick={() => {
              setCat(t);
              setShown(500);
            }}
          >
            {t}
          </button>
        ))}
        <select
          className="pa-sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
        >
          <option value="default">默认排序（更新时间）</option>
          <option value="asc">价格从低到高</option>
          <option value="desc">价格从高到低</option>
        </select>
      </div>
      <p className="pa-progress dim tabular">
        已聚合 {meta?.collected ?? items.length} / {meta?.total ?? "—"} 条商品
        {meta?.status === "running"
          ? ` · 后台抓取中 ${meta.fetchedPages}/${meta.pageTotal} 页…`
          : " · 本轮已抓全，15 分钟自动重聚合"}
        {` · 当前筛选 ${list.length} 条`}
      </p>
      <table className="ldxp-table pa-table">
        <thead>
          <tr>
            <th>商品</th>
            <th>分类</th>
            <th>店铺</th>
            <th className="num">价格</th>
            <th>状态</th>
            <th>链接</th>
          </tr>
        </thead>
        <tbody>
          {list.slice(0, shown).map((i, idx) => (
            <tr key={`${i.productUrl}-${idx}`}>
              <td className="pa-offer-title" title={i.name}>
                {i.name || "—"}
              </td>
              <td>
                <em
                  className="hot-tag"
                  style={{ color: tint(i.category), borderColor: `${tint(i.category)}55` }}
                >
                  {i.category}
                </em>
              </td>
              <td className="pa-source">{i.storeName || "—"}</td>
              <td className="num">
                <b className="tabular pa-price">{i.price === null ? "—" : `¥${i.price}`}</b>
              </td>
              <td>
                <span className={`pa-status ${i.status === "in_stock" ? "ok" : "no"}`}>
                  {i.status === "in_stock" ? "有货" : "缺货"}
                </span>
              </td>
              <td>
                {i.productUrl ? (
                  <a
                    className="panel-link"
                    href={i.productUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    原站 ↗
                  </a>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > shown && (
        <div className="pa-offers-foot">
          <span className="dim tabular">
            已显示 {shown} / {list.length} 条
          </span>
          <button type="button" className="ghost-btn" onClick={() => setShown(shown + 500)}>
            显示更多
          </button>
        </div>
      )}
    </>
  );
}

/* ——— 模块二：官方订阅多地区价 ——— */

function OfficialTab({
  data,
  q,
}: {
  data: OfficialPricesPayload | null;
  q: string;
}) {
  const [plan, setPlan] = useState("");

  const plans = data?.plans ?? [];
  const active = plan || (plans[0] ? `${plans[0].app}/${plans[0].plan}` : "");

  const rows = useMemo(() => {
    let list = data?.rows ?? [];
    if (active) {
      const [app, pl] = active.split("/");
      list = list.filter((r) => r.app === app && r.plan === pl);
    }
    const kw = q.trim().toLowerCase();
    if (kw) list = list.filter((r) => r.country.toLowerCase().includes(kw));
    return [...list].sort((a, b) => (a.cnyPrice ?? 1e9) - (b.cnyPrice ?? 1e9));
  }, [data, active, q]);

  if (!data) return <p className="empty">正在加载官方订阅地区价…</p>;

  return (
    <>
      <div className="ldxp-bar">
        {plans.map((p) => {
          const key = `${p.app}/${p.plan}`;
          return (
            <button
              key={key}
              type="button"
              className={active === key ? "on" : ""}
              onClick={() => setPlan(key)}
            >
              {APP_LABEL[p.app] ?? p.app} {p.label.replace(APP_LABEL[p.app] ?? "", "").trim() || p.label}
            </button>
          );
        })}
      </div>
      <table className="ldxp-table pa-table">
        <thead>
          <tr>
            <th>地区</th>
            <th className="num">当地价</th>
            <th className="num">人民币估算</th>
            <th>状态</th>
            <th className="num">采集时间</th>
            <th>证据</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.countryCode}-${i}`}>
              <td>
                {r.country} <span className="dim">{r.countryCode}</span>
              </td>
              <td className="num tabular">{r.priceText || "—"}</td>
              <td className="num">
                <b className={`tabular pa-price ${i === 0 ? "good" : ""}`}>
                  {r.cnyPrice === null ? "—" : `¥${r.cnyPrice.toFixed(2)}`}
                </b>
              </td>
              <td>
                <span className={`pa-status ${r.status === "available" ? "ok" : "no"}`}>
                  {r.status === "available" ? "可用" : r.status || "—"}
                </span>
              </td>
              <td className="num tabular dim">{shortTime(r.fetchedAt)}</td>
              <td>
                {r.sourceUrl ? (
                  <a
                    className="panel-link"
                    href={r.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    来源 ↗
                  </a>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/* ——— 模块三：官方 API 价目 ——— */

function ApiTab({ data, q }: { data: OfficialApiPayload | null; q: string }) {
  const [family, setFamily] = useState("全部");

  const families = useMemo(() => {
    const set = new Set((data?.models ?? []).map((m) => m.family).filter(Boolean));
    return ["全部", ...set];
  }, [data]);

  const models = useMemo(() => {
    let list = data?.models ?? [];
    if (family !== "全部") list = list.filter((m) => m.family === family);
    const kw = q.trim().toLowerCase();
    if (kw) {
      list = list.filter(
        (m) => m.name.toLowerCase().includes(kw) || m.description.toLowerCase().includes(kw),
      );
    }
    return list;
  }, [data, family, q]);

  if (!data) return <p className="empty">正在加载官方 API 价目…</p>;

  return (
    <>
      <div className="ldxp-bar">
        {families.map((f) => (
          <button
            key={f}
            type="button"
            className={family === f ? "on" : ""}
            onClick={() => setFamily(f)}
          >
            {f}
          </button>
        ))}
      </div>
      <table className="ldxp-table pa-table">
        <thead>
          <tr>
            <th>模型</th>
            <th>系列</th>
            <th className="num">输入 $/M</th>
            <th className="num">输出 $/M</th>
            <th>上下文</th>
            <th>能力</th>
            <th>官方价目</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m.id}>
              <td className="pa-name">
                <b>{m.name}</b>
                <span className="pa-sub">{m.description}</span>
              </td>
              <td>{m.family || "—"}</td>
              <td className="num tabular">{m.inputUsd ?? "—"}</td>
              <td className="num tabular">{m.outputUsd ?? "—"}</td>
              <td className="dim">{m.contextWindow || "—"}</td>
              <td className="pa-cap">
                {m.capabilities.slice(0, 4).map((c) => (
                  <em key={c}>{c}</em>
                ))}
              </td>
              <td>
                {m.sourceUrl ? (
                  <a
                    className="panel-link"
                    href={m.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    价目 ↗
                  </a>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {data.plans.length > 0 && (
        <>
          <h3 className="pa-h3">官方订阅套餐额度</h3>
          <table className="ldxp-table pa-table">
            <thead>
              <tr>
                <th>套餐</th>
                <th>提供方</th>
                <th className="num">价格</th>
                <th>额度说明</th>
                <th>官网</th>
              </tr>
            </thead>
            <tbody>
              {data.plans.map((p) => (
                <tr key={`${p.provider}-${p.name}`}>
                  <td>
                    <b>{p.name}</b>
                  </td>
                  <td>{p.provider}</td>
                  <td className="num tabular">{p.priceLabel || "—"}</td>
                  <td className="pa-quota">{p.quotaSummary || "—"}</td>
                  <td>
                    {p.url ? (
                      <a
                        className="panel-link"
                        href={p.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                      >
                        官网 ↗
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

/* ——— 模块四：API 中转站 ——— */

function TransitTab({ data }: { data: TransitPayload | null }) {
  const [expanded, setExpanded] = useState<string | null>(null);

  if (!data) return <p className="empty">正在加载中转站清单…</p>;

  return (
    <div className="pa-stations">
      {data.stations.map((s) => (
        <div key={s.id} className={`pa-station ${expanded === s.id ? "open" : ""}`}>
          <button
            type="button"
            className="pa-station-head"
            onClick={() => setExpanded(expanded === s.id ? null : s.id)}
          >
            <span className="pa-caret" aria-hidden>
              {expanded === s.id ? "▾" : "▸"}
            </span>
            <b>{s.name}</b>
            <span className={`pa-status ${s.status === "active" ? "ok" : "no"}`}>
              {s.status === "active" ? "在线" : s.status}
            </span>
            {s.riskLabels.slice(0, 3).map((r) => (
              <em key={r} className="pa-risk">
                {r}
              </em>
            ))}
            <span className="pa-station-meta dim tabular">
              {s.prices.length} 组价格 · {shortTime(s.lastUpdatedAt)}
            </span>
          </button>
          {expanded === s.id && (
            <div className="pa-station-body">
              {s.summary && <p className="pa-sub">{s.summary}</p>}
              <p className="dim">
                {s.operatorType && `运营类型：${s.operatorType} · `}
                {s.minimumTopUp && `最低充值：${s.minimumTopUp} · `}
                {s.paymentMethods.length > 0 && `支付：${s.paymentMethods.join(" / ")}`}
                {s.websiteUrl && (
                  <>
                    {" · "}
                    <a
                      className="panel-link"
                      href={s.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                    >
                      官网 ↗
                    </a>
                  </>
                )}
              </p>
              {s.prices.length > 0 && (
                <table className="ldxp-table">
                  <thead>
                    <tr>
                      <th>分组</th>
                      <th>系列</th>
                      <th>计费</th>
                      <th className="num">充值比</th>
                      <th className="num">输入 ¥/M</th>
                      <th className="num">输出 ¥/M</th>
                      <th className="num">固定价</th>
                      <th>标准模型</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.prices.map((p, i) => (
                      <tr key={`${p.groupName}-${i}`}>
                        <td className="pa-source" title={p.groupName}>
                          {p.groupName || "—"}
                        </td>
                        <td>{p.family || "—"}</td>
                        <td>{p.billingMode || "—"}</td>
                        <td className="num tabular">{p.rechargeRatio || "—"}</td>
                        <td className="num tabular">{p.inputPrice ?? "—"}</td>
                        <td className="num tabular">{p.outputPrice ?? "—"}</td>
                        <td className="num tabular">{p.fixedPrice ?? "—"}</td>
                        <td className="dim">{p.standardModel || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/* ——— 实时数据图表（活跃度 / 平台分布 / 价格区间） ——— */

const AW = 480;
const AH = 120;

function ActivityChart({ stats }: { stats: PriceaiStats }) {
  const pts = stats.activity;
  const max = Math.max(1, ...pts.map((p) => p.count));
  const step = AW / Math.max(1, pts.length - 1);
  const y = (c: number) => AH - 8 - (c / max) * (AH - 26);
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)} ${y(p.count).toFixed(1)}`).join(" ");
  const area = `${line} L${AW} ${AH} L0 ${AH} Z`;
  const peakIdx = pts.reduce((best, p, i) => (p.count > pts[best].count ? i : best), 0);
  const peak = pts[peakIdx];

  return (
    <div className="pa-chart">
      <svg viewBox={`0 0 ${AW} ${AH}`} preserveAspectRatio="none" className="pa-chart-svg" aria-hidden>
        <defs>
          <linearGradient id="pa-act-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(62, 230, 216, 0.32)" />
            <stop offset="100%" stopColor="rgba(62, 230, 216, 0.02)" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1="0"
            x2={AW}
            y1={AH - 8 - f * (AH - 26)}
            y2={AH - 8 - f * (AH - 26)}
            stroke="rgba(148, 163, 184, 0.1)"
            strokeDasharray="3 5"
          />
        ))}
        <path d={area} fill="url(#pa-act-fill)" />
        <path d={line} fill="none" stroke="#3ee6d8" strokeWidth="1.8" />
        {peak.count > 0 && (
          <circle cx={peakIdx * step} cy={y(peak.count)} r="3" fill="#3ee6d8" />
        )}
      </svg>
      <div className="pa-chart-axis tabular dim">
        <span>{pts[0]?.hour ?? ""}</span>
        <span>{pts[Math.floor(pts.length / 2)]?.hour ?? ""}</span>
        <span>{peak.count > 0 ? `峰值 ${peak.hour} · ${peak.count} 条` : "聚合中…"}</span>
      </div>
    </div>
  );
}

function PlatformBars({ stats }: { stats: PriceaiStats }) {
  const rows = stats.platforms.slice(0, 7);
  const max = Math.max(1, ...rows.map((r) => r.offers));
  if (rows.length === 0) return <p className="empty">聚合中…</p>;
  return (
    <div className="pa-plat">
      {rows.map((r) => (
        <div key={r.name} className="pa-plat-row">
          <span className="pa-plat-name" style={{ color: tint(r.name) }}>
            {r.name}
          </span>
          <div className="pa-plat-track">
            <i
              style={{
                width: `${(r.offers / max) * 100}%`,
                background: `${tint(r.name)}33`,
              }}
            />
            <i
              className="pa-plat-stock"
              style={{
                width: `${(r.inStock / max) * 100}%`,
                background: tint(r.name),
              }}
            />
          </div>
          <span className="pa-plat-val tabular">
            {r.inStock}/{r.offers}
            {r.low !== null && <em className="dim"> · 低至 ¥{r.low}</em>}
          </span>
        </div>
      ))}
      <p className="pa-chart-note dim">实色 = 有货 · 底色 = 全部报价</p>
    </div>
  );
}

function PriceHistogram({ stats }: { stats: PriceaiStats }) {
  const buckets = stats.priceBuckets;
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (total === 0) return <p className="empty">聚合中…</p>;
  return (
    <div className="pa-hist">
      <div className="pa-hist-bars">
        {buckets.map((b) => (
          <div key={b.label} className="pa-hist-col" title={`¥${b.label} · ${b.count} 条`}>
            <span className="pa-hist-count tabular">{b.count > 0 ? b.count : ""}</span>
            <i style={{ height: `${Math.max(2, (b.count / max) * 100)}%` }} />
            <span className="pa-hist-label tabular dim">{b.label}</span>
          </div>
        ))}
      </div>
      <p className="pa-chart-note dim">按人民币报价分桶 · 共 {total} 条</p>
    </div>
  );
}

function CheapestChart({ channels }: { channels: PriceaiPayload | null }) {
  const rows = useMemo(() => {
    return (channels?.products ?? [])
      .filter((p) => p.lowestPrice !== null && p.lowestPrice > 0)
      .sort((a, b) => b.offerCount - a.offerCount)
      .slice(0, 8)
      .sort((a, b) => a.lowestPrice! - b.lowestPrice!);
  }, [channels]);

  if (rows.length === 0) return <p className="empty">加载中…</p>;
  const max = Math.max(...rows.map((r) => r.lowestPrice!));
  return (
    <div className="pa-plat">
      {rows.map((r) => (
        <div key={r.id} className="pa-plat-row pa-cheap-row">
          <span className="pa-plat-name" style={{ color: tint(r.platform) }} title={r.name}>
            {r.name}
          </span>
          <div className="pa-plat-track">
            <i
              style={{
                /* 平方根比例：¥4 和 ¥288 都看得见 */
                width: `${Math.max(3, Math.sqrt(r.lowestPrice! / max) * 100)}%`,
                background: `linear-gradient(90deg, ${tint(r.platform)}, ${tint(r.platform)}44)`,
              }}
            />
          </div>
          <span className="pa-plat-val tabular">
            <b className="pa-price good">¥{r.lowestPrice}</b>
          </span>
        </div>
      ))}
      <p className="pa-chart-note dim">按报价量取前 8 个热门商品 · 全网最低价升序</p>
    </div>
  );
}

function ChartsRow({ channels }: { channels: PriceaiPayload | null }) {
  const [stats, setStats] = useState<PriceaiStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const load = async () => {
      try {
        const res = await fetch("/api/priceai/stats", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as PriceaiStats;
        setStats(json);
        /* 后台聚合期间 8 秒一刷（图表随抓取进度增长），完成后 2 分钟一刷 */
        timer = window.setTimeout(load, json.status === "running" ? 8_000 : 120_000);
      } catch {
        if (!cancelled) timer = window.setTimeout(load, 15_000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const running = stats?.status === "running";
  const sub = stats
    ? running
      ? `聚合中 ${stats.fetchedProducts}/${stats.productTotal} 商品 · 已收 ${stats.collected} 条`
      : `${stats.collected} 条报价 · 2 分钟刷新`
    : "加载中…";

  return (
    <>
      <Panel title="报价确认活跃度" subtitle={`24H · ${sub}`} className="col-3 pa-chart-panel">
        {stats ? <ActivityChart stats={stats} /> : <p className="empty">加载中…</p>}
      </Panel>
      <Panel title="热门商品最低价" subtitle="CHEAPEST · TOP 8" className="col-3 pa-chart-panel">
        <CheapestChart channels={channels} />
      </Panel>
      <Panel title="平台报价分布" subtitle="有货 / 全部 · 最低价" className="col-3 pa-chart-panel">
        {stats ? <PlatformBars stats={stats} /> : <p className="empty">加载中…</p>}
      </Panel>
      <Panel title="价格区间分布" subtitle="CNY OFFERS" className="col-3 pa-chart-panel">
        {stats ? <PriceHistogram stats={stats} /> : <p className="empty">加载中…</p>}
      </Panel>
    </>
  );
}

/* ——— 最低价历史走势（SQLite 落库积累） ——— */

interface TrendPoint {
  t: number;
  lowest: number | null;
  inStock: number;
}

const TW = 720;
const TH = 150;

function PriceTrendPanel({
  channels,
  pick,
  onPick,
}: {
  channels: PriceaiPayload | null;
  pick: string;
  onPick: (id: string) => void;
}) {
  /* 候选商品：报价量前 8 的热门商品；涨跌榜选中的榜外商品追加进来 */
  const candidates = useMemo(() => {
    const top = (channels?.products ?? [])
      .filter((p) => p.lowestPrice !== null)
      .sort((a, b) => b.offerCount - a.offerCount)
      .slice(0, 8);
    if (pick && !top.some((p) => p.id === pick)) {
      const extra = channels?.products.find((p) => p.id === pick);
      if (extra) top.push(extra);
    }
    return top;
  }, [channels, pick]);
  const [series, setSeries] = useState<Record<string, TrendPoint[]>>({});
  const active = pick || candidates[0]?.id || "";

  useEffect(() => {
    if (!active || series[active]) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/history/priceai?id=${encodeURIComponent(active)}&days=30`,
          { cache: "no-store" },
        );
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          series: { points: TrendPoint[] } | null;
        };
        if (!cancelled) {
          setSeries((prev) => ({ ...prev, [active]: json.series?.points ?? [] }));
        }
      } catch {
        /* 静默，下次切换重试 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, series]);

  const pts = series[active] ?? [];
  const valid = pts.filter((p) => p.lowest !== null) as Array<TrendPoint & { lowest: number }>;

  let chart: React.ReactNode;
  if (valid.length < 2) {
    chart = (
      <p className="empty">
        价格历史随运行积累（每 20 分钟记录一次快照，运行数小时后可见走势）
        {valid.length === 1 && ` · 当前 1 个记录点：¥${valid[0].lowest}`}
      </p>
    );
  } else {
    const min = Math.min(...valid.map((p) => p.lowest));
    const max = Math.max(...valid.map((p) => p.lowest));
    const span = Math.max(max - min, max * 0.05, 0.01);
    const x = (i: number) => (i / Math.max(valid.length - 1, 1)) * TW;
    const y = (v: number) => TH - 12 - ((v - min) / span) * (TH - 34);
    const line = valid
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p.lowest).toFixed(1)}`)
      .join(" ");
    const area = `${line} L${TW} ${TH} L0 ${TH} Z`;
    const fmt = (t: number) =>
      new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(t));
    chart = (
      <div className="pa-chart">
        <svg viewBox={`0 0 ${TW} ${TH}`} preserveAspectRatio="none" className="pa-chart-svg">
          <defs>
            <linearGradient id="pa-trend-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(255, 138, 92, 0.3)" />
              <stop offset="100%" stopColor="rgba(255, 138, 92, 0.02)" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#pa-trend-fill)" />
          <path d={line} fill="none" stroke="#ff8a5c" strokeWidth="1.8" />
        </svg>
        <div className="pa-chart-axis tabular dim">
          <span>{fmt(valid[0].t)}</span>
          <span>
            低 ¥{min} · 高 ¥{max} · {valid.length} 个记录点
          </span>
          <span>{fmt(valid[valid.length - 1].t)}</span>
        </div>
      </div>
    );
  }

  return (
    <Panel
      title="最低价走势"
      subtitle="PRICE HISTORY · 30D · 落库积累"
      className="col-8 pa-trend-panel"
      right={
        <a className="ghost-btn" href="/api/export?type=prices&days=30&format=csv" download>
          导出 CSV
        </a>
      }
    >
      <div className="ldxp-bar">
        {candidates.map((p) => (
          <button
            key={p.id}
            type="button"
            className={active === p.id ? "on" : ""}
            onClick={() => onPick(p.id)}
          >
            {p.name}
          </button>
        ))}
      </div>
      {chart}
    </Panel>
  );
}

/* ——— 24H 涨跌榜：对比窗口内首末两个最低价快照 ——— */

interface ChangeRow {
  productId: string;
  name: string;
  platform: string;
  from: number;
  to: number;
  pct: number;
}

function PriceChangesPanel({ onPick }: { onPick: (id: string) => void }) {
  const [rows, setRows] = useState<ChangeRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/history/priceai?changes=24", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { changes?: ChangeRow[] };
        if (!cancelled) setRows(json.changes ?? []);
      } catch {
        /* 下轮重试 */
      }
    };
    void load();
    const timer = window.setInterval(load, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const moved = (rows ?? []).filter((r) => Math.abs(r.pct) >= 0.05);
  const flat = (rows ?? []).length - moved.length;

  return (
    <Panel title="24H 涨跌" subtitle="PRICE MOVES · 落库对比" className="col-4 pa-trend-panel">
      {rows === null ? (
        <p className="empty">载入中…</p>
      ) : rows.length === 0 ? (
        <p className="empty">需要至少两个价格快照（每 20 分钟记录一次，运行约 1 小时后可见）</p>
      ) : moved.length === 0 ? (
        <p className="empty">近 24 小时 {rows.length} 个商品最低价均无变动</p>
      ) : (
        <>
          <ul className="pa-moves">
            {moved.slice(0, 12).map((r) => (
              <li key={r.productId}>
                <button
                  type="button"
                  title="查看该商品的价格走势"
                  onClick={() => {
                    onPick(r.productId);
                    document
                      .querySelector(".pa-trend-panel")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                >
                  <b className="pa-move-name">{r.name}</b>
                  <span className="tabular dim">
                    ¥{r.from} → ¥{r.to}
                  </span>
                  <em className={`tabular ${r.pct < 0 ? "down" : "up"}`}>
                    {r.pct > 0 ? "+" : ""}
                    {r.pct.toFixed(1)}%
                  </em>
                </button>
              </li>
            ))}
          </ul>
          {flat > 0 && <p className="pa-progress dim tabular">另有 {flat} 个商品价格无变动</p>}
        </>
      )}
    </Panel>
  );
}

/* ——— 回到顶部（主面板改为整页滚动后，长表需要快速返回） ——— */

function BackTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > 900);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  if (!show) return null;
  return (
    <button
      type="button"
      className="back-top"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="回到顶部"
    >
      ↑ 顶部
    </button>
  );
}

/* ——— 页面主体 ——— */

const MODULES = [
  { key: "channels", label: "卡网订阅" },
  { key: "offers", label: "全部报价" },
  { key: "cheapai", label: "Cheap AI" },
  { key: "official", label: "官方订阅" },
  { key: "api", label: "官方 API" },
  { key: "transit", label: "中转 API" },
] as const;

type ModuleKey = (typeof MODULES)[number]["key"];

export interface PriceaiInitial {
  channels: PriceaiPayload | null;
  official: OfficialPricesPayload | null;
  api: OfficialApiPayload | null;
  transit: TransitPayload | null;
}

export function PriceaiView({ initial }: { initial: PriceaiInitial }) {
  const [mod, setMod] = useState<ModuleKey>("channels");
  const [q, setQ] = useState("");
  /* 走势图当前商品：涨跌榜点击可联动切换 */
  const [trendPick, setTrendPick] = useState("");
  const [channels, setChannels] = useState(initial.channels);
  const [official, setOfficial] = useState(initial.official);
  const [api, setApi] = useState(initial.api);
  const [transit, setTransit] = useState(initial.transit);

  /* 首屏只带 channels，其余模块挂载后统一在后台预取，切标签零等待 */
  useEffect(() => {
    const missing: string[] = [];
    if (!channels) missing.push("channels");
    if (!official) missing.push("official");
    if (!api) missing.push("api");
    if (!transit) missing.push("transit");
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/priceai?include=${missing.join(",")}`, {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as Partial<PriceaiInitial>;
        if (json.channels) setChannels(json.channels);
        if (json.official) setOfficial(json.official);
        if (json.api) setApi(json.api);
        if (json.transit) setTransit(json.transit);
      } catch {
        /* 保留旧数据 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mod, channels, official, api, transit]);

  /* 吸顶偏移：主面板头（含模块切换）高度随换行变化，用观察器实时写进 CSS 变量，
   * 表头的 sticky top 依赖它，避免小屏头部换行后表头吸顶位置错位 */
  useEffect(() => {
    const panel = document.querySelector<HTMLElement>(".pa-main");
    const head = panel?.querySelector<HTMLElement>(".panel-head");
    if (!panel || !head) return;
    const apply = () => panel.style.setProperty("--pa-head-h", `${head.offsetHeight}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(head);
    return () => ro.disconnect();
  }, []);

  /* 卡网模块 10 分钟自动刷新 */
  useEffect(() => {
    const id = window.setInterval(async () => {
      try {
        const res = await fetch("/api/priceai?include=channels", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as Partial<PriceaiInitial>;
        if (json.channels) setChannels(json.channels);
      } catch {
        /* 保留旧数据 */
      }
    }, 10 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const searchHint: Record<ModuleKey, string> = {
    channels: "搜索商品 / 店铺，如 Plus、Claude、成品号…",
    offers: "在全部报价中搜索商品 / 店铺 / 标题…",
    cheapai: "在 Cheap AI 商品库中搜索商品 / 店铺…",
    official: "搜索地区，如 印度、美国…",
    api: "搜索模型，如 GPT、DeepSeek…",
    transit: "（点击站点展开价格分组）",
  };

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          卡网聚合 · 卡网报价 / 官方订阅 / 官方 API / 中转 API 比价 · 数据源
          PriceAI（priceai.cc）+ Cheap AI（cheap-ai.uk）
          {channels && ` · 更新于 ${formatShanghaiDateTime(channels.updatedAt)}`}
        </p>
        <div className="filter-bar">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchHint[mod]}
            spellCheck={false}
            disabled={mod === "transit"}
          />
        </div>
      </div>

      <div className="screen-grid">
        {channels && (
          <KpiStrip
            items={[
              {
                label: "标准商品",
                value: channels.products.length,
                tone: "cyan",
              },
              {
                label: "聚合报价",
                value: channels.offerTotal,
                tone: "amber",
              },
              {
                label: "有货报价",
                value: channels.inStockTotal,
                tone: "green",
              },
              {
                label: "官方地区价",
                value: official?.rows.length ?? "—",
                tone: "violet",
              },
            ]}
          />
        )}

        <ChartsRow channels={channels} />

        <PriceTrendPanel channels={channels} pick={trendPick} onPick={setTrendPick} />
        <PriceChangesPanel onPick={setTrendPick} />

        <Panel
          title="PriceAI 全模块"
          subtitle="卡网 / 官方 / API / 中转 · 10-30 分钟刷新"
          className="col-12 pa-main"
          right={
            <div className="pa-mods">
              {MODULES.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  className={mod === m.key ? "on" : ""}
                  onClick={() => setMod(m.key)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          }
        >
          {mod === "channels" && <ChannelsTab data={channels} q={q} />}
          {mod === "offers" && <AllOffersTab q={q} />}
          {mod === "cheapai" && <CheapaiTab q={q} />}
          {mod === "official" && <OfficialTab data={official} q={q} />}
          {mod === "api" && <ApiTab data={api} q={q} />}
          {mod === "transit" && <TransitTab data={transit} />}
        </Panel>
      </div>

      <p className="page-foot dim">
        数据来自开源比价项目 PriceAI（github.com/dimthink/PriceAI · priceai.cc）
        与聚合导航 Cheap AI（cheap-ai.uk），共覆盖 300+ 卡网 / 发卡站公开报价与官方价格基准；
        本站仅转述展示，不担保渠道可靠性，购买前请回到原站核验价格、交付方式与售后。
      </p>

      <BackTop />
    </>
  );
}
