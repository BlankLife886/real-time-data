import {
  EMPTY_NOTIFY,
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
  const { feishuBotStatus } = await import("@/lib/feishu");
  return Response.json({
    config: cfg,
    channels: notifyChannels(cfg),
    bot: feishuBotStatus(),
  });
}

/**
 * POST 保存配置或触发动作：
 *   { config: {...} }   保存（保存后如配置了飞书应用会尝试拉起长连接机器人）
 *   { test: true }      用当前配置向所有通道发一条测试推送
 *   { report: true }    立即生成并推送一份数据报告
 */
export async function POST(request: Request) {
  let body: { config?: Partial<NotifyConfig>; test?: boolean; report?: boolean } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  if (body.config) {
    const patch: Partial<NotifyConfig> = {};
    for (const key of Object.keys(EMPTY_NOTIFY) as Array<keyof NotifyConfig>) {
      if (key in body.config) patch[key] = String(body.config[key] ?? "");
    }
    const cfg = saveNotifyConfig(patch);
    /* 配置了飞书应用就（重新）拉起长连接机器人 */
    void import("@/lib/feishu")
      .then((m) => m.startFeishuBot())
      .catch(() => {});
    return Response.json({ ok: true, channels: notifyChannels(cfg) });
  }
  if (body.report) {
    const { buildReport } = await import("@/lib/report");
    const report = await buildReport();
    const results = await notify("时事数据报告", report);
    return Response.json({
      ok: results.length > 0 && results.every((r) => r.ok),
      results,
    });
  }
  if (body.test) {
    const results = await notify(
      "时事 · 测试推送",
      "推送通道工作正常，订阅命中、套利机会和定时报告将从这里送达。",
      "http://localhost:3008/watch",
    );
    return Response.json({
      ok: results.length > 0 && results.every((r) => r.ok),
      results,
    });
  }
  return Response.json({ ok: false, error: "无操作" }, { status: 400 });
}
