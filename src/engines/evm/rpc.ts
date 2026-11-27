import { createPublicClient, fallback, http, type PublicClient } from 'viem';
import { toViemChain, type NetworkConfig } from './chains';

const clientCache = new Map<string, PublicClient>();

/**
 * Cliente de leitura com fallback automático: se um RPC falhar,
 * passa para o seguinte da lista sem o utilizador ter de fazer nada.
 */
export function getPublicClient(n: NetworkConfig): PublicClient {
  const key = `${n.chainId}|${n.rpcUrls.join(',')}`;
  const cached = clientCache.get(key);
  if (cached) return cached;
  const client = createPublicClient({
    chain: toViemChain(n),
    transport: fallback(
      n.rpcUrls.map((u) => http(u, { timeout: 12_000, retryCount: 1 })),
      { rank: false },
    ),
    batch: { multicall: false },
  }) as PublicClient;
  clientCache.set(key, client);
  return client;
}

export interface RpcHealth {
  url: string;
  ok: boolean;
  latencyMs?: number;
  block?: bigint;
  error?: string;
  chainMismatch?: boolean;
}

/** Testa cada RPC: responde? é mesmo a rede certa? quanto demora? */
export async function checkRpcHealth(n: NetworkConfig): Promise<RpcHealth[]> {
  return Promise.all(
    n.rpcUrls.map(async (url): Promise<RpcHealth> => {
      const c = createPublicClient({ transport: http(url, { timeout: 8_000, retryCount: 0 }) });
      const t0 = performance.now();
      try {
        const [chainId, block] = await Promise.all([c.getChainId(), c.getBlockNumber()]);
        const latencyMs = Math.round(performance.now() - t0);
        if (chainId !== n.chainId) {
          return { url, ok: false, latencyMs, chainMismatch: true, error: `Este RPC é da rede ${chainId}, não da ${n.chainId}!` };
        }
        return { url, ok: true, latencyMs, block };
      } catch (e) {
        return { url, ok: false, error: shortError(e) };
      }
    }),
  );
}

export function shortError(e: unknown): string {
  if (e && typeof e === 'object') {
    const anyE = e as { shortMessage?: string; message?: string };
    if (anyE.shortMessage) return anyE.shortMessage;
    if (anyE.message) return anyE.message.split('\n')[0] ?? 'Erro desconhecido';
  }
  return String(e);
}

// ---------------------------------------------------------------------------
// Verificação cruzada: o mesmo pedido a RPCs independentes (hosts diferentes).
// Protege contra um RPC malicioso/comprometido que minta sobre o estado.
// ---------------------------------------------------------------------------

export interface CrossCheck<T> {
  /** Resultado do primeiro RPC que respondeu. */
  value: T;
  /** Quantos RPCs independentes responderam. */
  responded: number;
  /** true se ≥2 responderam e todos concordam. */
  verified: boolean;
  /** true se ≥2 responderam e há divergência. */
  disagree: boolean;
  detail: string;
}

function pickIndependentUrls(n: NetworkConfig, max = 3): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of n.rpcUrls) {
    let host: string;
    try { host = new URL(u).hostname; } catch { continue; }
    if (seen.has(host)) continue;
    seen.add(host);
    out.push(u);
    if (out.length >= max) break;
  }
  return out;
}

function singleClient(n: NetworkConfig, url: string): PublicClient {
  return createPublicClient({
    chain: toViemChain({ ...n, rpcUrls: [url] }),
    transport: http(url, { timeout: 12_000, retryCount: 1 }),
  }) as PublicClient;
}

/**
 * Executa `fn` em até 3 RPCs de hosts diferentes e compara o resumo (`key`) dos resultados.
 * Lança erro apenas se TODOS falharem.
 */
export async function runCrossChecked<T>(
  n: NetworkConfig,
  fn: (c: PublicClient) => Promise<T>,
  key: (v: T) => unknown,
): Promise<CrossCheck<T>> {
  const urls = pickIndependentUrls(n);
  const settled = await Promise.allSettled(urls.map((u) => fn(singleClient(n, u))));
  const ok: { url: string; v: T }[] = [];
  const errors: string[] = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') ok.push({ url: urls[i]!, v: s.value });
    else errors.push(shortError(s.reason));
  });
  if (ok.length === 0) throw new Error(errors[0] ?? 'Nenhum RPC respondeu.');
  const ser = (v: T) => JSON.stringify(key(v), (_, x) => (typeof x === 'bigint' ? x.toString() : x));
  const first = ser(ok[0]!.v);
  const disagree = ok.some((o) => ser(o.v) !== first);
  let detail: string;
  if (ok.length < 2) detail = 'Só um RPC respondeu — não foi possível confirmar com uma segunda fonte independente.';
  else if (disagree) detail = 'Os RPCs deram respostas DIFERENTES. Um deles pode estar desatualizado ou ser malicioso.';
  else detail = `${ok.length} RPCs independentes deram a mesma resposta.`;
  return { value: ok[0]!.v, responded: ok.length, verified: ok.length >= 2 && !disagree, disagree, detail };
}
