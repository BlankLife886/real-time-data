import type { Platform } from "./types";

/** sourceId → 平台 */
const BY_ID: Record<string, Platform> = {
  "crawl-douyin-hot": "抖音",
  "crawl-xhs-hot": "小红书",
  "crawl-toutiao-hot": "今日头条",
  "crawl-baidu-hot": "百度",
  "crawl-bilibili-hot": "哔哩哔哩",
  "crawl-weibo-hot": "微博",
  "crawl-zhihu-hot": "知乎",
  "crawl-juejin-hot": "掘金",
  "crawl-ithome-hot": "IT之家",
  "crawl-v2ex-hot": "V2EX",
  "crawl-google-trends": "Google趋势",
  "crawl-wiki-top": "维基百科",
  "36kr-feed": "36氪",
  "sspai-feed": "少数派",
  "ifanr-feed": "爱范儿",
  "producthunt-feed": "Product Hunt",
  "hn-show": "Hacker News",
  "arxiv-ai": "arXiv",
  "cursor-forum": "Cursor",
  "cursor-changelog": "Cursor",
  "openai-news": "OpenAI",
  "openai-forum": "OpenAI",
  "sam-altman-blog": "OpenAI",
  "claude-code-releases": "Anthropic",
  "reddit-ai": "Reddit",
  "gnews-ai-openai": "谷歌新闻",
  "gnews-ai-anthropic": "谷歌新闻",
  "gnews-ai-cursor": "谷歌新闻",
  "crawl-wscn-lives": "华尔街见闻",
  "crawl-wscn-articles": "华尔街见闻",
  "crawl-hn": "Hacker News",
  "crawl-devto": "Dev.to",
  "crawl-linuxdo-latest": "L站",
  "crawl-linuxdo-top": "L站",
  "crawl-aljazeera": "半岛电视台",
  "crawl-bbc-zh-html": "BBC",
  "bbc-zh": "BBC",
  "bbc-world": "BBC",
  "bbc-business": "BBC",
  "bbc-tech": "BBC",
  "dw-zh": "德国之声",
  "rfi-zh": "法广",
  "rfa-zh": "自由亚洲",
  "cna-world": "中央社",
  "nyt-world": "纽约时报",
  "nyt-asia": "纽约时报",
  "guardian-world": "卫报",
  "guardian-tech": "卫报",
  "npr-world": "NPR",
  "npr-business": "NPR",
  "cnbc-world": "CNBC",
  "aljazeera-rss": "半岛电视台",
  "techcrunch": "TechCrunch",
  "theverge": "The Verge",
  "arstechnica": "Ars Technica",
  "gnews-zh-top": "谷歌新闻",
  "gnews-zh-world": "谷歌新闻",
  "gnews-zh-biz": "谷歌新闻",
  "gnews-zh-sports": "谷歌新闻",
};

/** 展示顺序：社交热点优先 */
export const PLATFORM_ORDER: Platform[] = [
  "微博",
  "知乎",
  "抖音",
  "小红书",
  "今日头条",
  "百度",
  "哔哩哔哩",
  "L站",
  "掘金",
  "IT之家",
  "V2EX",
  "36氪",
  "少数派",
  "爱范儿",
  "Product Hunt",
  "arXiv",
  "Google趋势",
  "维基百科",
  "OpenAI",
  "Anthropic",
  "Cursor",
  "Reddit",
  "华尔街见闻",
  "谷歌新闻",
  "中央社",
  "BBC",
  "纽约时报",
  "卫报",
  "CNBC",
  "NPR",
  "德国之声",
  "法广",
  "自由亚洲",
  "半岛电视台",
  "Hacker News",
  "Dev.to",
  "TechCrunch",
  "The Verge",
  "Ars Technica",
  "其他",
];

export function resolvePlatform(sourceId: string, sourceName?: string): Platform {
  if (BY_ID[sourceId]) return BY_ID[sourceId];

  const blob = `${sourceId} ${sourceName ?? ""}`.toLowerCase();
  if (blob.includes("cursor")) return "Cursor";
  if (blob.includes("openai") || blob.includes("sam-altman") || blob.includes("altman"))
    return "OpenAI";
  if (blob.includes("anthropic") || blob.includes("claude")) return "Anthropic";
  if (blob.includes("reddit")) return "Reddit";
  if (blob.includes("weibo") || blob.includes("微博")) return "微博";
  if (blob.includes("zhihu") || blob.includes("知乎")) return "知乎";
  if (blob.includes("juejin") || blob.includes("掘金")) return "掘金";
  if (blob.includes("ithome") || blob.includes("it之家")) return "IT之家";
  if (blob.includes("v2ex")) return "V2EX";
  if (blob.includes("36kr") || blob.includes("36氪")) return "36氪";
  if (blob.includes("sspai") || blob.includes("少数派")) return "少数派";
  if (blob.includes("ifanr") || blob.includes("爱范儿")) return "爱范儿";
  if (blob.includes("producthunt") || blob.includes("product hunt"))
    return "Product Hunt";
  if (blob.includes("arxiv")) return "arXiv";
  if (blob.includes("trends") || blob.includes("趋势")) return "Google趋势";
  if (blob.includes("wiki") || blob.includes("维基")) return "维基百科";
  if (blob.includes("douyin") || blob.includes("抖音")) return "抖音";
  if (blob.includes("xhs") || blob.includes("xiaohongshu") || blob.includes("小红书"))
    return "小红书";
  if (blob.includes("toutiao") || blob.includes("今日头条")) return "今日头条";
  if (blob.includes("baidu") || blob.includes("百度")) return "百度";
  if (blob.includes("bilibili") || blob.includes("哔哩") || blob.includes("b站"))
    return "哔哩哔哩";
  if (blob.includes("wscn") || blob.includes("华尔街")) return "华尔街见闻";
  if (blob.includes("cna") || blob.includes("中央社")) return "中央社";
  if (blob.includes("bbc")) return "BBC";
  if (blob.includes("gnews") || blob.includes("谷歌")) return "谷歌新闻";
  if (blob.includes("nyt") || blob.includes("纽约")) return "纽约时报";
  if (blob.includes("guardian") || blob.includes("卫报")) return "卫报";
  if (blob.includes("cnbc")) return "CNBC";
  if (blob.includes("npr")) return "NPR";
  if (blob.includes("dw") || blob.includes("德国之声")) return "德国之声";
  if (blob.includes("rfa") || blob.includes("自由亚洲")) return "自由亚洲";
  if (blob.includes("rfi") || blob.includes("法广")) return "法广";
  if (blob.includes("aljazeera") || blob.includes("半岛")) return "半岛电视台";
  if (blob.includes("techcrunch")) return "TechCrunch";
  if (blob.includes("verge")) return "The Verge";
  if (blob.includes("arstechnica") || blob.includes("ars technica")) return "Ars Technica";
  if (blob.includes("hn") || blob.includes("hacker")) return "Hacker News";
  if (blob.includes("devto") || blob.includes("dev.to")) return "Dev.to";
  if (blob.includes("linuxdo") || blob.includes("linux.do") || blob.includes("l站"))
    return "L站";
  return "其他";
}

export function sortPlatforms(platforms: Platform[]): Platform[] {
  return [...platforms].sort(
    (a, b) => PLATFORM_ORDER.indexOf(a) - PLATFORM_ORDER.indexOf(b),
  );
}
