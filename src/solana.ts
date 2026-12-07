/* Solana integration — deliberately SDK-free.
 *
 * Wallet: any injected provider at `window.solana` (Phantom and compatible
 * wallets). We only ever `connect` and `signMessage` — no transaction is
 * built, signed or sent, and no funds can move.
 *
 * Chain reads: plain JSON-RPC over fetch against the public mainnet endpoint.
 */

const RPC_URL = "https://api.mainnet-beta.solana.com";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

interface SolanaProvider {
  isPhantom?: boolean;
  publicKey?: { toString(): string } | null;
  connect(): Promise<{ publicKey: { toString(): string } }>;
  disconnect(): Promise<void>;
  signMessage(message: Uint8Array, encoding: string): Promise<{ signature: Uint8Array | string }>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    solana?: SolanaProvider;
    phantom?: { solana?: SolanaProvider };
  }
}

export function getProvider(): SolanaProvider | null {
  return window.phantom?.solana || window.solana || null;
}

export function hasWallet(): boolean {
  return getProvider() !== null;
}

export async function connectWallet(): Promise<string> {
  const provider = getProvider();
  if (!provider) throw new Error("NO_WALLET");
  const res = await provider.connect();
  const key = res?.publicKey?.toString() || provider.publicKey?.toString() || "";
  if (!key) throw new Error("CONNECT_FAILED");
  return key;
}

/** Sign a human-readable unlock message. Returns base64 signature text. */
export async function signUnlockMessage(address: string): Promise<string> {
  const provider = getProvider();
  if (!provider) throw new Error("NO_WALLET");
  const message =
    `LongTail Scout — watchlist unlock\n\n` +
    `Signing this message proves this wallet is yours.\n` +
    `It does not move any funds and costs nothing.\n\n` +
    `Wallet: ${address}\n` +
    `Issued: ${new Date().toISOString()}`;
  const encoded = new TextEncoder().encode(message);
  const signed = await provider.signMessage(encoded, "utf8");
  const sig = signed.signature;
  if (typeof sig === "string") return sig;
  let bin = "";
  sig.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

/* ---------------- JSON-RPC reads ---------------- */

let rpcId = 0;
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(`Solana RPC: ${json.error.message}`);
  return json.result as T;
}

export async function getSolBalance(address: string): Promise<number> {
  const result = await rpc<{ value: number }>("getBalance", [address]);
  return result.value / 1_000_000_000;
}

export interface TokenHolding {
  mint: string;
  amount: number;
  decimals: number;
  program: "spl-token" | "token-2022";
}

interface TokenAccountReply {
  value: Array<{
    account: {
      data: {
        parsed: {
          info: {
            mint: string;
            tokenAmount: { uiAmount: number | null; amount: string; decimals: number };
          };
        };
      };
    };
  }>;
}

async function tokenAccountsFor(address: string, programId: string, label: TokenHolding["program"]): Promise<TokenHolding[]> {
  const result = await rpc<TokenAccountReply>("getTokenAccountsByOwner", [
    address,
    { programId },
    { encoding: "jsonParsed" },
  ]);
  const out: TokenHolding[] = [];
  for (const entry of result.value || []) {
    const info = entry.account?.data?.parsed?.info;
    if (!info) continue;
    const amt = info.tokenAmount;
    const ui = amt.uiAmount ?? Number(amt.amount) / 10 ** amt.decimals;
    if (!ui || ui <= 0) continue;
    out.push({ mint: info.mint, amount: ui, decimals: amt.decimals, program: label });
  }
  return out;
}

/** All non-zero SPL + Token-2022 holdings for a wallet, largest first. */
export async function getTokenHoldings(address: string): Promise<TokenHolding[]> {
  const [classic, t22] = await Promise.all([
    tokenAccountsFor(address, TOKEN_PROGRAM, "spl-token"),
    tokenAccountsFor(address, TOKEN_2022_PROGRAM, "token-2022").catch(() => [] as TokenHolding[]),
  ]);
  return [...classic, ...t22].sort((a, b) => b.amount - a.amount);
}

export function shortAddress(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}
