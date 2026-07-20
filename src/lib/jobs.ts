import Parser from "rss-parser";
import { globalSingleton, politeFetch, stripHtml, withTimeout } from "./shared";

/**
 * 全网招聘聚合：多家公开职位源，无需鉴权。
 * - RemoteOK      https://remoteok.com/api            （JSON，首元素是版权元数据）
 * - Remotive      https://remotive.com/api/remote-jobs（JSON，含分类/薪资）
 * - WeWorkRemotely 官方 RSS                            （标题形如「公司: 职位」）
 * - Jobicy        https://jobicy.com/api/v2/remote-jobs（JSON，上限 100）
 * - Himalayas     https://himalayas.app/jobs/api       （JSON，20/页可翻页，总量 10 万+）
 * - Arbeitnow     https://www.arbeitnow.com/api/job-board-api（JSON，100/页，欧洲为主）
 * - WorkingNomads https://www.workingnomads.com/api/exposed_jobs/（JSON）
 * - 电鸭社区       https://svc.eleduck.com/api/v1/posts?category=5（中文远程/兼职）
 * 全部归一为统一 Job 结构，60 分钟 SWR 缓存；职位量大、变化慢，缓存久些即可。
 */

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export type JobSource =
  | "RemoteOK"
  | "Remotive"
  | "WeWorkRemotely"
  | "Jobicy"
  | "Himalayas"
  | "Arbeitnow"
  | "WorkingNomads"
  | "电鸭";

export interface Job {
  id: string;
  source: JobSource;
  company: string;
  title: string;
  location: string;
  /** 薪资文本（各源格式不一，原样透传） */
  salary: string;
  tags: string[];
  category: string;
  url: string;
  logo: string;
  publishedAt: string;
}

export interface JobsPayload {
  updatedAt: string;
  total: number;
  jobs: Job[];
  sources: Array<{ name: JobSource; count: number; ok: boolean }>;
}

type Slot = { value: JobsPayload | null; expiresAt: number; staleAt: number; inflight: Promise<JobsPayload> | null };

const FRESH_MS = 60 * 60_000;
const STALE_MS = 3 * 60 * 60_000;

function store(): Slot {
  return globalSingleton<Slot>("__shishi_jobs", () => ({
    value: null,
    expiresAt: 0,
    staleAt: 0,
    inflight: null,
  }));
}

const parser = new Parser({ timeout: 12_000 });

