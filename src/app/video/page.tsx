import { VideoView } from "@/components/VideoView";
import { getYoutube } from "@/lib/youtube";

export const dynamic = "force-dynamic";

export const metadata = { title: "视频 · 时事" };

export default async function VideoPage() {
  const initial = await getYoutube();
  return <VideoView initial={initial} />;
}
