"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Job, JobsPayload, JobSource } from "@/lib/jobs";
import { formatShanghaiDateTime } from "@/lib/time";
import { KpiStrip, Panel } from "./ui";

const SOURCE_COLOR: Record<JobSource, string> = {
  RemoteOK: "#ff6a55",
  Remotive: "#3ee6d8",
  WeWorkRemotely: "#b18cff",
  Jobicy: "#ffb454",
  Himalayas: "#56a8ff",
  Arbeitnow: "#3ddba4",
  WorkingNomads: "#ff8fc7",
  电鸭: "#ffd166",
};

function timeAgo(iso: string): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const h = Math.floor((Date.now() - t) / 3_600_000);
  if (h < 1) return "刚刚";
  if (h < 24) return `${h}h前`;
  return `${Math.floor(h / 24)}天前`;
}

export function JobsView({ initial }: { initial: JobsPayload | null }) {
  const [data, setData] = useState(initial);
  const [q, setQ] = useState("");
  const [src, setSrc] = useState<JobSource | "全部">("全部");
  const [shown, setShown] = useState(60);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/jobs", { cache: "no-store" });
      setData((await r.json()) as JobsPayload);
    } catch {
      /* 保留旧数据 */
    }
  }, []);

  useEffect(() => {
    if (!data) void refresh();
    const id = window.setInterval(() => void refresh(), 10 * 60_000);
    return () => window.clearInterval(id);
  }, [data, refresh]);

  const jobs = data?.jobs ?? [];

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return jobs.filter((j) => {
      if (src !== "全部" && j.source !== src) return false;
      if (!kw) return true;
      return (
        j.title.toLowerCase().includes(kw) ||
        j.company.toLowerCase().includes(kw) ||
        j.tags.some((t) => t.toLowerCase().includes(kw)) ||
        j.location.toLowerCase().includes(kw)
      );
    });
  }, [jobs, q, src]);

  useEffect(() => setShown(60), [q, src]);

  const companies = useMemo(
    () => new Set(jobs.map((j) => j.company)).size,
    [jobs],
  );
  const withSalary = useMemo(() => jobs.filter((j) => j.salary).length, [jobs]);

  return (
    <>
      <div className="page-head">
        <p className="page-desc">
          全网招聘 · RemoteOK / Remotive / WWR / Jobicy / Himalayas / Arbeitnow / WorkingNomads / 电鸭 八家聚合
          {data && ` · 更新于 ${formatShanghaiDateTime(data.updatedAt)}`}
        </p>
      </div>

      <div className="screen-grid">
        <KpiStrip
          items={[
            { label: "职位总数", value: jobs.length, hint: `${filtered.length} 条匹配`, tone: "cyan" },
            { label: "招聘公司", value: companies, hint: "去重后", tone: "amber" },
            { label: "含薪资", value: withSalary, hint: jobs.length ? `${Math.round((withSalary / jobs.length) * 100)}%` : "—", tone: "green" },
            { label: "数据源", value: data?.sources.filter((s) => s.ok).length ?? 0, hint: `${data?.sources.length ?? 0} 家接入`, tone: "violet" },
          ]}
        />

        <Panel
          title="职位列表"
          subtitle="JOBS · 远程 / 全球"
          className="col-12 xy-fill"
          right={<span className="panel-count tabular">{filtered.length}</span>}
        >
          {data?.sources && (
            <div className="arb-srcbar">
              {data.sources.map((s) => (
                <span key={s.name} className="arb-srcstat">
                  <i style={{ background: SOURCE_COLOR[s.name] }} />
                  {s.name}
                  <b className="tabular"> {s.count}</b>
                  {!s.ok && <em className="dim"> 失败</em>}
                </span>
              ))}
            </div>
          )}

          <div className="xy-bar">
            <input
              className="xy-input"
              placeholder="搜索职位 / 公司 / 技术栈 / 地区…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              spellCheck={false}
            />
            <div className="xy-sorts">
              {(["全部", ...(data?.sources.filter((s) => s.count > 0).map((s) => s.name) ?? [])] as const).map(
                (s) => (
                  <button
                    key={s}
                    type="button"
                    className={`deal-sort ${src === s ? "on" : ""}`}
                    onClick={() => setSrc(s)}
                  >
                    {s}
                  </button>
                ),
              )}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="empty">{data ? "没有匹配的职位，换个关键词试试。" : "正在加载职位…"}</p>
          ) : (
            <>
              <div className="job-list">
                {filtered.slice(0, shown).map((j: Job) => (
                  <a
                    key={j.id}
                    className="job-card"
                    href={j.url || "#"}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <div className="job-main">
                      <span className="job-title">{j.title}</span>
                      <span className="job-company">
                        <i className="job-src" style={{ background: SOURCE_COLOR[j.source] }} />
                        {j.company || "—"}
                      </span>
                    </div>
                    <div className="job-meta">
                      {j.salary && <span className="job-salary">{j.salary}</span>}
                      <span className="job-loc dim">{j.location}</span>
                      {j.tags.slice(0, 3).map((t) => (
                        <span key={t} className="job-tag">{t}</span>
                      ))}
                      <span className="job-time dim tabular">{timeAgo(j.publishedAt)}</span>
                    </div>
                  </a>
                ))}
              </div>
              {shown < filtered.length && (
                <div className="xy-more">
                  <button type="button" className="chip" onClick={() => setShown((n) => n + 60)}>
                    展开更多（剩 {filtered.length - shown}）
                  </button>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>

      <p className="page-foot dim">
        职位来自 RemoteOK / Remotive / We Work Remotely / Jobicy / Himalayas / Arbeitnow /
        Working Nomads 公开接口（远程与海外岗位）及电鸭社区（中文远程/兼职）；
        点击卡片跳转原站投递。数据 60 分钟刷新一次。
      </p>
    </>
  );
}
