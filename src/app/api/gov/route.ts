import { NextResponse } from "next/server";
import { getCmaAlarms, getGovPolicies, getMacro } from "@/lib/gov";

export const dynamic = "force-dynamic";

const FETCHERS = {
  policies: getGovPolicies,
  cma: getCmaAlarms,
  macro: getMacro,
} as const;

type GovKey = keyof typeof FETCHERS;

export async function GET(request: Request) {
  const include = (new URL(request.url).searchParams.get("include") ?? "policies,cma,macro")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is GovKey => s in FETCHERS);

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
