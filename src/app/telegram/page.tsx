import { TelegramView } from "@/components/TelegramView";
import { getTelegram } from "@/lib/social";
import { withBudget } from "@/lib/shared";

export const dynamic = "force-dynamic";

export const metadata = { title: "Telegram · 时事" };

export default async function TelegramPage() {
  const tg = await withBudget(
    getTelegram().catch(() => null),
    8_000,
    () => null,
  );
  return <TelegramView tg={tg} />;
}
