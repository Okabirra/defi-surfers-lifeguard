import { base58 } from '@scure/base';
import { compileLegacyMessage, MAX_TX_SIZE, toUnsignedTransaction, type Instruction } from './message';
import { SYSVAR_CLOCK, SYSVAR_STAKE_HISTORY, STAKE_PROGRAM, encodePubkey } from './pubkey';
import type { SolCluster, TokenAccountInfo } from './rpc';
import { closeAccountIx, revokeIx } from './spl';
import type { SolPlan } from './tx';

const U64_MAX = 18446744073709551615n;

/* ------------------------------------------------------------------ */
/* Limpeza de contas de token                                          */
/* ------------------------------------------------------------------ */

export interface CleanupSummary {
  revokes: TokenAccountInfo[];
  closes: TokenAccountInfo[];
  /** SOL (lamports) devolvidos ao fechar. */
  rentBack: bigint;
}

export function summarizeCleanup(tokens: TokenAccountInfo[]): CleanupSummary {
  const revokes = tokens.filter((t) => t.delegate && (t.delegatedAmount ?? 0n) > 0n && t.state !== 'frozen');
  const closes = tokens.filter((t) => t.amount === 0n && t.state !== 'frozen' && !t.isNative);
  return { revokes, closes, rentBack: closes.reduce((n, t) => n + BigInt(t.lamports), 0n) };
}

/** Quantas instruções cabem numa transação (1232 bytes), medido com a serialização real. */
function fitsInTx(wallet: string, ixs: Instruction[]): boolean {
  try {
    toUnsignedTransaction(compileLegacyMessage(wallet, base58.encode(new Uint8Array(32)), ixs));
    return true;
  } catch { return false; }
}

export function planTokenCleanup(
  wallet: string, tokens: TokenAccountInfo[], cluster: SolCluster, rpcUrls: string[],
): SolPlan[] {
  const { revokes, closes } = summarizeCleanup(tokens);
  // Contas com delegação ativa são revogadas primeiro; as vazias a seguir. Uma conta vazia com delegado pode ser fechada diretamente.
  const revokeIds = new Set(revokes.filter((t) => t.amount > 0n).map((t) => t.pubkey));
  const items: { ix: Instruction; t: TokenAccountInfo; kind: 'revoke' | 'close' }[] = [
    ...revokes.filter((t) => revokeIds.has(t.pubkey)).map((t) => ({ ix: revokeIx(t.program, t.pubkey, wallet), t, kind: 'revoke' as const })),
    ...closes.map((t) => ({ ix: closeAccountIx(t.program, t.pubkey, wallet, wallet), t, kind: 'close' as const })),
  ];
  const plans: SolPlan[] = [];
  let batch: typeof items = [];
  const flush = () => {
    if (!batch.length) return;
    const nR = batch.filter((b) => b.kind === 'revoke').length;
    const nC = batch.length - nR;
    plans.push({
      cluster, rpcUrls, wallet, programId: batch[0]!.t.program,
      title: nR && nC ? 'Revoke + CloseAccount' : nR ? 'Revoke' : 'CloseAccount',
      explain: `${nR ? `Revoga ${nR} delegação(ões). ` : ''}${nC ? `Fecha ${nC} conta(s) de token vazia(s) e devolve a renda à tua carteira.` : ''}`,
      instructions: batch.map((b) => b.ix),
      labels: Object.fromEntries(batch.map((b) => [b.t.pubkey, 'conta de token'])),
      display: batch.map((b) => ({ label: b.kind === 'revoke' ? 'Revogar' : 'Fechar', value: b.t.pubkey })),
      protective: true,
    });
    batch = [];
  };
  for (const it of items) {
    const next = [...batch, it];
    if (batch.length && (!fitsInTx(wallet, next.map((n) => n.ix)) || next.length > 20)) flush();
    batch.push(it);
  }
  flush();
  return plans;
}

/* ------------------------------------------------------------------ */
/* Stake nativo                                                        */
/* ------------------------------------------------------------------ */

export interface StakeInfo {
  pubkey: string;
  lamports: bigint;
  state: 'inicializada' | 'ativa' | 'a desativar' | 'inativa';
  staker: string;
  withdrawer: string;
  voter?: string;
  stakeLamports?: bigint;
  activationEpoch?: bigint;
  deactivationEpoch?: bigint;
  lockup: { unixTimestamp: bigint; epoch: bigint; custodian: string };
}

