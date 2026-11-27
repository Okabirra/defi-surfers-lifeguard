import { encodeArgsForSeed } from './seeds';
import type { IdlInstruction, IdlSeed } from './idl';
import { ATA_PROGRAM, SYSTEM_PROGRAM, SYSVAR_CLOCK, SYSVAR_RENT, TOKEN_PROGRAM, encodePubkey, findProgramAddress, isValidPubkey, pubkeyBytes } from './pubkey';

export type AutoKind = 'wallet' | 'fixed' | 'known' | 'pda';
export interface AutoValue { value: string; kind: AutoKind }

const KNOWN_BY_NAME: Record<string, string> = {
  systemprogram: SYSTEM_PROGRAM,
  tokenprogram: TOKEN_PROGRAM,
  associatedtokenprogram: ATA_PROGRAM,
  rent: SYSVAR_RENT,
  clock: SYSVAR_CLOCK,
};

const norm = (s: string) => s.replace(/[_.\s]/g, '').toLowerCase();

function seedBytes(seed: IdlSeed, ix: IdlInstruction, current: Record<string, string>, args: Record<string, unknown>): Uint8Array | null {
  if (seed.kind === 'const') return Uint8Array.from(seed.value);
  if (seed.kind === 'account') {
    const v = current[seed.path];
    if (!v || !isValidPubkey(v)) return null; // ainda não preenchida (ou acesso a campo: não suportado)
    return pubkeyBytes(v);
  }
  const argName = seed.path.split('.')[0]!;
  const def = ix.args.find((a) => a.name === argName);
  if (!def || seed.path.includes('.') || !(argName in args)) return null;
  return encodeArgsForSeed(def.type, args[argName]);
}

/**
 * Sugere valores para as contas de uma instrução: assinantes (= a carteira), endereços fixos do IDL,
 * programas conhecidos e PDAs calculados a partir das seeds. Tudo isto é editável pelo utilizador.
 */
export function suggestAccounts(
  ix: IdlInstruction, programId: string, wallet: string | undefined,
  current: Record<string, string>, args: Record<string, unknown>,
): Record<string, AutoValue> {
  const out: Record<string, AutoValue> = {};
  const values = { ...current };
  // Várias passagens: um PDA pode depender de outra conta que também é calculada.
  for (let pass = 0; pass < 3; pass++) {
    for (const a of ix.accounts) {
      if (out[a.path]) continue;
      if (a.address) { out[a.path] = { value: a.address, kind: 'fixed' }; values[a.path] = a.address; continue; }
      if (a.signer && wallet) { out[a.path] = { value: wallet, kind: 'wallet' }; values[a.path] = wallet; continue; }
      const known = KNOWN_BY_NAME[norm(a.name)];
      if (known) { out[a.path] = { value: known, kind: 'known' }; values[a.path] = known; continue; }
      if (a.pda) {
        const parts = a.pda.seeds.map((s) => seedBytes(s, ix, values, args));
        if (parts.every((p): p is Uint8Array => p !== null)) {
          let prog = programId;
          if (a.pda.program) {
            const pb = seedBytes(a.pda.program, ix, values, args);
            if (!pb) continue;
            prog = encodePubkey(pb);
          }
          try {
            const { address } = findProgramAddress(parts, prog);
            out[a.path] = { value: address, kind: 'pda' }; values[a.path] = address;
          } catch { /* seeds inválidas: o utilizador preenche */ }
        }
      }
    }
  }
  return out;
}
