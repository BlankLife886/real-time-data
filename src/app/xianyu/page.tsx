import { XianyuView } from "@/components/XianyuView";
import { getXianyu } from "@/lib/xianyu";

export const dynamic = "force-dynamic";

export const metadata = { title: "闲鱼 · 时事" };

export default function XianyuPage() {
  /* getXianyu 同步返回当前池并在后台深抓，页面秒开、客户端轮询增量 */
  let initial = null;
  try {
    initial = getXianyu();
  } catch {
    initial = null;
  }
  return <XianyuView initial={initial} />;
}
