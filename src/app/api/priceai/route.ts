import { NextResponse } from "next/server";
import {
  getPriceai,
  getPriceaiApi,
  getPriceaiOfficial,
  getPriceaiTransit,
} from "@/lib/priceai";
import { withTimeout } from "@/lib/shared";

export const dynamic = "force-dynamic";

const FETCHERS = {
  channels: getPriceai,
  official: getPriceaiOfficial,
  api: getPriceaiApi,
  transit: getPriceaiTransit,
} as const;

type Key = keyof typeof FETCHERS;

export async function GET(request: Request) {
  const include = (new URL(request.url).searchParams.get("include") ?? "channels")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Key => s in FETCHERS);

  const out: Record<string, unknown> = {};
  await Promise.all(
    include.map(async (key) => {
      try {
        out[key] = await withTimeout(
          (FETCHERS[key] as () => Promise<unknown>)(),
          18_000,
        );
      } catch {
        out[key] = null;
      }
    }),
  );
  return NextResponse.json(out);
}
