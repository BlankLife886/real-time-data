"use client";

import { useEffect, useMemo, useState } from "react";
import type { BoardPayload, XhsNote, XhsNotesPayload } from "@/lib/social";
import { loadSettings } from "@/lib/settings";
import { formatShanghaiDateTime } from "@/lib/time";
import { BoardPanel } from "./BoardPanel";
import { Panel, platformColor } from "./ui";

const XHS_COLOR = "#ff2e4d";

export function XhsView({
  boards: boards0,
  notes: notes0,
}: {
  boards: BoardPayload | null;
  notes: XhsNotesPayload | null;
}) {
  const [boards, setBoards] = useState(boards0);
  const [notes, setNotes] = useState(notes0);
  const [cat, setCat] = useState("推荐");
  const [q, setQ] = useState("");
  const color = platformColor("小红书");

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/social?include=xhs,xhsnotes", { cache: "no-store" });
        const json = (await res.json()) as {
          xhs?: BoardPayload | null;
          xhsnotes?: XhsNotesPayload | null;
        };
        if (json.xhs) setBoards(json.xhs);
        if (json.xhsnotes) setNotes(json.xhsnotes);
      } catch {
        /* 保留旧数据 */
      }
    };
    const id = window.setInterval(load, 5 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const cats = useMemo(() => notes?.categories.map((c) => c.name) ?? [], [notes]);

  const shownNotes = useMemo(() => {
    const active = notes?.categories.find((c) => c.name === cat) ?? notes?.categories[0];
    let list = active?.notes ?? [];
    const kw = q.trim().toLowerCase();
    if (kw) {
      // 搜索时跨全部分类
      const all = notes?.categories.flatMap((c) => c.notes) ?? [];
      const seen = new Set<string>();
      list = all.filter((n) => {
        if (seen.has(n.id)) return false;
        seen.add(n.id);
        return `${n.title} ${n.author}`.toLowerCase().includes(kw);
      });
    }
    return list;
  }, [notes, cat, q]);

  const hotBoard = boards?.boards[0];

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          小红书热搜榜 + {notes?.categories.length ?? 0} 个分类笔记流 · 共{" "}
          {(hotBoard?.items.length ?? 0) + (notes?.total ?? 0)} 条
          {notes && ` · 更新于 ${formatShanghaiDateTime(notes.updatedAt)}`}
        </p>
        <div className="filter-bar">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索笔记标题 / 作者…（跨全部分类）"
            spellCheck={false}
          />
        </div>
      </div>

      <div className="screen-grid">
        {/* 热搜榜 */}
        {hotBoard && (
          <BoardPanel
            title="小红书 · 热搜榜"
            subtitle={`TOP ${hotBoard.items.length} · 5 分钟刷新`}
            source="小红书热搜"
            color={color}
            items={hotBoard.items}
            className="col-4 xtall board-panel"
          />
        )}

        {/* 笔记流 */}
        <Panel
          title="小红书 · 笔记流"
          subtitle="EXPLORE · 官网公开信息流"
          className="col-8 xtall"
          right={<span className="board-dot" style={{ background: XHS_COLOR }} aria-hidden />}
        >
          {cats.length > 0 && !q && (
            <div className="xhs-tabs">
              {cats.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={c === cat ? "on" : ""}
                  onClick={() => setCat(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
          {shownNotes.length === 0 ? (
            <p className="empty">{notes ? "该分类暂无笔记" : "笔记数据获取中…"}</p>
          ) : (
            <div className="xhs-grid">
              {shownNotes.map((n) => (
                <NoteCard key={n.id} note={n} />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        热搜榜来自今日热榜开放聚合；笔记流来自小红书官网 explore 页公开信息流（含各分类），
        点击跳转小红书原笔记。数据随官网信息流实时轮换。
      </p>
    </>
  );
}

function NoteCard({ note }: { note: XhsNote }) {
  return (
    <a href={note.url} target="_blank" rel="noreferrer" className="xhs-card" title={note.title}>
      <div className="xhs-cover">
        {note.cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={note.cover} alt="" loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          <span className="xhs-cover-ph" aria-hidden />
        )}
        {note.type === "video" && <span className="xhs-play" aria-hidden>▶</span>}
      </div>
      <div className="xhs-card-body">
        <p className="xhs-card-title">{note.title}</p>
        <div className="xhs-card-foot">
          <span className="xhs-author dim">
            {note.avatar && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={note.avatar}
                alt=""
                className="xhs-avatar"
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            )}
            {note.author}
          </span>
          {note.likes && <span className="xhs-likes tabular">♥ {note.likes}</span>}
        </div>
      </div>
    </a>
  );
}
