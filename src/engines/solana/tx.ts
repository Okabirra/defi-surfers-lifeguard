import { base58 } from '@scure/base';
import type { RiskLevel, RiskNote } from '../evm/tx';
import { compileLegacyMessage, toBase64, toUnsignedTransaction, type Instruction } from './message';
import {
  getAccount, getAccounts, getFeeForMessage, getLatestBlockhash, getTokenAccounts, rpc, simulateTransaction,
  type RawAccount, type SolCluster, type TokenAccountInfo,
} from './rpc';
import { setComputeUnitLimitIx, setComputeUnitPriceIx, tokenAmountFromData } from './spl';
import { KNOWN_PROGRAMS, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, encodePubkey } from './pubkey';

export interface SolPlan {
  cluster: SolCluster;
  rpcUrls: string[];
  wallet: string;
  /** Programa principal (para o resumo e o diagnóstico). */
  programId: string;
  title: string;
  explain?: string;
  instructions: Instruction[];
  /** Rótulos legíveis para endereços (nome da conta no IDL, etc.). */
  labels: Record<string, string>;
  /** Argumentos já formatados para mostrar ao utilizador. */
  display: { label: string; value: string }[];
  /** true = ação que só devolve/protege (ex.: revogar, fechar conta). */
  protective?: boolean;
}

export interface BalanceChange {
  kind: 'sol' | 'token';
  mint?: string;
  account?: string;
  decimals?: number;
  diff: bigint;
}

export interface InnerCall { program: string; label: string; level: RiskLevel | 'info'; text: string }

export interface SolSimulation {
  ok: boolean;
  error?: string;
  logs: string[];
  units?: number;
  fee?: bigint;
  changes: BalanceChange[];
  inner: InnerCall[];
}

export interface ProgramInfo {
  exists: boolean;
  executable: boolean;
  loader: 'upgradeable' | 'immutable' | 'native' | 'other';
  upgradeAuthority?: string | null;
  lastDeploySlot?: number;
  currentSlot?: number;
  verified?: { is: boolean; repo?: string; lastVerifiedAt?: string | null };
}

const BPF_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111';
const BPF_LOADERS = new Set(['BPFLoader1111111111111111111111111111111111', 'BPFLoader2111111111111111111111111111111111']);

