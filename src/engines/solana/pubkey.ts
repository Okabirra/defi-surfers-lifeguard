import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { base58 } from '@scure/base';

/** Programas conhecidos (endereços públicos oficiais). */
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const SYSVAR_RENT = 'SysvarRent111111111111111111111111111111111';
export const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111';
export const SYSVAR_STAKE_HISTORY = 'SysvarStakeHistory1111111111111111111111111';
export const SYSVAR_CLOCK = 'SysvarC1ock11111111111111111111111111111111';

export const KNOWN_PROGRAMS: Record<string, string> = {
  [SYSTEM_PROGRAM]: 'System Program',
  [TOKEN_PROGRAM]: 'SPL Token',
  [TOKEN_2022_PROGRAM]: 'SPL Token-2022',
  [ATA_PROGRAM]: 'Associated Token Account',
  [COMPUTE_BUDGET_PROGRAM]: 'Compute Budget',
  [MEMO_PROGRAM]: 'Memo',
  [STAKE_PROGRAM]: 'Stake Program',
};

export function decodePubkey(s: string): Uint8Array | null {
  if (s.length < 32 || s.length > 44) return null;
  try {
    const b = base58.decode(s);
    return b.length === 32 ? b : null;
  } catch { return null; }
}

export function isValidPubkey(s: string): boolean {
  return decodePubkey(s.trim()) !== null;
}

export function encodePubkey(b: Uint8Array): string {
  return base58.encode(b);
}

export function pubkeyBytes(s: string): Uint8Array {
  const b = decodePubkey(s.trim());
  if (!b) throw new Error(`Endereço Solana inválido: ${s.slice(0, 50)}`);
  return b;
}

/** Um ponto está "na curva" se for uma chave ed25519 válida. Um PDA nunca pode estar. */
export function isOnCurve(b: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(b);
    return true;
  } catch { return false; }
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** PDA = hash(seeds + bump + programId + "ProgramDerivedAddress"), com o bump mais alto que fique fora da curva. */
export function findProgramAddress(seeds: Uint8Array[], programId: string): { address: string; bump: number } {
  const pid = pubkeyBytes(programId);
  for (const s of seeds) if (s.length > 32) throw new Error('Cada seed de PDA tem no máximo 32 bytes.');
  const tag = new TextEncoder().encode('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concat(...seeds, Uint8Array.of(bump), pid, tag));
    if (!isOnCurve(h)) return { address: encodePubkey(h), bump };
  }
  throw new Error('Não foi encontrado um PDA válido.');
}

/** createWithSeed: usado pelo endereço da conta IDL do Anchor. */
export function createWithSeed(base: string, seed: string, owner: string): string {
  return encodePubkey(sha256(concat(pubkeyBytes(base), new TextEncoder().encode(seed), pubkeyBytes(owner))));
}

export function associatedTokenAddress(owner: string, mint: string, tokenProgram = TOKEN_PROGRAM): string {
  return findProgramAddress([pubkeyBytes(owner), pubkeyBytes(tokenProgram), pubkeyBytes(mint)], ATA_PROGRAM).address;
}

export function shortKey(k?: string): string {
  return k ? `${k.slice(0, 4)}…${k.slice(-4)}` : '';
}
