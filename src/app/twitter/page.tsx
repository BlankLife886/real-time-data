import { TwitterView } from "@/components/TwitterView";
import { getTwitterTrends } from "@/lib/social";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "推特 · 时事" };

export default async function TwitterPage() {
  const tw = await withBudget(
    getTwitterTrends().catch(() => null),
    8_000,
    () => null,
  );
  return <TwitterView tw={tw} />;
}
