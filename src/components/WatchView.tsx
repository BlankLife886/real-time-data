"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { WatchHit, WatchPayload, WatchRule, WatchType } from "@/lib/watch";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

const TYPE_LABEL: Record<WatchType, string> = {
  news: "新闻关键词",
  xianyu: "闲鱼低价",
  arb: "套利价差",
};

const TYPE_TONE: Record<WatchType, string> = {
  news: "cyan",
  xianyu: "amber",
  arb: "green",
};

function ruleText(r: WatchRule): string {
  if (r.type === "news") return `标题含「${r.keyword}」`;
  if (r.type === "xianyu")
    return `标题含「${r.keyword}」${r.maxPrice ? `，价格 ≤ ¥${r.maxPrice}` : ""}`;
  return `跨源价差 ≥ ${Math.round((r.minSpreadPct ?? 0) * 100)}%${
    r.keyword ? `，品牌含「${r.keyword}」` : ""
  }`;
}

export function WatchView() {
  const [data, setData] = useState<WatchPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  /* 新规则表单 */
  const [type, setType] = useState<WatchType>("news");
  const [keyword, setKeyword] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [minPct, setMinPct] = useState("30");

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/watch", { cache: "no-store" });
      setData((await r.json()) as WatchPayload);
    } catch {
      /* 保留旧数据 */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/watch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await r.json()) as { ok: boolean; error?: string; hits?: number };
      if (!j.ok && j.error) setMsg(j.error);
      else if (body.action === "scan")
        setMsg(`扫描完成，本轮命中 ${j.hits ?? 0} 条`);
      await refresh();
      return j.ok;
    } catch {
      setMsg("请求失败");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const ok = await post({
      action: "add",
      type,
      keyword,
      maxPrice: maxPrice ? Number(maxPrice) : null,
      minSpreadPct: minPct ? Number(minPct) / 100 : null,
    });
    if (ok) {
      setKeyword("");
      setMaxPrice("");
    }
  };

  const rules = data?.rules ?? [];
  const hits = data?.hits ?? [];
  const channels = data?.channels ?? [];
  const enabled = rules.filter((r) => r.enabled).length;

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          订阅雷达 · 自定义监控规则，后台每 3 分钟扫描，命中即推送
          {data?.lastScanAt &&
            ` · 上次扫描 ${formatShanghaiDateTime(data.lastScanAt)}`}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            { label: "规则", value: rules.length, hint: `${enabled} 条启用`, tone: "cyan" },
            {
              label: "累计命中",
              value: rules.reduce((s, r) => s + r.hitCount, 0),
              hint: `最近保留 ${hits.length} 条`,
              tone: "amber",
            },
            {
              label: "推送通道",
              value: channels.length,
              hint: channels.length > 0 ? channels.join(" / ") : "未配置",
              tone: channels.length > 0 ? "green" : "pink",
            },
            {
              label: "扫描间隔",
              value: "3 分钟",
              hint: data?.scanning ? "扫描中…" : "后台自动",
              tone: "violet",
            },
          ]}
        />

        {channels.length === 0 && (
          <Panel title="推送未配置" subtitle="PUSH CHANNEL" className="col-12">
            <p className="empty">
              还没有配置推送通道——规则命中后只会记录在本页，不会推到手机。到
              <Link href="/settings" className="panel-link">
                {" "}
                设置页{" "}
              </Link>
              配置 Bark / Server酱 / Telegram Bot 任意一个即可离线收到提醒。
            </p>
          </Panel>
        )}

        <Panel title="新建规则" subtitle="NEW RULE" className="col-12">
          <div className="watch-form">
            <div className="xy-sorts">
              {(Object.keys(TYPE_LABEL) as WatchType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`deal-sort ${type === t ? "on" : ""}`}
                  onClick={() => setType(t)}
                >
                  {TYPE_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="watch-fields">
              <input
                className="xy-input"
                placeholder={
                  type === "arb"
                    ? "品牌（可选，如 ChatGPT / Claude）"
                    : "关键词（必填，如 iPhone / GPT-5）"
                }
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                spellCheck={false}
              />
              {type === "xianyu" && (
                <input
                  className="xy-input xy-num"
                  placeholder="¥ 价格上限（可选）"
                  inputMode="numeric"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value.replace(/[^\d.]/g, ""))}
                />
              )}
              {type === "arb" && (
                <span className="watch-pct">
                  <input
                    className="xy-input xy-num"
                    inputMode="numeric"
                    value={minPct}
                    onChange={(e) => setMinPct(e.target.value.replace(/[^\d]/g, ""))}
                  />
                  <em>% 价差阈值</em>
                </span>
              )}
              <button type="button" className="chip on" onClick={add} disabled={busy}>
                添加规则
              </button>
              <button
                type="button"
                className="chip"
                onClick={() => void post({ action: "scan" })}
                disabled={busy}
                title="不等下一轮，立即扫描全部规则"
              >
                立即扫描
              </button>
            </div>
            {msg && <p className="watch-msg dim">{msg}</p>}
          </div>
        </Panel>

        <Panel
          title="监控规则"
          subtitle="RULES"
          className="col-6"
          right={<span className="panel-count tabular">{rules.length}</span>}
        >
          {rules.length === 0 ? (
            <p className="empty">
              还没有规则。例：闲鱼「iPhone ≤ ¥3000」上新提醒、套利「跨源价差 ≥
              30%」、新闻标题含「OpenAI」。
            </p>
          ) : (
            <ul className="watch-rules">
              {rules.map((r) => (
                <li key={r.id} className={r.enabled ? "" : "off"}>
                  <div className="watch-rule-main">
                    <span className={`arb-chip tone-${TYPE_TONE[r.type]}`}>
                      {TYPE_LABEL[r.type]}
                    </span>
                    <span className="watch-rule-text">{ruleText(r)}</span>
                  </div>
                  <div className="watch-rule-meta">
                    <span className="dim tabular">
                      命中 {r.hitCount}
                      {r.lastHitAt &&
                        ` · 最近 ${formatShanghaiDateTime(r.lastHitAt)}`}
                    </span>
                    <button
                      type="button"
                      className="chip"
                      onClick={() => void post({ action: "toggle", id: r.id })}
                    >
                      {r.enabled ? "停用" : "启用"}
                    </button>
                    <button
                      type="button"
                      className="chip"
                      onClick={() => void post({ action: "delete", id: r.id })}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="命中记录"
          subtitle="HITS"
          className="col-6"
          right={<span className="panel-count tabular">{hits.length}</span>}
        >
          {hits.length === 0 ? (
            <p className="empty">
              暂无命中。规则新建后第一轮扫描只记基线（已存在的数据不算"新出现"），
              之后新出现的条目才会触发提醒。
            </p>
          ) : (
            <ul className="watch-hits">
              {hits.map((h: WatchHit, i) => (
                <li key={`${h.at}-${i}`}>
                  <a
                    href={h.url && h.url !== "#" ? h.url : undefined}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="watch-hit-title"
                  >
                    {h.title}
                  </a>
                  <span className="watch-hit-detail dim">{h.detail}</span>
                  <span className="watch-hit-meta dim tabular">
                    {formatShanghaiDateTime(h.at)} · {h.ruleLabel}
                    {h.pushed && ` · ${h.pushed}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        扫描只读站内已聚合的缓存数据，不额外回源；规则、命中与去重记录存服务端
        .data/ 目录，跨重启不重复提醒。推送通道在设置页配置。
      </p>
    </>
  );
}
