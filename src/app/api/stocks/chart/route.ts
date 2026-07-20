import { NextResponse } from "next/server";
import { getChart, isValidCode } from "@/lib/stocks";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "非法代码" }, { status: 400 });
  }
  try {
    const chart = await getChart(code);
    return NextResponse.json(chart, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "图表获取失败";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
