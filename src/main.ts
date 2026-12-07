import "./style.css";
import {
  getSolanaMarkets,
  getTrending,
  searchCoins,
  getCoinDetail,
  type MarketCoin,
  type CoinDetail,
} from "./coingecko";
import {
  hasWallet,
  connectWallet,
  signUnlockMessage,
  getSolBalance,
  getTokenHoldings,
  shortAddress,
  type TokenHolding,
} from "./solana";

/* ---------------- formatting helpers ---------------- */

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function fmtPrice(p: number | null | undefined): string {
  if (p === null || p === undefined || !isFinite(p)) return "—";
  if (p === 0) return "$0";
  if (p >= 1000) return "$" + p.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (p >= 1) return "$" + p.toFixed(2);
  if (p >= 0.01) return "$" + p.toFixed(4);
  // Tiny long-tail prices: keep 4 significant digits.
  const s = p.toPrecision(4);
  return "$" + (s.includes("e") ? p.toFixed(10).replace(/0+$/, "").replace(/\.$/, "") : s);
}

function fmtCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  if (n >= 1e12) return "$" + (n / 1e12).toFixed(2) + "T";
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(0);
}

/** Market cap value, or null when CoinGecko reports 0/unknown (common at the tail). */
function capVal(c: MarketCoin): number | null {
  return c.market_cap !== null && c.market_cap !== undefined && c.market_cap > 0 ? c.market_cap : null;
}

function fmtCap(n: number | null | undefined): string {
  if (n === null || n === undefined || !isFinite(n) || n <= 0) return "—";
  return fmtCompact(n);
}

function fmtPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(1)}%`;
}

function chgClass(n: number | null | undefined): string {
  if (n === null || n === undefined) return "chg";
  return "chg " + (n >= 0 ? "up" : "down");
}

function sparkSVG(prices: number[] | undefined, w: number, h: number, big = false): string {
  if (!prices || prices.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"></svg>`;
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 1;
  const stepX = w / (prices.length - 1);
  const pts = prices.map((p, i) => [i * stepX, h - 3 - ((p - min) / span) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const up = prices[prices.length - 1] >= prices[0];
  const color = up ? "var(--up)" : "var(--down)";
  const area = `${line} L${w},${h} L0,${h} Z`;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${area}" fill="${color}" opacity="${big ? 0.14 : 0.1}" stroke="none"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="${big ? 2.2 : 1.6}" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`;
}

let toastTimer: number | undefined;
function toast(msg: string) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 4200);
}

/* Token icons occasionally 404 or fail to load — swap in a letter avatar. */
document.addEventListener(
  "error",
  (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== "IMG") return;
    const img = t as HTMLImageElement;
    if (img.dataset.fbk) return;
    img.dataset.fbk = "1";
    const letter = (img.closest("[data-id],[data-open],[data-trend]")?.querySelector(".tok-name,.tc-name")?.textContent || "?")
      .trim()
      .charAt(0)
      .toUpperCase();
    img.src =
      "data:image/svg+xml," +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#171d28"/><text x="20" y="27" font-family="sans-serif" font-size="18" font-weight="700" fill="#9aa5b5" text-anchor="middle">${letter}</text></svg>`,
      );
  },
  true,
);

/* ---------------- hero headline: the one motion moment ---------------- */

(function animateHeadline() {
  const h = $("#heroHeadline");
  const words = h.textContent!.trim().split(/\s+/);
  h.setAttribute("aria-label", words.join(" "));
  h.innerHTML = words
    .map((w, i) => `<span class="w" style="animation-delay:${i * 70}ms" aria-hidden="true">${esc(w)}</span>`)
    .join(" ");
})();

/* ---------------- state ---------------- */

let markets: MarketCoin[] = [];
let marketsAt = 0;
let range = "all";
let sort = "mcap_asc";
let query = "";

