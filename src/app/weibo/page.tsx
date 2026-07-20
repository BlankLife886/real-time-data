import { WeiboView } from "@/components/WeiboView";
import { getWeiboBoards } from "@/lib/social";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "微博 · 时事" };

export default async function WeiboPage() {
  const data = await withBudget(
    getWeiboBoards().catch(() => null),
    8_000,
    () => null,
  );
  return <WeiboView data={data} />;
}
