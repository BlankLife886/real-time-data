import assert from "node:assert/strict";
import {
  hourBoundsShanghai,
  hourKeyShanghai,
  parsePublishedAtStrict,
  rollingHourKeys,
} from "../src/lib/time";

const now = new Date("2026-07-16T04:30:00.000Z"); // 上海 12:30
assert.equal(hourKeyShanghai(now), "2026-07-16T12");

const keys = rollingHourKeys(now, 3);
assert.deepEqual(keys, ["2026-07-16T12", "2026-07-16T11", "2026-07-16T10"]);

const bounds = hourBoundsShanghai("2026-07-16T12");
assert.equal(bounds.start.toISOString(), "2026-07-16T04:00:00.000Z");
assert.equal(bounds.end.toISOString(), "2026-07-16T04:59:59.999Z");

const ok = parsePublishedAtStrict("2026-07-16T04:10:00.000Z", now);
assert.equal(ok.ok, true);
if (ok.ok) assert.equal(ok.hourKey, "2026-07-16T12");

const missing = parsePublishedAtStrict(undefined, now);
assert.equal(missing.ok, false);
if (!missing.ok) assert.equal(missing.reason, "missing");

const future = parsePublishedAtStrict("2026-07-16T06:00:00.000Z", now);
assert.equal(future.ok, false);
if (!future.ok) assert.equal(future.reason, "future");

const stale = parsePublishedAtStrict("2026-07-14T04:00:00.000Z", now);
assert.equal(stale.ok, false);
if (!stale.ok) assert.equal(stale.reason, "stale");

// 恰好落在窗口外一小时（keys 只到 10 点往前… 24h 时到前一日 13 点）
const edgeStale = parsePublishedAtStrict("2026-07-15T04:30:00.000Z", now); // 上海 7/15 12:30
assert.equal(edgeStale.ok, false);
if (!edgeStale.ok) assert.equal(edgeStale.reason, "stale");

const invented = parsePublishedAtStrict("", now);
assert.equal(invented.ok, false);

console.log("time strict checks passed");
