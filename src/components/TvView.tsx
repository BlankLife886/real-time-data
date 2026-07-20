"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * TV 轮播模式：iframe 逐页轮播全站页面，挂大屏用。
 * iframe 里是完整站点（同源），数据自刷新；控制条支持暂停/步进/调速/选页。
 */

const ALL_PAGES: Array<{ href: string; label: string }> = [
  { href: "/", label: "总览" },
  { href: "/pulse", label: "异动" },
  { href: "/live", label: "快讯" },
  { href: "/hot", label: "热榜" },
  { href: "/github", label: "GitHub" },
  { href: "/arb", label: "套利" },
  { href: "/xianyu", label: "闲鱼" },
  { href: "/priceai", label: "卡网" },
  { href: "/stocks", label: "股票" },
  { href: "/linuxdo", label: "L站" },
];

const DEFAULT_ON = new Set(["/", "/pulse", "/live", "/hot", "/github", "/arb"]);

export function TvView() {
  const [enabled, setEnabled] = useState<Set<string>>(DEFAULT_ON);
  const [idx, setIdx] = useState(0);
  const [seconds, setSeconds] = useState(25);
  const [paused, setPaused] = useState(false);
  const [left, setLeft] = useState(25);
  const wrapRef = useRef<HTMLDivElement>(null);

  const pages = ALL_PAGES.filter((p) => enabled.has(p.href));
  const current = pages[idx % Math.max(pages.length, 1)] ?? ALL_PAGES[0];

  const step = useCallback(
    (dir: 1 | -1) => {
      setIdx((i) => (i + dir + pages.length) % Math.max(pages.length, 1));
      setLeft(seconds);
    },
    [pages.length, seconds],
  );

  /* 倒计时驱动轮播 */
  useEffect(() => {
    if (paused || pages.length < 2) return;
    const id = window.setInterval(() => {
      setLeft((l) => {
        if (l <= 1) {
          setIdx((i) => (i + 1) % pages.length);
          return seconds;
        }
        return l - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [paused, pages.length, seconds]);

  const toggle = (href: string) => {
    setEnabled((set) => {
      const next = new Set(set);
      if (next.has(href)) {
        if (next.size <= 1) return set;
        next.delete(href);
      } else next.add(href);
      return next;
    });
    setIdx(0);
    setLeft(seconds);
  };

  const fullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  };

  return (
    <div className="tv-wrap" ref={wrapRef}>
      <div className="tv-bar">
        <div className="tv-pages">
          {ALL_PAGES.map((p) => (
            <button
              key={p.href}
              type="button"
              className={`tv-chip ${enabled.has(p.href) ? "on" : ""} ${current.href === p.href ? "now" : ""}`}
              onClick={() => toggle(p.href)}
              title={enabled.has(p.href) ? "点击移出轮播" : "点击加入轮播"}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="tv-ctrl">
          <button type="button" onClick={() => step(-1)} aria-label="上一页">⏮</button>
          <button type="button" onClick={() => setPaused((v) => !v)} aria-label="暂停/继续">
            {paused ? "▶" : "⏸"}
          </button>
          <button type="button" onClick={() => step(1)} aria-label="下一页">⏭</button>
          <select
            value={seconds}
            onChange={(e) => {
              const s = Number(e.target.value);
              setSeconds(s);
              setLeft(s);
            }}
          >
            {[10, 15, 25, 40, 60, 120].map((s) => (
              <option key={s} value={s}>
                {s}s/页
              </option>
            ))}
          </select>
          <span className="tv-count tabular">{paused ? "已暂停" : `${left}s`}</span>
          <button type="button" onClick={fullscreen} aria-label="全屏">⛶ 全屏</button>
        </div>
      </div>
      <iframe key={current.href} className="tv-frame" src={current.href} title={current.label} />
    </div>
  );
}
