import type { Address, PublicClient } from 'viem';
import type { NetworkConfig } from '../chains';
import type { Finding } from '../inspect';
import type { TxPlan } from '../tx';

export interface RecipeField {
  key: string;
  label: string;
  /** Nota informativa (ⓘ) — explica o que é e onde obter o valor. */
  info: string;
  placeholder?: string;
  kind: 'address' | 'uint';
  optional?: boolean;
  /** Valor sugerido para esta rede (ex.: endereço oficial do contrato). */
  defaultFor?: (chainId: number) => string | undefined;
}

export interface RecipeCtx {
  client: PublicClient;
  network: NetworkConfig;
  /** A carteira ligada. As receitas só enviam fundos para este endereço. */
  account: Address;
}

export interface RecipeStep {
  title: string;
  explain: string;
  plan: TxPlan;
}

export interface RecipeOutput {
  facts: { label: string; value: string }[];
  findings: Finding[];
  steps: RecipeStep[];
  /** Atalhos que preenchem o formulário (ex.: escolher uma posição). */
  picks?: { label: string; values: Record<string, string> }[];
}

export interface Recipe {
  id: string;
  icon: string;
  title: string;
  summary: string;
  info: string;
  fields: RecipeField[];
  supported: (chainId: number) => boolean;
  run: (ctx: RecipeCtx, values: Record<string, string>) => Promise<RecipeOutput>;
}

/** Erro com mensagem já pronta para mostrar ao utilizador. */
export class RecipeError extends Error {}
