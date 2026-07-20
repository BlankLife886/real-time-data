import { globalSingleton, politeFetch, withTimeout } from "./shared";

/**
 * 轻量扩展数据源：HuggingFace 模型趋势、加密货币、汇率、天气、Steam 热销。
 * 全部为公开无鉴权 API，统一走 TTL + SWR 缓存（跨路由共享）。
 */

type Slot<T> = {
  value: T | null;
  expiresAt: number;
  inflight: Promise<T> | null;
};

/** TTL 缓存 + SWR：有旧值时立即返回旧值并后台刷新；失败时保留旧值。 */
function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const slot = globalSingleton<Slot<T>>(`__shishi_extra_${key}`, () => ({
    value: null,
    expiresAt: 0,
    inflight: null,
  }));
  const fresh = slot.value !== null && slot.expiresAt > Date.now();
  if (fresh) return Promise.resolve(slot.value as T);

  if (!slot.inflight) {
    // 硬超时：防止个别挂死的 fetch 永久污染共享 inflight
    slot.inflight = withTimeout(fetcher(), 15_000)
      .then((v) => {
        slot.value = v;
        slot.expiresAt = Date.now() + ttlMs;
        return v;
      })
      .finally(() => {
        slot.inflight = null;
      });
    slot.inflight.catch(() => {});
  }
  // 有过期旧值：立即返回旧值（SWR），刷新在后台跑
  if (slot.value !== null) return Promise.resolve(slot.value);
  return slot.inflight;
}

/* ——— HuggingFace 模型趋势 ——— */

export interface HfModel {
  id: string;
  url: string;
  likes: number;
  downloads: number;
  trendingScore: number;
  pipeline: string;
  createdAt: string;
}

export interface HfPayload {
  updatedAt: string;
  models: HfModel[];
}

export function getHuggingface(): Promise<HfPayload> {
  return cached("hf", 10 * 60_000, async () => {
    const res = await politeFetch(
      "https://huggingface.co/api/models?sort=trendingScore&limit=20",
    );
    if (!res.ok) throw new Error(`HF HTTP ${res.status}`);
    const json = (await res.json()) as Array<{
      id?: string;
      likes?: number;
      downloads?: number;
      trendingScore?: number;
      pipeline_tag?: string;
      createdAt?: string;
    }>;
    return {
      updatedAt: new Date().toISOString(),
      models: json
        .filter((m) => m.id)
        .map((m) => ({
          id: m.id!,
          url: `https://huggingface.co/${m.id}`,
          likes: m.likes ?? 0,
          downloads: m.downloads ?? 0,
          trendingScore: m.trendingScore ?? 0,
          pipeline: m.pipeline_tag ?? "",
          createdAt: m.createdAt ?? "",
        })),
    };
  });
}

/* ——— 加密货币（CoinGecko）——— */

export interface CryptoCoin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  price: number;
  changePct24h: number;
  marketCap: number;
  volume24h: number;
  high24h: number;
  low24h: number;
  rank: number;
}

export interface CryptoPayload {
  updatedAt: string;
  coins: CryptoCoin[];
}

export function getCrypto(): Promise<CryptoPayload> {
  // CoinGecko 免费额度较紧，TTL 放宽到 3 分钟
  return cached("crypto", 3 * 60_000, async () => {
    const res = await politeFetch(
      "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=20&page=1&price_change_percentage=24h",
    );
    if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
    const json = (await res.json()) as Array<{
      id?: string;
      symbol?: string;
      name?: string;
      image?: string;
      current_price?: number;
      price_change_percentage_24h?: number;
      market_cap?: number;
      total_volume?: number;
      high_24h?: number;
      low_24h?: number;
      market_cap_rank?: number;
    }>;
    return {
      updatedAt: new Date().toISOString(),
      coins: json
        .filter((c) => c.id && c.symbol)
        .map((c) => ({
          id: c.id!,
          symbol: (c.symbol ?? "").toUpperCase(),
          name: c.name ?? "",
          image: c.image ?? "",
          price: c.current_price ?? 0,
          changePct24h: c.price_change_percentage_24h ?? 0,
          marketCap: c.market_cap ?? 0,
          volume24h: c.total_volume ?? 0,
          high24h: c.high_24h ?? 0,
          low24h: c.low_24h ?? 0,
          rank: c.market_cap_rank ?? 0,
        })),
    };
  });
}

