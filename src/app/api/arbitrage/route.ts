import { getArbitrage } from "@/lib/arbitrage";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const payload = await getArbitrage();
  return gzJson(payload, request, { "Cache-Control": "no-store" });
}
