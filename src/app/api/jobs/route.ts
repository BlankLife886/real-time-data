import { getJobs } from "@/lib/jobs";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const payload = await getJobs().catch(() => null);
  return gzJson(payload ?? { updatedAt: new Date().toISOString(), total: 0, jobs: [], sources: [] }, request, {
    "Cache-Control": "no-store",
  });
}
