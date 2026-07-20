"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  XianyuItem,
  XianyuPayload,
  XianyuSearchPayload,
  XianyuSort,
} from "@/lib/xianyu";
import { loadSettings } from "@/lib/settings";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

/**
 * 闲鱼独立页：
 * - 默认：免登录推荐流深抓 + 池内筛选
 * - 配置 Cookie 后：可对关键词做全站搜索（POST /api/xianyu）
 */

const POLL_MS = 2500;
const DEFAULT_ROUNDS = 25;
const DEEP_ROUNDS = 40;

type SortKey = "fresh" | "want" | "priceAsc" | "priceDesc" | "discount";

type SiteSort = XianyuSort;

const SITE_SORTS: Array<{ key: SiteSort; label: string }> = [
  { key: "comprehensive", label: "综合" },
  { key: "want", label: "人气" },
  { key: "newest", label: "最新发布" },
  { key: "priceAsc", label: "价格 ↑" },
  { key: "priceDesc", label: "价格 ↓" },
];

const SORTS: Array<{ key: SortKey; label: string; hint: string }> = [
  { key: "fresh", label: "最新抓取", hint: "按抓取顺序" },
  { key: "want", label: "最多想要", hint: "按「N人想要」降序" },
  { key: "priceAsc", label: "价格 ↑", hint: "低价优先" },
  { key: "priceDesc", label: "价格 ↓", hint: "高价优先" },
  { key: "discount", label: "折扣力度", hint: "相对原价降幅大的优先" },
];

function discountOf(it: XianyuItem): number {
  if (it.price === null || it.originalPrice === null || it.originalPrice <= it.price)
    return 0;
  return (it.originalPrice - it.price) / it.originalPrice;
}

