import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { globalSingleton } from "./shared";

/**
 * 服务端出站请求的 SSRF 防护：
 * - 协议白名单 http/https
 * - 主机名黑名单（localhost/.local 等）
 * - 字面 IP 与 DNS 解析结果均须为公网地址（含 IPv6 / IPv4-mapped）
 * - 重定向逐跳重新校验
 */

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n > 255)) {
    return true; // 解析不出来的一律拒绝
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / 云元数据
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

export function isPrivateIp(raw: string): boolean {
  let ip = raw.toLowerCase().replace(/^\[|\]$/g, "");
  // 带 zone id 的链路本地地址，如 fe80::1%en0
  const zone = ip.indexOf("%");
  if (zone !== -1) ip = ip.slice(0, zone);

  const kind = isIP(ip);
  if (kind === 4) return isPrivateIPv4(ip);
  if (kind === 6) {
    if (ip === "::" || ip === "::1") return true;
    // IPv4-mapped / IPv4-translated，如 ::ffff:127.0.0.1
    const v4 = /^::(?:ffff(?::0)?:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
    if (v4) return isPrivateIPv4(v4[1]);
    if (/^fe[89ab]/.test(ip)) return true; // fe80::/10 link-local
    if (/^f[cd]/.test(ip)) return true; // fc00::/7 ULA
    return false;
  }
  return true; // 不是合法 IP 字面量
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (["localhost", "0.0.0.0"].includes(h)) return true;
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost"))
    return true;
  return false;
}

/** 校验 URL 是否指向公网；否则抛错。会做 DNS 解析防 rebinding 域名。 */
export async function assertPublicTarget(target: URL): Promise<void> {
  if (!["http:", "https:"].includes(target.protocol)) {
    throw new Error("仅允许 http(s) 协议");
  }
  const hostname = target.hostname;
  if (isBlockedHostname(hostname)) throw new Error("不允许的目标地址");

  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isIP(bare)) {
    if (isPrivateIp(bare)) throw new Error("不允许的目标地址");
    return;
  }
  let addrs: { address: string }[];
  try {
    addrs = await lookup(bare, { all: true });
  } catch {
    throw new Error("目标域名无法解析");
  }
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error("不允许的目标地址");
  }
}

/** 手动跟随重定向的公网 fetch：每一跳都重新做 SSRF 校验。 */
export async function safePublicFetch(
  url: string,
  init: RequestInit,
  maxRedirects = 4,
): Promise<Response> {
  let current = new URL(url);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicTarget(current);
    const res = await fetch(current.toString(), { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      res.body?.cancel().catch(() => {});
      current = new URL(loc, current);
      continue;
    }
    return res;
  }
  throw new Error("重定向次数过多");
}

/** 简单滑动窗口限流：同 bucket 在 windowMs 内最多 limit 次。 */
export function rateLimit(bucket: string, limit: number, windowMs: number): boolean {
  const store = globalSingleton<Map<string, number[]>>(
    "__shishi_ratelimit",
    () => new Map(),
  );
  const now = Date.now();
  const hits = (store.get(bucket) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    store.set(bucket, hits);
    return false;
  }
  hits.push(now);
  store.set(bucket, hits);
  return true;
}

/** 客户端标识：反代场景取 XFF 首个，否则视为本机直连。 */
export function clientKey(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  return xff ? xff.split(",")[0].trim() : "local";
}
