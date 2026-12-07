/* CoinGecko API client — free public API by default.
 *
 * To use a Demo or Analyst key later, create a `.env` file next to package.json:
 *   VITE_COINGECKO_API_KEY=<key>
 *   VITE_COINGECKO_KEY_TYPE=demo   (or "pro" for a paid Analyst key)
 * Demo keys are sent as `x-cg-demo-api-key`, pro keys as `x-cg-pro-api-key`.
 * No key is bundled in this repository.
 */

const BASE = "https://api.coingecko.com/api/v3";
const API_KEY = (import.meta.env.VITE_COINGECKO_API_KEY as string | undefined) || "";
const KEY_TYPE = ((import.meta.env.VITE_COINGECKO_KEY_TYPE as string | undefined) || "demo").toLowerCase();

export interface MarketCoin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  price_change_percentage_7d_in_currency: number | null;
  sparkline_in_7d?: { price: number[] };
  last_updated?: string;
}

export interface TrendingCoin {
  id: string;
  name: string;
  symbol: string;
  thumb: string;
  small: string;
  market_cap_rank: number | null;
  price_btc: number | null;
}

export interface SearchCoin {
  id: string;
  name: string;
  symbol: string;
  thumb: string;
  market_cap_rank: number | null;
}

export interface CoinDetail {
  id: string;
  name: string;
  symbol: string;
  image: string;
  market_cap_rank: number | null;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  change_24h: number | null;
  change_7d: number | null;
  ath: number | null;
  atl: number | null;
  circulating_supply: number | null;
  total_supply: number | null;
  sparkline: number[];
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function friendlyError(status: number): string {
  if (status === 429)
    return "CoinGecko's free API is rate-limiting us right now (shared public quota). Give it a minute and try again — a Demo API key removes most of these limits.";
  if (status >= 500) return "CoinGecko is having a wobble (server error). Try again in a moment.";
  return `CoinGecko request failed (HTTP ${status}). Try again in a moment.`;
}

const memCache = new Map<string, { at: number; data: unknown }>();

async function fetchJSON<T>(path: string, ttlMs: number): Promise<T> {
  const hit = memCache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;

  // Persisted cache survives reloads and softens rate limits.
  const lsKey = "lts_cg_" + path;
  try {
    const raw = localStorage.getItem(lsKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { at: number; data: unknown };
      if (Date.now() - parsed.at < ttlMs) {
        memCache.set(path, parsed);
        return parsed.data as T;
      }
    }
  } catch {
    /* storage unavailable — ignore */
  }

  const headers: Record<string, string> = { accept: "application/json" };
  if (API_KEY) headers[KEY_TYPE === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = API_KEY;

  let res: Response;
  try {
    res = await fetch(BASE + path, { headers });
  } catch {
    // Network failed — fall back to a stale persisted copy if one exists.
    try {
      const raw = localStorage.getItem(lsKey);
      if (raw) return (JSON.parse(raw) as { data: unknown }).data as T;
    } catch {
      /* ignore */
    }
    throw new ApiError(0, "Network problem reaching CoinGecko. Check your connection and try again.");
  }
  if (!res.ok) throw new ApiError(res.status, friendlyError(res.status));

  const data = (await res.json()) as T;
  memCache.set(path, { at: Date.now(), data });
  try {
    localStorage.setItem(lsKey, JSON.stringify({ at: Date.now(), data }));
  } catch {
    /* quota exceeded — in-memory cache still works */
  }
  return data;
}

/** Raw Solana-ecosystem markets page (largest first, 250 rows).
 * The long-tail filtering/sorting happens in the app: the API's own
 * ascending order is dominated by tokens with no reported market cap. */
export async function getSolanaMarkets(): Promise<MarketCoin[]> {
  const qs = new URLSearchParams({
    vs_currency: "usd",
    category: "solana-ecosystem",
    order: "market_cap_desc",
    per_page: "250",
    page: "1",
    sparkline: "true",
    price_change_percentage: "24h,7d",
  });
  return fetchJSON<MarketCoin[]>(`/coins/markets?${qs}`, 60_000);
}

export async function getTrending(): Promise<TrendingCoin[]> {
  const data = await fetchJSON<{ coins: { item: TrendingCoin & { small: string } }[] }>(
    "/search/trending",
    120_000,
  );
  return data.coins.map((c) => c.item);
}

export async function searchCoins(query: string): Promise<SearchCoin[]> {
  const data = await fetchJSON<{ coins: SearchCoin[] }>(
    `/search?query=${encodeURIComponent(query)}`,
    30_000,
  );
  return data.coins.slice(0, 12);
}

export async function getCoinDetail(id: string): Promise<CoinDetail> {
  const d = await fetchJSON<any>(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=true`,
    60_000,
  );
  const md = d.market_data || {};
  return {
    id: d.id,
    name: d.name,
    symbol: (d.symbol || "").toUpperCase(),
    image: d.image?.large || d.image?.small || "",
    market_cap_rank: d.market_cap_rank ?? null,
    current_price: md.current_price?.usd ?? null,
    market_cap: md.market_cap?.usd ?? null,
    total_volume: md.total_volume?.usd ?? null,
    change_24h: md.price_change_percentage_24h ?? null,
    change_7d: md.price_change_percentage_7d ?? null,
    ath: md.ath?.usd ?? null,
    atl: md.atl?.usd ?? null,
    circulating_supply: md.circulating_supply ?? null,
    total_supply: md.total_supply ?? null,
    sparkline: d.sparkline_7d?.price || [],
  };
}
