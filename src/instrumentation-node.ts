/**
 * 服务启动预热（仅 Node.js 运行时加载）：
 * 开机后台把慢数据源的缓存填好，首位访客不再撞冷缓存
 * （首页/小红书/TG 冷启动 2-4s → 温缓存毫秒级）。
 */
export function scheduleWarmup() {
  setTimeout(() => {
    void warmup().catch(() => {});
  }, 1200);

  /* 订阅规则后台扫描（每 3 分钟；开机 90 秒后先建基线） */
  void import("@/lib/watch")
    .then((m) => m.startWatchScanner())
    .catch(() => {});

  /* 飞书长连接机器人（配置了 AppId/Secret 才会真正连；开机 5 秒后启动） */
  setTimeout(() => {
    void import("@/lib/feishu")
      .then((m) => m.startFeishuBot())
      .catch(() => {});
  }, 5000);

  /* 定时数据报告：每分钟对表，命中 reportHours 配置的整点就发一次 */
  startReportScheduler();

  /*
   * 周期保温：无访客时缓存 10 分钟内全部过期，下一个访客要同步等
   * 全量聚合（实测 ~6s）。每 15 分钟后台回源一次，把“倒霉首访”
   * 变成常态毫秒级；同时价格/新闻历史在零流量时段也持续落库。
   */
  /* 8 分钟 < 新闻缓存的 10 分钟 stale 上限，保证访客永远命中热数据 */
  const tick = setInterval(() => {
    void warmup().catch(() => {});
    void checkpointDb();
    /* 异动雷达：预热让落库更新后，扫一轮关键词加速与历史低价并推送 */
    void import("@/lib/pulse")
      .then((m) => m.scanPulseAlerts())
      .catch(() => {});
  }, 8 * 60_000);
  tick.unref();
}

/** 定时报告：整点对表发送（上海时区），同一小时只发一次 */
function startReportScheduler() {
  let lastSentKey = "";
  const tick = setInterval(async () => {
    try {
      const { loadNotifyConfig, notify, notifyChannels } = await import("@/lib/notify");
      const cfg = loadNotifyConfig();
      const hours = cfg.reportHours
        .split(/[,，\s]+/)
        .map((h) => Number(h))
        .filter((h) => Number.isInteger(h) && h >= 0 && h <= 23);
      if (!hours.length || !notifyChannels(cfg).length) return;
      const now = new Date();
      const shHour = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Shanghai",
          hour: "numeric",
          hour12: false,
        }).format(now),
      );
      const dayKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
      }).format(now);
      const key = `${dayKey}#${shHour}`;
      if (!hours.includes(shHour % 24) || key === lastSentKey) return;
      lastSentKey = key;
      const { buildReport } = await import("@/lib/report");
      const report = await buildReport();
      await notify("时事数据定时报告", report);
    } catch {
      /* 本轮失败下轮再试（同小时不重发由 lastSentKey 保证） */
    }
  }, 60_000);
  tick.unref();
}

/** WAL 会随写入无限增长（曾观测 4MB+），定期截断回收 */
async function checkpointDb() {
  try {
    const { getDb } = await import("@/lib/db");
    getDb().pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    /* 库不可用则跳过 */
  }
}

async function warmup() {
  /* 第一梯队：首页主数据（新闻聚合是最重的一路） */
  try {
    const { getNews } = await import("@/lib/news");
    await getNews().catch(() => {});
  } catch {
    return;
  }

  /* 第二梯队：各独立页面的慢源 + 首页侧路数据，失败互不影响 */
  try {
    const [social, gov, github, linuxdo, bluesky, youtube, stocks, extras, priceai, hotdeals] =
      await Promise.all([
        import("@/lib/social"),
        import("@/lib/gov"),
        import("@/lib/github"),
        import("@/lib/linuxdo"),
        import("@/lib/bluesky"),
        import("@/lib/youtube"),
        import("@/lib/stocks"),
        import("@/lib/extras"),
        import("@/lib/priceai"),
        import("@/lib/hotdeals"),
      ]);
    /* 闲鱼是同步启动后台深抓的，无需 await */
    try {
      (await import("@/lib/xianyu")).getXianyu();
    } catch {
      /* 忽略 */
    }
    await Promise.allSettled([
      social.getXhsBoards(),
      social.getXhsNotes(),
      social.getTelegram(),
      social.getTwitterTrends(),
      social.getWeiboBoards(),
      gov.getGovPolicies(),
      gov.getCmaAlarms(),
      gov.getMacro(),
      github.getGithub("day", "stars"),
      linuxdo.getLinuxdo(),
      bluesky.getBluesky(),
      youtube.getYoutube(),
      stocks.getQuotes(stocks.DEFAULT_INDICES),
      extras.getFx(),
      extras.getWeather(),
      extras.getSteam(),
      extras.getQuakes(),
      extras.getApps(),
      priceai.getPriceai(),
      hotdeals.getSmzdmTop(),
      import("@/lib/jobs").then((m) => m.getJobs()),
      import("@/lib/leads").then((m) => m.getLeads()),
    ]);
  } catch {
    /* 预热失败无碍，首访自然回源 */
  }
}
