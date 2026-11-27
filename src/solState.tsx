import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CLUSTERS, type SolCluster } from './engines/solana/rpc';
import {
  connectSol, disconnectSol, discoverSolWallets, watchSol,
  type SolSession, type SolWallet,
} from './engines/solana/wallet';
import { encodePubkey } from './engines/solana/pubkey';
import { useApp } from './state';

interface SolState {
  cluster: SolCluster;
  setClusterId: (id: SolCluster['id']) => void;
  rpcUrls: string[];
  customRpcOk: boolean;
  customRpc: string;
  wallets: SolWallet[];
  session?: SolSession;
  address?: string;
  connect: (w: SolWallet) => Promise<void>;
  disconnect: () => void;
}

const Ctx = createContext<SolState | null>(null);

export function useSol(): SolState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSol fora do SolanaProvider');
  return v;
}

/** Só aceita RPCs https públicos (evita enviar pedidos por http ou para esquemas estranhos). */
export function validCustomRpc(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

export function SolanaProvider({ children }: { children: ReactNode }) {
  const { settings, toast } = useApp();
  const [clusterId, setClusterId] = useState<SolCluster['id']>('mainnet-beta');
  const [wallets, setWallets] = useState<SolWallet[]>([]);
  const [session, setSession] = useState<SolSession>();
  const cluster = CLUSTERS.find((c) => c.id === clusterId) ?? CLUSTERS[0]!;

  useEffect(() => discoverSolWallets(setWallets), []);

  const customRpc = settings.solRpcs[cluster.id] ?? '';
  const customRpcOk = customRpc !== '' && validCustomRpc(customRpc);
  const rpcUrls = useMemo(
    () => (customRpcOk ? [customRpc, ...cluster.rpcUrls] : cluster.rpcUrls),
    [customRpcOk, customRpc, cluster],
  );

  const disconnect = useCallback(() => {
    setSession((s) => { if (s) void disconnectSol(s); return undefined; });
  }, []);

  const connect = useCallback(async (w: SolWallet) => {
    setSession(await connectSol(w, cluster));
  }, [cluster]);

  // Mudança de conta feita dentro da carteira.
  useEffect(() => {
    if (!session) return;
    return watchSol(session, cluster, (addr) => {
      if (!addr) { setSession(undefined); return; }
      const acc = session.wallet.raw.accounts.find((a) => encodePubkey(a.publicKey) === addr);
      if (acc) {
        setSession({ ...session, account: acc, address: addr });
        toast('info', 'Conta Solana alterada na carteira.');
      }
    });
  }, [session, cluster, toast]);

  const value: SolState = {
    cluster, setClusterId, rpcUrls, customRpcOk, customRpc, wallets, session, address: session?.address, connect, disconnect,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
