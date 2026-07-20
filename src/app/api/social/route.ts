import { gzJson } from "@/lib/http";
import {
  getLdxpShop,
  getTelegram,
  getTgCustom,
  getTwitterTrends,
  getWeiboBoards,
  getXhsBoards,
  getXhsNotes,
  parseLdxpToken,
} from "@/lib/social";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const include = (sp.get("include") ?? "tw,tg")
    .split(",")
    .map((s) => s.trim());

  const out: Record<string, unknown> = {};
  const jobs: Promise<void>[] = [];

  const push = (key: string, p: Promise<unknown>) => {
    jobs.push(
      p
        .then((v) => {
          out[key] = v;
        })
        .catch(() => {
          out[key] = null;
        }),
    );
  };

  if (include.includes("tw")) push("tw", getTwitterTrends());
  if (include.includes("tg")) push("tg", getTelegram());
  if (include.includes("weibo")) push("weibo", getWeiboBoards());
  if (include.includes("xhs")) push("xhs", getXhsBoards());
  if (include.includes("xhsnotes")) push("xhsnotes", getXhsNotes());
  if (include.includes("tgc")) {
    const handle = sp.get("handle") ?? "";
    if (handle) push("tgc", getTgCustom(handle));
    else out.tgc = null;
  }
  if (include.includes("ldxp")) {
    const token = parseLdxpToken(sp.get("shop") ?? "");
    if (token) push("ldxp", getLdxpShop(token));
    else out.ldxp = null;
  }

  await Promise.all(jobs);
  return gzJson(out, request);
}
