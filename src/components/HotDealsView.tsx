"use client";

import { useEffect, useMemo, useState } from "react";
import type { HotDeal, HotDealBoard, SmzdmPayload } from "@/lib/hotdeals";
import { formatShanghaiDateTime } from "@/lib/time";
import { useDrawer } from "./drawer";
import { KpiStrip, Panel } from "./ui";

/**
 * 爆款 / 好价页：什么值得买移动端好价热度榜（总榜 + 8 个品类榜）。
 * 商品点击走站内抽屉（值得买详情页可提取正文）。闲鱼在售流已独立到 /xianyu。
 */

export function HotDealsView({ smzdm: s0 }: { smzdm: SmzdmPayload | null }) {
  const [smzdm, setSmzdm] = useState(s0);

  useEffect(() => {
    if (smzdm) return;
    let cancelled = false;
    fetch("/api/hotdeals", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { smzdm?: SmzdmPayload | null }) => {
        if (!cancelled && j.smzdm) setSmzdm(j.smzdm);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [smzdm]);

  const boards = smzdm?.boards ?? [];
  const priced = boards.reduce(
    (n, b) => n + b.items.filter((i) => i.price !== null).length,
    0,
  );
  const mallCount = new Set(
    boards.flatMap((b) => b.items.map((i) => i.mall).filter(Boolean)),
  ).size;

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          爆款好价 · 什么值得买移动端好价热度榜
          {smzdm && ` · 更新于 ${formatShanghaiDateTime(smzdm.updatedAt)}`}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            { label: "榜单", value: boards.length, tone: "cyan" },
            { label: "爆款商品", value: smzdm?.total ?? 0, tone: "amber" },
            { label: "含到手价", value: priced, tone: "green" },
            { label: "覆盖商城", value: mallCount, tone: "violet" },
          ]}
        />

        <SmzdmBoardsPanel boards={boards} />
      </div>

      <p className="page-foot dim">
        排行榜数据来自「什么值得买」移动端好价热度榜（m.smzdm.com/top/），含总榜与 8 个品类榜，
        到手价 / 值率 / 评论数 / 商城为页面公开字段，最终优惠以原站为准，购买前请回原站核验。
      </p>
    </>
  );
}

type SortKey = "rank" | "worthy" | "comments" | "price";

const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: "rank", label: "热度榜序" },
  { key: "worthy", label: "值率" },
  { key: "comments", label: "评论数" },
  { key: "price", label: "价格" },
];

function SmzdmBoardsPanel({ boards }: { boards: HotDealBoard[] }) {
  const [active, setActive] = useState(0);
  const [sort, setSort] = useState<SortKey>("rank");

  useEffect(() => {
    if (active >= boards.length) setActive(0);
  }, [boards.length, active]);

  const board = boards[active];
  const items = useMemo(() => {
    if (!board) return [];
    const list = [...board.items];
    if (sort === "worthy") list.sort((a, b) => b.worthy - a.worthy);
    else if (sort === "comments") list.sort((a, b) => b.comments - a.comments);
    else if (sort === "price")
      list.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    return list;
  }, [board, sort]);

  if (boards.length === 0) {
    return (
      <Panel title="值得买好价榜" subtitle="SMZDM TOP" className="col-12">
        <p className="empty">榜单数据加载中…</p>
      </Panel>
    );
  }

  return (
    <Panel
      title="值得买好价榜"
      subtitle="SMZDM · 移动端好价热度榜"
      className="col-12 xtall deal-panel"
      right={<span className="panel-count tabular">{board?.items.length ?? 0}</span>}
    >
      <div className="deal-toolbar">
        <div className="deal-tabs">
          {boards.map((b, i) => (
            <button
              key={b.key}
              type="button"
              className={`chip ${i === active ? "on" : ""}`}
              onClick={() => setActive(i)}
            >
              {b.name}
              <span className="chip-n tabular">{b.items.length}</span>
            </button>
          ))}
        </div>
        <div className="deal-sorts">
          {SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              className={`deal-sort ${sort === s.key ? "on" : ""}`}
              onClick={() => setSort(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <ul className="deal-list">
        {items.map((d, i) => (
          <DealRow key={d.id} deal={d} shownRank={sort === "rank" ? d.rank : i + 1} />
        ))}
      </ul>
    </Panel>
  );
}

function DealRow({ deal, shownRank }: { deal: HotDeal; shownRank: number }) {
  const { open } = useDrawer();
  return (
    <li className="deal-row">
      <button
        type="button"
        className="deal-btn"
        onClick={() =>
          open({
            type: "news",
            title: deal.title,
            link: deal.url,
            source: `什么值得买 · ${deal.mall}`,
            platform: "其他",
          })
        }
      >
        <span className={`deal-rank r${shownRank <= 3 ? shownRank : 0}`}>
          {shownRank}
        </span>
        {deal.img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="deal-img" src={deal.img} alt="" loading="lazy" />
        ) : (
          <span className="deal-img deal-img-empty" aria-hidden />
        )}
        <span className="deal-main">
          <span className="deal-title">{deal.title}</span>
          <span className="deal-meta">
            <em className="deal-price tabular">
              {deal.price !== null ? `¥${deal.price}` : deal.priceText || "看详情"}
            </em>
            {deal.mall && <span className="deal-mall">{deal.mall}</span>}
            {deal.worthy > 0 && (
              <span className="deal-worthy tabular" title="值率">
                值 {deal.worthy}%
              </span>
            )}
            {deal.comments > 0 && (
              <span className="deal-cmt tabular dim" title="评论数">
                💬 {deal.comments}
              </span>
            )}
            {deal.time && <span className="deal-time dim tabular">{deal.time}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}
