import { sha256 } from '@noble/hashes/sha256';
import { getAccount } from './rpc';
import { createWithSeed, findProgramAddress } from './pubkey';

/** Tipo IDL normalizado (aceita IDLs Anchor antigos e novos). */
export type IdlType =
  | string
  | { option: IdlType }
  | { vec: IdlType }
  | { array: [IdlType, number] }
  | { defined: string };

export interface IdlField { name?: string; type: IdlType }
export type IdlTypeDef =
  | { kind: 'struct'; fields: IdlField[]; tuple: boolean }
  | { kind: 'enum'; variants: { name: string; fields: IdlField[]; tuple: boolean }[] }
  | { kind: 'alias'; type: IdlType };

export type IdlSeed =
  | { kind: 'const'; value: number[] }
  | { kind: 'arg'; path: string }
  | { kind: 'account'; path: string };

export interface IdlAccountItem {
  /** Caminho completo (grupos aninhados ficam "grupo.conta"). */
  path: string;
  name: string;
  writable: boolean;
  signer: boolean;
  optional: boolean;
  address?: string;
  pda?: { seeds: IdlSeed[]; program?: IdlSeed };
}

export interface IdlInstruction {
  name: string;
  docs: string[];
  discriminator: Uint8Array;
  accounts: IdlAccountItem[];
  args: { name: string; type: IdlType }[];
}

export interface Idl {
  name: string;
  address?: string;
  instructions: IdlInstruction[];
  types: Map<string, IdlTypeDef>;
}

export class IdlError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function snakeCase(s: string): string {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
}

/** Discriminador de instrução Anchor: sha256("global:<nome_em_snake_case>")[0..8]. */
export function ixDiscriminator(name: string): Uint8Array {
  return sha256(new TextEncoder().encode(`global:${snakeCase(name)}`)).slice(0, 8);
}

const BAD_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const safeName = (n: unknown, what: string): string => {
  if (typeof n !== 'string' || n === '' || n.length > 128) throw new IdlError(`${what} com nome inválido no IDL.`);
  if (BAD_NAMES.has(n)) throw new IdlError(`${what} com nome não permitido ("${n}") — o IDL parece malicioso.`);
  return n;
};

const PRIMS = new Set(['bool', 'u8', 'i8', 'u16', 'i16', 'u32', 'i32', 'u64', 'i64', 'u128', 'i128', 'f32', 'f64', 'bytes', 'string', 'pubkey']);

export function normalizeType(t: unknown, depth = 0): IdlType {
  if (depth > 16) throw new IdlError('Tipo IDL demasiado aninhado.');
  if (typeof t === 'string') {
    const s = t === 'publicKey' ? 'pubkey' : t;
    if (!PRIMS.has(s)) throw new IdlError(`Tipo IDL não suportado: ${t}`);
    return s;
  }
  if (isObj(t)) {
    if ('option' in t) return { option: normalizeType(t.option, depth + 1) };
    if ('coption' in t) throw new IdlError('Tipos "coption" não são suportados.');
    if ('vec' in t) return { vec: normalizeType(t.vec, depth + 1) };
    if ('array' in t && Array.isArray(t.array) && t.array.length === 2) {
      const n = Number(t.array[1]);
      if (!Number.isInteger(n) || n < 0 || n > 65_536) throw new IdlError('Tamanho de array inválido no IDL.');
      return { array: [normalizeType(t.array[0], depth + 1), n] };
    }
    if ('defined' in t) {
      const d = t.defined;
      const name = typeof d === 'string' ? d : isObj(d) && typeof d.name === 'string' ? d.name : '';
      if (isObj(d) && Array.isArray(d.generics) && d.generics.length) throw new IdlError(`Tipos genéricos (${name}) não são suportados.`);
      if (!name) throw new IdlError('Tipo "defined" inválido no IDL.');
      return { defined: name };
    }
  }
  throw new IdlError(`Tipo IDL não suportado: ${JSON.stringify(t).slice(0, 80)}`);
}

function normalizeFields(raw: unknown): { fields: IdlField[]; tuple: boolean } {
  if (!Array.isArray(raw)) return { fields: [], tuple: false };
  if (raw.length > 0 && !isObj(raw[0])) return { fields: raw.map((t) => ({ type: normalizeType(t) })), tuple: true };
  if (raw.length > 0 && isObj(raw[0]) && !('name' in raw[0])) return { fields: raw.map((t) => ({ type: normalizeType((t as { type?: unknown }).type ?? t) })), tuple: true };
  return { fields: raw.map((f) => ({ name: safeName((f as { name: unknown }).name, 'Campo'), type: normalizeType((f as { type: unknown }).type) })), tuple: false };
}

function normalizeTypeDef(def: unknown): IdlTypeDef {
  if (!isObj(def)) throw new IdlError('Definição de tipo inválida.');
  if (def.kind === 'struct') return { kind: 'struct', ...normalizeFields(def.fields) };
  if (def.kind === 'enum') {
    if (!Array.isArray(def.variants)) throw new IdlError('Enum sem variantes.');
    return { kind: 'enum', variants: def.variants.map((v) => ({ name: safeName((v as { name: unknown }).name, 'Variante'), ...normalizeFields((v as { fields?: unknown }).fields) })) };
  }
  if (def.kind === 'alias') return { kind: 'alias', type: normalizeType(def.value ?? def.type) };
  throw new IdlError(`Tipo "${String(def.kind)}" não suportado.`);
}

