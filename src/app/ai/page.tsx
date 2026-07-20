import { AiView } from "@/components/AiView";
import { getNews } from "@/lib/news";
import { getHuggingface } from "@/lib/extras";

export const dynamic = "force-dynamic";

export const metadata = { title: "AI 雷达 · 时事" };

export default async function AiPage() {
  const [initial, hf] = await Promise.all([
    getNews(),
    getHuggingface().catch(() => null),
  ]);
  return <AiView initial={initial} hf={hf} />;
}
