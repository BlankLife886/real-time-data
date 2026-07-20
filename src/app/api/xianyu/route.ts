import { getXianyu, searchXianyu, type XianyuSort } from "@/lib/xianyu";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET  闲鱼推荐流商品池。?rounds=N
 * POST 全站关键词搜索（需用户 Cookie，不落盘）：
 *   body: { keyword, pages? }
 *   header: x-xianyu-cookie
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const rounds = Number(url.searchParams.get("rounds") ?? "25");
  const payload = getXianyu(Number.isFinite(rounds) ? rounds : 25);
  return gzJson(payload, request, { "Cache-Control": "no-store" });
}

interface SearchBody {
  keyword?: string;
  pages?: number;
  startPage?: number;
  sort?: XianyuSort;
  priceMin?: number | null;
  priceMax?: number | null;
  personalOnly?: boolean;
  freeShipOnly?: boolean;
}

export async function POST(request: Request) {
  let body: SearchBody = {};
  try {
    body = (await request.json()) as SearchBody;
  } catch {
    body = {};
  }
  const cookie = request.headers.get("x-xianyu-cookie") ?? "";
  const payload = await searchXianyu(body.keyword ?? "", cookie, {
    pages: Number(body.pages ?? 10),
    startPage: Number(body.startPage ?? 1),
    sort: body.sort,
    priceMin: body.priceMin ?? null,
    priceMax: body.priceMax ?? null,
    personalOnly: Boolean(body.personalOnly),
    freeShipOnly: Boolean(body.freeShipOnly),
  });
  return gzJson(payload, request, { "Cache-Control": "no-store" });
}
