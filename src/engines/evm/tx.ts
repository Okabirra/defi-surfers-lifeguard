import {
  createWalletClient, custom, encodeFunctionData, formatEther, formatUnits, isAddressEqual,
  type Abi, type AbiFunction, type AbiParameter, type Address, type EIP1193Provider, type Hash, type PublicClient,
} from 'viem';
import { toViemChain, type NetworkConfig } from './chains';
import { runCrossChecked } from './rpc';
import { isUnlimited } from './inputs';
import { getWalletChainId } from './wallet';

export type RiskLevel = 'safe' | 'caution' | 'danger';

export interface RiskNote {
  level: RiskLevel;
  text: string;
}

export interface TxPlan {
  network: NetworkConfig;
  contract: Address;
  abi: Abi;
  fn: AbiFunction;
  args: unknown[];
  value: bigint;
  account: Address;
}

export interface AssetChange {
  address: Address;
  symbol?: string;
  decimals?: number;
  diff: bigint;
}

export interface SimulationResult {
  cross?: { responded: number; verified: boolean; disagree: boolean; detail: string };
  /** Alterações de saldo previstas para a carteira. null = o RPC não suporta a previsão. */
  assetChanges?: AssetChange[] | null;
  ok: boolean;
  gas?: bigint;
  gasPrice?: bigint;
  estimatedCost?: bigint;
  returnValue?: unknown;
  error?: string;
}

/** Funções tipicamente usadas para RECUPERAR fundos. */
const RECOVERY_RE = /^(withdraw|redeem|collect|decreaseLiquidity|exit|unstake|claim|emergencyWithdraw|removeLiquidity|burn|leave|unwrap|repay|close|harvest|getReward|requestWithdraw|finalize|unlock|release)/i;
/** Funções perigosas: dão poder sobre os teus fundos a terceiros ou alteram o protocolo. */
const DANGER_RE = /^(approve|setApprovalForAll|increaseAllowance|permit|transferOwnership|renounceOwnership|upgradeTo|upgradeToAndCall|changeAdmin|setOwner|initialize|delegatecall|multicall|execute)/i;

export interface Leaf { name: string; type: string; value: unknown; path: string }

