import { base58 } from '@scure/base';
import type { Idl, IdlField, IdlType } from './idl';
import { pubkeyBytes } from './pubkey';

export class BorshError extends Error {}

const INT_BITS: Record<string, { bits: number; signed: boolean }> = {
  u8: { bits: 8, signed: false }, i8: { bits: 8, signed: true },
  u16: { bits: 16, signed: false }, i16: { bits: 16, signed: true },
  u32: { bits: 32, signed: false }, i32: { bits: 32, signed: true },
  u64: { bits: 64, signed: false }, i64: { bits: 64, signed: true },
  u128: { bits: 128, signed: false }, i128: { bits: 128, signed: true },
};

/** Uma transação Solana tem no máximo 1232 bytes: dados maiores nunca poderiam ser enviados. */
const MAX_DATA = 1232;
const tooBig = () => new BorshError('Os dados da instrução excedem o limite de uma transação Solana (1232 bytes).');

class Writer {
  readonly out: number[] = [];
  bytes(b: ArrayLike<number>) {
    if (this.out.length + b.length > MAX_DATA) throw tooBig();
    for (let i = 0; i < b.length; i++) this.out.push(b[i]!);
  }
  u32(n: number) { this.bytes([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]); }
}

export function toBigInt(v: unknown, label: string): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new BorshError(`${label}: número inválido ou demasiado grande — escreve-o entre aspas.`);
    return BigInt(v);
  }
  if (typeof v === 'string') {
    const s = v.trim().replace(/[_\s]/g, '');
    if (/^-?\d+$/.test(s) || /^0x[0-9a-f]+$/i.test(s)) return BigInt(s);
  }
  throw new BorshError(`${label}: tem de ser um número inteiro.`);
}

function writeInt(w: Writer, type: string, v: unknown, label: string) {
  const spec = INT_BITS[type]!;
  const n = toBigInt(v, label);
  const min = spec.signed ? -(1n << BigInt(spec.bits - 1)) : 0n;
  const max = spec.signed ? (1n << BigInt(spec.bits - 1)) - 1n : (1n << BigInt(spec.bits)) - 1n;
  if (n < min || n > max) throw new BorshError(`${label}: ${n} fora do intervalo de ${type} (${min} a ${max}).`);
  let u = n < 0n ? n + (1n << BigInt(spec.bits)) : n;
  for (let i = 0; i < spec.bits / 8; i++) { w.out.push(Number(u & 0xffn)); u >>= 8n; }
}

function toBytes(v: unknown, label: string): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v) && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return Uint8Array.from(v as number[]);
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^0x([0-9a-f]{2})*$/i.test(s)) return Uint8Array.from(s.slice(2).match(/../g)?.map((h) => parseInt(h, 16)) ?? []);
  }
  throw new BorshError(`${label}: bytes inválidos. Usa hexadecimal (0x…) ou uma lista [1,2,3].`);
}

function fieldsOf(fields: IdlField[], tuple: boolean, value: unknown, idl: Idl, w: Writer, label: string, depth: number) {
  if (tuple) {
    if (!Array.isArray(value) || value.length !== fields.length) throw new BorshError(`${label}: esperada uma lista com ${fields.length} valores.`);
    fields.forEach((f, i) => encodeValue(f.type, value[i], idl, w, `${label}[${i}]`, depth + 1));
    return;
  }
  if (fields.length === 0) return;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BorshError(`${label}: esperado um objeto JSON com ${fields.map((f) => f.name).join(', ')}.`);
  const obj = value as Record<string, unknown>;
  for (const f of fields) {
    if (!(f.name! in obj)) throw new BorshError(`${label}: falta o campo "${f.name}".`);
    encodeValue(f.type, obj[f.name!], idl, w, `${label}.${f.name}`, depth + 1);
  }
}

