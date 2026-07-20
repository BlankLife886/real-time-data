"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { DrawerProvider } from "./drawer";
import { useLiveClock } from "./ui";

const NAV = [
  { href: "/", label: "总览" },
  { href: "/search", label: "搜索" },
  { href: "/live", label: "实时快讯" },
  { href: "/hot", label: "热榜" },
  { href: "/twitter", label: "推特" },
  { href: "/weibo", label: "微博" },
  { href: "/xhs", label: "小红书" },
  { href: "/telegram", label: "TG" },
  { href: "/ldxp", label: "小铺" },
  { href: "/hotdeals", label: "爆款" },
  { href: "/xianyu", label: "闲鱼" },
  { href: "/priceai", label: "卡网聚合" },
  { href: "/arb", label: "套利" },
  { href: "/jobs", label: "招聘" },
  { href: "/leads", label: "需求" },
  { href: "/sites", label: "导航" },
  { href: "/watch", label: "订阅" },
  { href: "/gov", label: "政务" },
  { href: "/ai", label: "AI 雷达" },
  { href: "/github", label: "GitHub" },
  { href: "/linuxdo", label: "L站" },
  { href: "/video", label: "视频" },
  { href: "/stocks", label: "股票" },
  { href: "/sources", label: "信源" },
  { href: "/settings", label: "设置" },
];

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
        <nav className="screen-nav">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={pathname === n.href ? "on" : ""}
              aria-current={pathname === n.href ? "page" : undefined}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="screen-clock">
          <Clock />
        </div>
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
