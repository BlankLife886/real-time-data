import { LinuxdoView } from "@/components/LinuxdoView";
import { getLinuxdo } from "@/lib/linuxdo";

export const dynamic = "force-dynamic";

export const metadata = { title: "L站 · 时事" };

export default async function LinuxdoPage() {
  const initial = await getLinuxdo();
  return <LinuxdoView initial={initial} />;
}
