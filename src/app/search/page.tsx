import { SearchView } from "@/components/SearchView";
import { queryPlatforms } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = { title: "搜索 · 时事" };

export default function SearchPage() {
  let platforms: Array<{ platform: string; n: number }> = [];
  try {
    platforms = queryPlatforms();
  } catch {
    /* 库为空时正常降级 */
  }
  return <SearchView initialPlatforms={platforms} />;
}
