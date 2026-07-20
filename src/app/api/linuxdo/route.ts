import { getLinuxdo } from "@/lib/linuxdo";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const payload = await getLinuxdo();
  return gzJson(payload, request, { "Cache-Control": "no-store" });
}
