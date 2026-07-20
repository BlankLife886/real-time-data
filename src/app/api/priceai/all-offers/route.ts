import { NextResponse } from "next/server";
import { getPriceaiAllOffers } from "@/lib/priceai";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const offset = Math.max(0, Math.floor(Number(sp.get("offset") ?? "0")) || 0);
  const limit = Math.max(
    1,
    Math.min(3000, Math.floor(Number(sp.get("limit") ?? "1000")) || 1000),
  );
  const data = getPriceaiAllOffers();
  return NextResponse.json({
    updatedAt: data.updatedAt,
    status: data.status,
    fetchedProducts: data.fetchedProducts,
    productTotal: data.productTotal,
    collected: data.collected,
    estimate: data.estimate,
    offset,
    offers: data.offers.slice(offset, offset + limit),
  });
}
