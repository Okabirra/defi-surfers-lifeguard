import { encodePubkey } from './pubkey';
import type { SolCluster } from './rpc';

/** Subconjunto mínimo do Wallet Standard (https://github.com/wallet-standard/wallet-standard) — sem dependências. */
interface StdAccount { address: string; publicKey: Uint8Array; chains: readonly string[] }
interface StdWallet {
  name: string;
  icon: string;
  accounts: readonly StdAccount[];
  chains: readonly string[];
  features: Record<string, unknown>;
}

export interface SolWallet {
  name: string;
  icon: string;
  raw: StdWallet;
}

export interface SolSession {
  wallet: SolWallet;
  account: StdAccount;
  address: string;
}

type Connect = { connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly StdAccount[] }> };
type Disconnect = { disconnect: () => Promise<void> };
type Events = { on: (ev: 'change', cb: (p: { accounts?: readonly StdAccount[] }) => void) => () => void };
type SignAndSend = { signAndSendTransaction: (...i: { account: StdAccount; chain: string; transaction: Uint8Array }[]) => Promise<{ signature: Uint8Array }[]> };
type SignTx = { signTransaction: (...i: { account: StdAccount; chain: string; transaction: Uint8Array }[]) => Promise<{ signedTransaction: Uint8Array }[]> };

const supportsSolana = (w: StdWallet) =>
  w.chains.some((c) => c.startsWith('solana:')) && 'standard:connect' in w.features
  && ('solana:signAndSendTransaction' in w.features || 'solana:signTransaction' in w.features);

/** Descobre carteiras Solana pelo protocolo "register-wallet" do Wallet Standard. */
export function discoverSolWallets(onChange: (w: SolWallet[]) => void): () => void {
  const map = new Map<string, SolWallet>();
  const emit = () => onChange([...map.values()]);
  const register = (...ws: StdWallet[]) => {
    for (const w of ws) if (supportsSolana(w)) map.set(w.name, { name: w.name, icon: w.icon, raw: w });
    emit();
    return () => { for (const w of ws) map.delete(w.name); emit(); };
  };
  const api = Object.freeze({ register, get: () => [...map.values()].map((x) => x.raw), on: () => () => {} });
  type Api = typeof api;

  const onRegister = (e: Event) => {
    const cb = (e as CustomEvent<(a: Api) => void>).detail;
    if (typeof cb === 'function') { try { cb(api); } catch { /* carteira com erro: ignorar */ } }
  };
  window.addEventListener('wallet-standard:register-wallet', onRegister);
  try { window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api })); } catch { /* ignorar */ }
  return () => window.removeEventListener('wallet-standard:register-wallet', onRegister);
}

function pickAccount(accounts: readonly StdAccount[], cluster: SolCluster): StdAccount | undefined {
  return accounts.find((a) => a.chains.includes(cluster.chain)) ?? accounts.find((a) => a.chains.some((c) => c.startsWith('solana:')));
}

export async function connectSol(w: SolWallet, cluster: SolCluster): Promise<SolSession> {
  const feat = w.raw.features['standard:connect'] as Connect | undefined;
  if (!feat) throw new Error('Esta carteira não suporta ligação (standard:connect).');
  const { accounts } = await feat.connect();
  const account = pickAccount(accounts.length ? accounts : w.raw.accounts, cluster);
  if (!account) throw new Error('A carteira não devolveu nenhuma conta Solana.');
  return { wallet: w, account, address: encodePubkey(account.publicKey) };
}

export async function disconnectSol(s: SolSession): Promise<void> {
  const feat = s.wallet.raw.features['standard:disconnect'] as Disconnect | undefined;
  try { await feat?.disconnect(); } catch { /* ignorar */ }
}

/** Avisa quando o utilizador troca de conta/rede dentro da carteira. */
export function watchSol(s: SolSession, cluster: SolCluster, onAccount: (address: string | null) => void): () => void {
  const feat = s.wallet.raw.features['standard:events'] as Events | undefined;
  if (!feat) return () => {};
  return feat.on('change', ({ accounts }) => {
    if (!accounts) return;
    const a = pickAccount(accounts, cluster);
    onAccount(a ? encodePubkey(a.publicKey) : null);
  });
}

export type Sent = { signature: Uint8Array } | { signedTransaction: Uint8Array };

/** Pede à carteira para assinar (e, se possível, enviar). A carteira mostra a transação ao utilizador. */
export async function signAndSend(s: SolSession, cluster: SolCluster, tx: Uint8Array): Promise<Sent> {
  const input = { account: s.account, chain: cluster.chain, transaction: tx };
  const send = s.wallet.raw.features['solana:signAndSendTransaction'] as SignAndSend | undefined;
  if (send) {
    const [out] = await send.signAndSendTransaction(input);
    if (!out) throw new Error('A carteira não devolveu a assinatura.');
    return { signature: out.signature };
  }
  const sign = s.wallet.raw.features['solana:signTransaction'] as SignTx | undefined;
  if (!sign) throw new Error('A carteira não consegue assinar transações Solana.');
  const [out] = await sign.signTransaction(input);
  if (!out) throw new Error('A carteira não devolveu a transação assinada.');
  return { signedTransaction: out.signedTransaction };
}
