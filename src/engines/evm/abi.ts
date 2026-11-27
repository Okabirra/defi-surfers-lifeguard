import type { Abi, AbiFunction, AbiParameter } from 'viem';
import { toFunctionSignature } from 'viem';

export type AbiSource = 'sourcify' | 'etherscan' | 'manual' | 'standard';

export interface AbiResult {
  abi: Abi;
  source: AbiSource;
  /** Nome do contrato quando a fonte o indica. */
  contractName?: string;
  /** Tipo de verificação do Sourcify: 'exact_match' (perfeita) ou 'match' (parcial/metadados diferentes). */
  match?: string;
  /** Bloco em que o contrato foi criado (quando a fonte o indica). */
  deploymentBlock?: bigint;
}

const MAX_ABI_BYTES = 2_000_000;

/**
 * Valida estruturalmente uma ABI (vinda de colagem manual, import ou API).
 * Nunca confiamos em dados externos sem verificar a forma.
 */
export function parseAbi(input: unknown): Abi {
  let data: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_ABI_BYTES) throw new Error('ABI demasiado grande.');
    const trimmed = input.trim();
    if (!trimmed) throw new Error('A ABI está vazia.');
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new Error('A ABI não é JSON válido. Copia o texto completo, começando em "[" e terminando em "]".');
    }
  }
  // Aceita também artefactos Hardhat/Foundry ({ abi: [...] }).
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray((data as { abi?: unknown }).abi)) {
    data = (data as { abi: unknown }).abi;
  }
  if (!Array.isArray(data)) throw new Error('A ABI tem de ser uma lista (array) JSON.');
  const allowed = new Set(['function', 'event', 'error', 'constructor', 'fallback', 'receive']);
  data.forEach((item, i) => {
    if (!item || typeof item !== 'object') throw new Error(`Entrada ${i} da ABI inválida.`);
    const t = (item as { type?: unknown }).type ?? 'function';
    if (typeof t !== 'string' || !allowed.has(t)) throw new Error(`Entrada ${i}: tipo "${String(t)}" desconhecido.`);
    if (t === 'function') {
      const f = item as Partial<AbiFunction>;
      if (typeof f.name !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(f.name)) {
        throw new Error(`Entrada ${i}: nome de função inválido.`);
      }
      checkParams(f.inputs ?? [], `${f.name} (inputs)`);
      checkParams(f.outputs ?? [], `${f.name} (outputs)`);
    }
  });
  return data.map((item) => ({ type: 'function', ...item })) as Abi;
}

function checkParams(params: unknown, ctx: string, depth = 0): void {
  if (depth > 8) throw new Error(`${ctx}: estrutura demasiado profunda.`);
  if (!Array.isArray(params)) throw new Error(`${ctx}: parâmetros inválidos.`);
  for (const p of params as AbiParameter[]) {
    if (!p || typeof p.type !== 'string' || !/^[a-z0-9\[\]()]+$/.test(p.type)) {
      throw new Error(`${ctx}: tipo de parâmetro inválido.`);
    }
    const comps = (p as { components?: unknown }).components;
    if (comps !== undefined) checkParams(comps, ctx, depth + 1);
  }
}

export function getFunctions(abi: Abi): AbiFunction[] {
  return abi.filter((x): x is AbiFunction => x.type === 'function');
}

export function isReadFn(f: AbiFunction): boolean {
  return f.stateMutability === 'view' || f.stateMutability === 'pure';
}

export function fnSignature(f: AbiFunction): string {
  return toFunctionSignature(f);
}

/** Junta duas ABIs (proxy + implementação) sem duplicar funções. */
export function mergeAbis(a: Abi, b: Abi): Abi {
  const seen = new Set<string>();
  const out: Abi[number][] = [];
  for (const item of [...b, ...a]) {
    const key = item.type === 'function' ? `f:${toFunctionSignature(item)}`
      : item.type === 'event' || item.type === 'error' ? `${item.type}:${item.name}:${JSON.stringify(item.inputs)}`
      : item.type;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out as Abi;
}

const FETCH_TIMEOUT_MS = 10_000;

/** fetch com tempo limite e cancelamento externo: nunca fica "a carregar" para sempre. */
async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_ABI_BYTES * 3) throw new Error('Resposta demasiado grande.');
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Sourcify: verificação descentralizada e aberta, sem chave de API. */
export async function fetchAbiSourcify(chainId: number, address: string, signal?: AbortSignal): Promise<AbiResult | null> {
  try {
    const data = (await fetchJson(
      `https://sourcify.dev/server/v2/contract/${chainId}/${address}?fields=abi,compilation,deployment`,
      signal,
    )) as { abi?: unknown; compilation?: { name?: string }; match?: string; runtimeMatch?: string; deployment?: { blockNumber?: string } };
    if (!data?.abi) return null;
    const bn = data.deployment?.blockNumber;
    return {
      abi: parseAbi(data.abi), source: 'sourcify', contractName: data.compilation?.name,
      match: data.match ?? data.runtimeMatch,
      deploymentBlock: bn && /^\d+$/.test(bn) ? BigInt(bn) : undefined,
    };
  } catch {
    return null;
  }
}

/** Etherscan API V2 (multi-chain). Opcional: precisa da chave gratuita do utilizador. */
export async function fetchAbiEtherscan(chainId: number, address: string, apiKey: string, signal?: AbortSignal): Promise<AbiResult | null> {
  if (!apiKey) return null;
  try {
    const url = new URL('https://api.etherscan.io/v2/api');
    url.searchParams.set('chainid', String(chainId));
    url.searchParams.set('module', 'contract');
    url.searchParams.set('action', 'getsourcecode');
    url.searchParams.set('address', address);
    url.searchParams.set('apikey', apiKey);
    const data = (await fetchJson(url.toString(), signal)) as {
      status?: string;
      result?: Array<{ ABI?: string; ContractName?: string }>;
    };
    const r = data.result?.[0];
    if (data.status !== '1' || !r?.ABI || r.ABI.startsWith('Contract source code not verified')) return null;
    return { abi: parseAbi(r.ABI), source: 'etherscan', contractName: r.ContractName || undefined };
  } catch {
    return null;
  }
}

export async function fetchAbi(
  chainId: number,
  address: string,
  etherscanKey: string,
  signal?: AbortSignal,
): Promise<AbiResult | null> {
  return (
    (await fetchAbiSourcify(chainId, address, signal)) ??
    (await fetchAbiEtherscan(chainId, address, etherscanKey, signal))
  );
}