export function XianyuView({ initial }: { initial: XianyuPayload | null }) {
  const [data, setData] = useState(initial);
  const [rounds, setRounds] = useState(DEFAULT_ROUNDS);
  const roundsRef = useRef(rounds);
  roundsRef.current = rounds;

  /* 筛选状态 */
  const [kw, setKw] = useState("");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const [city, setCity] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>("fresh");
  const [shown, setShown] = useState(120);

  /* 全站搜索（需 Cookie） */
  const [hasCookie, setHasCookie] = useState(false);
  const [siteMode, setSiteMode] = useState(false);
  const [siteItems, setSiteItems] = useState<XianyuItem[]>([]);
  const [siteKw, setSiteKw] = useState("");
  const [sitePage, setSitePage] = useState(0);
  const [siteHasMore, setSiteHasMore] = useState(false);
  const [siteNote, setSiteNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  /* 颗粒度：全站搜索条件 */
  const [siteSort, setSiteSort] = useState<SiteSort>("comprehensive");
  const [personalOnly, setPersonalOnly] = useState(false);
  const [searchFreeOnly, setSearchFreeOnly] = useState(false);

  useEffect(() => {
    setHasCookie(Boolean(loadSettings().xianyuCookie.trim()));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`/api/xianyu?rounds=${roundsRef.current}`, {
        cache: "no-store",
      });
      const j = (await r.json()) as XianyuPayload;
      setData(j);
      return j;
    } catch {
      return null;
    }
  }, []);

  /* 自动深度抓取：running 期间轮询增量，done 后停止 */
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
  }, [data?.status, rounds]);

  const deepGrab = () => {
    setRounds(DEEP_ROUNDS);
    roundsRef.current = DEEP_ROUNDS;
    void refresh();
  };

  const runSiteSearch = async (append = false, sortOverride?: SiteSort) => {
    const q = (append ? siteKw : kw).trim();
    if (!q) {
      setSiteNote("请先输入要搜索的关键词");
      return;
    }
    const cookie = loadSettings().xianyuCookie.trim();
    if (!cookie) {
      setHasCookie(false);
      setSiteNote("未配置 Cookie，请到设置页粘贴闲鱼登录 Cookie");
      return;
    }
    const activeSort = sortOverride ?? siteSort;
    const lo = Number(priceMin);
    const hi = Number(priceMax);
    setHasCookie(true);
    setSearching(true);
    setSiteNote(null);
    const startPage = append ? sitePage + 1 : 1;
    try {
      const r = await fetch("/api/xianyu", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-xianyu-cookie": cookie,
        },
        body: JSON.stringify({
          keyword: q,
          pages: append ? 5 : 10,
          startPage,
          sort: activeSort,
          priceMin: priceMin !== "" && Number.isFinite(lo) ? lo : null,
          priceMax: priceMax !== "" && Number.isFinite(hi) ? hi : null,
          personalOnly,
          freeShipOnly: searchFreeOnly,
        }),
      });
      const j = (await r.json()) as XianyuSearchPayload;
      if (j.ok && j.items.length > 0) {
        setSiteItems((prev) => {
          if (!append) return j.items;
          const ids = new Set(prev.map((x) => x.id));
          return [...prev, ...j.items.filter((x) => !ids.has(x.id))];
        });
        setSiteKw(j.keyword);
        setSitePage(j.page);
        setSiteHasMore(Boolean(j.hasMore));
        setSiteMode(true);
        setCity("");
        setSiteNote(j.note ?? null);
      } else {
        setSiteNote(j.note ?? "全站搜索失败");
        if (append) setSiteHasMore(false);
      }
    } catch (e) {
      setSiteNote(e instanceof Error ? e.message : "搜索请求失败");
    } finally {
      setSearching(false);
    }
  };

  /* 全站模式下改排序 → 立即用新排序重搜 */
  const changeSiteSort = (next: SiteSort) => {
    setSiteSort(next);
    if (siteMode) void runSiteSearch(false, next);
  };

  const exitSiteMode = () => {
    setSiteMode(false);
    setSiteItems([]);
    setSiteKw("");
    setSitePage(0);
    setSiteHasMore(false);
    setSiteNote(null);
  };

  const items = siteMode ? siteItems : (data?.items ?? []);

  /* 城市分布：cityTotal 为真实城市数，cities 取出现最多的前 10 做筛选项 */
  const { cities, cityTotal } = useMemo(() => {
    const count = new Map<string, number>();
    for (const it of items)
      if (it.area) count.set(it.area, (count.get(it.area) ?? 0) + 1);
    const sorted = [...count.entries()].sort((a, b) => b[1] - a[1]);
    return { cities: sorted.slice(0, 10), cityTotal: sorted.length };
  }, [items]);

  const filtered = useMemo(() => {
    /* 全站搜索结果不要再按关键词二次过滤（标题未必含原词，会误杀） */
    const k = siteMode ? "" : kw.trim().toLowerCase();
    const lo = Number(priceMin);
    const hi = Number(priceMax);
    const hasLo = priceMin !== "" && Number.isFinite(lo);
    const hasHi = priceMax !== "" && Number.isFinite(hi);
    let list = items.filter((it) => {
      if (k && !it.title.toLowerCase().includes(k) && !it.seller.toLowerCase().includes(k))
        return false;
      if (hasLo && (it.price === null || it.price < lo)) return false;
      if (hasHi && (it.price === null || it.price > hi)) return false;
      if (city && it.area !== city) return false;
      if (freeOnly && !it.freeShip) return false;
      return true;
    });
    if (sort === "want") list = [...list].sort((a, b) => b.want - a.want);
    else if (sort === "priceAsc")
      list = [...list].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    else if (sort === "priceDesc")
      list = [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    else if (sort === "discount")
      list = [...list].sort((a, b) => discountOf(b) - discountOf(a));
    return list;
  }, [items, kw, priceMin, priceMax, city, freeOnly, sort, siteMode]);

  /* 筛选条件变化时重置分页 */
  useEffect(() => {
    setShown(120);
  }, [kw, priceMin, priceMax, city, freeOnly, sort]);

  const running = !data || data.status === "running";
  const progress =
    data && data.targetRounds > 0
      ? Math.min(100, Math.round((data.rounds / data.targetRounds) * 100))
      : 0;
  const prices = items.filter((i) => i.price !== null).map((i) => i.price as number);
  const median = prices.length
    ? [...prices].sort((a, b) => a - b)[Math.floor(prices.length / 2)]
    : null;
  const freeCount = items.filter((i) => i.freeShip).length;
  const wantSum = items.reduce((n, i) => n + i.want, 0);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          {siteMode
            ? `闲鱼全站搜索 ·「${siteKw}」· ${siteItems.length} 件`
            : "闲鱼在售 · 猜你喜欢公开流深度聚合（免登录）"}
          {!siteMode && data && ` · 更新于 ${formatShanghaiDateTime(data.updatedAt)}`}
          {hasCookie
            ? " · Cookie 已配置，可点「全站搜索」"
            : " · 未配置 Cookie（设置页可配，用于全站搜索）"}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            {
              label: "商品池",
              value: items.length,
              hint: running
                ? `抓取中 ${data?.rounds ?? 0}/${data?.targetRounds ?? rounds} 轮`
                : `${data?.rounds ?? 0} 轮完成`,
              tone: "cyan",
            },
            {
              label: "价格中位数",
              value: median !== null ? `¥${median}` : "—",
              hint: `${prices.length} 件含标价`,
              tone: "amber",
            },
            {
              label: "包邮商品",
              value: freeCount,
              hint:
                items.length > 0
                  ? `${Math.round((freeCount / items.length) * 100)}% 占比`
                  : "—",
              tone: "green",
            },
            {
              label: "累计想要",
              value: wantSum,
              hint: `覆盖 ${cityTotal} 个城市`,
              tone: "pink",
            },
          ]}
        />

        <Panel
          title="在售商品"
          subtitle={
            siteMode
              ? "GOOFISH · 全站搜索结果（Cookie）"
              : "GOOFISH · 深度抓取 + 池内筛选"
          }
          className="col-12 xy-fill"
          right={
            <span className="panel-count tabular">
              {filtered.length} / {items.length}
            </span>
          }
        >
          {!siteMode && running && (
            <div className="xy-progress" role="progressbar" aria-valuenow={progress}>
              <span className="xy-progress-bar" style={{ width: `${progress}%` }} />
              <span className="xy-progress-text tabular">
                自动深抓中 · 第 {data?.rounds ?? 0}/{data?.targetRounds ?? rounds} 轮 ·
                已沉淀 {data?.items.length ?? 0} 件
              </span>
            </div>
          )}

          <div className="xy-bar">
            <input
              className="xy-input"
              placeholder={
                hasCookie
                  ? "输入关键词，回车或点「全站搜索」；未搜前为池内筛选"
                  : "池内筛选标题 / 卖家 · 全站搜索请先到设置配置 Cookie"
              }
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hasCookie) {
                  e.preventDefault();
                  void runSiteSearch();
                }
              }}
              spellCheck={false}
            />
            <span className="xy-range">
              <input
                className="xy-input xy-num"
                placeholder="¥ 最低"
                inputMode="numeric"
                value={priceMin}
                onChange={(e) => setPriceMin(e.target.value.replace(/[^\d.]/g, ""))}
              />
              <span className="dim">-</span>
              <input
                className="xy-input xy-num"
                placeholder="¥ 最高"
                inputMode="numeric"
                value={priceMax}
                onChange={(e) => setPriceMax(e.target.value.replace(/[^\d.]/g, ""))}
              />
            </span>
            <button
              type="button"
              className={`chip ${freeOnly ? "on" : ""}`}
              onClick={() => setFreeOnly((v) => !v)}
            >
              只看包邮
            </button>
            {hasCookie ? (
              <button
                type="button"
                className={`chip ${siteMode ? "on" : ""}`}
                onClick={() => void runSiteSearch(false)}
                disabled={searching || !kw.trim()}
                title="用你的闲鱼 Cookie 抓约 10 页全站结果（可再加载更多）"
              >
                {searching && !siteMode ? "搜索中…" : "全站搜索"}
              </button>
            ) : (
              <Link href="/settings" className="chip">
                配置 Cookie
              </Link>
            )}
            {siteMode && (
              <button type="button" className="chip" onClick={exitSiteMode}>
                返回推荐池
              </button>
            )}
            {!siteMode && (
              <button
                type="button"
                className="chip"
                onClick={deepGrab}
                disabled={running || rounds >= DEEP_ROUNDS}
                title="追加抓取到 40 轮，商品池更深"
              >
                {rounds >= DEEP_ROUNDS && !running ? "已深抓" : "深抓更多"}
              </button>
            )}
          </div>

          {hasCookie && (
            <div className="xy-bar xy-search-opts">
              <span className="xy-opts-label dim">全站精度</span>
              <div className="xy-sorts">
                {SITE_SORTS.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className={`deal-sort ${siteSort === s.key ? "on" : ""}`}
                    onClick={() => changeSiteSort(s.key)}
                    title="按此维度重新全站搜索"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`chip ${personalOnly ? "on" : ""}`}
                onClick={() => {
                  const next = !personalOnly;
                  setPersonalOnly(next);
                  if (siteMode) void runSiteSearch(false);
                }}
                title="只看个人闲置，过滤商家"
              >
                仅个人闲置
              </button>
              <button
                type="button"
                className={`chip ${searchFreeOnly ? "on" : ""}`}
                onClick={() => {
                  setSearchFreeOnly((v) => !v);
                  if (siteMode) void runSiteSearch(false);
                }}
                title="全站搜索时仅返回包邮商品"
              >
                全站仅包邮
              </button>
              <span className="xy-opts-hint dim">
                价格区间也会带入全站搜索
              </span>
            </div>
          )}

          {siteNote && (
            <div className="xy-note">
              <p>{siteNote}</p>
              {!hasCookie && (
                <p className="dim">
                  打开 <Link href="/settings">设置</Link> →「闲鱼 Cookie」，从已登录的
                  goofish.com 复制完整 Cookie 后点测试。
                </p>
              )}
            </div>
          )}

          <div className="xy-bar xy-bar-2">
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
            <div className="xy-cities">
              <button
                type="button"
                className={`chip ${city === "" ? "on" : ""}`}
                onClick={() => setCity("")}
              >
                全部城市
              </button>
              {cities.map(([c, n]) => (
                <button
                  key={c}
                  type="button"
                  className={`chip ${city === c ? "on" : ""}`}
                  onClick={() => setCity(city === c ? "" : c)}
                >
                  {c}
                  <span className="chip-n tabular">{n}</span>
                </button>
              ))}
            </div>
          </div>

          {!siteMode && data?.note && items.length === 0 ? (
            <div className="xy-note">
              <p>{data.note}</p>
              <p className="dim">偶发风控时会自动重试，稍等片刻即可。</p>
            </div>
          ) : filtered.length === 0 && !siteNote ? (
            <div className="xy-note">
              <p>
                {siteMode
                  ? "搜索结果被当前筛选条件滤空了，放宽价格/城市/包邮试试"
                  : running
                    ? "商品池抓取中，马上就有…"
                    : kw.trim()
                      ? `池内没有「${kw.trim()}」。配置 Cookie 后可点「全站搜索」。`
                      : "没有匹配的商品，放宽筛选条件试试"}
              </p>
            </div>
          ) : filtered.length === 0 ? null : (
            <>
              <div className="xy-grid xy-grid-big">
                {filtered.slice(0, shown).map((it) => (
                  <ItemCard key={it.id} it={it} />
                ))}
              </div>
              {filtered.length > shown && (
                <button
                  type="button"
                  className="xy-more"
                  onClick={() => setShown((n) => n + 120)}
                >
                  展开页面内更多（还有 {filtered.length - shown} 件）
                </button>
              )}
              {siteMode && siteHasMore && (
                <button
                  type="button"
                  className="xy-more"
                  onClick={() => void runSiteSearch(true)}
                  disabled={searching}
                >
                  {searching
                    ? "继续抓取中…"
                    : `向闲鱼再要 5 页（当前已到第 ${sitePage} 页 · ${siteItems.length} 件）`}
                </button>
              )}
            </>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        推荐池来自闲鱼公开「猜你喜欢」流（免登录）；全站搜索需你在设置页配置自己的登录 Cookie（仅存本机）。
        Cookie 过期或触发风控时请重新复制。价格 / 想要数为抓取时刻快照，购买前请回原站核验。
      </p>
    </>
  );
}

function ItemCard({ it }: { it: XianyuItem }) {
  const off = discountOf(it);
  return (
    <a className="xy-card" href={it.url} target="_blank" rel="noreferrer">
      {it.img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="xy-img" src={it.img} alt="" loading="lazy" />
      ) : (
        <span className="xy-img xy-img-empty" aria-hidden />
      )}
      <span className="xy-title">{it.title}</span>
      <span className="xy-foot">
        <span className="xy-price-wrap">
          {it.price !== null && <em className="xy-price tabular">¥{it.price}</em>}
          {it.originalPrice !== null && (
            <span className="xy-ori dim tabular">¥{it.originalPrice}</span>
          )}
        </span>
        {off > 0.05 && (
          <span className="xy-off tabular">-{Math.round(off * 100)}%</span>
        )}
      </span>
      <span className="xy-tags">
        {it.freeShip && <span className="xy-tag">包邮</span>}
        {it.heat && <span className="xy-heat dim">{it.heat}</span>}
      </span>
      <span className="xy-area dim">
        {[it.area, it.seller].filter(Boolean).join(" · ")}
      </span>
    </a>
  );
}