export const STAKE_ACCOUNT_SIZE = 200;
export const STAKE_WITHDRAWER_OFFSET = 44;

/** Lê uma conta de stake (layout do programa Stake: 200 bytes). */
export function parseStakeAccount(pubkey: string, lamports: number | bigint, data: Uint8Array, currentEpoch: number): StakeInfo | null {
  if (data.length < STAKE_ACCOUNT_SIZE) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const disc = dv.getUint32(0, true);
  if (disc !== 1 && disc !== 2) return null; // 0 = por inicializar, 3 = pool de recompensas
  const info: StakeInfo = {
    pubkey, lamports: BigInt(lamports), state: 'inicializada',
    staker: encodePubkey(data.slice(12, 44)),
    withdrawer: encodePubkey(data.slice(44, 76)),
    lockup: { unixTimestamp: dv.getBigInt64(76, true), epoch: dv.getBigUint64(84, true), custodian: encodePubkey(data.slice(92, 124)) },
  };
  if (disc === 2) {
    info.voter = encodePubkey(data.slice(124, 156));
    info.stakeLamports = dv.getBigUint64(156, true);
    info.activationEpoch = dv.getBigUint64(164, true);
    info.deactivationEpoch = dv.getBigUint64(172, true);
    if (info.deactivationEpoch === U64_MAX) info.state = 'ativa';
    else info.state = info.deactivationEpoch < BigInt(currentEpoch) ? 'inativa' : 'a desativar';
  }
  return info;
}

export const isLocked = (s: StakeInfo, wallet: string, nowSec: number, epoch: number): boolean =>
  s.lockup.custodian !== wallet && (s.lockup.unixTimestamp > BigInt(nowSec) || s.lockup.epoch > BigInt(epoch));

const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };

export function deactivateIx(stake: string, staker: string): Instruction {
  return {
    programId: STAKE_PROGRAM,
    keys: [
      { pubkey: stake, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_CLOCK, isSigner: false, isWritable: false },
      { pubkey: staker, isSigner: true, isWritable: false },
    ],
    data: u32(5),
  };
}

export function withdrawStakeIx(stake: string, to: string, withdrawer: string, lamports: bigint): Instruction {
  const data = new Uint8Array(12);
  data.set(u32(4), 0);
  new DataView(data.buffer).setBigUint64(4, lamports, true);
  return {
    programId: STAKE_PROGRAM,
    keys: [
      { pubkey: stake, isSigner: false, isWritable: true },
      { pubkey: to, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_CLOCK, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_STAKE_HISTORY, isSigner: false, isWritable: false },
      { pubkey: withdrawer, isSigner: true, isWritable: false },
    ],
    data,
  };
}

export function planStake(kind: 'deactivate' | 'withdraw', s: StakeInfo, wallet: string, cluster: SolCluster, rpcUrls: string[]): SolPlan {
  const common = {
    cluster, rpcUrls, wallet, programId: STAKE_PROGRAM,
    labels: { [s.pubkey]: 'conta de stake', [wallet]: 'a tua carteira' },
  };
  if (kind === 'deactivate') {
    return {
      ...common, title: 'Deactivate',
      explain: 'Inicia a retirada do stake. Os fundos só ficam levantáveis a partir da época seguinte (a Solana demora cerca de 2 a 3 dias por época); depois volta aqui e faz o levantamento.',
      instructions: [deactivateIx(s.pubkey, wallet)],
      display: [{ label: 'Conta de stake', value: s.pubkey }, { label: 'Validador', value: s.voter ?? '—' }],
      protective: true,
    };
  }
  return {
    ...common, title: 'Withdraw',
    explain: 'Levanta todo o saldo desta conta de stake para a tua carteira. A conta fecha-se.',
    instructions: [withdrawStakeIx(s.pubkey, wallet, wallet, s.lamports)],
    display: [{ label: 'Conta de stake', value: s.pubkey }, { label: 'Montante', value: `${Number(s.lamports) / 1e9} SOL` }, { label: 'Destino', value: wallet }],
    protective: true,
  };
}

export { MAX_TX_SIZE };
