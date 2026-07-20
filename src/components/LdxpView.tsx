"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { LdxpPayload } from "@/lib/social";
import { loadSettings, saveSettings } from "@/lib/settings";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

const TYPE_LABEL: Record<string, string> = {
  card: "卡密",
  article: "文章",
  resource: "资源",
};

export function LdxpView() {
  const [ldxp, setLdxp] = useState<LdxpPayload | null>(null);
  const [shopInput, setShopInput] = useState("");
  const [shopSaved, setShopSaved] = useState("");
  const [typeFilter, setTypeFilter] = useState("全部");
  const [q, setQ] = useState("");

  useEffect(() => {
    const s = loadSettings().ldxpShop;
    setShopSaved(s);
    setShopInput(s);
  }, []);

  useEffect(() => {
    if (!shopSaved) {
      setLdxp(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(
          `/api/social?include=ldxp&shop=${encodeURIComponent(shopSaved)}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as { ldxp?: LdxpPayload | null };
        if (!cancelled) setLdxp(json.ldxp ?? null);
      } catch {
        /* 保留旧数据 */
      }
    };
    load();
    const id = window.setInterval(load, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [shopSaved]);

  const goods = useMemo(() => {
    let list = ldxp?.ok ? ldxp.goods : [];
    if (typeFilter !== "全部") {
      list = list.filter((g) => (TYPE_LABEL[g.type] ?? g.type) === typeFilter);
    }
    const kw = q.trim().toLowerCase();
    if (kw) list = list.filter((g) => g.name.toLowerCase().includes(kw));
    return list;
  }, [ldxp, typeFilter, q]);

  const types = useMemo(() => {
    const set = new Set((ldxp?.ok ? ldxp.goods : []).map((g) => TYPE_LABEL[g.type] ?? g.type));
    return ["全部", ...set];
  }, [ldxp]);

  const stats = useMemo(() => {
    const list = ldxp?.ok ? ldxp.goods : [];
    const inStock = list.filter((g) => g.stock !== "0" && g.stock !== "").length;
    const avg = list.length > 0 ? list.reduce((s, g) => s + g.price, 0) / list.length : 0;
    return { total: list.length, inStock, avg };
  }, [ldxp]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          链动小铺 · 发卡店铺商品与库存
          {ldxp && ` · 更新于 ${formatShanghaiDateTime(ldxp.updatedAt)}`}
        </p>
        <div className="filter-bar">
          <input
            value={shopInput}
            onChange={(e) => setShopInput(e.target.value)}
            placeholder="粘贴店铺链接（https://pay.ldxp.cn/shop/XXXX）或店铺码"
            spellCheck={false}
          />
          <button
            type="button"
            onClick={() => {
              saveSettings({ ldxpShop: shopInput.trim() });
              setShopSaved(shopInput.trim());
            }}
          >
            保存并加载
          </button>
        </div>
      </div>

      <div className="screen-grid">
        {ldxp?.ok && (
          <KpiStrip
            items={[
              { label: "商品数", value: stats.total, tone: "cyan" },
              { label: "有库存", value: stats.inStock, tone: "green" },
              {
                label: "均价",
                value: `¥${stats.avg.toFixed(2)}`,
                tone: "amber",
              },
            ]}
          />
        )}

        <Panel
          title={ldxp?.ok ? `店铺 · ${ldxp.shopName}` : "链动小铺"}
          subtitle="公开店铺接口 · 5 分钟刷新"
          className="col-12 xtall"
          right={
            ldxp?.ok ? <span className="panel-count tabular">{goods.length}</span> : undefined
          }
        >
          {!shopSaved ? (
            <p className="empty">
              尚未配置店铺。链动小铺是发卡平台，每家店铺链接不同，
              在上方粘贴你关注的店铺链接即可展示商品与库存（也可以在
              <Link href="/settings" className="panel-link">
                {" "}
                设置页{" "}
              </Link>
              修改）。
            </p>
          ) : !ldxp ? (
            <p className="empty">正在加载店铺数据…</p>
          ) : !ldxp.ok ? (
            <p className="empty">加载失败：{ldxp.error}（确认店铺链接是否有效）</p>
          ) : ldxp.goods.length === 0 ? (
            <p className="empty">「{ldxp.shopName}」暂无在售商品</p>
          ) : (
            <>
              <div className="ldxp-bar">
                {types.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={typeFilter === t ? "on" : ""}
                    onClick={() => setTypeFilter(t)}
                  >
                    {t}
                  </button>
                ))}
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="搜索商品…"
                  spellCheck={false}
                />
              </div>
              <table className="ldxp-table">
                <thead>
                  <tr>
                    <th>商品</th>
                    <th>类型</th>
                    <th className="num">价格</th>
                    <th className="num">库存</th>
                  </tr>
                </thead>
                <tbody>
                  {goods.map((g, i) => (
                    <tr key={`${g.name}-${i}`}>
                      <td className="ldxp-name">{g.name}</td>
                      <td>{TYPE_LABEL[g.type] ?? g.type}</td>
                      <td className="num tabular">¥{g.price.toFixed(2)}</td>
                      <td className="num tabular">{g.stock || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        链动小铺为公开店铺接口，仅展示商品与库存，不代购；店铺链接保存在浏览器本地。
      </p>
    </>
  );
}