function encodeValue(type: IdlType, value: unknown, idl: Idl, w: Writer, label: string, depth: number): void {
  if (depth > 12) throw new BorshError(`${label}: estrutura demasiado profunda.`);
  if (w.out.length > MAX_DATA) throw tooBig();
  if (typeof type === 'string') {
    if (type in INT_BITS) return writeInt(w, type, value, label);
    switch (type) {
      case 'bool':
        if (value === true || value === 'true') return void w.out.push(1);
        if (value === false || value === 'false') return void w.out.push(0);
        throw new BorshError(`${label}: tem de ser true ou false.`);
      case 'string': {
        if (typeof value !== 'string') throw new BorshError(`${label}: tem de ser texto.`);
        const b = new TextEncoder().encode(value);
        w.u32(b.length); w.bytes(b); return;
      }
      case 'bytes': { const b = toBytes(value, label); w.u32(b.length); w.bytes(b); return; }
      case 'pubkey':
        if (typeof value !== 'string') throw new BorshError(`${label}: tem de ser um endereço Solana.`);
        w.bytes(pubkeyBytes(value)); return;
      case 'f32': case 'f64': {
        const n = Number(value);
        if (!Number.isFinite(n)) throw new BorshError(`${label}: número inválido.`);
        const buf = new DataView(new ArrayBuffer(type === 'f32' ? 4 : 8));
        if (type === 'f32') buf.setFloat32(0, n, true); else buf.setFloat64(0, n, true);
        w.bytes(new Uint8Array(buf.buffer)); return;
      }
    }
    throw new BorshError(`${label}: tipo ${type} não suportado.`);
  }
  if ('option' in type) {
    if (value === null || value === undefined || value === '') return void w.out.push(0);
    w.out.push(1); return encodeValue(type.option, value, idl, w, label, depth + 1);
  }
  if ('vec' in type) {
    if (type.vec === 'u8' && !Array.isArray(value)) { const b = toBytes(value, label); w.u32(b.length); w.bytes(b); return; }
    if (!Array.isArray(value)) throw new BorshError(`${label}: esperada uma lista JSON.`);
    if (value.length > 10_000) throw new BorshError(`${label}: lista demasiado grande.`);
    w.u32(value.length);
    value.forEach((x, i) => encodeValue(type.vec, x, idl, w, `${label}[${i}]`, depth + 1));
    return;
  }
  if ('array' in type) {
    const [inner, n] = type.array;
    if (inner === 'u8' && !Array.isArray(value)) {
      const b = toBytes(value, label);
      if (b.length !== n) throw new BorshError(`${label}: esperados exatamente ${n} bytes (recebidos ${b.length}).`);
      return w.bytes(b);
    }
    if (!Array.isArray(value) || value.length !== n) throw new BorshError(`${label}: esperada uma lista com exatamente ${n} elementos.`);
    value.forEach((x, i) => encodeValue(inner, x, idl, w, `${label}[${i}]`, depth + 1));
    return;
  }
  const def = idl.types.get(type.defined);
  if (!def) throw new BorshError(`${label}: tipo "${type.defined}" não existe no IDL.`);
  if (def.kind === 'alias') return encodeValue(def.type, value, idl, w, label, depth + 1);
  if (def.kind === 'struct') return fieldsOf(def.fields, def.tuple, value, idl, w, label, depth);
  // enum: "Variante" (sem dados) ou { "Variante": dados }
  let name: string; let payload: unknown;
  if (typeof value === 'string') { name = value; payload = undefined; }
  else if (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 1) {
    [name] = Object.keys(value) as [string]; payload = (value as Record<string, unknown>)[name];
  } else throw new BorshError(`${label}: usa o nome da variante ("${def.variants[0]?.name}") ou {"Variante": dados}.`);
  const idx = def.variants.findIndex((v) => v.name === name || v.name.toLowerCase() === name.toLowerCase());
  if (idx < 0) throw new BorshError(`${label}: variante "${name}" desconhecida. Opções: ${def.variants.map((v) => v.name).join(', ')}.`);
  w.out.push(idx);
  const variant = def.variants[idx]!;
  if (variant.fields.length) fieldsOf(variant.fields, variant.tuple, payload, idl, w, `${label}.${variant.name}`, depth);
}

export function encodeArgs(idl: Idl, args: { name: string; type: IdlType }[], values: Record<string, unknown>): Uint8Array {
  const w = new Writer();
  for (const a of args) encodeValue(a.type, values[a.name], idl, w, a.name, 0);
  return Uint8Array.from(w.out);
}

export function buildIxData(idl: Idl, ix: { discriminator: Uint8Array; args: { name: string; type: IdlType }[] }, values: Record<string, unknown>): Uint8Array {
  const body = encodeArgs(idl, ix.args, values);
  const data = new Uint8Array(8 + body.length);
  data.set(ix.discriminator, 0);
  data.set(body, 8);
  return data;
}

/** Converte o texto escrito pelo utilizador no valor JS correspondente ao tipo. */
export function coerceInput(type: IdlType, raw: string, idl: Idl, label: string, depth = 0): unknown {
  if (depth > 12) throw new BorshError(`${label}: tipo demasiado aninhado ou circular.`);
  const t = raw.trim();
  if (typeof type === 'string') {
    if (type === 'string') return raw; // texto: mantém espaços
    if (type === 'f32' || type === 'f64') return t;
    return t;
  }
  if ('option' in type) return t === '' || t === 'null' ? null : coerceInput(type.option, raw, idl, label, depth + 1);
  // listas, arrays, structs e enums: JSON (inteiros muito grandes entre aspas para não perder precisão)
  const isPlainBytes = ('vec' in type && type.vec === 'u8') || ('array' in type && type.array[0] === 'u8');
  if (isPlainBytes && /^0x/i.test(t)) return t;
  if ('defined' in type) {
    const def = idl.types.get(type.defined);
    if (def?.kind === 'enum' && /^[A-Za-z_]\w*$/.test(t)) return t;
    if (def?.kind === 'alias') return coerceInput(def.type, raw, idl, label, depth + 1);
  }
  const safe = t.replace(/(?<![\w."-])(-?\d{16,})(?![\w."])/g, '"$1"');
  try { return JSON.parse(safe); } catch { throw new BorshError(`${label}: JSON inválido.`); }
}

export const bytesToBase58 = (b: Uint8Array) => base58.encode(b);
