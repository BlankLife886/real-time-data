import { LiveView } from "@/components/LiveView";
import { getNews } from "@/lib/news";

export const dynamic = "force-dynamic";

export const metadata = { title: "实时快讯 · 时事" };

export default async function LivePage() {
  const initial = await getNews();
  return <LiveView initial={initial} />;
}
