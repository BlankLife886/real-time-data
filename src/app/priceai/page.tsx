import { PriceaiView } from "@/components/PriceaiView";
import { getPriceai } from "@/lib/priceai";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "卡网聚合 · 时事" };

/* 首屏只等默认标签需要的 channels，官方/API/中转三个模块由客户端挂载后异步补齐，
 * 首屏 TTFB 从 ~1.5s 降到 channels 单模块耗时 */
export default async function PriceaiPage() {
  const channels = await withBudget(
    getPriceai().catch(() => null),
    9_000,
    () => null,
  );
  return (
    <PriceaiView initial={{ channels, official: null, api: null, transit: null }} />
  );
}
