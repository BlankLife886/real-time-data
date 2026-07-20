import { SourcesView } from "@/components/SourcesView";
import { querySourceReport, type SourceReportRow } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = { title: "信源 · 时事" };

export default function SourcesPage() {
  let rows: SourceReportRow[] = [];
  try {
    rows = querySourceReport(7);
  } catch {
    /* 库为空时正常降级 */
  }
  return <SourcesView initial={rows} />;
}
