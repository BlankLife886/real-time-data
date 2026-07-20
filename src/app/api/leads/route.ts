import { getLeads, searchLeads } from "@/lib/leads";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  const payload = q.trim()
    ? await searchLeads(q).catch(() => null)
    : await getLeads().catch(() => null);
  return gzJson(
    payload ?? { updatedAt: new Date().toISOString(), total: 0, leads: [], sources: [] },
    request,
    { "Cache-Control": "no-store" },
  );
}
