import { HotDealsView } from "@/components/HotDealsView";
import { getSmzdmTop } from "@/lib/hotdeals";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "爆款 · 时事" };

export default async function HotDealsPage() {
  const smzdm = await withBudget(
    getSmzdmTop().catch(() => null),
    8_000,
    () => null,
  );
  return <HotDealsView smzdm={smzdm} />;
}