function normalizeSeed(s: unknown): IdlSeed {
  if (!isObj(s)) throw new IdlError('Seed PDA inválida.');
  if (s.kind === 'const' && Array.isArray(s.value)) return { kind: 'const', value: s.value.map(Number) };
  if (s.kind === 'arg' && typeof s.path === 'string') return { kind: 'arg', path: s.path };
  if (s.kind === 'account' && typeof s.path === 'string') return { kind: 'account', path: s.path };
  throw new IdlError('Seed PDA não suportada.');
}

function flattenAccounts(raw: unknown, prefix = ''): IdlAccountItem[] {
  if (!Array.isArray(raw)) return [];
  const out: IdlAccountItem[] = [];
  for (const a of raw) {
    if (!isObj(a)) throw new IdlError('Conta inválida no IDL.');
    const path = prefix + safeName(a.name, 'Conta');
    if (Array.isArray(a.accounts)) { out.push(...flattenAccounts(a.accounts, path + '.')); continue; }
    let pda: IdlAccountItem['pda'];
    if (isObj(a.pda) && Array.isArray(a.pda.seeds)) {
      try {
        pda = { seeds: a.pda.seeds.map(normalizeSeed), program: a.pda.program ? normalizeSeed(a.pda.program) : undefined };
      } catch { pda = undefined; } // seeds exóticas: o utilizador preenche à mão
    }
    out.push({
      path, name: path.slice(prefix.length),
      writable: Boolean(a.writable ?? a.isMut),
      signer: Boolean(a.signer ?? a.isSigner),
      optional: Boolean(a.optional ?? a.isOptional),
      address: typeof a.address === 'string' ? a.address : undefined,
      pda,
    });
  }
  return out;
}

export function parseIdl(input: string | unknown): Idl {
  let raw: unknown = input;
  if (typeof input === 'string') {
    if (input.length > 2_000_000) throw new IdlError('IDL demasiado grande.');
    try { raw = JSON.parse(input); } catch { throw new IdlError('O IDL não é JSON válido.'); }
  }
  if (!isObj(raw) || !Array.isArray(raw.instructions)) throw new IdlError('Isto não parece um IDL Anchor (falta "instructions").');
  if (raw.instructions.length > 500) throw new IdlError('IDL com instruções a mais.');
  const meta = isObj(raw.metadata) ? raw.metadata : {};
  const types = new Map<string, IdlTypeDef>();
  if (Array.isArray(raw.types)) for (const t of raw.types) {
    const o = t as { name?: unknown; type?: unknown };
    if (typeof o.name === 'string') types.set(safeName(o.name, 'Tipo'), normalizeTypeDef(o.type));
  }
  const instructions: IdlInstruction[] = raw.instructions.map((i) => {
    const ix = i as Record<string, unknown>;
    const ixName = safeName(ix.name, 'Instrução');
    const disc = Array.isArray(ix.discriminator) && ix.discriminator.length === 8
      ? Uint8Array.from(ix.discriminator.map(Number)) : ixDiscriminator(ixName);
    return {
      name: ixName,
      docs: Array.isArray(ix.docs) ? ix.docs.map(String) : [],
      discriminator: disc,
      accounts: flattenAccounts(ix.accounts),
      args: Array.isArray(ix.args) ? ix.args.map((a) => ({ name: safeName((a as { name: unknown }).name, 'Argumento'), type: normalizeType((a as { type: unknown }).type) })) : [],
    };
  });
  return {
    name: String(meta.name ?? raw.name ?? 'programa'),
    address: typeof raw.address === 'string' ? raw.address : typeof meta.address === 'string' ? meta.address : undefined,
    instructions, types,
  };
}

/** Endereço da conta onde o Anchor guarda o IDL de um programa. */
export function idlAccountAddress(programId: string): string {
  const base = findProgramAddress([], programId).address;
  return createWithSeed(base, 'anchor:idl', programId);
}

const MAX_IDL_BYTES = 2_000_000;

/** Lê um stream até um limite: protege contra "bombas de descompressão" num IDL malicioso. */
export async function readLimited(stream: ReadableStream<Uint8Array>, max: number): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel().catch(() => undefined); throw new IdlError('O IDL publicado na blockchain é demasiado grande (possível ataque).'); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.length; }
  return new TextDecoder().decode(all);
}

/** Obtém o IDL guardado on-chain (`anchor idl init`). Devolve null se o programa não o publicou. */
export async function fetchOnchainIdl(urls: string[], programId: string, signal?: AbortSignal): Promise<Idl | null> {
  const acc = await getAccount(urls, idlAccountAddress(programId), signal);
  if (!acc || acc.data.length < 44) return null;
  const dv = new DataView(acc.data.buffer, acc.data.byteOffset, acc.data.byteLength);
  const len = dv.getUint32(40, true);
  if (len === 0 || 44 + len > acc.data.length) return null;
  const compressed = acc.data.slice(44, 44 + len);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
  const text = await readLimited(stream, MAX_IDL_BYTES);
  return parseIdl(text);
}
