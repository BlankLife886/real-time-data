import { HotView } from "@/components/HotView";
import { getNews } from "@/lib/news";
import { getBluesky } from "@/lib/bluesky";
import { getApps, getQuakes, getSteam } from "@/lib/extras";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "热榜 · 时事" };

/** 侧路数据最多等 8s，缺了照常渲染 */
function side<T>(p: Promise<T>): Promise<T | null> {
  return withBudget(
    p.catch(() => null),
    8_000,
    () => null,
  );
}

export default async function HotPage() {
  const [initial, bsky, steam, quakes, apps] = await Promise.all([
    getNews(),
    getBluesky(),
    side(getSteam()),
    side(getQuakes()),
    side(getApps()),
  ]);
  return (
    <HotView
      initial={initial}
      bsky={bsky}
      steam={steam}
      quakes={quakes}
      apps={apps}
    />
  );
}
