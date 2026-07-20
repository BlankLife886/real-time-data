import {
  addRule,
  deleteRule,
  listWatch,
  scanWatchRules,
  toggleRule,
  type WatchType,
} from "@/lib/watch";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return gzJson(listWatch(), request, { "Cache-Control": "no-store" });
}

interface Body {
  action?: "add" | "toggle" | "delete" | "scan";
  id?: string;
  type?: WatchType;
  keyword?: string;
  maxPrice?: number | null;
  minSpreadPct?: number | null;
}

export async function POST(request: Request) {
  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    body = {};
  }

  if (body.action === "add" && body.type) {
    const r = addRule({
      type: body.type,
      keyword: body.keyword,
      maxPrice: body.maxPrice,
      minSpreadPct: body.minSpreadPct,
    });
    if ("error" in r) return Response.json({ ok: false, error: r.error }, { status: 400 });
    return Response.json({ ok: true, rule: r });
  }
  if (body.action === "toggle" && body.id)
    return Response.json({ ok: toggleRule(body.id) });
  if (body.action === "delete" && body.id)
    return Response.json({ ok: deleteRule(body.id) });
  if (body.action === "scan") {
    const r = await scanWatchRules();
    return Response.json({ ok: true, ...r });
  }
  return Response.json({ ok: false, error: "无效操作" }, { status: 400 });
}