function toText(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/* ——— RemoteOK ——— */
interface RemoteOkRaw {
  id?: string | number;
  slug?: string;
  company?: string;
  position?: string;
  location?: string;
  tags?: string[];
  salary_min?: number;
  salary_max?: number;
  url?: string;
  logo?: string;
  company_logo?: string;
  date?: string;
}

function salaryRange(min?: number, max?: number): string {
  const fmt = (n: number) => `$${Math.round(n / 1000)}k`;
  if (min && max && min > 0) return `${fmt(min)}–${fmt(max)}`;
  if (min && min > 0) return `${fmt(min)}+`;
  return "";
}

async function fetchRemoteOk(): Promise<Job[]> {
  const res = await politeFetch("https://remoteok.com/api", {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`RemoteOK HTTP ${res.status}`);
  const arr = (await res.json()) as RemoteOkRaw[];
  return arr
    .filter((r) => r.position && r.company)
    .map((r) => ({
      id: `rok_${r.id ?? r.slug ?? r.url}`,
      source: "RemoteOK" as const,
      company: toText(r.company),
      title: toText(r.position),
      location: toText(r.location) || "Remote",
      salary: salaryRange(r.salary_min, r.salary_max),
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 6) : [],
      category: Array.isArray(r.tags) && r.tags[0] ? r.tags[0] : "",
      url: toText(r.url),
      logo: toText(r.logo || r.company_logo),
      publishedAt: toText(r.date),
    }));
}

/* ——— Remotive ——— */
interface RemotiveRaw {
  id?: number;
  company_name?: string;
  title?: string;
  candidate_required_location?: string;
  job_type?: string;
  salary?: string;
  url?: string;
  category?: string;
  tags?: string[];
  company_logo?: string;
  publication_date?: string;
}

async function fetchRemotive(): Promise<Job[]> {
  const res = await politeFetch("https://remotive.com/api/remote-jobs?limit=200", {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Remotive HTTP ${res.status}`);
  const json = (await res.json()) as { jobs?: RemotiveRaw[] };
  return (json.jobs ?? [])
    .filter((r) => r.title && r.company_name)
    .map((r) => ({
      id: `rmt_${r.id ?? r.url}`,
      source: "Remotive" as const,
      company: toText(r.company_name),
      title: toText(r.title),
      location: toText(r.candidate_required_location) || "Remote",
      salary: toText(r.salary),
      tags: [
        ...(r.job_type ? [r.job_type.replace(/_/g, " ")] : []),
        ...(Array.isArray(r.tags) ? r.tags.slice(0, 5) : []),
      ],
      category: toText(r.category),
      url: toText(r.url),
      logo: toText(r.company_logo),
      publishedAt: toText(r.publication_date),
    }));
}

/* ——— We Work Remotely（RSS）——— */
async function fetchWwr(): Promise<Job[]> {
  const res = await politeFetch("https://weworkremotely.com/remote-jobs.rss", {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/rss+xml, application/xml" },
  });
  if (!res.ok) throw new Error(`WWR HTTP ${res.status}`);
  const feed = await parser.parseString(await res.text());
  return (feed.items ?? [])
    .map((it) => {
      const raw = stripHtml(it.title ?? "");
      /* 标题格式「Company: Position」 */
      const idx = raw.indexOf(":");
      const company = idx > 0 ? raw.slice(0, idx).trim() : "";
      const title = idx > 0 ? raw.slice(idx + 1).trim() : raw;
      const region = (it as { region?: string }).region;
      return {
        id: `wwr_${it.guid ?? it.link}`,
        source: "WeWorkRemotely" as const,
        company,
        title,
        location: toText(region) || "Remote",
        salary: "",
        tags: Array.isArray(it.categories)
          ? (it.categories as string[]).map((c) => stripHtml(c)).slice(0, 4)
          : [],
        category: Array.isArray(it.categories) && it.categories[0] ? stripHtml(it.categories[0] as string) : "",
        url: toText(it.link),
        logo: "",
        publishedAt: it.isoDate ?? toText(it.pubDate),
      };
    })
    .filter((j) => j.title);
}

/* ——— Jobicy ——— */
interface JobicyRaw {
  id?: number;
  url?: string;
  jobTitle?: string;
  companyName?: string;
  companyLogo?: string;
  jobGeo?: string;
  jobType?: string | string[];
  jobIndustry?: string | string[];
  annualSalaryMin?: number;
  annualSalaryMax?: number;
  pubDate?: string;
}

function asList(v: string | string[] | undefined): string[] {
  if (Array.isArray(v)) return v;
  return v ? [v] : [];
}

async function fetchJobicy(): Promise<Job[]> {
  const res = await politeFetch("https://jobicy.com/api/v2/remote-jobs?count=100", {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Jobicy HTTP ${res.status}`);
  const json = (await res.json()) as { jobs?: JobicyRaw[] };
  return (json.jobs ?? [])
    .filter((r) => r.jobTitle && r.companyName)
    .map((r) => ({
      id: `jby_${r.id ?? r.url}`,
      source: "Jobicy" as const,
      company: toText(r.companyName),
      title: toText(r.jobTitle),
      location: toText(r.jobGeo) || "Remote",
      salary: salaryRange(r.annualSalaryMin, r.annualSalaryMax),
      tags: [...asList(r.jobType), ...asList(r.jobIndustry)].slice(0, 5),
      category: asList(r.jobIndustry)[0] ?? "",
      url: toText(r.url),
      logo: toText(r.companyLogo),
      publishedAt: r.pubDate ? new Date(`${r.pubDate}Z`).toISOString() : "",
    }));
}

/* ——— Himalayas（20/页翻页）——— */
interface HimalayasRaw {
  guid?: string;
  title?: string;
  companyName?: string;
  companyLogo?: string;
  locationRestrictions?: string[];
  minSalary?: number;
  maxSalary?: number;
  seniority?: string[];
  categories?: string[];
  applicationLink?: string;
  pubDate?: number;
}

async function fetchHimalayas(pages: number): Promise<Job[]> {
  const out: Job[] = [];
  for (let p = 0; p < pages; p++) {
    const res = await politeFetch(
      `https://himalayas.app/jobs/api?limit=20&offset=${p * 20}`,
      { timeoutMs: 12_000, headers: { "User-Agent": BROWSER_UA, Accept: "application/json" } },
    );
    if (!res.ok) break;
    const json = (await res.json()) as { jobs?: HimalayasRaw[] };
    const batch = json.jobs ?? [];
    for (const r of batch) {
      if (!r.title) continue;
      out.push({
        id: `him_${r.guid ?? r.applicationLink}`,
        source: "Himalayas",
        company: toText(r.companyName),
        title: toText(r.title),
        location: r.locationRestrictions?.length ? r.locationRestrictions.join(" / ") : "Remote",
        salary: salaryRange(r.minSalary, r.maxSalary),
        tags: [...(r.seniority ?? []), ...(r.categories ?? [])].slice(0, 4),
        category: r.categories?.[0] ?? "",
        url: toText(r.applicationLink),
        logo: toText(r.companyLogo),
        publishedAt: r.pubDate ? new Date(r.pubDate * 1000).toISOString() : "",
      });
    }
    if (batch.length < 20) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return out;
}

/* ——— Arbeitnow ——— */
interface ArbeitnowRaw {
  slug?: string;
  company_name?: string;
  title?: string;
  remote?: boolean;
  url?: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

async function fetchArbeitnow(): Promise<Job[]> {
  const res = await politeFetch("https://www.arbeitnow.com/api/job-board-api", {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Arbeitnow HTTP ${res.status}`);
  const json = (await res.json()) as { data?: ArbeitnowRaw[] };
  return (json.data ?? [])
    .filter((r) => r.title && r.company_name)
    .map((r) => ({
      id: `abn_${r.slug ?? r.url}`,
      source: "Arbeitnow" as const,
      company: toText(r.company_name),
      title: toText(r.title),
      location: `${toText(r.location)}${r.remote ? " · Remote" : ""}` || "—",
      salary: "",
      tags: [...(r.job_types ?? []), ...(r.tags ?? [])].slice(0, 4),
      category: r.tags?.[0] ?? "",
      url: toText(r.url),
      logo: "",
      publishedAt: r.created_at ? new Date(r.created_at * 1000).toISOString() : "",
    }));
}

/* ——— Working Nomads ——— */
interface WnRaw {
  url?: string;
  title?: string;
  company_name?: string;
  category_name?: string;
  tags?: string;
  location?: string;
  pub_date?: string;
}

async function fetchWorkingNomads(): Promise<Job[]> {
  const res = await politeFetch("https://www.workingnomads.com/api/exposed_jobs/", {
    timeoutMs: 12_000,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`WorkingNomads HTTP ${res.status}`);
  const arr = (await res.json()) as WnRaw[];
  return arr
    .filter((r) => r.title && r.company_name)
    .map((r) => ({
      id: `wn_${r.url}`,
      source: "WorkingNomads" as const,
      company: toText(r.company_name),
      title: toText(r.title),
      location: toText(r.location) || "Remote",
      salary: "",
      tags: toText(r.tags).split(",").map((t) => t.trim()).filter(Boolean).slice(0, 4),
      category: toText(r.category_name),
      url: toText(r.url),
      logo: "",
      publishedAt: r.pub_date ? new Date(r.pub_date).toISOString() : "",
    }));
}

/* ——— 电鸭社区（中文远程/兼职招聘）——— */
interface EleduckRaw {
  id?: string;
  title?: string;
  summary?: string;
  published_at?: string;
  comments_count?: number;
}

async function fetchEleduck(pages: number): Promise<Job[]> {
  const out: Job[] = [];
  for (let p = 1; p <= pages; p++) {
    const res = await politeFetch(
      `https://svc.eleduck.com/api/v1/posts?category=5&sort=-published_at&page=${p}`,
      { timeoutMs: 12_000, headers: { "User-Agent": BROWSER_UA, Accept: "application/json" } },
    );
    if (!res.ok) break;
    const json = (await res.json()) as { posts?: EleduckRaw[] };
    const batch = json.posts ?? [];
    for (const r of batch) {
      if (!r.title || !r.id) continue;
      /* 标题里常见「公司/项目｜职位」结构，尽力拆出公司名 */
      const title = stripHtml(r.title);
      const sep = /[｜|]/.exec(title);
      out.push({
        id: `ele_${r.id}`,
        source: "电鸭",
        company: sep ? title.slice(0, sep.index).trim().slice(0, 24) : "",
        title,
        location: "远程/中文",
        salary: "",
        tags: ["远程", "中文社区"],
        category: "远程工作",
        url: `https://eleduck.com/posts/${r.id}`,
        logo: "",
        publishedAt: r.published_at ? new Date(r.published_at).toISOString() : "",
      });
    }
    if (batch.length < 20) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return out;
}

async function aggregate(): Promise<JobsPayload> {
  const settled = await Promise.allSettled([
    withTimeout(fetchRemoteOk(), 13_000),
    withTimeout(fetchRemotive(), 13_000),
    withTimeout(fetchWwr(), 13_000),
    withTimeout(fetchJobicy(), 13_000),
    withTimeout(fetchHimalayas(8), 25_000),
    withTimeout(fetchArbeitnow(), 13_000),
    withTimeout(fetchWorkingNomads(), 13_000),
    withTimeout(fetchEleduck(5), 22_000),
  ]);
  const names: JobSource[] = [
    "RemoteOK",
    "Remotive",
    "WeWorkRemotely",
    "Jobicy",
    "Himalayas",
    "Arbeitnow",
    "WorkingNomads",
    "电鸭",
  ];
  const jobs: Job[] = [];
  const sources: JobsPayload["sources"] = [];
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      jobs.push(...s.value);
      sources.push({ name: names[i], count: s.value.length, ok: true });
    } else {
      sources.push({ name: names[i], count: 0, ok: false });
    }
  });
  /* 按发布时间新→旧 */
  jobs.sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""));
  return {
    updatedAt: new Date().toISOString(),
    total: jobs.length,
    jobs,
    sources,
  };
}

/** 全网招聘聚合（60 分钟 SWR：过期先返回旧数据、后台刷新） */
export function getJobs(): Promise<JobsPayload> {
  const slot = store();
  const now = Date.now();
  if (slot.value && slot.expiresAt > now) return Promise.resolve(slot.value);
  if (!slot.inflight) {
    slot.inflight = withTimeout(aggregate(), 35_000)
      .then((v) => {
        slot.value = v;
        slot.expiresAt = now + FRESH_MS;
        slot.staleAt = now + STALE_MS;
        return v;
      })
      .finally(() => {
        slot.inflight = null;
      });
    slot.inflight.catch(() => {});
  }
  /* 有旧数据且未过 stale 上限：立即返回旧的，后台刷新 */
  if (slot.value && slot.staleAt > now) return Promise.resolve(slot.value);
  return slot.inflight;
}
