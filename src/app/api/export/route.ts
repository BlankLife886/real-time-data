import { exportPriceHistory, querySourceReport, searchItems } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 数据导出：/api/export?type=news|prices|sources&format=csv|json
 * news 支持 q / platform / kind / days 过滤（与搜索页一致）。
 */

/** CSV 表头用中文，Excel 直接可读 */
const CSV_HEADERS: Record<string, string> = {
  id: "唯一ID",
  title: "标题",
  url: "链接",
  source: "来源",
  platform: "平台",
  kind: "类型",
  category: "分类",
  publishedAt: "发布时间",
  firstSeen: "首次收录(毫秒时间戳)",
  lastSeen: "最近出现(毫秒时间戳)",
  heat: "热度",
  rank: "排名",
  t: "记录时间(毫秒时间戳)",
  productId: "商品ID",
  name: "商品名",
  lowest: "最低价(元)",
  offerCount: "报价数",
  inStock: "有货数",
  total: "总轮次",
  okCount: "成功轮次",
  okRate: "可用率(%)",
  avgMs: "平均延迟(ms)",
  avgItems: "平均产出(条)",
  lastOkAt: "最近成功(毫秒时间戳)",
};

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map((c) => CSV_HEADERS[c] ?? c).join(",")];
  for (const r of rows) lines.push(cols.map((c) => esc(r[c])).join(","));
  /* BOM：Excel 打开中文不乱码 */
  return `\uFEFF${lines.join("\n")}`;
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const type = sp.get("type") ?? "news";
  const format = sp.get("format") === "json" ? "json" : "csv";
  const days = Math.max(0, Math.min(90, Number(sp.get("days") ?? "0") || 0));

  let rows: Array<Record<string, unknown>>;
  try {
    if (type === "prices") {
      rows = exportPriceHistory(days || 30);
    } else if (type === "sources") {
      rows = querySourceReport(days || 7) as unknown as Array<Record<string, unknown>>;
    } else {
      rows = searchItems(sp.get("q") ?? "", {
        platform: sp.get("platform") || undefined,
        kind: sp.get("kind") || undefined,
        days: days || undefined,
        limit: 5000,
      }) as unknown as Array<Record<string, unknown>>;
      /* 无关键词时导出近期全部（searchItems 空关键词=无标题过滤） */
    }
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "导出失败" },
      { status: 500 },
    );
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `shishi-${type}-${stamp}.${format}`;
  if (format === "json") {
    return new Response(JSON.stringify(rows, null, 1), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  }
  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
