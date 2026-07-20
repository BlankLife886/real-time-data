"use client";

/**
 * 客户端设置：存 localStorage。
 * AI 密钥只保存在浏览器本地，调用时随请求发给本站 /api/ai 代理转发，服务端不落盘。
 */

export interface AppSettings {
  /** OpenAI 兼容接口地址，如 https://api.openai.com/v1 */
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
  /** 新闻自动刷新间隔（秒） */
  refreshSec: number;
  /** 点击条目：true=站内详情抽屉，false=直接新窗口打开 */
  openInSite: boolean;
  /** 股票自选列表 */
  watchlist: string[];
  /** 链动小铺店铺链接或店铺码（小铺页展示商品与库存） */
  ldxpShop: string;
  /** 自定义 Telegram 公开频道 handle 列表（需开启网页预览） */
  tgChannels: string[];
  /**
   * 闲鱼（goofish.com）登录 Cookie，仅存浏览器本地。
   * 配置后闲鱼页可用全站关键词搜索；服务端不落盘，随请求头转发。
   */
  xianyuCookie: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  aiBaseUrl: "https://api.openai.com/v1",
  aiApiKey: "",
  aiModel: "gpt-4o-mini",
  refreshSec: 60,
  openInSite: true,
  watchlist: [
    "sh600519",
    "sz300750",
    "sh601318",
    "hk00700",
    "hk09988",
    "usAAPL",
    "usNVDA",
    "usTSLA",
    "usMSFT",
    "usGOOG",
  ],
  ldxpShop: "",
  tgChannels: [],
  xianyuCookie: "",
};

const KEY = "shishi-settings-v1";

export function loadSettings(): AppSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...loadSettings(), ...patch };
  window.localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function aiConfigured(s = loadSettings()): boolean {
  return Boolean(s.aiBaseUrl && s.aiApiKey && s.aiModel);
}
