import { XhsView } from "@/components/XhsView";
import { getXhsBoards, getXhsNotes } from "@/lib/social";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "小红书 · 时事" };

function side<T>(p: Promise<T>): Promise<T | null> {
  return withBudget(
    p.catch(() => null),
    9_000,
    () => null,
  );
}

export default async function XhsPage() {
  const [boards, notes] = await Promise.all([side(getXhsBoards()), side(getXhsNotes())]);
  return <XhsView boards={boards} notes={notes} />;
}
