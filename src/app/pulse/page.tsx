import { PulseView } from "@/components/PulseView";
import { getPulse } from "@/lib/pulse";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "异动雷达 · 时事" };

export default async function PulsePage() {
  const initial = await withBudget(
    Promise.resolve().then(() => getPulse()).catch(() => null),
    6_000,
    () => null,
  );
  return <PulseView initial={initial} />;
}
