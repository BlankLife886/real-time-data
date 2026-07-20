import { gzipSync } from "node:zlib";

/**
 * 带 gzip 的 JSON 响应：next start 的压缩只覆盖页面，
 * API 路由的 JSON 默认原样传输。大载荷（新闻 700KB+/L站 300KB+）
 * 被各页面 60s 轮询，手动压缩可省 ~80% 传输量。
 */
export function gzJson(
  data: unknown,
  request: Request,
  extraHeaders: Record<string, string> = {},
): Response {
  const body = JSON.stringify(data);
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  };
  const acceptsGzip = (request.headers.get("accept-encoding") ?? "").includes("gzip");
  /* 小载荷不值得压缩开销 */
  if (!acceptsGzip || body.length < 8192) {
    return new Response(body, { headers });
  }
  headers["Content-Encoding"] = "gzip";
  headers.Vary = "Accept-Encoding";
  return new Response(new Uint8Array(gzipSync(body)), { headers });
}
