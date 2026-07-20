import { NextResponse } from "next/server";
import { DEFAULT_INDICES, DEFAULT_WATCHLIST, getQuotes } from "@/lib/stocks";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const codesRaw = url.searchParams.get("codes") ?? "";
  const codes = codesRaw
    ? codesRaw.split(",").map((c) => c.trim())
    : [...DEFAULT_INDICES, ...DEFAULT_WATCHLIST];

  try {
    const quotes = await getQuotes(codes);
    return NextResponse.json(
      { updatedAt: new Date().toISOString(), quotes },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "行情获取失败";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