interface WalletState {
  address: string | null;
  signature: string | null;
  ids: string[];
}
const wallet: WalletState = { address: null, signature: null, ids: [] };
const unlocked = () => wallet.address !== null && wallet.signature !== null;

function loadWatchlist(address: string): string[] {
  try {
    return JSON.parse(localStorage.getItem("lts_watchlist_" + address) || "[]") as string[];
  } catch {
    return [];
  }
}
function saveWatchlist() {
  if (!wallet.address) return;
  localStorage.setItem("lts_watchlist_" + wallet.address, JSON.stringify(wallet.ids));
}

/* ---------------- markets board ---------------- */

function inRange(c: MarketCoin): boolean {
  const m = capVal(c);
  if (m === null) return range === "all";
  if (range === "micro") return m < 25_000_000;
  if (range === "small") return m >= 25_000_000 && m < 100_000_000;
  if (range === "mid") return m >= 100_000_000 && m < 250_000_000;
  return true;
}

function sortedFiltered(): MarketCoin[] {
  let list = markets.filter(inRange);
  if (query) {
    const q = query.toLowerCase();
    list = list.filter((c) => c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q));
  }
  const by = {
    // Unknown caps always sink to the end, whichever direction is chosen.
    mcap_asc: (a: MarketCoin, b: MarketCoin) => (capVal(a) ?? Infinity) - (capVal(b) ?? Infinity),
    mcap_desc: (a: MarketCoin, b: MarketCoin) => (capVal(b) ?? -1) - (capVal(a) ?? -1),
    change_desc: (a: MarketCoin, b: MarketCoin) => (b.price_change_percentage_24h ?? -Infinity) - (a.price_change_percentage_24h ?? -Infinity),
    change_asc: (a: MarketCoin, b: MarketCoin) => (a.price_change_percentage_24h ?? Infinity) - (b.price_change_percentage_24h ?? Infinity),
    volume_desc: (a: MarketCoin, b: MarketCoin) => (b.total_volume ?? -1) - (a.total_volume ?? -1),
  }[sort];
  return [...list].sort(by);
}

function renderBoard() {
  const body = $("#boardBody");
  const list = sortedFiltered();
  $("#boardEmpty").hidden = list.length > 0;
  body.innerHTML = list
    .map((c, i) => {
      const on = wallet.ids.includes(c.id);
      return `<div class="row" data-id="${esc(c.id)}" role="button" tabindex="0" style="animation-delay:${Math.min(i * 45, 500)}ms" aria-label="${esc(c.name)} details">
        <span class="tok">
          <span class="tok-rank">${c.market_cap_rank ?? "—"}</span>
          <img src="${esc(c.image)}" alt="" width="30" height="30" loading="lazy" />
          <span><span class="tok-name">${esc(c.name)}</span><br /><span class="tok-sym">${esc(c.symbol)}</span></span>
        </span>
        <span class="num price">${fmtPrice(c.current_price)}</span>
        <span class="num ${chgClass(c.price_change_percentage_24h)}">${fmtPct(c.price_change_percentage_24h)}</span>
        <span class="num ${chgClass(c.price_change_percentage_7d_in_currency)} hide-m">${fmtPct(c.price_change_percentage_7d_in_currency)}</span>
        <span class="num hide-m">${fmtCap(c.market_cap)}</span>
        <span class="num hide-m">${fmtCap(c.total_volume)}</span>
        <span class="spark-cell">${sparkSVG(c.sparkline_in_7d?.price, 110, 34)}</span>
        <button class="star-btn ${on ? "is-on" : ""}" data-star="${esc(c.id)}" type="button" aria-label="${on ? "Remove" : "Add"} ${esc(c.name)} ${on ? "from" : "to"} watchlist" aria-pressed="${on}">${on ? "★" : "☆"}</button>
      </div>`;
    })
    .join("");
  $("#boardFoot").textContent = list.length
    ? `Showing ${list.length} of ${markets.length} long-tail Solana tokens (reported market cap under $250M; tokens with no reported cap are excluded) · prices in USD · data by CoinGecko`
    : "";
}

