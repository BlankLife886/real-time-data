import { getNews } from "@/lib/news";
import { gzJson } from "@/lib/http";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.has("force");
  const payload = await getNews(force);
  return gzJson(payload, request, {
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    "X-Timezone": payload.timezone,
    "X-Current-Hour": payload.currentHourKey,
  });
}
