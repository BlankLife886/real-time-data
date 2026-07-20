import { NextResponse } from "next/server";
import { queryPlatforms, searchItems } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const q = (sp.get("q") ?? "").slice(0, 80);
  const platform = sp.get("platform") ?? "";
  const kind = sp.get("kind") ?? "";
  const days = Math.max(0, Math.min(90, Number(sp.get("days") ?? "0") || 0));
  try {
    const rows = q.trim()
      ? searchItems(q, {
          platform: platform || undefined,
          kind: kind || undefined,
          days: days || undefined,
          limit: 300,
        })
      : [];
    return NextResponse.json({ q, total: rows.length, rows, platforms: queryPlatforms() });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "搜索失败" },
      { status: 500 },
    );
  }
}
