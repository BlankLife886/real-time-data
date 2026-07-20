import { buildBriefMaterial, serverAiConfigured, serverBrief } from "@/lib/brief";

export const dynamic = "force-dynamic";

/**
 * GET  ?mode=material  返回简报素材（页面端交给浏览器配置的 AI）
 * GET  ?mode=server    用服务端 AI 配置直接生成（机器人同款）
 */
export async function GET(request: Request) {
  const mode = new URL(request.url).searchParams.get("mode") ?? "material";
  try {
    if (mode === "server") {
      if (!serverAiConfigured())
        return Response.json(
          { error: "服务端 AI 未配置（设置页「机器人 AI 对话」）" },
          { status: 400 },
        );
      return Response.json({ text: await serverBrief() });
    }
    return Response.json({ material: await buildBriefMaterial() });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "简报生成失败" },
      { status: 502 },
    );
  }
}
