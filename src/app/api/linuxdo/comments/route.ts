import { NextResponse } from "next/server";
import { getLinuxdoComments, parseTopicId } from "@/lib/linuxdo";
import { withTimeout } from "@/lib/shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const raw = sp.get("id") ?? sp.get("link") ?? "";
  const topicId = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : parseTopicId(raw);
  if (!topicId) {
    return NextResponse.json({ error: "缺少有效的话题 id" }, { status: 400 });
  }
  try {
    const payload = await withTimeout(getLinuxdoComments(topicId), 40_000, "L站评论加载超时");
    return NextResponse.json(payload);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "评论加载失败" },
      { status: 502 },
    );
  }
}
