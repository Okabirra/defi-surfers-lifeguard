import { base58 } from '@scure/base';
import { pubkeyBytes } from './pubkey';

export interface AccountMeta { pubkey: string; isSigner: boolean; isWritable: boolean }
export interface Instruction { programId: string; keys: AccountMeta[]; data: Uint8Array }

function compactU16(n: number): number[] {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if (v === 0) { out.push(b); return out; }
    out.push(b | 0x80);
  }
}

export interface CompiledMessage {
  bytes: Uint8Array;
  /** Contas na ordem final (assinantes primeiro). */
  accountKeys: string[];
  numRequiredSignatures: number;
}

/**
 * Compila uma mensagem "legacy" da Solana.
 * Ordem das contas: assinantes+escrita, assinantes+leitura, não-assinantes+escrita, não-assinantes+leitura.
 * O pagador das taxas é sempre a primeira conta.
 */
export function compileLegacyMessage(feePayer: string, recentBlockhash: string, instructions: Instruction[]): CompiledMessage {
  const meta = new Map<string, { signer: boolean; writable: boolean }>();
  const touch = (k: string, signer: boolean, writable: boolean) => {
    const cur = meta.get(k);
    meta.set(k, { signer: (cur?.signer ?? false) || signer, writable: (cur?.writable ?? false) || writable });
  };
  touch(feePayer, true, true);
  for (const ix of instructions) for (const k of ix.keys) touch(k.pubkey, k.isSigner, k.isWritable);
  for (const ix of instructions) touch(ix.programId, false, false); // programas depois das contas (como o web3.js)
  const entries = [...meta.entries()];
  const rank = (m: { signer: boolean; writable: boolean }) => (m.signer ? (m.writable ? 0 : 1) : (m.writable ? 2 : 3));
  const rest = entries.filter(([k]) => k !== feePayer);
  // Dentro de cada grupo ordena por endereço (igual ao web3.js), para o resultado ser determinístico.
  rest.sort((a, b) => rank(a[1]) - rank(b[1]) || a[0].localeCompare(b[0], 'en', { caseFirst: 'lower' }));
  const ordered: [string, { signer: boolean; writable: boolean }][] = [[feePayer, meta.get(feePayer)!], ...rest];
  if (ordered.length > 64) throw new Error('Demasiadas contas para uma transação legacy (máx. 64).');

  const keys = ordered.map(([k]) => k);
  const numSigners = ordered.filter(([, m]) => m.signer).length;
  const numReadonlySigned = ordered.filter(([, m]) => m.signer && !m.writable).length;
  const numReadonlyUnsigned = ordered.filter(([, m]) => !m.signer && !m.writable).length;
  const index = new Map(keys.map((k, i) => [k, i]));

  const out: number[] = [numSigners, numReadonlySigned, numReadonlyUnsigned];
  out.push(...compactU16(keys.length));
  for (const k of keys) out.push(...pubkeyBytes(k));
  out.push(...base58.decode(recentBlockhash));
  out.push(...compactU16(instructions.length));
  for (const ix of instructions) {
    out.push(index.get(ix.programId)!);
    out.push(...compactU16(ix.keys.length));
    for (const k of ix.keys) out.push(index.get(k.pubkey)!);
    out.push(...compactU16(ix.data.length));
    out.push(...ix.data);
  }
  return { bytes: Uint8Array.from(out), accountKeys: keys, numRequiredSignatures: numSigners };
}

/** Transação por assinar: [nº assinaturas][assinaturas a zeros][mensagem]. A carteira preenche a assinatura. */
export const MAX_TX_SIZE = 1232;

export function toUnsignedTransaction(msg: CompiledMessage): Uint8Array {
  const sigs = new Uint8Array(64 * msg.numRequiredSignatures);
  const tx = Uint8Array.from([...compactU16(msg.numRequiredSignatures), ...sigs, ...msg.bytes]);
  if (tx.length > MAX_TX_SIZE) throw new Error(`A transação ocupa ${tx.length} bytes; o máximo na Solana é ${MAX_TX_SIZE}.`);
  return tx;
}

export const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
