import { NextResponse } from "next/server";
import { getGithub, type GhPeriod, type GhSort } from "@/lib/github";

export const dynamic = "force-dynamic";

const PERIODS: GhPeriod[] = ["day", "week", "month", "year"];
const SORTS: GhSort[] = ["stars", "forks"];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const periodRaw = url.searchParams.get("period") ?? "day";
  const sortRaw = url.searchParams.get("sort") ?? "stars";
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 80);

  const period = PERIODS.includes(periodRaw as GhPeriod)
    ? (periodRaw as GhPeriod)
    : "day";
  const sort = SORTS.includes(sortRaw as GhSort) ? (sortRaw as GhSort) : "stars";

  try {
    const payload = await getGithub(period, sort, query);
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "GitHub 数据获取失败";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
