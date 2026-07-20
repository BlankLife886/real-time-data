"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { DrawerProvider } from "./drawer";
import { useLiveClock } from "./ui";

interface NavItem {
  href: string;
  label: string;
}

interface NavGroup {
  label: string;
  /** 有 href 表示顶级直达项，无 href 表示下拉分组 */
  href?: string;
  items?: NavItem[];
}

/** 25+ 个页面按用途分组：常用直达 + 5 个下拉，小屏收进抽屉 */
const NAV_GROUPS: NavGroup[] = [
  { label: "总览", href: "/" },
  { label: "异动", href: "/pulse" },
  {
    label: "资讯",
    items: [
      { href: "/live", label: "实时快讯" },
      { href: "/hot", label: "热榜" },
      { href: "/brief", label: "AI 简报" },
      { href: "/ai", label: "AI 雷达" },
      { href: "/github", label: "GitHub" },
      { href: "/linuxdo", label: "L站" },
      { href: "/video", label: "视频" },
      { href: "/gov", label: "政务" },
    ],
  },
  {
    label: "社交",
    items: [
      { href: "/twitter", label: "推特" },
      { href: "/weibo", label: "微博" },
      { href: "/xhs", label: "小红书" },
      { href: "/telegram", label: "Telegram" },
    ],
  },
  {
    label: "交易",
    items: [
      { href: "/xianyu", label: "闲鱼" },
      { href: "/hotdeals", label: "爆款好价" },
      { href: "/ldxp", label: "链动小铺" },
      { href: "/priceai", label: "卡网聚合" },
      { href: "/arb", label: "套利引擎" },
      { href: "/stocks", label: "股票" },
    ],
  },
  {
    label: "商机",
    items: [
      { href: "/jobs", label: "招聘" },
      { href: "/leads", label: "客户需求" },
    ],
  },
  {
    label: "工具",
    items: [
      { href: "/search", label: "全局搜索" },
      { href: "/ask", label: "问数据" },
      { href: "/sites", label: "网站导航" },
      { href: "/watch", label: "订阅雷达" },
      { href: "/sources", label: "信源体检" },
      { href: "/tv", label: "TV 轮播" },
      { href: "/settings", label: "设置" },
    ],
  },
];

/** 扁平顺序（左右方向键按此切换） */
const NAV: NavItem[] = NAV_GROUPS.flatMap((g) =>
  g.href ? [{ href: g.href, label: g.label }] : (g.items ?? []),
);

/** 时钟独立成组件：每秒的 setState 只重渲染这一个 span，而不是整个页面框架 */
function Clock() {
  const clock = useLiveClock();
  return <span className="clock-time tabular">{clock}</span>;
}

/** 键盘左右方向键在相邻页面间切换（输入框聚焦时不生效） */
function useArrowNav(pathname: string) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "/")
        return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        router.push("/search");
        return;
      }
      const idx = NAV.findIndex((n) => n.href === pathname);
      if (idx < 0) return;
      const next = NAV[idx + (e.key === "ArrowRight" ? 1 : -1)];
      if (next) router.push(next.href);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pathname, router]);
}

/** 分组导航：顶级直达 + 下拉分组；当前页所在分组高亮 */
function GroupNav({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState<string | null>(null);

  /* 路由变化或点击外部时收起下拉 */
  useEffect(() => setOpen(null), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".nav-group"))
        setOpen(null);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <nav className="screen-nav">
      {NAV_GROUPS.map((g) => {
        if (g.href) {
          return (
            <Link
              key={g.label}
              href={g.href}
              className={pathname === g.href ? "on" : ""}
              aria-current={pathname === g.href ? "page" : undefined}
            >
              {g.label}
            </Link>
          );
        }
        const activeItem = g.items?.find((i) => i.href === pathname);
        const isOpen = open === g.label;
        return (
          <span key={g.label} className="nav-group">
            <button
              type="button"
              className={`nav-group-btn ${activeItem ? "on" : ""} ${isOpen ? "expanded" : ""}`}
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : g.label)}
            >
              {activeItem ? `${g.label} · ${activeItem.label}` : g.label}
              <i className="nav-caret" aria-hidden />
            </button>
            {isOpen && (
              <div className="nav-drop">
                {g.items?.map((i) => (
                  <Link
                    key={i.href}
                    href={i.href}
                    className={pathname === i.href ? "on" : ""}
                  >
                    {i.label}
                  </Link>
                ))}
              </div>
            )}
          </span>
        );
      })}
    </nav>
  );
}

/** 小屏汉堡菜单：整屏抽屉按分组罗列全部页面 */
function MobileNav({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <button
        type="button"
        className="nav-burger"
        aria-label="打开菜单"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span />
        <span />
        <span />
      </button>
      {open && (
        <div className="nav-sheet" role="dialog" aria-label="页面菜单">
          <div className="nav-sheet-head">
            <b>全部页面</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="关闭">
              ✕
            </button>
          </div>
          {NAV_GROUPS.map((g) => (
            <div key={g.label} className="nav-sheet-group">
              <em>{g.label}</em>
              <div className="nav-sheet-links">
                {(g.href ? [{ href: g.href, label: g.label }] : (g.items ?? [])).map(
                  (i) => (
                    <Link
                      key={i.href}
                      href={i.href}
                      className={pathname === i.href ? "on" : ""}
                    >
                      {i.label}
                    </Link>
                  ),
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function ScreenShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  useArrowNav(pathname);

  return (
    <DrawerProvider>
      <div className="screen">
      <header className="screen-top">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <div>
            <h1>时事 · 实时数据平台</h1>
            <p>REAL-TIME INTELLIGENCE · 上海时区</p>
          </div>
        </div>
        <GroupNav pathname={pathname} />
        <div className="screen-clock">
          <Clock />
        </div>
        <MobileNav pathname={pathname} />
      </header>
      {children}
      <footer className="screen-foot">
        <span>全部数据来自官方公开接口 / RSS · 严格时间校验</span>
        <span className="dim foot-keys">
          <kbd>←</kbd>
          <kbd>→</kbd> 切换页面 · <kbd>/</kbd> 搜索
        </span>
        <span className="dim">Asia/Shanghai · 24h 滚动窗口</span>
      </footer>
      </div>
    </DrawerProvider>
  );
}
