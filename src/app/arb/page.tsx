import { ArbitrageView } from "@/components/ArbitrageView";
import { getArbitrage } from "@/lib/arbitrage";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "套利比价 · 时事" };

export default async function ArbPage() {
  const initial = await withBudget(
    getArbitrage().catch(() => null),
    6_000,
    () => null,
  );
  return <ArbitrageView initial={initial} />;
}
