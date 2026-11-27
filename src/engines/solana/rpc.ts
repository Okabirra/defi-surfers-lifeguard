import { fromBase64 } from './message';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './pubkey';

export interface SolCluster {
  id: 'mainnet-beta' | 'devnet' | 'testnet';
  name: string;
  /** Identificador de cadeia usado pelo Wallet Standard. */
  chain: 'solana:mainnet' | 'solana:devnet' | 'solana:testnet';
  rpcUrls: string[];
  explorerSuffix: string;
  testnet: boolean;
}

export const CLUSTERS: SolCluster[] = [
  { id: 'mainnet-beta', name: 'Solana Mainnet', chain: 'solana:mainnet', rpcUrls: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'], explorerSuffix: '', testnet: false },
  { id: 'devnet', name: 'Solana Devnet (testes)', chain: 'solana:devnet', rpcUrls: ['https://api.devnet.solana.com'], explorerSuffix: '?cluster=devnet', testnet: true },
];

export function explorerUrl(c: SolCluster, kind: 'tx' | 'address', id: string): string {
  return `https://explorer.solana.com/${kind}/${id}${c.explorerSuffix}`;
}

export class RpcError extends Error {
  constructor(message: string, readonly code?: number) { super(message); }
}

const TIMEOUT_MS = 12_000;

async function callOne(url: string, method: string, params: unknown[], signal?: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!res.ok) {
      const hint = res.status === 403 || res.status === 429
        ? ' — os RPCs públicos gratuitos limitam/bloqueiam pedidos de browsers. Configura um RPC próprio gratuito (ex.: Helius, QuickNode, Alchemy) no campo "RPC personalizado".'
        : '';
      throw new Error(`RPC respondeu HTTP ${res.status}${hint}`);
    }
    const json = (await res.json()) as { result?: unknown; error?: { code: number; message: string } };
    if (json.error) throw new RpcError(json.error.message, json.error.code);
    if (!('result' in json)) throw new RpcError('Resposta RPC inválida.');
    return json.result;
  } finally { clearTimeout(t); }
}

/**
 * Chama o primeiro RPC que responder. Erros "da própria chamada" (ex.: conta inexistente) não mudam de RPC;
 * só falhas de rede/HTTP é que tentam o seguinte.
 */
