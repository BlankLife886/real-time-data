"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type AppSettings,
} from "@/lib/settings";
import { Panel } from "./ui";

interface PushConfig {
  barkUrl: string;
  serverchanKey: string;
  tgBotToken: string;
  tgChatId: string;
}

const EMPTY_PUSH: PushConfig = {
  barkUrl: "",
  serverchanKey: "",
  tgBotToken: "",
  tgChatId: "",
};

export function SettingsView() {
  const [s, setS] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [xyTesting, setXyTesting] = useState(false);
  const [xyResult, setXyResult] = useState<string | null>(null);

  /* 推送通道（存服务端，供后台监控使用） */
  const [push, setPush] = useState<PushConfig>(EMPTY_PUSH);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  useEffect(() => {
    setS(loadSettings());
    fetch("/api/notify", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ config?: PushConfig }>)
      .then((j) => {
        if (j.config) setPush({ ...EMPTY_PUSH, ...j.config });
      })
      .catch(() => {});
  }, []);

  const savePush = async (thenTest = false) => {
    setPushBusy(true);
    setPushMsg(null);
    try {
      const r = await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: push }),
      });
      const j = (await r.json()) as { ok: boolean; channels?: string[] };
      if (!j.ok) {
        setPushMsg("保存失败");
        return;
      }
      if (!thenTest) {
        setPushMsg(
          j.channels && j.channels.length > 0
            ? `已保存，启用通道：${j.channels.join(" / ")}`
            : "已保存（未配置任何通道）",
        );
        return;
      }
      const tr = await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ test: true }),
      });
      const tj = (await tr.json()) as {
        ok: boolean;
        results?: Array<{ channel: string; ok: boolean; error?: string }>;
      };
      if (!tj.results || tj.results.length === 0) {
        setPushMsg("未配置任何通道，无法测试");
      } else {
        setPushMsg(
          tj.results
            .map((x) => `${x.channel}${x.ok ? " ✓" : ` ✗ ${x.error ?? ""}`}`)
            .join(" · "),
        );
      }
    } catch {
      setPushMsg("请求失败");
    } finally {
      setPushBusy(false);
    }
  };

  const patch = (p: Partial<AppSettings>) => {
    setS((prev) => ({ ...prev, ...p }));
    setSaved(false);
  };

  const save = () => {
    saveSettings(s);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2500);
  };

  const testXianyu = async () => {
    setXyTesting(true);
    setXyResult(null);
    try {
      const res = await fetch("/api/xianyu", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-xianyu-cookie": s.xianyuCookie.trim(),
        },
        body: JSON.stringify({ keyword: "手机", pages: 1 }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        items?: unknown[];
        note?: string;
      };
      if (data.ok && (data.items?.length ?? 0) > 0) {
        setXyResult(`搜索成功，拿到 ${data.items!.length} 条（关键词「手机」）`);
        saveSettings({ xianyuCookie: s.xianyuCookie.trim() });
      } else {
        setXyResult(data.note ?? "搜索失败，请检查 Cookie 是否完整、是否仍登录");
      }
    } catch (e) {
      setXyResult(`请求失败：${e instanceof Error ? e.message : "未知错误"}`);
    } finally {
      setXyTesting(false);
    }
  };

  const testAi = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "ping",
          content: "ping",
          config: { baseUrl: s.aiBaseUrl, apiKey: s.aiApiKey, model: s.aiModel },
        }),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setTestResult(`连接成功，模型回复：${data.text?.slice(0, 60)}`);
    } catch (e) {
      setTestResult(`连接失败：${e instanceof Error ? e.message : "未知错误"}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          所有配置仅保存在你的浏览器 localStorage，API Key 不会写入服务器。
        </p>
        <div className="screen-ctrl">
          {saved && <span className="save-ok">✓ 已保存</span>}
          <button type="button" className="ghost-btn" onClick={save}>
            保存设置
          </button>
        </div>
      </div>

      <div className="screen-grid">
        <Panel
          title="AI 接口"
          subtitle="OPENAI-COMPATIBLE API · 用于新闻分析 / 项目解读 / 翻译"
          className="col-6 settings-panel"
        >
          <div className="form">
            <label>
              <span>Base URL</span>
              <input
                value={s.aiBaseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) => patch({ aiBaseUrl: e.target.value.trim() })}
              />
              <em className="dim">
                OpenAI 兼容接口地址（OpenAI / DeepSeek / 自建网关均可），通常以
                /v1 结尾
              </em>
            </label>
            <label>
              <span>API Key</span>
              <input
                type="password"
                value={s.aiApiKey}
                placeholder="sk-…"
                onChange={(e) => patch({ aiApiKey: e.target.value.trim() })}
              />
            </label>
            <label>
              <span>模型</span>
              <input
                value={s.aiModel}
                placeholder="gpt-4o-mini"
                onChange={(e) => patch({ aiModel: e.target.value.trim() })}
              />
            </label>
            <div className="form-row">
              <button
                type="button"
                className="ghost-btn"
                disabled={testing || !s.aiBaseUrl || !s.aiApiKey || !s.aiModel}
                onClick={testAi}
              >
                {testing ? "测试中…" : "测试连接"}
              </button>
              {testResult && (
                <span
                  className={
                    testResult.startsWith("连接成功") ? "save-ok" : "test-fail"
                  }
                >
                  {testResult}
                </span>
              )}
            </div>
          </div>
        </Panel>

        <Panel
          title="浏览偏好"
          subtitle="BROWSING PREFERENCES"
          className="col-6 settings-panel"
        >
          <div className="form">
            <label>
              <span>点击资讯条目</span>
              <div className="radio-row">
                <button
                  type="button"
                  className={`ghost-btn ${s.openInSite ? "active" : ""}`}
                  onClick={() => patch({ openInSite: true })}
                >
                  站内详情抽屉
                </button>
                <button
                  type="button"
                  className={`ghost-btn ${!s.openInSite ? "active" : ""}`}
                  onClick={() => patch({ openInSite: false })}
                >
                  新窗口打开原文
                </button>
              </div>
              <em className="dim">
                站内模式会自动提取正文，并提供 AI 分析与翻译按钮
              </em>
            </label>
            <label>
              <span>新闻自动刷新间隔（秒）</span>
              <input
                type="number"
                min={15}
                max={600}
                value={s.refreshSec}
                onChange={(e) =>
                  patch({
                    refreshSec: Math.max(15, Math.min(600, Number(e.target.value) || 60)),
                  })
                }
              />
              <em className="dim">最小 15 秒；服务端聚合本身有 60 秒缓存</em>
            </label>
            <label>
              <span>链动小铺店铺链接</span>
              <input
                type="text"
                value={s.ldxpShop}
                placeholder="https://pay.ldxp.cn/shop/XXXX 或店铺码"
                spellCheck={false}
                onChange={(e) => patch({ ldxpShop: e.target.value })}
              />
              <em className="dim">社交页会展示该店铺的商品与库存</em>
            </label>
            <label>
              <span>股票自选</span>
              <div className="form-row">
                <span className="dim">
                  当前 {s.watchlist.length} 只（在股票页添加/删除）
                </span>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => patch({ watchlist: DEFAULT_SETTINGS.watchlist })}
                >
                  恢复默认
                </button>
              </div>
            </label>
          </div>
        </Panel>

        <Panel
          title="闲鱼 Cookie"
          subtitle="GOOFISH · 全站搜索（仅存本机）"
          className="col-12 settings-panel"
        >
          <div className="form">
            <label>
              <span>登录 Cookie</span>
              <textarea
                rows={3}
                value={s.xianyuCookie}
                placeholder="从已登录的 www.goofish.com 开发者工具 → Application → Cookies 复制整段，或从请求头 Cookie 粘贴"
                spellCheck={false}
                onChange={(e) => patch({ xianyuCookie: e.target.value })}
              />
              <em className="dim">
                仅保存在浏览器 localStorage，搜索时经请求头发给本站代理，服务端不落盘。
                需要含登录态字段（如 cookie2 / unb / _m_h5_tk）。若仍报风控，说明闲鱼还校验浏览器指纹，需重新复制新鲜 Cookie。
              </em>
            </label>
            <div className="form-row">
              <button
                type="button"
                className="ghost-btn"
                disabled={xyTesting || !s.xianyuCookie.trim()}
                onClick={testXianyu}
              >
                {xyTesting ? "测试中…" : "测试全站搜索"}
              </button>
              {xyResult && (
                <span
                  className={
                    xyResult.startsWith("搜索成功") ? "save-ok" : "test-fail"
                  }
                >
                  {xyResult}
                </span>
              )}
            </div>
          </div>
        </Panel>

        <Panel
          title="推送通道"
          subtitle="PUSH · 订阅命中 / 套利机会离线送达（存服务端）"
          className="col-12 settings-panel"
        >
          <div className="form">
            <div className="push-grid">
              <label>
                <span>Bark 推送地址</span>
                <input
                  value={push.barkUrl}
                  placeholder="https://api.day.app/你的Key"
                  spellCheck={false}
                  onChange={(e) => setPush((p) => ({ ...p, barkUrl: e.target.value.trim() }))}
                />
                <em className="dim">iOS 装 Bark App，复制它给你的推送 URL（不带尾部路径）</em>
              </label>
              <label>
                <span>Server酱 SendKey</span>
                <input
                  value={push.serverchanKey}
                  placeholder="SCT…"
                  spellCheck={false}
                  onChange={(e) =>
                    setPush((p) => ({ ...p, serverchanKey: e.target.value.trim() }))
                  }
                />
                <em className="dim">sct.ftqq.com 登录后获取，推到微信</em>
              </label>
              <label>
                <span>Telegram Bot Token</span>
                <input
                  value={push.tgBotToken}
                  placeholder="123456:ABC-DEF…"
                  spellCheck={false}
                  onChange={(e) =>
                    setPush((p) => ({ ...p, tgBotToken: e.target.value.trim() }))
                  }
                />
                <em className="dim">@BotFather 创建 Bot 获取</em>
              </label>
              <label>
                <span>Telegram Chat ID</span>
                <input
                  value={push.tgChatId}
                  placeholder="个人或群的数字 ID"
                  spellCheck={false}
                  onChange={(e) =>
                    setPush((p) => ({ ...p, tgChatId: e.target.value.trim() }))
                  }
                />
                <em className="dim">先给 Bot 发条消息，再从 getUpdates 里拿 chat.id</em>
              </label>
            </div>
            <div className="form-row">
              <button
                type="button"
                className="ghost-btn"
                disabled={pushBusy}
                onClick={() => void savePush(false)}
              >
                {pushBusy ? "处理中…" : "保存推送配置"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                disabled={pushBusy}
                onClick={() => void savePush(true)}
              >
                保存并发测试消息
              </button>
              {pushMsg && (
                <span className={pushMsg.includes("✗") || pushMsg.includes("失败") ? "test-fail" : "save-ok"}>
                  {pushMsg}
                </span>
              )}
            </div>
            <em className="dim">
              推送配置保存在服务端 .data/notify.json（后台监控进程要用），只在本机流转。
              配任意一个通道即可；三个都配则同时推送。
            </em>
          </div>
        </Panel>

        <Panel
          title="说明"
          subtitle="ABOUT DATA & PRIVACY"
          className="col-12 settings-about"
        >
          <ul className="about-list">
            <li>
              新闻 / 热榜 / GitHub / YouTube / Bluesky / 股票数据全部来自各平台
              <b>官方公开接口或 RSS</b>，无逆向、无破解，密钥仅 AI 功能需要。
            </li>
            <li>
              AI 调用路径：浏览器 → 本站 /api/ai → 你配置的接口。密钥随请求转发，
              服务端不记录、不落盘。
            </li>
            <li>
              股票行情有 1-15 秒延迟，仅供学习参考，不构成投资建议。
            </li>
            <li>
              正文提取（阅读模式）对反爬严格或纯动态渲染的站点可能失败，此时请用
              「打开原文」。
            </li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
