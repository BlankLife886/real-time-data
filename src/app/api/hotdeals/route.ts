import { getSmzdmTop } from "@/lib/hotdeals";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const smzdm = await getSmzdmTop().catch(() => null);
  return gzJson({ smzdm }, request, { "Cache-Control": "no-store" });
}