export async function rpc<T>(urls: string[], method: string, params: unknown[] = [], signal?: AbortSignal): Promise<T> {
  let last: unknown;
  for (const u of urls) {
    try {
      return (await callOne(u, method, params, signal)) as T;
    } catch (e) {
      if (e instanceof RpcError && e.code !== undefined) throw e; // erro JSON-RPC: a resposta é essa
      if (signal?.aborted) throw e;
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error('Nenhum RPC respondeu.');
}

export interface RawAccount { lamports: number; owner: string; executable: boolean; data: Uint8Array; rentEpoch?: number }

type AccountInfoResp = { value: null | { lamports: number; owner: string; executable: boolean; data: [string, string]; rentEpoch?: number } };
const toAccount = (v: NonNullable<AccountInfoResp['value']>): RawAccount => ({
  lamports: v.lamports, owner: v.owner, executable: v.executable, data: fromBase64(v.data[0]), rentEpoch: v.rentEpoch,
});

export async function getAccount(urls: string[], address: string, signal?: AbortSignal): Promise<RawAccount | null> {
  const r = await rpc<AccountInfoResp>(urls, 'getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }], signal);
  return r.value ? toAccount(r.value) : null;
}

export async function getAccounts(urls: string[], addresses: string[], signal?: AbortSignal): Promise<(RawAccount | null)[]> {
  const out: (RawAccount | null)[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100);
    const r = await rpc<{ value: AccountInfoResp['value'][] }>(urls, 'getMultipleAccounts', [chunk, { encoding: 'base64', commitment: 'confirmed' }], signal);
    out.push(...r.value.map((v) => (v ? toAccount(v) : null)));
  }
  return out;
}

export const getBalance = async (urls: string[], address: string, signal?: AbortSignal): Promise<bigint> =>
  BigInt((await rpc<{ value: number }>(urls, 'getBalance', [address, { commitment: 'confirmed' }], signal)).value);

export const getLatestBlockhash = async (urls: string[], signal?: AbortSignal) =>
  (await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(urls, 'getLatestBlockhash', [{ commitment: 'confirmed' }], signal)).value;

export interface TokenAccountInfo {
  pubkey: string;
  program: string;
  mint: string;
  amount: bigint;
  decimals: number;
  uiAmount: string;
  delegate?: string;
  delegatedAmount?: bigint;
  state: string;
  isNative: boolean;
  lamports: number;
}

interface ParsedTokenResp {
  value: {
    pubkey: string;
    account: { lamports: number; data: { parsed: { info: {
      mint: string; state: string; isNative: boolean; delegate?: string;
      delegatedAmount?: { amount: string };
      tokenAmount: { amount: string; decimals: number; uiAmountString: string };
    } } } };
  }[];
}

/** Todas as contas de token (SPL Token e Token-2022) da carteira. */
export async function getTokenAccounts(urls: string[], owner: string, signal?: AbortSignal): Promise<TokenAccountInfo[]> {
  const all: TokenAccountInfo[] = [];
  for (const program of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const r = await rpc<ParsedTokenResp>(urls, 'getTokenAccountsByOwner', [owner, { programId: program }, { encoding: 'jsonParsed', commitment: 'confirmed' }], signal);
    for (const v of r.value) {
      const i = v.account.data.parsed.info;
      all.push({
        pubkey: v.pubkey, program, mint: i.mint, amount: BigInt(i.tokenAmount.amount), decimals: i.tokenAmount.decimals,
        uiAmount: i.tokenAmount.uiAmountString, delegate: i.delegate,
        delegatedAmount: i.delegatedAmount ? BigInt(i.delegatedAmount.amount) : undefined,
        state: i.state, isNative: i.isNative, lamports: v.account.lamports,
      });
    }
  }
  return all;
}

export interface SimResult {
  err: unknown;
  logs: string[];
  unitsConsumed?: number;
  accounts: (RawAccount | null)[];
  innerInstructions: { index: number; instructions: { programIdIndex: number; accounts: number[]; data: string }[] }[];
}

export async function simulateTransaction(urls: string[], txBase64: string, addresses: string[], signal?: AbortSignal): Promise<SimResult> {
  const r = await rpc<{ value: {
    err: unknown; logs: string[] | null; unitsConsumed?: number;
    accounts: AccountInfoResp['value'][] | null;
    innerInstructions?: SimResult['innerInstructions'] | null;
  } }>(urls, 'simulateTransaction', [txBase64, {
    encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed',
    accounts: { encoding: 'base64', addresses }, innerInstructions: true,
  }], signal);
  return {
    err: r.value.err,
    logs: r.value.logs ?? [],
    unitsConsumed: r.value.unitsConsumed,
    accounts: (r.value.accounts ?? []).map((v) => (v ? toAccount(v) : null)),
    innerInstructions: r.value.innerInstructions ?? [],
  };
}

export const getFeeForMessage = async (urls: string[], messageBase64: string, signal?: AbortSignal): Promise<bigint | null> => {
  const r = await rpc<{ value: number | null }>(urls, 'getFeeForMessage', [messageBase64, { commitment: 'confirmed' }], signal);
  return r.value === null ? null : BigInt(r.value);
};

export const sendRawTransaction = (urls: string[], txBase64: string, signal?: AbortSignal) =>
  rpc<string>(urls, 'sendTransaction', [txBase64, { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }], signal);

export interface SigStatus { slot: number; confirmationStatus?: string; err: unknown }
export async function getSignatureStatus(urls: string[], sig: string, signal?: AbortSignal): Promise<SigStatus | null> {
  const r = await rpc<{ value: (SigStatus | null)[] }>(urls, 'getSignatureStatuses', [[sig], { searchTransactionHistory: true }], signal);
  return r.value[0] ?? null;
}

export async function checkHealth(urls: string[]): Promise<{ ok: boolean; version?: string; slot?: number; ms: number; error?: string }> {
  const t0 = performance.now();
  try {
    const [v, slot] = await Promise.all([
      rpc<{ 'solana-core': string }>(urls, 'getVersion'),
      rpc<number>(urls, 'getSlot', [{ commitment: 'confirmed' }]),
    ]);
    return { ok: true, version: v['solana-core'], slot, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { ok: false, ms: Math.round(performance.now() - t0), error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getEpoch(urls: string[], signal?: AbortSignal): Promise<{ epoch: number; slot: number }> {
  const r = await rpc<{ epoch: number; absoluteSlot: number }>(urls, 'getEpochInfo', [{ commitment: 'confirmed' }], signal);
  return { epoch: r.epoch, slot: r.absoluteSlot };
}

/** Contas de um programa filtradas por tamanho e por bytes numa posição (memcmp). */
export async function getProgramAccounts(
  urls: string[], program: string, filters: ({ dataSize: number } | { memcmp: { offset: number; bytes: string } })[], signal?: AbortSignal,
): Promise<{ pubkey: string; account: RawAccount }[]> {
  const r = await rpc<{ pubkey: string; account: NonNullable<AccountInfoResp['value']> }[]>(
    urls, 'getProgramAccounts', [program, { encoding: 'base64', commitment: 'confirmed', filters }], signal);
  return r.map((x) => ({ pubkey: x.pubkey, account: toAccount(x.account) }));
}
