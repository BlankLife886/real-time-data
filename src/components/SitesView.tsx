"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { SITE_CATEGORIES, SITE_TOTAL } from "@/lib/sites";
import { KpiStrip, Panel } from "./ui";

const TONE_COLORS = [
  "#3ee6d8", "#56a8ff", "#b18cff", "#ffb454", "#3ddba4",
  "#ff8fc7", "#ffd166", "#ff6a55", "#7ee081", "#6bc5f0",
];

function hueOf(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return TONE_COLORS[h % TONE_COLORS.length];
}

function iconDomain(d: string): string {
  return d.split("/")[0];
}

function SiteCard({ name, domain }: { name: string; domain: string }) {
  const [imgOk, setImgOk] = useState(true);
  const color = hueOf(domain);
  return (
    <a
      className="site-card"
      href={`https://${domain}`}
      target="_blank"
      rel="noreferrer noopener"
      title={`${name} · ${domain}`}
    >
      <span className="site-ico" style={{ borderColor: `${color}55` }}>
        {imgOk ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`https://icons.duckduckgo.com/ip3/${iconDomain(domain)}.ico`}
            alt=""
            loading="lazy"
            onError={() => setImgOk(false)}
          />
        ) : (
          <b style={{ color }}>{name.slice(0, 1).toUpperCase()}</b>
        )}
      </span>
      <span className="site-txt">
        <span className="site-name">{name}</span>
        <span className="site-domain dim">{domain}</span>
      </span>
    </a>
  );
}

export function SitesView() {
  const [cat, setCat] = useState(SITE_CATEGORIES[0].id);
  const [q, setQ] = useState("");
  const query = useDeferredValue(q.trim().toLowerCase());

  const active = SITE_CATEGORIES.find((c) => c.id === cat) ?? SITE_CATEGORIES[0];

  /* 全局搜索：跨 30 个分类匹配名称/域名，按分类分组展示 */
  const searchGroups = useMemo(() => {
    if (!query) return null;
    const groups: Array<{ name: string; id: string; hits: Array<[string, string]> }> = [];
    for (const c of SITE_CATEGORIES) {
      const hits = c.sites.filter(
        ([n, d]) => n.toLowerCase().includes(query) || d.toLowerCase().includes(query),
      );
      if (hits.length) groups.push({ name: c.name, id: c.id, hits });
    }
    return groups;
  }, [query]);

  const matchCount = searchGroups?.reduce((n, g) => n + g.hits.length, 0) ?? 0;

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          网站导航 · {SITE_CATEGORIES.length} 个领域分类 · 共 {SITE_TOTAL} 个知名网站
          {query && ` · 「${q.trim()}」命中 ${matchCount} 个`}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            { label: "领域分类", value: SITE_CATEGORIES.length, hint: "覆盖 30 个方向", tone: "cyan" },
            { label: "收录网站", value: SITE_TOTAL, hint: "每类 100 个", tone: "green" },
            { label: "当前分类", value: active.sites.length, hint: active.name, tone: "amber" },
            { label: "搜索命中", value: query ? matchCount : active.sites.length, hint: query ? "全库匹配" : "未搜索", tone: "violet" },
          ]}
        />

        <Panel
          title={query ? "全库搜索结果" : `${active.name}`}
          subtitle={query ? `SEARCH · 跨 ${SITE_CATEGORIES.length} 个分类` : `SITES · ${active.desc ?? active.name}`}
          className="col-12 xy-fill"
          right={<span className="panel-count tabular">{query ? matchCount : active.sites.length}</span>}
        >
          <div className="xy-bar">
            <input
              className="xy-input"
              placeholder="搜索全部 3000 个网站（名称 / 域名）…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              spellCheck={false}
            />
            {q && (
              <button type="button" className="chip" onClick={() => setQ("")}>
                清空
              </button>
            )}
          </div>

          {!query && (
            <div className="site-cats">
              {SITE_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`site-cat ${cat === c.id ? "on" : ""}`}
                  onClick={() => setCat(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}

          {query ? (
            searchGroups && searchGroups.length > 0 ? (
              searchGroups.map((g) => (
                <div key={g.id} className="site-group">
                  <h3 className="site-group-title">
                    {g.name} <em className="dim tabular">{g.hits.length}</em>
                  </h3>
                  <div className="site-grid">
                    {g.hits.map(([n, d]) => (
                      <SiteCard key={`${g.id}_${d}_${n}`} name={n} domain={d} />
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <p className="empty">没有匹配的网站，换个关键词试试。</p>
            )
          ) : (
            <div className="site-grid">
              {active.sites.map(([n, d]) => (
                <SiteCard key={`${cat}_${d}_${n}`} name={n} domain={d} />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        30 个领域 × 每类 100 站的人工精选导航；图标来自站点 favicon（加载失败时显示首字母）。
        点击卡片新窗口打开目标网站。
      </p>
    </>
  );
}
