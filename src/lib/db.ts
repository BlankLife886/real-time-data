import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { globalSingleton } from "./shared";

/**
 * SQLite 落库层：全站数据沉淀（.data/shishi.db，WAL 模式）。
 * 内存缓存重启即失，这里负责跨重启的历史积累：
 *  - news_items      新闻/热榜条目（首次/最近出现时间、热度快照）
 *  - source_health   每轮聚合的信源成功率与耗时日志
 *  - priceai_history 卡网商品最低价历史（走势图数据源）
 * 保留 90 天，超期自动清理。
 */

const RETENTION_DAYS = 90;

function openDb(): Database.Database {
  const dir = path.join(process.cwd(), ".data");
  fs.mkdirSync(dir, { recursive: true });
  const db = new Database(path.join(dir, "shishi.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS news_items (
      id           TEXT PRIMARY KEY,
      title        TEXT NOT NULL,
      url          TEXT,
      source       TEXT,
      platform     TEXT,
      kind         TEXT,
      category     TEXT,
      published_at TEXT,
      first_seen   INTEGER NOT NULL,
      last_seen    INTEGER NOT NULL,
      heat         INTEGER,
      rank         INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_items_first ON news_items(first_seen);
    CREATE INDEX IF NOT EXISTS idx_items_kind ON news_items(kind, first_seen);

    CREATE TABLE IF NOT EXISTS source_health (
      t      INTEGER NOT NULL,
      source TEXT NOT NULL,
      ok     INTEGER NOT NULL,
      ms     INTEGER,
      items  INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_health_t ON source_health(t);

    CREATE TABLE IF NOT EXISTS priceai_history (
      t           INTEGER NOT NULL,
      product_id  TEXT NOT NULL,
      name        TEXT,
      platform    TEXT,
      lowest      REAL,
      offer_count INTEGER,
      in_stock    INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_pa_hist ON priceai_history(product_id, t);

    CREATE TABLE IF NOT EXISTS arb_history (
      t            INTEGER NOT NULL,
      sku          TEXT NOT NULL,
      label        TEXT,
      low          REAL,
      low_source   TEXT,
      median       REAL,
      cross_spread REAL,
      cross_pct    REAL,
      offer_count  INTEGER,
      source_count INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_arb_hist ON arb_history(sku, t);
  `);

  /* 启动时清一次超期数据 */
  const cutoff = Date.now() - RETENTION_DAYS * 86_400_000;
  db.prepare("DELETE FROM news_items WHERE last_seen < ?").run(cutoff);
  db.prepare("DELETE FROM source_health WHERE t < ?").run(cutoff);
  db.prepare("DELETE FROM priceai_history WHERE t < ?").run(cutoff);
  db.prepare("DELETE FROM arb_history WHERE t < ?").run(cutoff);
  return db;
}

export function getDb(): Database.Database {
  return globalSingleton("__shishi_db", openDb);
}

/* ——— 写入 ——— */

export interface ItemRecord {
  id: string;
  title: string;
  url: string;
  source: string;
  platform: string;
  kind: string;
  category: string;
  publishedAt: string;
  heat: number | null;
  rank: number | null;
}

/** 每轮聚合调用：新条目插入（first_seen=now），已有条目仅更新 last_seen / 热度 */
export function recordItems(items: ItemRecord[]): void {
  if (items.length === 0) return;
  const db = getDb();
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO news_items (id, title, url, source, platform, kind, category,
                            published_at, first_seen, last_seen, heat, rank)
    VALUES (@id, @title, @url, @source, @platform, @kind, @category,
            @publishedAt, @now, @now, @heat, @rank)
    ON CONFLICT(id) DO UPDATE SET
      last_seen = @now,
      heat = COALESCE(@heat, heat),
      rank = COALESCE(@rank, rank)
  `);
  const tx = db.transaction((rows: ItemRecord[]) => {
    for (const r of rows) stmt.run({ ...r, now });
  });
  tx(items);
}

export interface HealthRecord {
  source: string;
  ok: boolean;
  ms: number;
  items: number;
}

export function recordHealth(rows: HealthRecord[]): void {
  if (rows.length === 0) return;
  const db = getDb();
  const now = Date.now();
  const stmt = db.prepare(
    "INSERT INTO source_health (t, source, ok, ms, items) VALUES (?, ?, ?, ?, ?)",
  );
  const tx = db.transaction((rs: HealthRecord[]) => {
    for (const r of rs) stmt.run(now, r.source, r.ok ? 1 : 0, r.ms, r.items);
  });
  tx(rows);
}

export interface PriceRecord {
  productId: string;
  name: string;
  platform: string;
  lowest: number | null;
  offerCount: number;
  inStock: number;
}

/** 卡网榜每轮成功抓取后调用；同一商品 20 分钟内只落一条，避免重复点 */
export function recordPrices(rows: PriceRecord[]): void {
  if (rows.length === 0) return;
  const db = getDb();
  const now = Date.now();
  const last = db
    .prepare("SELECT product_id AS id, MAX(t) AS t FROM priceai_history GROUP BY product_id")
    .all() as Array<{ id: string; t: number }>;
  const lastMap = new Map(last.map((r) => [r.id, r.t]));
  const stmt = db.prepare(`
    INSERT INTO priceai_history (t, product_id, name, platform, lowest, offer_count, in_stock)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction((rs: PriceRecord[]) => {
    for (const r of rs) {
      if (now - (lastMap.get(r.productId) ?? 0) < 20 * 60_000) continue;
      stmt.run(now, r.productId, r.name, r.platform, r.lowest, r.offerCount, r.inStock);
    }
  });
  tx(rows);
}

export interface ArbSpreadRecord {
  sku: string;
  label: string;
  low: number;
  lowSource: string;
  median: number;
  crossSpread: number;
  crossPct: number;
  offerCount: number;
  sourceCount: number;
}

/** 套利价差快照落库；同一 SKU 20 分钟内只落一条 */
export function recordArbSpreads(rows: ArbSpreadRecord[]): void {
  if (rows.length === 0) return;
  const db = getDb();
  const now = Date.now();
  const last = db
    .prepare("SELECT sku, MAX(t) AS t FROM arb_history GROUP BY sku")
    .all() as Array<{ sku: string; t: number }>;
  const lastMap = new Map(last.map((r) => [r.sku, r.t]));
  const stmt = db.prepare(`
    INSERT INTO arb_history (t, sku, label, low, low_source, median,
                             cross_spread, cross_pct, offer_count, source_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction((rs: ArbSpreadRecord[]) => {
    for (const r of rs) {
      if (now - (lastMap.get(r.sku) ?? 0) < 20 * 60_000) continue;
      stmt.run(
        now, r.sku, r.label, r.low, r.lowSource, r.median,
        r.crossSpread, r.crossPct, r.offerCount, r.sourceCount,
      );
    }
  });
  tx(rows);
}

/**
 * 各 SKU 跨源价差的持续时长（小时）：
 * 近 7 天内 cross_pct ≥ 阈值的最早记录距今的时长，且要求最近一条也达标
 * （中途消失又出现的按最早算，够用了——目的只是区分「昙花一现」和「稳定价差」）。
 */
export function queryArbPersistence(minPct = 0.05): Map<string, number> {
  const db = getDb();
  const since = Date.now() - 7 * 86_400_000;
  const rows = db
    .prepare(
      `SELECT sku,
              MIN(CASE WHEN cross_pct >= ? THEN t END) AS firstT,
              MAX(t) AS lastT,
              (SELECT cross_pct FROM arb_history b
                WHERE b.sku = a.sku ORDER BY b.t DESC LIMIT 1) AS lastPct
       FROM arb_history a WHERE t >= ?
       GROUP BY sku`,
    )
    .all(minPct, since) as Array<{
    sku: string;
    firstT: number | null;
    lastT: number;
    lastPct: number | null;
  }>;
  const map = new Map<string, number>();
  const now = Date.now();
  for (const r of rows) {
    if (r.firstT === null || (r.lastPct ?? 0) < minPct) continue;
    map.set(r.sku, Math.round(((now - r.firstT) / 3_600_000) * 10) / 10);
  }
  return map;
}

/* ——— 查询 ——— */

export interface HourlyTrendPoint {
  /** 上海时区小时标签，如 07/20 03 */
  hour: string;
  article: number;
  hot: number;
}

/** 近 N 小时的新增条目量（按首次入库时间分桶，上海时区） */
export function queryHourlyTrend(hours: number): HourlyTrendPoint[] {
  const db = getDb();
  const since = Date.now() - hours * 3_600_000;
  const rows = db
    .prepare(
      `SELECT strftime('%m/%d %H', first_seen / 1000, 'unixepoch', '+8 hours') AS hour,
              kind, COUNT(*) AS c
       FROM news_items WHERE first_seen >= ?
       GROUP BY hour, kind ORDER BY hour`,
    )
    .all(since) as Array<{ hour: string; kind: string; c: number }>;

  /* 补齐空桶：无数据的小时也要有 0 点位 */
  const map = new Map<string, HourlyTrendPoint>();
  const fmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const label = (d: Date) => {
    const parts = fmt.formatToParts(d);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
    return `${get("month")}/${get("day")} ${get("hour")}`;
  };
  const now = Date.now();
  for (let i = hours - 1; i >= 0; i--) {
    const h = label(new Date(now - i * 3_600_000));
    map.set(h, { hour: h, article: 0, hot: 0 });
  }
  for (const r of rows) {
    const slot = map.get(r.hour);
    if (!slot) continue;
    if (r.kind === "article") slot.article = r.c;
    else slot.hot += r.c;
  }
  return [...map.values()];
}

export interface PriceTrendSeries {
  productId: string;
  name: string;
  platform: string;
  points: Array<{ t: number; lowest: number | null; inStock: number }>;
}

/** 单个商品的价格历史（近 N 天） */
export function queryPriceTrend(productId: string, days: number): PriceTrendSeries | null {
  const db = getDb();
  const since = Date.now() - days * 86_400_000;
  const rows = db
    .prepare(
      `SELECT t, name, platform, lowest, in_stock AS inStock
       FROM priceai_history WHERE product_id = ? AND t >= ? ORDER BY t`,
    )
    .all(productId, since) as Array<{
    t: number;
    name: string;
    platform: string;
    lowest: number | null;
    inStock: number;
  }>;
  if (rows.length === 0) return null;
  return {
    productId,
    name: rows[rows.length - 1].name,
    platform: rows[rows.length - 1].platform,
    points: rows.map((r) => ({ t: r.t, lowest: r.lowest, inStock: r.inStock })),
  };
}

/** 有历史记录的商品清单（按记录数排序） */
export function queryTrackedProducts(): Array<{ productId: string; name: string; n: number }> {
  const db = getDb();
  return db
    .prepare(
      `SELECT product_id AS productId, MAX(name) AS name, COUNT(*) AS n
       FROM priceai_history GROUP BY product_id ORDER BY n DESC LIMIT 20`,
    )
    .all() as Array<{ productId: string; name: string; n: number }>;
}

/* ——— 全局搜索 ———
 * 数据规模在十万行以内，LIKE 全表扫描毫秒级即可返回；
 * 避免 FTS5 默认分词器对中文无效的坑，后续量级上来再换 trigram。 */

export interface SearchRow {
  id: string;
  title: string;
  url: string;
  source: string;
  platform: string;
  kind: string;
  category: string;
  publishedAt: string;
  firstSeen: number;
  lastSeen: number;
  heat: number | null;
  rank: number | null;
}

export interface SearchOptions {
  platform?: string;
  kind?: string;
  days?: number;
  limit?: number;
}

export function searchItems(q: string, opt: SearchOptions = {}): SearchRow[] {
  const db = getDb();
  const kws = q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  const conds: string[] = [];
  const params: unknown[] = [];
  for (const kw of kws) {
    conds.push("(LOWER(title) LIKE ? OR LOWER(source) LIKE ?)");
    const p = `%${kw}%`;
    params.push(p, p);
  }
  if (opt.platform) {
    conds.push("platform = ?");
    params.push(opt.platform);
  }
  if (opt.kind) {
    conds.push("kind = ?");
    params.push(opt.kind);
  }
  if (opt.days) {
    conds.push("last_seen >= ?");
    params.push(Date.now() - opt.days * 86_400_000);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(5000, opt.limit ?? 200));
  return db
    .prepare(
      `SELECT id, title, url, source, platform, kind, category,
              published_at AS publishedAt, first_seen AS firstSeen,
              last_seen AS lastSeen, heat, rank
       FROM news_items ${where}
       ORDER BY last_seen DESC LIMIT ${limit}`,
    )
    .all(...params) as SearchRow[];
}

/** 库内平台清单（搜索页筛选用） */
export function queryPlatforms(): Array<{ platform: string; n: number }> {
  return getDb()
    .prepare(
      "SELECT platform, COUNT(*) AS n FROM news_items GROUP BY platform ORDER BY n DESC",
    )
    .all() as Array<{ platform: string; n: number }>;
}

/* ——— 卡网 24H 涨跌 ——— */

export interface PriceChange {
  productId: string;
  name: string;
  platform: string;
  from: number;
  to: number;
  pct: number;
}

/** 窗口内各商品最低价变化（首点 vs 末点），按跌幅排序 */
export function queryPriceChanges(hours: number): PriceChange[] {
  const db = getDb();
  const since = Date.now() - hours * 3_600_000;
  const rows = db
    .prepare(
      `SELECT product_id AS productId, MAX(name) AS name, MAX(platform) AS platform,
              (SELECT lowest FROM priceai_history a
                WHERE a.product_id = p.product_id AND a.t >= ? AND a.lowest IS NOT NULL
                ORDER BY a.t ASC LIMIT 1) AS "from",
              (SELECT lowest FROM priceai_history b
                WHERE b.product_id = p.product_id AND b.lowest IS NOT NULL
                ORDER BY b.t DESC LIMIT 1) AS "to"
       FROM priceai_history p WHERE p.t >= ?
       GROUP BY product_id`,
    )
    .all(since, since) as Array<{
    productId: string;
    name: string;
    platform: string;
    from: number | null;
    to: number | null;
  }>;
  return rows
    .filter((r): r is typeof r & { from: number; to: number } =>
      r.from !== null && r.to !== null && r.from > 0,
    )
    .map((r) => ({ ...r, pct: ((r.to - r.from) / r.from) * 100 }))
    .sort((a, b) => a.pct - b.pct);
}

/* ——— 信源可用率报表 ——— */

export interface SourceReportRow {
  source: string;
  total: number;
  okCount: number;
  okRate: number;
  avgMs: number;
  avgItems: number;
  lastOkAt: number | null;
}

export function querySourceReport(days: number): SourceReportRow[] {
  const db = getDb();
  const since = Date.now() - days * 86_400_000;
  const rows = db
    .prepare(
      `SELECT source, COUNT(*) AS total, SUM(ok) AS okCount,
              AVG(ms) AS avgMs, AVG(items) AS avgItems,
              MAX(CASE WHEN ok = 1 THEN t END) AS lastOkAt
       FROM source_health WHERE t >= ?
       GROUP BY source`,
    )
    .all(since) as Array<{
    source: string;
    total: number;
    okCount: number;
    avgMs: number;
    avgItems: number;
    lastOkAt: number | null;
  }>;
  return rows
    .map((r) => ({
      ...r,
      okRate: r.total > 0 ? (r.okCount / r.total) * 100 : 0,
      avgMs: Math.round(r.avgMs ?? 0),
      avgItems: Math.round((r.avgItems ?? 0) * 10) / 10,
    }))
    .sort(
      (a, b) =>
        a.okRate - b.okRate || a.avgItems - b.avgItems || b.total - a.total,
    );
  /* 可用率相同再按产出升序：零产出的"假健康"信源排前面 */
}

/** 价格历史原始行导出 */
export function exportPriceHistory(days: number): Array<Record<string, unknown>> {
  const since = Date.now() - days * 86_400_000;
  return getDb()
    .prepare(
      `SELECT t, product_id AS productId, name, platform, lowest,
              offer_count AS offerCount, in_stock AS inStock
       FROM priceai_history WHERE t >= ? ORDER BY t DESC LIMIT 50000`,
    )
    .all(since) as Array<Record<string, unknown>>;
}

/* ——— 热点异动雷达 ——— */

export interface RecentTitleRow {
  id: string;
  title: string;
  url: string;
  source: string;
  platform: string;
  firstSeen: number;
  heat: number | null;
}

/** 近 N 小时首次入库的条目（异动检测的原料） */
export function queryRecentTitles(hours: number): RecentTitleRow[] {
  const since = Date.now() - hours * 3_600_000;
  return getDb()
    .prepare(
      `SELECT id, title, url, source, platform, first_seen AS firstSeen, heat
       FROM news_items WHERE first_seen >= ?
       ORDER BY first_seen DESC LIMIT 20000`,
    )
    .all(since) as RecentTitleRow[];
}

/* ——— 价格买点（历史分位数） ——— */

export interface BuyPoint {
  productId: string;
  name: string;
  platform: string;
  current: number;
  min: number;
  max: number;
  /** 当前价在历史区间中的位置 0-100（0 = 历史最低） */
  percentile: number;
  samples: number;
  spanDays: number;
}

/**
 * 各商品当前价的历史分位数：低分位 = 好买点。
 * 只看有 ≥8 个样本且跨度 ≥2 天的商品，样本太少算不出有意义的分位。
 */
export function queryBuyPoints(): BuyPoint[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT product_id AS productId, name, platform, lowest, t
       FROM priceai_history WHERE lowest IS NOT NULL AND lowest > 0
       ORDER BY product_id, t`,
    )
    .all() as Array<{
    productId: string;
    name: string;
    platform: string;
    lowest: number;
    t: number;
  }>;

  const byProduct = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = byProduct.get(r.productId);
    if (arr) arr.push(r);
    else byProduct.set(r.productId, [r]);
  }

  const out: BuyPoint[] = [];
  for (const arr of byProduct.values()) {
    if (arr.length < 8) continue;
    const spanDays = (arr[arr.length - 1].t - arr[0].t) / 86_400_000;
    if (spanDays < 2) continue;
    const last = arr[arr.length - 1];
    const prices = arr.map((r) => r.lowest);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const below = prices.filter((p) => p < last.lowest).length;
    out.push({
      productId: last.productId,
      name: last.name,
      platform: last.platform,
      current: last.lowest,
      min,
      max,
      percentile: Math.round((below / prices.length) * 100),
      samples: arr.length,
      spanDays: Math.round(spanDays * 10) / 10,
    });
  }
  return out.sort((a, b) => a.percentile - b.percentile);
}

/** 落库总量概览（用于首页/调试） */
export function queryDbStats(): { items: number; prices: number; health: number } {
  const db = getDb();
  const one = (sql: string) => (db.prepare(sql).get() as { c: number }).c;
  return {
    items: one("SELECT COUNT(*) AS c FROM news_items"),
    prices: one("SELECT COUNT(*) AS c FROM priceai_history"),
    health: one("SELECT COUNT(*) AS c FROM source_health"),
  };
}
