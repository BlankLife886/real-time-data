import {
  loadNotifyConfig,
  notify,
  notifyChannels,
  saveNotifyConfig,
  type NotifyConfig,
} from "@/lib/notify";

export const dynamic = "force-dynamic";

/** GET 读取推送配置（本机单用户部署，不做脱敏） */
export async function GET() {
  const cfg = loadNotifyConfig();
  return Response.json({ config: cfg, channels: notifyChannels(cfg) });
}

/**
 * POST 保存配置或发测试消息：
 *   { config: {...} }          保存
 *   { test: true }             用当前配置发一条测试推送
 */
export async function POST(request: Request) {
  let body: { config?: Partial<NotifyConfig>; test?: boolean } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  if (body.config) {
    const cfg = saveNotifyConfig({
      barkUrl: String(body.config.barkUrl ?? ""),
      serverchanKey: String(body.config.serverchanKey ?? ""),
      tgBotToken: String(body.config.tgBotToken ?? ""),
      tgChatId: String(body.config.tgChatId ?? ""),
    });
    return Response.json({ ok: true, channels: notifyChannels(cfg) });
  }
  if (body.test) {
    const results = await notify(
      "时事 · 测试推送",
      "推送通道工作正常，订阅命中和套利机会将从这里送达。",
      "http://localhost:3008/watch",
    );
    return Response.json({
      ok: results.length > 0 && results.every((r) => r.ok),
      results,
    });
  }
  return Response.json({ ok: false, error: "无操作" }, { status: 400 });
}
