import fs from "node:fs";
import path from "node:path";
import { withTimeout } from "./shared";

/**
 * 统一推送通道：Bark / Server酱 / Telegram Bot。
 * 配置存服务端 .data/notify.json（本机单用户部署，不出本机），
 * 由设置页通过 /api/notify 写入。所有后台监控（订阅规则、套利提醒）
 * 命中时统一走 notify()，配置了哪些通道就发哪些。
 */

export interface NotifyConfig {
  /** Bark 推送地址，形如 https://api.day.app/xxxxxxxx（不带尾部路径） */
  barkUrl: string;
  /** Server酱 SendKey（sctapi.ftqq.com） */
  serverchanKey: string;
  /** Telegram Bot Token，如 123456:ABC-DEF */
  tgBotToken: string;
  /** Telegram Chat ID（个人或群） */
  tgChatId: string;
  /** 飞书群自定义机器人 Webhook 地址 */
  feishuWebhook: string;
  /** 飞书开放平台应用 App ID（互动机器人，长连接收消息） */
  feishuAppId: string;
  /** 飞书应用 App Secret */
  feishuAppSecret: string;
  /** SMTP 服务器（如 smtp.qq.com） */
  smtpHost: string;
  /** SMTP 端口（465=SSL / 587=STARTTLS） */
  smtpPort: string;
  /** SMTP 账号（发件邮箱） */
  smtpUser: string;
  /** SMTP 密码 / 授权码 */
  smtpPass: string;
  /** 收件邮箱（默认同发件） */
  mailTo: string;
  /** 每日报告发送时刻（小时，逗号分隔，如 "9,21"；留空不发） */
  reportHours: string;
  /** 机器人 AI 对话：OpenAI 兼容 Base URL（可选） */
  aiBase: string;
  /** 机器人 AI 对话：API Key */
  aiKey: string;
  /** 机器人 AI 对话：模型名 */
  aiModel: string;
}

export const EMPTY_NOTIFY: NotifyConfig = {
  barkUrl: "",
  serverchanKey: "",
  tgBotToken: "",
  tgChatId: "",
  feishuWebhook: "",
  feishuAppId: "",
  feishuAppSecret: "",
  smtpHost: "",
  smtpPort: "465",
  smtpUser: "",
  smtpPass: "",
  mailTo: "",
  reportHours: "",
  aiBase: "",
  aiKey: "",
  aiModel: "",
};

const FILE = path.join(process.cwd(), ".data", "notify.json");

export function loadNotifyConfig(): NotifyConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<NotifyConfig>;
    return { ...EMPTY_NOTIFY, ...raw };
  } catch {
    return { ...EMPTY_NOTIFY };
  }
}

export function saveNotifyConfig(patch: Partial<NotifyConfig>): NotifyConfig {
  const next = { ...loadNotifyConfig(), ...patch };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}

export function notifyChannels(cfg = loadNotifyConfig()): string[] {
  const out: string[] = [];
  if (cfg.barkUrl.trim()) out.push("bark");
  if (cfg.serverchanKey.trim()) out.push("serverchan");
  if (cfg.tgBotToken.trim() && cfg.tgChatId.trim()) out.push("telegram");
  if (cfg.feishuWebhook.trim()) out.push("feishu");
  if (cfg.smtpHost.trim() && cfg.smtpUser.trim() && cfg.smtpPass.trim()) out.push("email");
  return out;
}

export interface NotifyResult {
  channel: string;
  ok: boolean;
  error?: string;
}

async function sendBark(
  base: string,
  title: string,
  body: string,
  url?: string,
): Promise<void> {
  const u = new URL(
    `${base.replace(/\/+$/, "")}/${encodeURIComponent(title)}/${encodeURIComponent(body)}`,
  );
  u.searchParams.set("group", "shishi");
  if (url) u.searchParams.set("url", url);
  const res = await fetch(u, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json().catch(() => null)) as { code?: number } | null;
  if (json && json.code !== 200) throw new Error(`code ${json.code}`);
}

async function sendServerchan(
  key: string,
  title: string,
  body: string,
  url?: string,
): Promise<void> {
  const res = await fetch(`https://sctapi.ftqq.com/${key}.send`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      title: title.slice(0, 32),
      desp: url ? `${body}\n\n[打开链接](${url})` : body,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json().catch(() => null)) as { code?: number } | null;
  if (json && json.code !== 0) throw new Error(`code ${json.code}`);
}

async function sendTelegram(
  token: string,
  chatId: string,
  title: string,
  body: string,
  url?: string,
): Promise<void> {
  const text = url ? `*${title}*\n${body}\n${url}` : `*${title}*\n${body}`;
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "Markdown",
      disable_web_page_preview: false,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
  if (json && json.ok !== true) throw new Error("telegram not ok");
}

/** 向所有已配置通道推送，返回逐通道结果；无通道配置时返回空数组 */
export async function notify(
  title: string,
  body: string,
  url?: string,
): Promise<NotifyResult[]> {
  const cfg = loadNotifyConfig();
  const tasks: Array<Promise<NotifyResult>> = [];
  const wrap = (channel: string, p: Promise<void>): Promise<NotifyResult> =>
    withTimeout(p, 10_000)
      .then(() => ({ channel, ok: true }))
      .catch((e: unknown) => ({
        channel,
        ok: false,
        error: e instanceof Error ? e.message : "发送失败",
      }));

  if (cfg.barkUrl.trim())
    tasks.push(wrap("bark", sendBark(cfg.barkUrl.trim(), title, body, url)));
  if (cfg.serverchanKey.trim())
    tasks.push(
      wrap("serverchan", sendServerchan(cfg.serverchanKey.trim(), title, body, url)),
    );
  if (cfg.tgBotToken.trim() && cfg.tgChatId.trim())
    tasks.push(
      wrap(
        "telegram",
        sendTelegram(cfg.tgBotToken.trim(), cfg.tgChatId.trim(), title, body, url),
      ),
    );
  if (cfg.feishuWebhook.trim())
    tasks.push(
      wrap(
        "feishu",
        import("./feishu").then((m) =>
          m.sendFeishuWebhook(cfg.feishuWebhook.trim(), title, body, url),
        ),
      ),
    );
  if (cfg.smtpHost.trim() && cfg.smtpUser.trim() && cfg.smtpPass.trim())
    tasks.push(
      wrap(
        "email",
        import("./mailer").then((m) =>
          m.sendMail(cfg, title, url ? `${body}\n\n链接：${url}` : body),
        ),
      ),
    );
  return Promise.all(tasks);
}
