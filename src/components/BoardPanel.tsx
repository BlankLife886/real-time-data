"use client";

import type { BoardItem } from "@/lib/social";
import { useDrawer } from "./drawer";
import { Panel } from "./ui";

/** 微博 / 小红书等榜单的通用面板：排名 + 标签 + 热度，点击进站内抽屉 */
export function BoardPanel({
  title,
  subtitle,
  source,
  color,
  items,
  className = "col-4 tall board-panel",
}: {
  title: string;
  subtitle: string;
  source: string;
  color: string;
  items: BoardItem[];
  className?: string;
}) {
  const { open } = useDrawer();
  if (items.length === 0) return null;
  return (
    <Panel
      title={title}
      subtitle={subtitle}
      className={className}
      right={<span className="board-dot" style={{ background: color }} aria-hidden />}
    >
      <ol className="hot-list">
        {items.map((item) => (
          <li key={`${item.rank}-${item.title}`}>
            <a
              href={item.url}
              title={item.title}
              onClick={(e) => {
                e.preventDefault();
                open({
                  type: "news",
                  title: item.title,
                  link: item.url,
                  summary: "",
                  source,
                });
              }}
            >
              <span
                className={`hot-rank tabular ${item.rank <= 3 ? "top" : ""}`}
                style={
                  item.rank <= 3
                    ? { color, textShadow: `0 0 12px ${color}aa` }
                    : undefined
                }
              >
                {item.rank}
              </span>
              <span className="hot-title">{item.title}</span>
              {/* 榜单行是 3 列 grid，标签+热度合并进最后一列避免换行 */}
              <span className="hot-heat tabular">
                {item.tag && (
                  <em
                    className="hot-tag"
                    style={{
                      color: item.tagColor || color,
                      borderColor: `${item.tagColor || color}55`,
                    }}
                  >
                    {item.tag}
                  </em>
                )}
                {item.heat}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