/* ——— 汇率（open.er-api.com，USD 基准）——— */

export interface FxRate {
  pair: string;
  value: number;
  /** 展示精度 */
  digits: number;
}

export interface FxPayload {
  updatedAt: string;
  rates: FxRate[];
}

export function getFx(): Promise<FxPayload> {
  return cached("fx", 60 * 60_000, async () => {
    const res = await politeFetch("https://open.er-api.com/v6/latest/USD");
    if (!res.ok) throw new Error(`FX HTTP ${res.status}`);
    const json = (await res.json()) as {
      result?: string;
      rates?: Record<string, number>;
    };
    if (json.result !== "success" || !json.rates) throw new Error("FX 数据异常");
    const r = json.rates;
    const cny = r.CNY ?? 0;
    const rates: FxRate[] = [
      { pair: "美元/人民币", value: cny, digits: 4 },
      { pair: "欧元/人民币", value: r.EUR ? cny / r.EUR : 0, digits: 4 },
      { pair: "英镑/人民币", value: r.GBP ? cny / r.GBP : 0, digits: 4 },
      { pair: "100日元/人民币", value: r.JPY ? (cny / r.JPY) * 100 : 0, digits: 3 },
      { pair: "港币/人民币", value: r.HKD ? cny / r.HKD : 0, digits: 4 },
    ].filter((x) => x.value > 0);
    return { updatedAt: new Date().toISOString(), rates };
  });
}

/* ——— 天气（Open-Meteo · 上海）——— */

const WMO_TEXT: Record<number, string> = {
  0: "晴",
  1: "基本晴",
  2: "多云",
  3: "阴",
  45: "雾",
  48: "雾凇",
  51: "毛毛雨",
  53: "毛毛雨",
  55: "毛毛雨",
  61: "小雨",
  63: "中雨",
  65: "大雨",
  66: "冻雨",
  67: "冻雨",
  71: "小雪",
  73: "中雪",
  75: "大雪",
  77: "米雪",
  80: "阵雨",
  81: "阵雨",
  82: "强阵雨",
  85: "阵雪",
  86: "阵雪",
  95: "雷雨",
  96: "雷雨冰雹",
  99: "雷雨冰雹",
};

export interface WeatherPayload {
  updatedAt: string;
  city: string;
  tempC: number;
  humidity: number;
  text: string;
}

export function getWeather(): Promise<WeatherPayload> {
  return cached("weather", 30 * 60_000, async () => {
    const res = await politeFetch(
      "https://api.open-meteo.com/v1/forecast?latitude=31.23&longitude=121.47&current=temperature_2m,weather_code,relative_humidity_2m&timezone=Asia%2FShanghai",
    );
    if (!res.ok) throw new Error(`Weather HTTP ${res.status}`);
    const json = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        weather_code?: number;
        relative_humidity_2m?: number;
      };
    };
    const c = json.current;
    if (!c) throw new Error("天气数据异常");
    return {
      updatedAt: new Date().toISOString(),
      city: "上海",
      tempC: c.temperature_2m ?? 0,
      humidity: c.relative_humidity_2m ?? 0,
      text: WMO_TEXT[c.weather_code ?? -1] ?? "—",
    };
  });
}

/* ——— Steam 热销（官方商店公开接口）——— */

export interface SteamGame {
  id: number;
  name: string;
  url: string;
  image: string;
  discountPct: number;
  /** 人民币，元 */
  finalPrice: number;
  originalPrice: number;
}

export interface SteamPayload {
  updatedAt: string;
  topSellers: SteamGame[];
  specials: SteamGame[];
}

interface SteamRawItem {
  id?: number;
  name?: string;
  discounted?: boolean;
  discount_percent?: number;
  original_price?: number | null;
  final_price?: number;
  small_capsule_image?: string;
}

