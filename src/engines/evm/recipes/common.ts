import {
  getAbiItem, getAddress, isAddress, parseAbi, formatUnits,
  type Abi, type AbiFunction, type Address,
} from 'viem';
import type { TxPlan } from '../tx';
import { RecipeError, type RecipeCtx } from './types';

export function requireAddress(raw: string | undefined, label: string): Address {
  const v = (raw ?? '').trim();
  if (!isAddress(v, { strict: false })) throw new RecipeError(`${label}: endereço inválido (42 caracteres começados por 0x).`);
  return getAddress(v.toLowerCase());
}

export function requireUint(raw: string | undefined, label: string): bigint {
  const v = (raw ?? '').trim();
  if (!/^\d+$/.test(v) || v.length > 30) throw new RecipeError(`${label}: tem de ser um número inteiro (só dígitos).`);
  return BigInt(v);
}

/** Garante que o endereço é mesmo um contrato nesta rede (apanha enganos de rede/endereço). */
export async function requireContract(ctx: RecipeCtx, addr: Address, label: string): Promise<void> {
  const code = await ctx.client.getCode({ address: addr });
  if (!code || code === '0x') {
    throw new RecipeError(`${label} (${addr}) não é um contrato em ${ctx.network.name}. Confirma a rede e o endereço.`);
  }
}

/** Lê com tolerância: devolve undefined se a função não existir ou falhar. */
export async function tryRead<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch { return undefined; }
}

export async function tokenMeta(ctx: RecipeCtx, token: Address): Promise<{ symbol: string; decimals: number }> {
  const abi = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
  const [symbol, decimals] = await Promise.all([
    tryRead(() => ctx.client.readContract({ address: token, abi, functionName: 'symbol' })),
    tryRead(() => ctx.client.readContract({ address: token, abi, functionName: 'decimals' })),
  ]);
  return { symbol: typeof symbol === 'string' && symbol.length < 24 ? symbol : '???', decimals: typeof decimals === 'number' ? decimals : 18 };
}

export function fmt(amount: bigint, decimals: number, symbol?: string): string {
  const [i = '0', f = ''] = formatUnits(amount, decimals).split('.');
  const frac = f.slice(0, 8);
  const grouped = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${grouped}${frac ? '.' + frac : ''}${symbol ? ' ' + symbol : ''}`;
}

/** Constrói um TxPlan a partir de uma assinatura legível. A ABI exata é validada pelo viem. */
export function makePlan(ctx: RecipeCtx, contract: Address, signature: string, args: unknown[]): TxPlan {
  const abi = parseAbi([signature]) as Abi;
  const name = signature.replace(/^function\s+/, '').split('(')[0]!.trim();
  const fn = getAbiItem({ abi, name }) as AbiFunction | undefined;
  if (!fn || fn.type !== 'function') throw new RecipeError(`Função interna inválida: ${name}`);
  return { network: ctx.network, contract, abi, fn, args, value: 0n, account: ctx.account };
}
