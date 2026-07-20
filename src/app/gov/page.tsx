import { GovView } from "@/components/GovView";
import { getCmaAlarms, getGovPolicies, getMacro } from "@/lib/gov";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "政务 · 时事" };

function side<T>(p: Promise<T>): Promise<T | null> {
  return withBudget(
    p.catch(() => null),
    8_000,
    () => null,
  );
}

export default async function GovPage() {
  const [policies, cma, macro] = await Promise.all([
    side(getGovPolicies()),
    side(getCmaAlarms()),
    side(getMacro()),
  ]);
  return <GovView policies={policies} cma={cma} macro={macro} />;
}
