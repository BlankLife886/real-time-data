import { NextResponse } from "next/server";
import { querySourceReport } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const days = Math.max(1, Math.min(90, Number(sp.get("days") ?? "7") || 7));
  try {
    return NextResponse.json({ days, rows: querySourceReport(days) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "查询失败" },
      { status: 500 },
    );
  }
}
