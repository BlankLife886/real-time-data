import { NextResponse } from "next/server";
import { queryDbStats, queryHourlyTrend } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const hours = Math.max(1, Math.min(24 * 30, Number(sp.get("hours") ?? "168") || 168));
  try {
    return NextResponse.json({
      hours,
      trend: queryHourlyTrend(hours),
      stats: queryDbStats(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "查询失败" },
      { status: 500 },
    );
  }
}