/** Diagnóstico do programa: é executável, quem o pode alterar, há quanto tempo foi publicado, build verificado. */
export async function inspectProgram(urls: string[], programId: string, cluster: SolCluster, signal?: AbortSignal): Promise<ProgramInfo> {
  const acc = await getAccount(urls, programId, signal);
  if (!acc) return { exists: false, executable: false, loader: 'other' };
  const info: ProgramInfo = { exists: true, executable: acc.executable, loader: 'other' };
  if (acc.owner === BPF_UPGRADEABLE && acc.data.length >= 36) {
    info.loader = 'upgradeable';
    const dvAcc = new DataView(acc.data.buffer, acc.data.byteOffset, acc.data.byteLength);
    if (dvAcc.getUint32(0, true) === 2) {
      const pd = await getAccount(urls, encodePubkey(acc.data.slice(4, 36)), signal);
      if (pd && pd.data.length >= 13) {
        const dv = new DataView(pd.data.buffer, pd.data.byteOffset, pd.data.byteLength);
        if (dv.getUint32(0, true) === 3) {
          info.lastDeploySlot = Number(dv.getBigUint64(4, true));
          const hasAuth = pd.data[12] === 1 && pd.data.length >= 45;
          info.upgradeAuthority = hasAuth ? encodePubkey(pd.data.slice(13, 45)) : null;
          if (!hasAuth) info.loader = 'immutable';
        }
      }
    }
  } else if (BPF_LOADERS.has(acc.owner)) info.loader = 'immutable';
  else if (acc.owner === 'NativeLoader1111111111111111111111111111111') info.loader = 'native';
  info.currentSlot = await rpc<number>(urls, 'getSlot', [{ commitment: 'confirmed' }], signal).catch(() => undefined);

  if (cluster.id === 'mainnet-beta' && info.loader !== 'native') {
    try {
      const r = await fetch(`https://verify.osec.io/status/${programId}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const j = (await r.json()) as { is_verified?: boolean; repo_url?: string; last_verified_at?: string | null };
        info.verified = { is: j.is_verified === true, repo: j.repo_url || undefined, lastVerifiedAt: j.last_verified_at };
      }
    } catch { /* serviço indisponível: não é bloqueante */ }
  }
  return info;
}

/** Tradução de erros da simulação para algo percebível. */
export function explainSolError(err: unknown, logs: string[]): string {
  const anchor = [...logs].reverse().find((l) => /Error Code:|AnchorError|Error Message:/.test(l));
  if (anchor) return anchor.replace(/^Program log: /, '');
  const failed = [...logs].reverse().find((l) => /failed:|insufficient|custom program error/i.test(l));
  if (failed) return failed.replace(/^Program \w+ /, '');
  if (typeof err === 'string') return err;
  try { return JSON.stringify(err, (_, v) => (typeof v === 'bigint' ? v.toString() : v)); } catch { return 'Erro desconhecido.'; }
}

const TOKEN_TAGS: Record<number, { label: string; level: RiskLevel | 'info'; text: string }> = {
  4: { label: 'Approve', level: 'danger', text: 'Dá a outra conta permissão para gastar os teus tokens (Approve).' },
  13: { label: 'ApproveChecked', level: 'danger', text: 'Dá a outra conta permissão para gastar os teus tokens (ApproveChecked).' },
  6: { label: 'SetAuthority', level: 'danger', text: 'Muda quem CONTROLA uma conta de token/mint (SetAuthority). É assim que os burlões ficam com os fundos.' },
  5: { label: 'Revoke', level: 'safe', text: 'Revoga uma delegação de tokens (Revoke).' },
  9: { label: 'CloseAccount', level: 'info', text: 'Fecha uma conta de token.' },
  3: { label: 'Transfer', level: 'info', text: 'Transfere tokens.' },
  12: { label: 'TransferChecked', level: 'info', text: 'Transfere tokens.' },
  8: { label: 'Burn', level: 'caution', text: 'QUEIMA (destrói) tokens.' },
};

function classifyInner(program: string, data: Uint8Array): InnerCall | null {
  if (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM) {
    const t = TOKEN_TAGS[data[0] ?? -1];
    return t ? { program: KNOWN_PROGRAMS[program]!, ...t } : null;
  }
  if (program === SYSTEM_PROGRAM && data.length >= 4) {
    const tag = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true);
    if (tag === 1 || tag === 4 || tag === 9) return { program: 'System Program', label: 'Assign', level: 'danger', text: 'Muda o programa dono de uma conta (Assign) — operação sensível.' };
    if (tag === 2) return { program: 'System Program', label: 'Transfer', level: 'info', text: 'Transfere SOL.' };
  }
  return null;
}

function tokenBalances(accs: (RawAccount | null)[], addrs: string[], tokenAccounts: TokenAccountInfo[]) {
  const byAddr = new Map(tokenAccounts.map((t) => [t.pubkey, t]));
  const out = new Map<string, bigint>();
  accs.forEach((a, i) => {
    const addr = addrs[i]!;
    if (!a || !byAddr.has(addr)) return;
    const parsed = tokenAmountFromData(a.data);
    if (parsed) out.set(addr, parsed.amount);
  });
  return out;
}

export interface BuiltTx { bytes: Uint8Array; messageBytes: Uint8Array; accountKeys: string[]; blockhash: string; lastValidBlockHeight: number }

export async function buildTx(plan: SolPlan, opts: { units?: number; priorityMicroLamports?: bigint }, signal?: AbortSignal): Promise<BuiltTx> {
  const bh = await getLatestBlockhash(plan.rpcUrls, signal);
  const ixs: Instruction[] = [];
  if (opts.units) ixs.push(setComputeUnitLimitIx(opts.units));
  if (opts.priorityMicroLamports && opts.priorityMicroLamports > 0n) ixs.push(setComputeUnitPriceIx(opts.priorityMicroLamports));
  ixs.push(...plan.instructions);
  const msg = compileLegacyMessage(plan.wallet, bh.blockhash, ixs);
  // Só a carteira ligada pode assinar: qualquer outra conta marcada como assinante tornaria a transação inválida (ou suspeita).
  if (msg.numRequiredSignatures !== 1 || msg.accountKeys[0] !== plan.wallet) throw new Error('A transação exige assinaturas de outras contas além da tua carteira. Não é possível enviá-la.');
  return { bytes: toUnsignedTransaction(msg), messageBytes: msg.bytes, accountKeys: msg.accountKeys, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight };
}

/** Simula a transação sem assinar nem gastar nada, e calcula o que muda na carteira. */
export async function simulatePlan(plan: SolPlan, signal?: AbortSignal): Promise<SolSimulation> {
  const urls = plan.rpcUrls;
  try {
    const tokenAccounts = await getTokenAccounts(urls, plan.wallet, signal).catch(() => [] as TokenAccountInfo[]);
    const addrs = [plan.wallet, ...tokenAccounts.map((t) => t.pubkey)];
    const [pre, built] = await Promise.all([
      getAccounts(urls, addrs, signal),
      buildTx(plan, { units: 1_400_000 }, signal),
    ]);
    const sim = await simulateTransaction(urls, toBase64(built.bytes), addrs, signal);
    const out: SolSimulation = { ok: sim.err === null, logs: sim.logs, units: sim.unitsConsumed, changes: [], inner: [] };
    if (sim.err !== null) out.error = explainSolError(sim.err, sim.logs);

    // Alterações de saldo
    const preSol = BigInt(pre[0]?.lamports ?? 0);
    const postSol = BigInt(sim.accounts[0]?.lamports ?? pre[0]?.lamports ?? 0);
    if (sim.accounts.length && postSol !== preSol) out.changes.push({ kind: 'sol', diff: postSol - preSol });
    const preTok = tokenBalances(pre, addrs, tokenAccounts);
    const postTok = tokenBalances(sim.accounts, addrs, tokenAccounts);
    for (const t of tokenAccounts) {
      const a = preTok.get(t.pubkey); const b = postTok.get(t.pubkey);
      if (a !== undefined && b !== undefined && a !== b) out.changes.push({ kind: 'token', mint: t.mint, account: t.pubkey, decimals: t.decimals, diff: b - a });
    }

    // Chamadas internas (CPI) perigosas
    for (const group of sim.innerInstructions) {
      for (const ix of group.instructions) {
        const program = built.accountKeys[ix.programIdIndex];
        if (!program) continue;
        let data: Uint8Array;
        try { data = base58.decode(ix.data); } catch { continue; }
        const c = classifyInner(program, data);
        if (c) out.inner.push(c);
      }
    }

    // Taxa estimada (com a mesma mensagem)
    const final = await buildTx(plan, { units: Math.min(1_400_000, Math.ceil((sim.unitsConsumed ?? 200_000) * 1.3)) }, signal);
    out.fee = await getFeeForMessage(urls, toBase64(final.messageBytes), signal).catch(() => null) ?? undefined;
    return out;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), logs: [], changes: [], inner: [] };
  }
}

const RECOVERY_RE = /^(deactivate|undelegate|withdraw|redeem|claim|unstake|close|harvest|collect|remove|exit|cancel|settle|refund|revoke|decrease|burn_position)/i;
const DANGER_RE = /^(approve|delegate|set_?authority|transfer_?ownership|upgrade|set_?admin|set_?owner|initialize|update_?authority)/i;

export function assessSolRisk(plan: SolPlan, sim: SolSimulation | null, program: ProgramInfo | null, cluster: SolCluster): RiskNote[] {
  const notes: RiskNote[] = [];
  const name = plan.title;
  const known = KNOWN_PROGRAMS[plan.programId];

  if (plan.protective) notes.push({ level: 'safe', text: 'Ação de proteção/limpeza: só devolve ou revoga o que é teu.' });
  else if (RECOVERY_RE.test(name)) notes.push({ level: 'safe', text: `"${name}" é uma instrução típica de levantamento/recuperação.` });
  if (DANGER_RE.test(name)) notes.push({ level: 'danger', text: `"${name}" altera permissões ou controlo. Raramente é necessária para recuperar fundos.` });

  if (!known && program) {
    if (!program.exists || !program.executable) notes.push({ level: 'danger', text: 'O endereço indicado NÃO é um programa executável nesta rede. Confirma o endereço e a rede.' });
    else {
      if (program.loader === 'upgradeable') {
        notes.push({ level: 'caution', text: `O programa é ATUALIZÁVEL: quem controla ${program.upgradeAuthority ?? '?'} pode alterar o código a qualquer momento.` });
      } else if (program.loader === 'immutable') {
        notes.push({ level: 'safe', text: 'O programa é imutável: ninguém o pode alterar.' });
      }
      if (program.lastDeploySlot !== undefined && program.currentSlot !== undefined) {
        const ageDays = ((program.currentSlot - program.lastDeploySlot) * 0.4) / 86_400;
        if (ageDays < 7) notes.push({ level: 'danger', text: `O código do programa foi alterado há ~${ageDays.toFixed(1)} dias. Uma alteração recente antes de problemas é um sinal de alerta clássico.` });
        else if (ageDays < 90) notes.push({ level: 'caution', text: `Código atualizado há ~${Math.round(ageDays)} dias.` });
      }
      if (program.verified && !program.verified.is && cluster.id === 'mainnet-beta') {
        notes.push({ level: 'caution', text: 'O programa não tem build verificada (OtterSec). Não é raro, mas confirma o endereço na fonte oficial.' });
      } else if (program.verified?.is) {
        notes.push({ level: 'safe', text: 'Build verificada: o código on-chain corresponde ao repositório público.' });
      }
    }
  }

  if (sim) {
    for (const c of sim.inner.filter((x) => x.level === 'danger' || x.level === 'caution' || x.level === 'safe')) {
      notes.push({ level: c.level as RiskLevel, text: `${c.program}: ${c.text}` });
    }
    const sol = sim.changes.find((c) => c.kind === 'sol');
    if (sol && sol.diff < -10_000_000n) notes.push({ level: 'caution', text: `Vão sair ~${(Number(-sol.diff) / 1e9).toFixed(4)} SOL da tua carteira.` });
  }
  if (notes.length === 0) notes.push({ level: 'caution', text: 'Não reconhecemos esta operação. Lê com atenção o resumo e a simulação antes de assinar.' });
  return notes;
}
