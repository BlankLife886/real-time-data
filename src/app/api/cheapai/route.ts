import { NextResponse } from "next/server";
import { getCheapai } from "@/lib/cheapai";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const offset = Math.max(0, Math.floor(Number(sp.get("offset") ?? "0")) || 0);
  const limit = Math.max(
    1,
    Math.min(3000, Math.floor(Number(sp.get("limit") ?? "3000")) || 3000),
  );
  const data = getCheapai();
  return NextResponse.json({
    updatedAt: data.updatedAt,
    status: data.status,
    fetchedPages: data.fetchedPages,
    pageTotal: data.pageTotal,
    total: data.total,
    categories: data.categories,
    collected: data.items.length,
    offset,
    items: data.items.slice(offset, offset + limit),
  });
}
