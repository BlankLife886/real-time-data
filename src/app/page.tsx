import { OverviewView } from "@/components/OverviewView";
import { getNews } from "@/lib/news";
import { getLinuxdo } from "@/lib/linuxdo";
import { getGithub } from "@/lib/github";
import { getBluesky } from "@/lib/bluesky";
import { getYoutube } from "@/lib/youtube";
import { getQuotes, DEFAULT_INDICES } from "@/lib/stocks";
import { getFx, getWeather } from "@/lib/extras";
import { queryDbStats } from "@/lib/db";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

/** 单个侧路数据层最多等 8s，超时按缺数据渲染，首页永不挂起 */
function side<T>(p: Promise<T>): Promise<T | null> {
  return withBudget(
    p.catch(() => null),
    8_000,
    () => null,
  );
}

export default async function Home() {
  // 各数据层自带缓存与 SWR，失败互不影响
  const [initial, ld, gh, bsky, yt, indices, fx, weather] = await Promise.all([
    getNews(),
    side(getLinuxdo()),
    side(getGithub("day", "stars")),
    side(getBluesky()),
    side(getYoutube()),
    side(getQuotes(DEFAULT_INDICES)).then((v) => v ?? []),
    side(getFx()),
    side(getWeather()),
  ]);

  let dbItems = 0;
  try {
    dbItems = queryDbStats().items;
  } catch {
    /* 库不可用不影响首页 */
  }

  return (
    <OverviewView
      initial={initial}
      ld={ld}
      gh={gh}
      bsky={bsky}
      yt={yt}
      indices={indices}
      fx={fx}
      weather={weather}
      dbItems={dbItems}
    />
  );
}
