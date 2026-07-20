import { NextResponse } from "next/server";
import { getPriceaiOffers } from "@/lib/priceai";
import { withTimeout } from "@/lib/shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const id = sp.get("id") ?? "";
  const offset = Number(sp.get("offset") ?? "0");
  const limit = Number(sp.get("limit") ?? "50");
  if (!/^[a-z0-9-]{2,80}$/.test(id)) {
    return NextResponse.json({ error: "无效商品 ID" }, { status: 400 });
  }
  try {
    const data = await withTimeout(
      getPriceaiOffers(id, Number.isFinite(offset) ? offset : 0, Number.isFinite(limit) ? limit : 50),
      18_000,
    );
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "加载失败" },
      { status: 502 },
    );
  }
}
