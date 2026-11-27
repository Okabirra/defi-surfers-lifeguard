import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Address, EIP1193Provider } from 'viem';
import { mergeNetworks, type NetworkConfig } from './engines/evm/chains';
import { discoverWallets, getWalletChainId, requestAccounts, type WalletInfo } from './engines/evm/wallet';
import {
  loadHistory, loadProfiles, loadSettings, saveHistory, saveProfiles, saveSettings,
  type HistoryEntry, type ProtocolProfile, type Settings,
} from './lib/storage';

export type Tab = 'guide' | 'console' | 'recipes' | 'solana' | 'protocols' | 'history' | 'settings';

export interface Toast {
  id: number;
  kind: 'ok' | 'info' | 'warn' | 'error';
  text: string;
}

interface AppState {
  tab: Tab;
  setTab: (t: Tab) => void;
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  networks: NetworkConfig[];
  profiles: ProtocolProfile[];
  setProfiles: (p: ProtocolProfile[]) => void;
  history: HistoryEntry[];
  addHistory: (h: HistoryEntry) => void;
  updateHistory: (id: string, patch: Partial<HistoryEntry>) => void;
  // carteira
  wallets: WalletInfo[];
  provider?: EIP1193Provider;
  walletName?: string;
  account?: Address;
  walletChainId?: number;
  connect: (w: WalletInfo) => Promise<void>;
  disconnect: () => void;
  refreshWalletChain: () => Promise<void>;
  // perfil aberto na consola
  openProfileId?: string;
  openProfile: (id?: string) => void;
  // notificações
  toasts: Toast[];
  toast: (kind: Toast['kind'], text: string) => void;
  dismissToast: (id: number) => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp fora do AppProvider');
  return v;
}

let toastSeq = 0;

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [tab, setTab] = useState<Tab>(() => (loadSettings().guideDone ? 'console' : 'guide'));
  const [profiles, setProfilesState] = useState<ProtocolProfile[]>(loadProfiles);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [wallets, setWallets] = useState<WalletInfo[]>([]);
  const [provider, setProvider] = useState<EIP1193Provider>();
  const [walletName, setWalletName] = useState<string>();
  const [account, setAccount] = useState<Address>();
  const [walletChainId, setWalletChainId] = useState<number>();
  const [openProfileId, setOpenProfileId] = useState<string>();
  const [toasts, setToasts] = useState<Toast[]>([]);

  const networks = useMemo(
    () => mergeNetworks(settings.customNetworks, settings.extraRpcs),
    [settings.customNetworks, settings.extraRpcs],
  );

  useEffect(() => discoverWallets(setWallets), []);

  useEffect(() => {
    document.documentElement.dataset.motion = settings.reduceMotion ? 'reduced' : 'full';
  }, [settings.reduceMotion]);

  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++toastSeq;
    setToasts((t) => [...t, { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 5000);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const setProfiles = useCallback((p: ProtocolProfile[]) => {
    setProfilesState(p);
    saveProfiles(p);
  }, []);

  const addHistory = useCallback((h: HistoryEntry) => {
    setHistory((list) => {
      const next = [h, ...list];
      saveHistory(next);
      return next;
    });
  }, []);
  const updateHistory = useCallback((id: string, patch: Partial<HistoryEntry>) => {
    setHistory((list) => {
      const next = list.map((h) => (h.id === id ? { ...h, ...patch } : h));
      saveHistory(next);
      return next;
    });
  }, []);

  const connect = useCallback(async (w: WalletInfo) => {
    const accs = await requestAccounts(w.provider);
    if (!accs[0]) throw new Error('A carteira não devolveu nenhuma conta.');
    setProvider(w.provider);
    setWalletName(w.name);
    setAccount(accs[0]);
    setWalletChainId(await getWalletChainId(w.provider));
  }, []);

  const disconnect = useCallback(() => {
    setProvider(undefined);
    setAccount(undefined);
    setWalletChainId(undefined);
    setWalletName(undefined);
  }, []);

  const refreshWalletChain = useCallback(async () => {
    if (provider) setWalletChainId(await getWalletChainId(provider));
  }, [provider]);

  // Reage a mudanças feitas diretamente na carteira.
  useEffect(() => {
    if (!provider?.on) return;
    const onAcc = (accs: string[]) => {
      if (!accs?.length) disconnect();
      else setAccount(accs[0] as Address);
    };
    const onChain = (hex: string) => setWalletChainId(Number.parseInt(hex, 16));
    provider.on('accountsChanged', onAcc as never);
    provider.on('chainChanged', onChain as never);
    return () => {
      provider.removeListener?.('accountsChanged', onAcc as never);
      provider.removeListener?.('chainChanged', onChain as never);
    };
  }, [provider, disconnect]);

  const openProfile = useCallback((id?: string) => {
    setOpenProfileId(id);
    setTab('console');
  }, []);

  const value: AppState = {
    tab, setTab, settings, updateSettings, networks, profiles, setProfiles,
    history, addHistory, updateHistory, wallets, provider, walletName, account,
    walletChainId, connect, disconnect, refreshWalletChain, openProfileId, openProfile,
    toasts, toast, dismissToast,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
