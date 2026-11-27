import { isAddress, pad, parseAbi, type Address, type Hex, type PublicClient } from 'viem';

/** keccak256("Approval(address,address,uint256)") */
export const APPROVAL_TOPIC = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925' as const;

export interface RawLog { address: string; topics: string[]; data: string; blockNumber: string; logIndex?: string }
export interface ApprovalPair { token: Address; spender: Address; blockNumber: bigint; logIndex: bigint }

/**
 * A partir dos eventos Approval do dono, fica com o mais recente de cada par (token, spender).
 * Ignora os de NFTs (têm 4 tópicos) e lixo mal formado — os dados vêm de um serviço externo.
 */
export function latestApprovals(logs: RawLog[], owner: Address): ApprovalPair[] {
  const ownerTopic = pad(owner.toLowerCase() as Hex, { size: 32 }).toLowerCase();
  const best = new Map<string, ApprovalPair>();
  for (const l of logs) {
    if (!l || !Array.isArray(l.topics) || l.topics.length !== 3) continue;
    if (String(l.topics[0]).toLowerCase() !== APPROVAL_TOPIC || String(l.topics[1]).toLowerCase() !== ownerTopic) continue;
    const spenderHex = `0x${String(l.topics[2]).slice(-40)}`;
    if (!isAddress(l.address, { strict: false }) || !isAddress(spenderHex, { strict: false })) continue;
    let block: bigint; let idx: bigint;
    try { block = BigInt(l.blockNumber); idx = BigInt(l.logIndex && l.logIndex !== '0x' ? l.logIndex : 0); } catch { continue; }
    const token = l.address.toLowerCase() as Address; const spender = spenderHex.toLowerCase() as Address;
    const key = `${token}:${spender}`;
    const prev = best.get(key);
    if (!prev || block > prev.blockNumber || (block === prev.blockNumber && idx > prev.logIndex)) best.set(key, { token, spender, blockNumber: block, logIndex: idx });
  }
  return [...best.values()].sort((a, b) => (b.blockNumber > a.blockNumber ? 1 : b.blockNumber < a.blockNumber ? -1 : 0));
}

/** Descarrega os eventos Approval do dono pela API Etherscan V2 (precisa da chave gratuita do utilizador). */
export async function fetchApprovalLogs(chainId: number, owner: Address, apiKey: string, signal?: AbortSignal): Promise<RawLog[]> {
  if (!apiKey) throw new Error('Precisas de uma chave Etherscan gratuita (Definições) para listar as aprovações.');
  const all: RawLog[] = [];
  for (let page = 1; page <= 5; page++) {
    const url = new URL('https://api.etherscan.io/v2/api');
    const q: Record<string, string> = {
      chainid: String(chainId), module: 'logs', action: 'getLogs', fromBlock: '0', toBlock: 'latest',
      topic0: APPROVAL_TOPIC, topic0_1_opr: 'and', topic1: pad(owner.toLowerCase() as Hex, { size: 32 }),
      page: String(page), offset: '1000', apikey: apiKey,
    };
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!res.ok) throw new Error(`Etherscan respondeu HTTP ${res.status}`);
    const j = (await res.json()) as { status?: string; message?: string; result?: unknown };
    if (j.status !== '1') {
      if (typeof j.message === 'string' && /no records/i.test(j.message)) break;
      throw new Error(typeof j.result === 'string' ? j.result : j.message ?? 'Resposta inesperada do Etherscan.');
    }
    if (!Array.isArray(j.result)) break;
    all.push(...(j.result as RawLog[]));
    if (j.result.length < 1000) break;
  }
  return all;
}

export interface ActiveApproval {
  token: Address; spender: Address; allowance: bigint; unlimited: boolean; symbol: string; decimals: number;
}

const ABI = parseAbi([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
]);

/** Lê o valor atual de cada aprovação (o que conta é o estado agora, não o último evento). */
export async function activeApprovals(client: PublicClient, owner: Address, pairs: ApprovalPair[], signal?: AbortSignal): Promise<ActiveApproval[]> {
  const out: ActiveApproval[] = [];
  const limited = pairs.slice(0, 300);
  for (let i = 0; i < limited.length; i += 10) {
    if (signal?.aborted) break;
    const batch = limited.slice(i, i + 10);
    const res = await Promise.all(batch.map(async (p) => {
      try {
        const allowance = await client.readContract({ address: p.token, abi: ABI, functionName: 'allowance', args: [owner, p.spender] });
        if (allowance === 0n) return null;
        const [symbol, decimals] = await Promise.all([
          client.readContract({ address: p.token, abi: ABI, functionName: 'symbol' }).catch(() => '???'),
          client.readContract({ address: p.token, abi: ABI, functionName: 'decimals' }).catch(() => 18),
        ]);
        return { token: p.token, spender: p.spender, allowance, unlimited: allowance >= 2n ** 200n,
          symbol: typeof symbol === 'string' && symbol.length < 24 ? symbol : '???', decimals: typeof decimals === 'number' ? decimals : 18 } satisfies ActiveApproval;
      } catch { return null; }
    }));
    for (const r of res) if (r) out.push(r);
  }
  return out;
}
