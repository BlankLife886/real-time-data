import { NextResponse } from "next/server";
import {
  getApps,
  getCrypto,
  getFx,
  getHuggingface,
  getQuakes,
  getSteam,
  getWeather,
} from "@/lib/extras";

export const dynamic = "force-dynamic";

const FETCHERS = {
  crypto: getCrypto,
  fx: getFx,
  weather: getWeather,
  steam: getSteam,
  hf: getHuggingface,
  quakes: getQuakes,
  apps: getApps,
} as const;

type ExtraKey = keyof typeof FETCHERS;

export async function GET(request: Request) {
  const include = (new URL(request.url).searchParams.get("include") ?? "crypto,fx")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is ExtraKey => s in FETCHERS);

  const out: Record<string, unknown> = {};
  await Promise.all(
    include.map(async (key) => {
      try {
        out[key] = await FETCHERS[key]();
      } catch {
        out[key] = null;
      }
    }),
  );
  return NextResponse.json(out);
}
