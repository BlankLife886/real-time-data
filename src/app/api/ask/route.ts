import { buildAskPrompt, retrieve } from "@/lib/ask";

export const dynamic = "force-dynamic";

/** POST { q } → 服务端检索落库数据，返回命中条目和拼好的 AI 提示词 */
export async function POST(request: Request) {
  let q = "";
  try {
    q = String(((await request.json()) as { q?: string }).q ?? "").trim();
  } catch {
    /* fallthrough */
  }
  if (!q) return Response.json({ error: "问题为空" }, { status: 400 });
  try {
    const { keywords, rows } = retrieve(q);
    return Response.json({
      keywords,
      rows: rows.map((r, i) => ({
        n: i + 1,
        id: r.id,
        title: r.title,
        url: r.url,
        source: r.source,
        platform: r.platform,
        lastSeen: r.lastSeen,
      })),
      prompt: buildAskPrompt(q, rows),
    });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "检索失败" },
      { status: 500 },
    );
  }
}
