export type NewsCategory =
  | "政治"
  | "经济"
  | "科技"
  | "社会"
  | "军事"
  | "环境"
  | "国际"
  | "娱乐"
  | "生活"
  | "体育"
  | "其他";

/** 平台分类：按数据来源平台，不是内容题材 */
export type Platform =
  | "抖音"
  | "小红书"
  | "今日头条"
  | "百度"
  | "哔哩哔哩"
  | "微博"
  | "知乎"
  | "掘金"
  | "IT之家"
  | "V2EX"
  | "36氪"
  | "少数派"
  | "爱范儿"
  | "Product Hunt"
  | "arXiv"
  | "Google趋势"
  | "维基百科"
  | "OpenAI"
  | "Anthropic"
  | "Cursor"
  | "Reddit"
  | "华尔街见闻"
  | "谷歌新闻"
  | "中央社"
  | "BBC"
  | "纽约时报"
  | "卫报"
  | "CNBC"
  | "NPR"
  | "德国之声"
  | "法广"
  | "自由亚洲"
  | "半岛电视台"
  | "Hacker News"
  | "Dev.to"
  | "L站"
  | "TechCrunch"
  | "The Verge"
  | "Ars Technica"
  | "其他";

export type DataChannel = "rss" | "crawl";

/**
 * 条目类型：
 * - article：有真实发布时间戳的新闻，进入实时小时时间线，严格时间校验。
 * - hot：热搜/热榜条目，无逐条发布时间，只有排名与热度，作为榜单快照展示。
 */
export type ItemKind = "article" | "hot";

export interface FeedSource {
  id: string;
  name: string;
  url: string;
  defaultCategory: NewsCategory;
  language: "zh" | "en";
  /**
   * 覆盖默认实时窗口（小时）。用于低频官方/CEO 信源：
   * 它们几天才发一条，按 24h 窗口会永远为空。
   */
  lookbackHours?: number;
}

export type TimeQualityKind = "verified" | "snapshot";

export interface NewsItem {
  id: string;
  title: string;
  link: string;
  summary: string;
  source: string;
  sourceId: string;
  /** article：新闻；hot：热榜快照 */
  kind: ItemKind;
  /** 内容题材（次要） */
  category: NewsCategory;
  /** 平台分类（主维度） */
  platform: Platform;
  /** 热榜排名（仅 kind=hot） */
  rank?: number;
  /** 热度文本，如 "1234.5万"（仅 kind=hot） */
  heat?: string;
  /**
   * UTC ISO。
   * - article：真实发布时间，经严格校验且落在实时窗口。
   * - hot：榜单快照时间（榜单刷新时刻），非逐条发布时间。
   */
  publishedAt: string;
  /** 上海时区小时键 YYYY-MM-DDTHH */
  hourKey: string;
  /** verified：逐条真实时间；snapshot：榜单快照时间 */
  timeQuality: TimeQualityKind;
  /** 信源原始发布时间字符串（审计用） */
  rawPublishedAt: string;
  ageMinutes: number;
  language: "zh" | "en";
  fetchedAt: string;
  channel: DataChannel;
}

export interface CategoryStat {
  category: NewsCategory;
  count: number;
  ratio: number;
}

export interface PlatformStat {
  platform: Platform;
  count: number;
  ratio: number;
}

export interface SourceStat {
  source: string;
  count: number;
  ratio: number;
}

export interface HourBucket {
  /** 上海时区小时键 */
  key: string;
  label: string;
  startAt: string;
  endAt: string;
  count: number;
  isCurrent: boolean;
}

export interface KeywordStat {
  keyword: string;
  count: number;
}

export interface RejectStat {
  reason: string;
  count: number;
}

export interface FeedFetchMeta {
  source: string;
  sourceId: string;
  platform: Platform;
  channel: DataChannel;
  ok: boolean;
  latencyMs: number;
  accepted: number;
  rejected: number;
  error?: string;
  note?: string;
}

export interface NewsPayload {
  timezone: "Asia/Shanghai";
  updatedAt: string;
  currentHourKey: string;
  lookbackHours: number;
  items: NewsItem[];
  hours: HourBucket[];
  stats: {
    total: number;
    articleCount: number;
    hotCount: number;
    currentHourCount: number;
    lastHourCount: number;
    sourceCount: number;
    categoryCount: number;
    platformCount: number;
    crawlCount: number;
    rssCount: number;
    verifiedRate: number;
    medianAgeMinutes: number;
    platforms: PlatformStat[];
    categories: CategoryStat[];
    sources: SourceStat[];
    keywords: KeywordStat[];
    rejected: RejectStat[];
  };
  feeds: FeedFetchMeta[];
  errors: { source: string; message: string }[];
}
