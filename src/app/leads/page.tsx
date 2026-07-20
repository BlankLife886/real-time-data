import { LeadsView } from "@/components/LeadsView";
import { getLeads } from "@/lib/leads";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "客户需求 · 时事" };

export default async function LeadsPage() {
  const initial = await withBudget(getLeads().catch(() => null), 6_000, () => null);
  return <LeadsView initial={initial} />;
}
