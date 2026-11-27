import type { IdlType } from './idl';
import { toBigInt } from './borsh';
import { pubkeyBytes } from './pubkey';

/** Como o Anchor transforma um argumento em seed de PDA (inteiros LE de largura fixa, texto em UTF-8 sem prefixo). */
export function encodeArgsForSeed(type: IdlType, value: unknown): Uint8Array | null {
  try {
    if (typeof type !== 'string') return null;
    const widths: Record<string, number> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, u128: 16, i128: 16 };
    if (type in widths) {
      let n = toBigInt(value, 'seed');
      const bytes = widths[type]!;
      if (n < 0n) n += 1n << BigInt(bytes * 8);
      const out = new Uint8Array(bytes);
      for (let i = 0; i < bytes; i++) { out[i] = Number(n & 0xffn); n >>= 8n; }
      return out;
    }
    if (type === 'pubkey' && typeof value === 'string') return pubkeyBytes(value);
    if (type === 'string' && typeof value === 'string') return new TextEncoder().encode(value);
    if (type === 'bool') return Uint8Array.of(value === true || value === 'true' ? 1 : 0);
    return null;
  } catch { return null; }
}