async function loadMarkets() {
  const board = $("#board");
  board.setAttribute("aria-busy", "true");
  $("#boardError").hidden = true;
  try {
    const raw = await getSolanaMarkets();
    // The long tail = real, reported market caps below the giant tier.
    // Tokens with no reported cap (CoinGecko shows 0) are excluded here —
    // they carry no reliable price discovery to scout.
    markets = raw.filter((c) => capVal(c) !== null && capVal(c)! < 250_000_000);
    marketsAt = Date.now();
    renderBoard();
    // hero stats
    document.querySelector('[data-stat="count"]')!.textContent = String(markets.length);
    document.querySelector('[data-stat="smallest"]')!.textContent = String(
      markets.filter((c) => capVal(c) !== null && capVal(c)! < 25_000_000).length,
    );
    document.querySelector('[data-stat="updated"]')!.textContent = new Date(marketsAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    if (unlocked()) renderWatchlist();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Something went wrong loading market data.";
    $("#boardErrorText").textContent = msg;
    $("#boardError").hidden = false;
    $("#boardBody").innerHTML = "";
  } finally {
    board.setAttribute("aria-busy", "false");
  }
}

/* ---------------- trending ---------------- */

async function loadTrending() {
  const row = $("#trendingRow");
  try {
    const trending = await getTrending();
    row.innerHTML = trending
      .slice(0, 10)
      .map(
        (t) => `<button class="trend-card" data-trend="${esc(t.id)}" type="button">
          <span class="tc-top"><img src="${esc(t.small || t.thumb)}" alt="" width="26" height="26" loading="lazy" />
          <span class="tc-name">${esc(t.name)}</span></span>
          <span class="tc-rank">Rank #${t.market_cap_rank ?? "—"} · ${esc(t.symbol.toUpperCase())}</span><br />
          <span class="tc-price">${t.price_btc ? "₿ " + t.price_btc.toFixed(8) : ""}</span>
        </button>`,
      )
      .join("");
  } catch {
    row.innerHTML = `<p class="muted">Trending is unavailable right now — the board below still works.</p>`;
  } finally {
    row.setAttribute("aria-busy", "false");
  }
}

/* ---------------- detail modal ---------------- */

interface DetailView {
  id: string;
  name: string;
  symbol: string;
  image: string;
  rank: number | null;
  price: number | null;
  change24: number | null;
  change7: number | null;
  mcap: number | null;
  volume: number | null;
  spark: number[];
  extra: [string, string][];
}

function fromMarket(c: MarketCoin): DetailView {
  return {
    id: c.id, name: c.name, symbol: c.symbol.toUpperCase(), image: c.image,
    rank: c.market_cap_rank, price: c.current_price,
    change24: c.price_change_percentage_24h, change7: c.price_change_percentage_7d_in_currency,
    mcap: c.market_cap, volume: c.total_volume, spark: c.sparkline_in_7d?.price || [],
    extra: [],
  };
}

function fromDetail(d: CoinDetail): DetailView {
  const extra: [string, string][] = [];
  if (d.ath) extra.push(["All-time high", fmtPrice(d.ath)]);
  if (d.atl) extra.push(["All-time low", fmtPrice(d.atl)]);
  if (d.circulating_supply) extra.push(["Circulating supply", Math.round(d.circulating_supply).toLocaleString("en-US")]);
  if (d.total_supply) extra.push(["Total supply", Math.round(d.total_supply).toLocaleString("en-US")]);
  return {
    id: d.id, name: d.name, symbol: d.symbol, image: d.image, rank: d.market_cap_rank,
    price: d.current_price, change24: d.change_24h, change7: d.change_7d,
    mcap: d.market_cap, volume: d.total_volume, spark: d.sparkline, extra,
  };
}

let modalCoin: DetailView | null = null;

function openDetail(view: DetailView) {
  modalCoin = view;
  $("#dmImg").setAttribute("src", view.image);
  $("#dmName").textContent = view.name;
  $("#dmSymbol").textContent = view.symbol;
  $("#dmRank").textContent = view.rank ? `Rank #${view.rank}` : "Unranked";
  $("#dmPrice").textContent = fmtPrice(view.price);
  const ch = $("#dmChange");
  ch.textContent = fmtPct(view.change24) + " · 24h";
  ch.className = chgClass(view.change24);
  $("#dmChart").innerHTML =
    sparkSVG(view.spark, 520, 130, true) +
    `<p class="muted" style="margin:4px 4px 2px;font-size:.82rem">Price, last 7 days (CoinGecko sparkline)</p>`;
  const stats: [string, string][] = [
    ["Market cap", fmtCap(view.mcap)],
    ["Volume 24h", fmtCap(view.volume)],
    ["Change 7d", fmtPct(view.change7)],
    ...view.extra,
  ];
  $("#dmGrid").innerHTML = stats
    .map(([k, v]) => `<div class="dm-stat"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`)
    .join("");
  $("#dmLink").setAttribute("href", `https://www.coingecko.com/en/coins/${encodeURIComponent(view.id)}`);
  syncModalWatchBtn();
  $("#detailModal").hidden = false;
  document.body.style.overflow = "hidden";
}

function syncModalWatchBtn() {
  if (!modalCoin) return;
  const on = wallet.ids.includes(modalCoin.id);
  const btn = $("#dmWatch") as HTMLButtonElement;
  btn.textContent = on ? "★ In your watchlist — tap to remove" : "☆ Add to watchlist";
}

function closeDetail() {
  $("#detailModal").hidden = true;
  document.body.style.overflow = "";
}

async function openById(id: string) {
  const local = markets.find((c) => c.id === id);
  if (local) return openDetail(fromMarket(local));
  toast("Loading token details from CoinGecko…");
  try {
    openDetail(fromDetail(await getCoinDetail(id)));
  } catch (e) {
    toast(e instanceof Error ? e.message : "Could not load that token.");
  }
}

/* ---------------- watchlist ---------------- */

function toggleWatch(id: string) {
  if (!unlocked()) {
    toast("Your watchlist is sealed — connect your wallet and sign to unlock it first.");
    document.querySelector("#watchlist")?.scrollIntoView({ behavior: "smooth" });
    return;
  }
  const i = wallet.ids.indexOf(id);
  if (i >= 0) wallet.ids.splice(i, 1);
  else wallet.ids.push(id);
  saveWatchlist();
  renderBoard();
  renderWatchlist();
  syncModalWatchBtn();
}

function renderWatchlist() {
  const grid = $("#watchGrid");
  $("#watchEmpty").hidden = wallet.ids.length > 0;
  grid.innerHTML = wallet.ids
    .map((id) => {
      const c = markets.find((m) => m.id === id);
      if (!c)
        return `<button class="watch-card" data-open="${esc(id)}" type="button">
          <span class="wc-top"><span class="tc-name">${esc(id)}</span></span>
          <span class="muted">Loading live price…</span></button>`;
      return `<button class="watch-card" data-open="${esc(id)}" type="button">
        <span class="wc-top"><img src="${esc(c.image)}" alt="" width="26" height="26" loading="lazy" />
        <span class="tc-name">${esc(c.name)}</span><span class="${chgClass(c.price_change_percentage_24h)}">${fmtPct(c.price_change_percentage_24h)}</span></span>
        <span class="wc-price">${fmtPrice(c.current_price)}</span>
        ${sparkSVG(c.sparkline_in_7d?.price, 220, 40)}
      </button>`;
    })
    .join("");
  // Fill in any watched tokens that are not on the board with live detail fetches.
  for (const id of wallet.ids) {
    if (!markets.find((m) => m.id === id)) {
      getCoinDetail(id)
        .then((d) => {
          const card = grid.querySelector(`[data-open="${CSS.escape(id)}"]`);
          if (card) {
            card.innerHTML = `<span class="wc-top"><img src="${esc(d.image)}" alt="" width="26" height="26" loading="lazy" />
              <span class="tc-name">${esc(d.name)}</span><span class="${chgClass(d.change_24h)}">${fmtPct(d.change_24h)}</span></span>
              <span class="wc-price">${fmtPrice(d.current_price)}</span>${sparkSVG(d.sparkline, 220, 40)}`;
          }
        })
        .catch(() => undefined);
    }
  }
}

/* ---------------- onchain panel ---------------- */

async function loadChainData() {
  if (!wallet.address) return;
  const addr = wallet.address;
  $("#wpSol").textContent = "…";
  $("#wpTokenCount").textContent = "…";
  try {
    const [sol, holdings] = await Promise.all([getSolBalance(addr), getTokenHoldings(addr)]);
    $("#wpSol").textContent = `${sol.toLocaleString("en-US", { maximumFractionDigits: 4 })} SOL`;
    $("#wpTokenCount").textContent = String(holdings.length);
    renderHoldings(holdings);
  } catch (e) {
    $("#wpSol").textContent = "unavailable";
    $("#wpTokenCount").textContent = "—";
    $("#holdingsList").innerHTML = `<p class="muted">The public Solana RPC didn't answer just now (${
      e instanceof Error ? esc(e.message) : "error"
    }). Try “Refresh onchain data” in a moment.</p>`;
  }
}

function renderHoldings(holdings: TokenHolding[]) {
  const list = $("#holdingsList");
  if (!holdings.length) {
    list.innerHTML = `<p class="muted">No token accounts with a balance on Solana mainnet for this wallet.</p>`;
    return;
  }
  list.innerHTML = holdings
    .slice(0, 25)
    .map(
      (h) => `<div class="holding">
        <span class="mono h-mint">${esc(shortAddress(h.mint))}</span>
        <span class="tok-sym">${h.program === "token-2022" ? "Token-2022" : "SPL"}</span>
        <a class="btn-ghost" style="padding:4px 11px;font-size:.8rem" href="https://solscan.io/token/${encodeURIComponent(h.mint)}" target="_blank" rel="noopener">Solscan</a>
        <span class="h-amt">${h.amount.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>
      </div>`,
    )
    .join("") + (holdings.length > 25 ? `<p class="muted">…and ${holdings.length - 25} more token accounts.</p>` : "");
}

/* ---------------- wallet flow ---------------- */

async function unlockFlow() {
  const unlockBtn = $("#unlockBtn") as HTMLButtonElement;
  const connectBtn = $("#connectBtn") as HTMLButtonElement;
  if (!hasWallet()) {
    $("#walletFallback").hidden = false;
    toast("No Solana wallet found in this browser — install Phantom, then reload.");
    return;
  }
  const busy = (b: boolean) => {
    unlockBtn.disabled = b;
    connectBtn.disabled = b;
    unlockBtn.textContent = b ? "Waiting for your wallet…" : "Connect & sign to unlock";
  };
  busy(true);
  try {
    if (!wallet.address) {
      wallet.address = await connectWallet();
    }
    wallet.signature = await signUnlockMessage(wallet.address);
    wallet.ids = loadWatchlist(wallet.address);
    sessionStorage.setItem("lts_session", JSON.stringify({ address: wallet.address, signature: wallet.signature }));
    showUnlocked();
    toast("Watchlist unlocked — signature verified locally, nothing was sent onchain.");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    toast(
      msg === "NO_WALLET"
        ? "No Solana wallet found in this browser — install Phantom, then reload."
        : "Wallet request was cancelled or failed. Your watchlist stays sealed.",
    );
  } finally {
    busy(false);
  }
}

function showUnlocked() {
  if (!wallet.address) return;
  $("#watchLocked").hidden = true;
  $("#watchOpen").hidden = false;
  const chip = $("#walletChip");
  chip.hidden = false;
  chip.textContent = "🔓 " + shortAddress(wallet.address);
  ($("#connectBtn") as HTMLButtonElement).textContent = "Watchlist unlocked";
  ($("#connectBtn") as HTMLButtonElement).disabled = true;
  $("#wpAddress").textContent = shortAddress(wallet.address);
  renderWatchlist();
  renderBoard();
  void loadChainData();
}

/* ---------------- events ---------------- */

document.addEventListener("DOMContentLoaded", () => {
  $("#connectBtn").addEventListener("click", unlockFlow);
  $("#unlockBtn").addEventListener("click", unlockFlow);
  $("#boardRetry").addEventListener("click", loadMarkets);
  $("#refreshChain").addEventListener("click", loadChainData);

  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".chip").forEach((c) => c.classList.remove("is-active"));
      chip.classList.add("is-active");
      range = (chip as HTMLElement).dataset.range || "all";
      renderBoard();
    });
  });
  $("#resetRange").addEventListener("click", () => {
    range = "all";
    document.querySelectorAll(".chip").forEach((c) =>
      c.classList.toggle("is-active", (c as HTMLElement).dataset.range === "all"),
    );
    renderBoard();
  });
  ($("#sortSel") as HTMLSelectElement).addEventListener("change", (e) => {
    sort = (e.target as HTMLSelectElement).value;
    renderBoard();
  });

  let searchTimer: number | undefined;
  ($("#searchInput") as HTMLInputElement).addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value.trim();
    renderBoard();
    window.clearTimeout(searchTimer);
    const box = $("#searchResults");
    if (query.length < 2) {
      box.hidden = true;
      return;
    }
    searchTimer = window.setTimeout(async () => {
      try {
        const results = await searchCoins(query);
        const localIds = new Set(sortedFiltered().map((c) => c.id));
        const extra = results.filter((r) => !localIds.has(r.id));
        if (!extra.length) {
          box.hidden = true;
          return;
        }
        $("#searchResultsList").innerHTML = extra
          .map(
            (r) => `<button class="search-item" data-open="${esc(r.id)}" type="button">
              <img src="${esc(r.thumb)}" alt="" width="24" height="24" loading="lazy" />
              <span class="tok-name">${esc(r.name)}</span>
              <span class="tok-sym">${esc(r.symbol)}</span>
              <span class="muted" style="margin-left:auto">${r.market_cap_rank ? "Rank #" + r.market_cap_rank : ""}</span>
            </button>`,
          )
          .join("");
        box.hidden = false;
      } catch {
        box.hidden = true;
      }
    }, 450);
  });

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const star = target.closest<HTMLElement>("[data-star]");
    if (star) {
      e.stopPropagation();
      toggleWatch(star.dataset.star!);
      return;
    }
    const opener = target.closest<HTMLElement>("[data-open],[data-trend]");
    if (opener) {
      void openById(opener.dataset.open || opener.dataset.trend!);
      return;
    }
    const row = target.closest<HTMLElement>(".row[data-id]");
    if (row) void openById(row.dataset.id!);
    if (target.closest("[data-close]")) closeDetail();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDetail();
    if (e.key === "Enter") {
      const row = (e.target as HTMLElement).closest<HTMLElement>(".row[data-id]");
      if (row) void openById(row.dataset.id!);
    }
  });
  $("#dmWatch").addEventListener("click", () => {
    if (modalCoin) toggleWatch(modalCoin.id);
  });

  // Restore an unlocked session within this tab (signature stays tab-scoped).
  try {
    const saved = sessionStorage.getItem("lts_session");
    if (saved) {
      const parsed = JSON.parse(saved) as { address: string; signature: string };
      if (parsed.address && parsed.signature) {
        wallet.address = parsed.address;
        wallet.signature = parsed.signature;
        wallet.ids = loadWatchlist(parsed.address);
        showUnlocked();
      }
    }
  } catch {
    /* ignore */
  }

  void loadMarkets();
  void loadTrending();
});
