import { getAddress, numberToHex, type Address, type EIP1193Provider } from 'viem';
import type { NetworkConfig } from './chains';

/**
 * Ligação a carteiras via EIP-6963 (descoberta de várias carteiras instaladas)
 * com fallback para window.ethereum. A Lifeguard NUNCA vê nem guarda chaves privadas:
 * a carteira apenas assina o que o utilizador aprovar.
 */
export interface WalletInfo {
  uuid: string;
  name: string;
  icon?: string;
  rdns?: string;
  provider: EIP1193Provider;
}

interface Eip6963Detail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: EIP1193Provider;
}

export function discoverWallets(onChange: (w: WalletInfo[]) => void): () => void {
  const found = new Map<string, WalletInfo>();
  const handler = (e: Event) => {
    const d = (e as CustomEvent<Eip6963Detail>).detail;
    if (!d?.info?.uuid || !d.provider) return;
    // Só aceitamos ícones em data: URI (a CSP bloqueia imagens externas de qualquer forma).
    const icon = typeof d.info.icon === 'string' && d.info.icon.startsWith('data:image/') ? d.info.icon : undefined;
    found.set(d.info.uuid, {
      uuid: d.info.uuid,
      name: String(d.info.name).slice(0, 40),
      icon,
      rdns: d.info.rdns,
      provider: d.provider,
    });
    onChange([...found.values()]);
  };
  window.addEventListener('eip6963:announceProvider', handler);
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  // Fallback: carteiras antigas que só injetam window.ethereum.
  const t = window.setTimeout(() => {
    const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
    if (found.size === 0 && eth) {
      found.set('legacy', { uuid: 'legacy', name: 'Carteira do browser', provider: eth });
      onChange([...found.values()]);
    }
  }, 600);

  return () => {
    window.removeEventListener('eip6963:announceProvider', handler);
    window.clearTimeout(t);
  };
}

export async function requestAccounts(p: EIP1193Provider): Promise<Address[]> {
  const accs = (await p.request({ method: 'eth_requestAccounts' })) as string[];
  return accs.map((a) => getAddress(a));
}

export async function getWalletChainId(p: EIP1193Provider): Promise<number> {
  const hex = (await p.request({ method: 'eth_chainId' })) as string;
  return Number.parseInt(hex, 16);
}

export async function switchChain(p: EIP1193Provider, n: NetworkConfig): Promise<void> {
  const chainId = numberToHex(n.chainId);
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (e) {
    const code = (e as { code?: number }).code;
    if (code !== 4902) throw e;
    // Rede desconhecida pela carteira: pedir para a adicionar.
    await p.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId,
        chainName: n.name,
        nativeCurrency: { name: n.nativeSymbol, symbol: n.nativeSymbol, decimals: 18 },
        rpcUrls: n.rpcUrls.slice(0, 3),
        blockExplorerUrls: n.explorerUrl ? [n.explorerUrl] : undefined,
      }],
    });
  }
}
