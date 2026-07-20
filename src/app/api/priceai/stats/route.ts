import { NextResponse } from "next/server";
import { getPriceaiStats } from "@/lib/priceai";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getPriceaiStats());
}