/** Percorre structs (tuples) e listas, devolvendo cada valor "folha" com o seu caminho (ex.: params.recipient). */
export function flattenArgs(params: readonly AbiParameter[], args: readonly unknown[]): Leaf[] {
  const out: Leaf[] = [];
  const walk = (p: AbiParameter, v: unknown, path: string, depth: number) => {
    if (depth > 8) return;
    const arr = /^(.*)\[\d*\]$/.exec(p.type);
    if (arr && Array.isArray(v)) {
      v.forEach((el, i) => walk({ ...p, type: arr[1] ?? '' } as AbiParameter, el, `${path}[${i}]`, depth + 1));
      return;
    }
    if (p.type === 'tuple') {
      const comps = (p as { components?: readonly AbiParameter[] }).components ?? [];
      comps.forEach((c, j) => {
        const cv = Array.isArray(v) ? v[j] : (v as Record<string, unknown> | undefined)?.[c.name ?? ''];
        walk(c, cv, `${path}.${c.name || `#${j}`}`, depth + 1);
      });
      return;
    }
    const last = path.split('.').pop()!.replace(/\[\d+\]$/, '');
    out.push({ name: last, type: p.type, value: v, path });
  };
  params.forEach((p, i) => walk(p, args[i], p.name || `parâmetro ${i + 1}`, 0));
  return out;
}

/** ABI com APENAS a função escolhida: garante que é chamada exatamente essa versão (overloads). */
export function exactAbi(plan: Pick<TxPlan, 'fn'>): Abi {
  return [plan.fn] as unknown as Abi;
}

/**
 * Analisa a transação ANTES de assinar e explica em linguagem simples o que vai acontecer.
 */
export function assessRisk(plan: TxPlan): RiskNote[] {
  const notes: RiskNote[] = [];
  const name = plan.fn.name;

  if (RECOVERY_RE.test(name)) {
    notes.push({ level: 'safe', text: `"${name}" é uma função típica de levantamento/recuperação de fundos.` });
  }
  const isRevoke = (/^approve$/i.test(name) && plan.args[1] === 0n)
    || (/^setApprovalForAll$/i.test(name) && plan.args[1] === false);
  if (DANGER_RE.test(name)) {
    if (isRevoke) {
      notes.push({ level: 'safe', text: 'Isto REVOGA uma aprovação (valor 0 / false). É uma ação de proteção.' });
    } else {
      notes.push({ level: 'danger', text: `"${name}" dá permissões ou altera o controlo. Raramente é necessária para recuperar fundos — tem a certeza absoluta do que estás a fazer.` });
    }
  }

  for (const leaf of flattenArgs(plan.fn.inputs, plan.args)) {
    const { name: lname, type, value: v, path } = leaf;
    const label = path;
    if (type === 'address' && typeof v === 'string') {
      if (isAddressEqual(v as Address, plan.account)) {
        notes.push({ level: 'safe', text: `${label} = a TUA carteira ligada.` });
      } else if (/^(to|recipient|receiver|beneficiary|dst|_to|account|owner|user)$/i.test(lname)) {
        notes.push({ level: 'danger', text: `${label} = ${v} NÃO é a tua carteira ligada. Os fundos podem ir para outro endereço!` });
      } else if (!isRevoke && /^(spender|operator|delegate)$/i.test(lname)) {
        notes.push({ level: 'caution', text: `${label} = ${v} vai receber permissões. Confirma que é um contrato oficial.` });
      }
    }
    if (isUnlimited(v)) {
      if (/^(withdraw|redeem|repay)/i.test(name) && /amount|shares|value/i.test(lname)) {
        notes.push({ level: 'safe', text: `${label} = máximo: nesta função significa "tudo o que tenho". É a forma normal de levantar o saldo completo.` });
      } else {
        notes.push({ level: /^approve|increaseAllowance/i.test(name) ? 'danger' : 'caution', text: `${label} tem um valor "ilimitado" (máximo do tipo).` });
      }
    }
    if (/min/i.test(lname) && v === 0n) {
      notes.push({ level: 'caution', text: `${label} = 0: aceitas receber qualquer quantidade (sem proteção contra slippage). Em emergências é comum, mas expõe-te a bots MEV.` });
    }
    if (/deadline/i.test(lname) && typeof v === 'bigint') {
      const now = BigInt(Math.floor(Date.now() / 1000));
      if (v < now) notes.push({ level: 'danger', text: `${label} já passou — a transação vai falhar. Usa um timestamp futuro.` });
    }
  }

  if (plan.value > 0n) {
    notes.push({ level: 'caution', text: `Vais ENVIAR ${formatEther(plan.value)} ${plan.network.nativeSymbol} junto com a transação.` });
  }
  if (notes.length === 0) {
    notes.push({ level: 'caution', text: 'Não reconhecemos esta função. Lê com atenção os parâmetros antes de assinar.' });
  }
  return notes;
}

export function overallRisk(notes: RiskNote[]): RiskLevel {
  if (notes.some((n) => n.level === 'danger')) return 'danger';
  if (notes.some((n) => n.level === 'caution')) return 'caution';
  return 'safe';
}

/** Simulação num único RPC (usa a ABI exata da função). */
async function simulateOne(client: PublicClient, plan: TxPlan): Promise<SimulationResult> {
  const abi = exactAbi(plan);
  const common = {
    address: plan.contract,
    abi,
    functionName: plan.fn.name,
    args: plan.args,
    account: plan.account,
    value: plan.value > 0n ? plan.value : undefined,
  };
  try {
    const { result } = await client.simulateContract(common as Parameters<PublicClient['simulateContract']>[0]);
    const [gas, gasPrice] = await Promise.all([
      client.estimateContractGas(common as Parameters<PublicClient['estimateContractGas']>[0]),
      client.getGasPrice(),
    ]);
    return { ok: true, gas, gasPrice, estimatedCost: gas * gasPrice, returnValue: result };
  } catch (e) {
    return { ok: false, error: explainRevert(e) };
  }
}

/** Previsão do que muda nos saldos da carteira (eth_simulateV1). null se o RPC não suportar. */
async function predictAssetChanges(client: PublicClient, plan: TxPlan): Promise<AssetChange[] | null> {
  try {
    const data = encodeFunctionData({ abi: exactAbi(plan), functionName: plan.fn.name, args: plan.args } as never);
    const r = await Promise.race([
      client.simulateCalls({
        account: plan.account,
        calls: [{ to: plan.contract, data, value: plan.value > 0n ? plan.value : undefined }],
        traceAssetChanges: true,
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 20_000)),
    ]);
    return r.assetChanges
      .filter((c) => c.value.diff !== 0n)
      .map((c) => ({ address: c.token.address, symbol: c.token.symbol, decimals: c.token.decimals, diff: c.value.diff }));
  } catch {
    return null;
  }
}

/**
 * Simula a transação (sem gastar nada), confirma o resultado em RPCs independentes
 * e prevê as alterações de saldo da carteira.
 */
export async function simulate(client: PublicClient, plan: TxPlan): Promise<SimulationResult> {
  try {
    const cross = await runCrossChecked(plan.network, (c) => simulateOne(c, plan), (r) => ({ ok: r.ok }));
    const base = cross.value;
    const crossInfo = { responded: cross.responded, verified: cross.verified, disagree: cross.disagree, detail: cross.detail };
    if (!base.ok) return { ...base, cross: crossInfo };
    const assetChanges = await predictAssetChanges(client, plan);
    return { ...base, cross: crossInfo, assetChanges };
  } catch (e) {
    return { ok: false, error: explainRevert(e) };
  }
}

/** Traduz erros técnicos em explicações compreensíveis. */
export function explainRevert(e: unknown): string {
  const anyE = e as { shortMessage?: string; message?: string; details?: string };
  const msg = [anyE.shortMessage, anyE.details, anyE.message].filter(Boolean).join(' | ');
  const hints: [RegExp, string][] = [
    [/paused|Pausable/i, 'O contrato está pausado pelo protocolo.'],
    [/insufficient funds/i, `A tua carteira não tem moeda nativa suficiente para pagar o gas.`],
    [/allowance|ERC20InsufficientAllowance/i, 'Falta uma aprovação (allowance) do token.'],
    [/balance|ERC20InsufficientBalance|exceeds/i, 'Saldo/posição insuficiente para este valor. Lê primeiro o teu saldo nas funções de leitura.'],
    [/not owner|Ownable|unauthorized|caller is not|AccessControl|Not approved/i, 'Não tens permissão: esta função só pode ser chamada por outro endereço (dono, admin ou dono da posição).'],
    [/deadline|expired|Transaction too old/i, 'O prazo (deadline) expirou. Usa um timestamp no futuro.'],
    [/slippage|Price slippage|too little received/i, 'Os mínimos definidos (slippage) não são cumpridos.'],
  ];
  const hint = hints.find(([re]) => re.test(msg))?.[1];
  const base = (anyE.shortMessage ?? anyE.message ?? String(e)).split('\n')[0];
  return hint ? `${hint} (detalhe técnico: ${base})` : base ?? 'Erro desconhecido';
}

/**
 * Envia a transação. Antes de enviar, volta a confirmar que a carteira
 * está na rede certa e com a conta certa — nunca assumimos.
 */
export async function sendTx(provider: EIP1193Provider, plan: TxPlan, gas?: bigint): Promise<Hash> {
  const chainId = await getWalletChainId(provider);
  if (chainId !== plan.network.chainId) {
    throw new Error(`A tua carteira está na rede ${chainId}, mas esta ação é na ${plan.network.name} (${plan.network.chainId}). Muda de rede e tenta outra vez.`);
  }
  const accounts = (await provider.request({ method: 'eth_accounts' })) as string[];
  if (!accounts.some((a) => isAddressEqual(a as Address, plan.account))) {
    throw new Error('A conta ativa na carteira mudou. Volta a ligar a carteira.');
  }
  const wallet = createWalletClient({
    account: plan.account,
    chain: toViemChain(plan.network),
    transport: custom(provider),
  });
  return wallet.writeContract({
    address: plan.contract,
    abi: exactAbi(plan),
    functionName: plan.fn.name,
    args: plan.args,
    value: plan.value > 0n ? plan.value : undefined,
    // Margem de 20% sobre o gas estimado para evitar falhas por pouco.
    gas: gas ? (gas * 120n) / 100n : undefined,
  } as Parameters<typeof wallet.writeContract>[0]);
}

export function formatNative(v: bigint | undefined, symbol: string, digits = 6): string {
  if (v === undefined) return '—';
  const s = formatUnits(v, 18);
  const [i, f = ''] = s.split('.');
  return `${i}${f ? '.' + f.slice(0, digits).replace(/0+$/, '') : ''} ${symbol}`.replace('. ', ' ');
}
