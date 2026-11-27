import {
  arbitrum, avalanche, base, berachain, blast, bsc, gnosis, hyperEvm, linea, mainnet,
  mantle, optimism, polygon, rootstock, scroll, sepolia, sonic, unichain, zksync,
} from 'viem/chains';
import { defineChain, type Chain } from 'viem';

/** Rede EVM tal como a Lifeguard a usa (definição viem + metadados próprios). */
export interface NetworkConfig {
  chainId: number;
  name: string;
  nativeSymbol: string;
  rpcUrls: string[];
  explorerUrl?: string;
  testnet?: boolean;
  custom?: boolean;
}

const PRESET_CHAINS: Chain[] = [
  mainnet, arbitrum, base, optimism, polygon, bsc, avalanche, linea, scroll, zksync,
  mantle, gnosis, sonic, berachain, unichain, blast, hyperEvm, rootstock, sepolia,
];

/** RPCs públicos extra para ter alternativas se o RPC principal falhar. */
const EXTRA_RPCS: Record<number, string[]> = {
  1: ['https://ethereum-rpc.publicnode.com'],
  42161: ['https://arbitrum-one-rpc.publicnode.com'],
  8453: ['https://base-rpc.publicnode.com'],
  10: ['https://optimism-rpc.publicnode.com'],
  137: ['https://polygon-bor-rpc.publicnode.com'],
  56: ['https://bsc-rpc.publicnode.com'],
  43114: ['https://avalanche-c-chain-rpc.publicnode.com'],
  11155111: ['https://ethereum-sepolia-rpc.publicnode.com'],
};

export const PRESET_NETWORKS: NetworkConfig[] = PRESET_CHAINS.map((c) => ({
  chainId: c.id,
  name: c.name,
  nativeSymbol: c.nativeCurrency.symbol,
  rpcUrls: unique([...(c.rpcUrls.default.http ?? []), ...(EXTRA_RPCS[c.id] ?? [])]),
  explorerUrl: c.blockExplorers?.default.url,
  testnet: Boolean(c.testnet),
}));

function unique(list: string[]): string[] {
  return [...new Set(list.filter(Boolean))];
}

/** Junta presets + redes personalizadas + RPCs extra do utilizador. */
export function mergeNetworks(
  custom: NetworkConfig[],
  extraRpcs: Record<number, string[]>,
): NetworkConfig[] {
  const map = new Map<number, NetworkConfig>();
  for (const n of [...PRESET_NETWORKS, ...custom]) map.set(n.chainId, { ...n });
  for (const [id, urls] of Object.entries(extraRpcs)) {
    const n = map.get(Number(id));
    // Os RPCs do utilizador vêm primeiro: normalmente são privados e mais fiáveis.
    if (n) n.rpcUrls = unique([...urls, ...n.rpcUrls]);
  }
  return [...map.values()];
}

export function toViemChain(n: NetworkConfig): Chain {
  return defineChain({
    id: n.chainId,
    name: n.name,
    nativeCurrency: { name: n.nativeSymbol, symbol: n.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: n.rpcUrls } },
    blockExplorers: n.explorerUrl
      ? { default: { name: 'Explorer', url: n.explorerUrl } }
      : undefined,
    testnet: n.testnet,
  });
}

export function explorerLink(
  n: NetworkConfig | undefined,
  kind: 'address' | 'tx',
  value: string,
): string | undefined {
  if (!n?.explorerUrl) return undefined;
  return `${n.explorerUrl.replace(/\/+$/, '')}/${kind}/${value}`;
}

/** Valida um URL de RPC: só HTTPS (ou http://localhost para nós próprios). */
export function validateRpcUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return 'URL inválido.';
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
    return 'Usa apenas HTTPS (http só é aceite para localhost / nó próprio).';
  }
  if (u.username || u.password) return 'Não incluas credenciais no URL.';
  return null;
}
