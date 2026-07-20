import { JobsView } from "@/components/JobsView";
import { getJobs } from "@/lib/jobs";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "招聘 · 时事" };

export default async function JobsPage() {
  const initial = await withBudget(getJobs().catch(() => null), 6_000, () => null);
  return <JobsView initial={initial} />;
}
