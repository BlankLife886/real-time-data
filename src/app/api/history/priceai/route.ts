import { NextResponse } from "next/server";
import { queryPriceChanges, queryPriceTrend, queryTrackedProducts } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const id = sp.get("id") ?? "";
  const days = Math.max(1, Math.min(90, Number(sp.get("days") ?? "30") || 30));
  const changes = Number(sp.get("changes") ?? "0");
  try {
    if (changes > 0) {
      return NextResponse.json({
        changes: queryPriceChanges(Math.max(1, Math.min(24 * 30, changes))),
      });
    }
    if (!id) {
      return NextResponse.json({ products: queryTrackedProducts() });
    }
    if (!/^[a-z0-9-]{2,80}$/.test(id)) {
      return NextResponse.json({ error: "无效商品 ID" }, { status: 400 });
    }
    const series = queryPriceTrend(id, days);
    return NextResponse.json({ series });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "查询失败" },
      { status: 500 },
    );
  }
}
