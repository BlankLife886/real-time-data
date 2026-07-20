import { NextResponse } from "next/server";
import { searchStocks } from "@/lib/stocks";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  try {
    const hits = await searchStocks(q);
    return NextResponse.json({ hits });
  } catch (error) {
    const message = error instanceof Error ? error.message : "搜索失败";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
