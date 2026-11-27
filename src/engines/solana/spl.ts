import type { Instruction } from './message';
import { COMPUTE_BUDGET_PROGRAM } from './pubkey';

/** SPL Token (e Token-2022): revogar delegação — o "delegate" deixa de poder mexer nos teus tokens. */
export function revokeIx(tokenProgram: string, tokenAccount: string, owner: string): Instruction {
  return {
    programId: tokenProgram,
    keys: [
      { pubkey: tokenAccount, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Uint8Array.of(5),
  };
}

/** Fecha uma conta de token VAZIA e devolve a renda (~0,002 SOL) à carteira. */
export function closeAccountIx(tokenProgram: string, tokenAccount: string, destination: string, owner: string): Instruction {
  return {
    programId: tokenProgram,
    keys: [
      { pubkey: tokenAccount, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Uint8Array.of(9),
  };
}

export function setComputeUnitLimitIx(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programId: COMPUTE_BUDGET_PROGRAM, keys: [], data };
}

export function setComputeUnitPriceIx(microLamports: bigint): Instruction {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return { programId: COMPUTE_BUDGET_PROGRAM, keys: [], data };
}

/** Mints muito conhecidos, para mostrar nomes legíveis (verifica sempre o mint no explorer). */
export const KNOWN_MINTS: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  So11111111111111111111111111111111111111112: 'wSOL',
};

/** Lê o saldo (u64 LE no byte 64) de uma conta de token em bruto. */
export function tokenAmountFromData(data: Uint8Array): { mint: string; amount: bigint } | null {
  if (data.length < 72) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { mint: '', amount: dv.getBigUint64(64, true) };
}
