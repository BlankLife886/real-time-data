import { getPulse } from "@/lib/pulse";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(getPulse());
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "pulse failed" },
      { status: 500 },
    );
  }
}
