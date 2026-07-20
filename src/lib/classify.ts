import type { NewsCategory } from "./types";

/**
 * 分类规则按优先级匹配；热点短标题也会尽量归入细分类。
 * 顺序重要：更具体的类别放前面。
 */
const RULES: { category: NewsCategory; patterns: RegExp[] }[] = [
  {
    category: "体育",
    patterns: [
      /足球|篮球|乒乓球|网球|奥运|世界杯|锦标赛|联赛|NBA|CBA|中超|国足|球员|教练|决赛|半决赛|进球|扣篮|羽毛球|马拉松|拳击|体育|赛事|运动员|冠军|亚军|金牌|银牌|铜牌|欧冠|亚冠|温网|法网|美网|澳网|F1|赛车|游泳|田径|体操|排球|冰球|冬奥|soccer|football|basketball|olympic|championship|tournament|athlete|medal/i,
      /贝林厄姆|梅西|C罗|詹姆斯|库里|丁俊晖|樊振东|马龙|孙颖莎|王楚钦|维金斯/,
    ],
  },
  {
    category: "娱乐",
    patterns: [
      /明星|演员|歌手|偶像|综艺|影视|电影|剧集|电视剧|开播|官宣|恋情|分手|订婚|结婚|离婚|路透|红毯|颁奖|演唱会|专辑|新歌|出道|粉丝|追剧|短剧|网剧|真人秀|选秀|爱豆|流量|塌房|翻车|八卦|celebrity|actor|actress|singer|movie|drama|variety|idol/i,
      /贾乃亮|花小龙|田曦薇|赵露思|陈异|苗靖|捧脸吻|机场路透|高武学院/,
    ],
  },
  {
    category: "科技",
    patterns: [
      /科技|人工智能|AI|芯片|半导体|互联网|软件|手机|电脑|智能|机器人|具身|基座模型|开源|算法|大数据|云计算|5G|6G|元宇宙|区块链|虚拟现实|VR|AR|卫星|太空|航天|苹果|华为|小米|OPPO|vivo|特斯拉|NVIDIA|英伟达|OpenAI|ChatGPT|大模型|AIGC|cyber|tech|software|chip|semiconductor|space|nasa|apple|google|microsoft|robot/i,
      /人工智能大会|WAIC|世界人工智能|长鑫科技/,
    ],
  },
  {
    category: "经济",
    patterns: [
      /经济|股市|通胀|利率|贸易|关税|就业|GDP|央行|货币|市场|财报|IPO|融资|上市|基金|证券|期货|楼市|房价|消费|电商|带货|营收|利润|降息|加息|汇率|人民币|美元|economy|market|inflation|tariff|trade|bank|stocks|gdp|recession|ipo|finance/i,
      /半年报|透视经济|种草经济|消费观/,
    ],
  },
  {
    category: "军事",
    patterns: [
      /军事|军队|导弹|战争|冲突|武器|北约|国防|袭击|航母|战机|军演|海军|空军|陆军|无人机|drone|military|war|missile|troops|nato|defense|strike|army|navy/i,
    ],
  },
  {
    category: "环境",
    patterns: [
      /气候|环境|污染|碳中和|洪水|地震|飓风|野火|台风|暴雨|干旱|生态|环保|气候变暖|climate|flood|earthquake|hurricane|wildfire|emissions|carbon|typhoon/i,
    ],
  },
  {
    category: "政治",
    patterns: [
      /选举|议会|国会|总统|首相|外交|制裁|峰会|内阁|政党|选票|公投|政策|两会|人大|政协|约谈|监管|legislation|election|president|parliament|sanctions|diplomacy|summit|policy/i,
    ],
  },
  {
    category: "生活",
    patterns: [
      /旅行|旅游|拍照|美食|教程|穿搭|护肤|美妆|家居|做饭|烘焙|菜谱|馒头|探店|打卡|出片|攻略|民宿|酒店|景点|古诗词|风景|日落|海边|遛狗|宠物|健身|减脂|减肥|日常|种草|好物|开箱|拼豆|火漆|手工|摄影|镜头|四季|家庭旅行|美食教程|蒸出|奶香|作画|一座山|山水|美景|出片|travel|food|recipe|outfit|skincare|pet|fitness|photo|vlog/i,
      /赛里木湖|日照金山|海鸥雨|古诗词里/,
    ],
  },
  {
    category: "社会",
    patterns: [
      /社会|教育|医疗|医院|学校|高考|考研|就业|失业|养老|社保|移民|犯罪|警方|法院|罢工|抗议|健康|疫情|事故|火灾|失踪|救助|公益|社区|民生|immigration|protest|strike|health|education|crime|school|hospital/i,
    ],
  },
  {
    category: "国际",
    patterns: [
      /国际|全球|海外|境外|联合国|欧盟|中美|中日|中欧|伊朗|以色列|乌克兰|俄罗斯|朝鲜|韩国|日本|美国|英国|法国|德国|澳洲|澳大利亚|加拿大|global|world|international|iran|israel|ukraine|russia|korea|japan|europe/i,
    ],
  },
];

export function classifyCategory(
  title: string,
  summary: string,
  fallback: NewsCategory,
): NewsCategory {
  // 摘要里的「热点榜」字样不参与分类，避免干扰
  const cleanSummary = summary
    .replace(/抖音热点榜[^·]*·?/g, "")
    .replace(/小红书热点[^·]*·?/g, "")
    .replace(/热度\s*[\d.w万+]*/gi, "")
    .trim();
  const text = `${title} ${cleanSummary}`;

  for (const rule of RULES) {
    if (rule.patterns.some((p) => p.test(text))) {
      return rule.category;
    }
  }
  return fallback;
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "are",
  "was",
  "were",
  "have",
  "has",
  "will",
  "after",
  "into",
  "over",
  "about",
  "says",
  "said",
  "new",
  "amid",
  "as",
  "on",
  "in",
  "to",
  "of",
  "a",
  "an",
  "by",
  "at",
  "is",
  "be",
  "its",
  "it",
  "他们",
  "我们",
  "一个",
  "以及",
  "因为",
  "但是",
  "如果",
  "已经",
  "可能",
  "表示",
  "报道",
  "中国",
  "美国",
  "热点",
  "热度",
  "热搜",
]);

export function extractKeywords(
  titles: string[],
  limit = 16,
): { keyword: string; count: number }[] {
  const counts = new Map<string, number>();

  for (const title of titles) {
    const latin = title.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? [];
    for (const raw of latin) {
      const word = raw.toLowerCase();
      if (STOPWORDS.has(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }

    const cjk = title.match(/[\u4e00-\u9fff]{2,4}/g) ?? [];
    for (const word of cjk) {
      if (STOPWORDS.has(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([keyword, count]) => ({ keyword, count }));
}