function toSteamGame(it: SteamRawItem): SteamGame | null {
  if (!it.id || !it.name) return null;
  return {
    id: it.id,
    name: it.name,
    url: `https://store.steampowered.com/app/${it.id}/`,
    image: it.small_capsule_image ?? "",
    discountPct: it.discount_percent ?? 0,
    finalPrice: (it.final_price ?? 0) / 100,
    originalPrice: (it.original_price ?? it.final_price ?? 0) / 100,
  };
}

export function getSteam(): Promise<SteamPayload> {
  return cached("steam", 30 * 60_000, async () => {
    const res = await politeFetch(
      "https://store.steampowered.com/api/featuredcategories?cc=CN&l=schinese",
    );
    if (!res.ok) throw new Error(`Steam HTTP ${res.status}`);
    const json = (await res.json()) as {
      top_sellers?: { items?: SteamRawItem[] };
      specials?: { items?: SteamRawItem[] };
    };
    const pick = (items?: SteamRawItem[]) =>
      (items ?? []).map(toSteamGame).filter((g): g is SteamGame => g !== null);
    return {
      updatedAt: new Date().toISOString(),
      topSellers: pick(json.top_sellers?.items),
      specials: pick(json.specials?.items).slice(0, 10),
    };
  });
}

/* ——— 全球地震速报（USGS，M4.5+ 过去一天）——— */

export interface Quake {
  id: string;
  mag: number;
  place: string;
  time: string;
  url: string;
  /** 深度（公里） */
  depthKm: number;
  /** 是否海啸预警 */
  tsunami: boolean;
}

export interface QuakePayload {
  updatedAt: string;
  quakes: Quake[];
}

export function getQuakes(): Promise<QuakePayload> {
  return cached("quakes", 5 * 60_000, async () => {
    const res = await politeFetch(
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson",
    );
    if (!res.ok) throw new Error(`USGS HTTP ${res.status}`);
    const json = (await res.json()) as {
      features?: Array<{
        id?: string;
        properties?: {
          mag?: number;
          place?: string;
          time?: number;
          url?: string;
          tsunami?: number;
        };
        geometry?: { coordinates?: number[] };
      }>;
    };
    const quakes: Quake[] = (json.features ?? [])
      .filter((f) => f.id && f.properties?.time)
      .map((f) => ({
        id: f.id!,
        mag: f.properties?.mag ?? 0,
        place: f.properties?.place ?? "",
        time: new Date(f.properties!.time!).toISOString(),
        url: f.properties?.url ?? "",
        depthKm: Math.round(f.geometry?.coordinates?.[2] ?? 0),
        tsunami: (f.properties?.tsunami ?? 0) > 0,
      }))
      .sort((a, b) => b.time.localeCompare(a.time));
    return { updatedAt: new Date().toISOString(), quakes };
  });
}

/* ——— App Store 榜单（Apple 官方营销接口，中国区）——— */

export interface AppRankItem {
  rank: number;
  name: string;
  artist: string;
  url: string;
  icon: string;
}

export interface AppsPayload {
  updatedAt: string;
  topFree: AppRankItem[];
  topPaid: AppRankItem[];
}

interface AppleRssApp {
  name?: string;
  artistName?: string;
  url?: string;
  artworkUrl100?: string;
}

async function fetchAppleRank(kind: "top-free" | "top-paid"): Promise<AppRankItem[]> {
  const res = await politeFetch(
    `https://rss.marketingtools.apple.com/api/v2/cn/apps/${kind}/25/apps.json`,
  );
  if (!res.ok) throw new Error(`AppStore HTTP ${res.status}`);
  const json = (await res.json()) as { feed?: { results?: AppleRssApp[] } };
  return (json.feed?.results ?? [])
    .filter((a) => a.name)
    .map((a, i) => ({
      rank: i + 1,
      name: a.name!,
      artist: a.artistName ?? "",
      url: a.url ?? "",
      icon: a.artworkUrl100 ?? "",
    }));
}

export function getApps(): Promise<AppsPayload> {
  return cached("apps", 60 * 60_000, async () => {
    const [topFree, topPaid] = await Promise.all([
      fetchAppleRank("top-free"),
      fetchAppleRank("top-paid").catch(() => [] as AppRankItem[]),
    ]);
    return { updatedAt: new Date().toISOString(), topFree, topPaid };
  });
}
