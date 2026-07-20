import { globalSingleton } from "./shared";
import { loadNotifyConfig } from "./notify";

/**
 * 飞书接入（两种模式，互不依赖）：
 * 1. 群自定义机器人 Webhook：仅推送，配置 webhook 地址即可（群设置 → 群机器人 → 添加自定义机器人）；
 * 2. 开放平台应用长连接机器人：可对话。用户在 open.feishu.cn 建自建应用，开通「机器人」能力，
 *    事件订阅选「使用长连接接收事件」，把 App ID / Secret 填进设置页即可 —— 无需公网 IP。
 *    收到消息后交给 bot.ts 的指令引擎处理并回复。
 */

/* ——— Webhook 推送 ——— */

export async function sendFeishuWebhook(
  webhook: string,
  title: string,
  body: string,
  url?: string,
): Promise<void> {
  const text = url ? `${body}\n${url}` : body;
  const res = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      msg_type: "post",
      content: {
        post: {
          zh_cn: {
            title,
            content: [[{ tag: "text", text }]],
          },
        },
      },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json().catch(() => null)) as { code?: number; StatusCode?: number } | null;
  const code = json?.code ?? json?.StatusCode;
  if (code !== 0) throw new Error(`feishu code ${code}`);
}

/* ——— 长连接互动机器人 ——— */

interface BotState {
  running: boolean;
  appId: string;
  /** 已处理过的 message_id，飞书事件可能重投 */
  seen: Set<string>;
}

function botState(): BotState {
  return globalSingleton<BotState>("__shishi_feishu_bot", () => ({
    running: false,
    appId: "",
    seen: new Set(),
  }));
}

export function feishuBotStatus(): { running: boolean; appId: string } {
  const s = botState();
  return { running: s.running, appId: s.appId };
}

/** 启动飞书长连接机器人（配置了 AppId/Secret 才会真正启动；重复调用幂等） */
export async function startFeishuBot(): Promise<void> {
  const cfg = loadNotifyConfig();
  const appId = cfg.feishuAppId.trim();
  const appSecret = cfg.feishuAppSecret.trim();
  if (!appId || !appSecret) return;

  const state = botState();
  if (state.running && state.appId === appId) return;
  state.appId = appId;
  state.running = true;

  const lark = await import("@larksuiteoapi/node-sdk");

  const apiClient = new lark.Client({ appId, appSecret });

  const reply = async (messageId: string, text: string) => {
    /* 飞书文本消息上限约 150KB，指令回复裁到 8000 字符足够 */
    await apiClient.im.message.reply({
      path: { message_id: messageId },
      data: {
        content: JSON.stringify({ text: text.slice(0, 8000) }),
        msg_type: "text",
      },
    });
  };

  const dispatcher = new lark.EventDispatcher({}).register({
    "im.message.receive_v1": async (data) => {
      const msgId = data.message.message_id;
      if (state.seen.has(msgId)) return;
      state.seen.add(msgId);
      if (state.seen.size > 500) {
        state.seen = new Set([...state.seen].slice(-200));
      }
      try {
        if (data.message.message_type !== "text") {
          await reply(msgId, "目前只支持文字指令，发「帮助」看看我能做什么。");
          return;
        }
        const { text } = JSON.parse(data.message.content) as { text?: string };
        /* 群里 @机器人 会带 @_user_1 占位符，去掉 */
        const clean = (text ?? "").replace(/@_user_\d+/g, "").trim();
        if (!clean) return;
        const { handleBotCommand } = await import("./bot");
        const answer = await handleBotCommand(clean);
        await reply(msgId, answer);
      } catch (e) {
        try {
          await reply(msgId, `处理出错：${e instanceof Error ? e.message : "未知错误"}`);
        } catch {
          /* 回复也失败则放弃 */
        }
      }
    },
  });

  const wsClient = new lark.WSClient({
    appId,
    appSecret,
    loggerLevel: lark.LoggerLevel.error,
  });
  wsClient.start({ eventDispatcher: dispatcher });
  console.log(`[feishu] 长连接机器人已启动 (${appId})`);
}
