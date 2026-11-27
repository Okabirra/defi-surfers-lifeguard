import { getAddress, isAddress, isAddressEqual, recoverMessageAddress, type Abi, type Address, type Hex } from 'viem';
import { parseAbi } from '../engines/evm/abi';
import { validateRpcUrl, type NetworkConfig } from '../engines/evm/chains';

/**
 * Tudo é guardado APENAS no browser do utilizador (localStorage).
 * Não existe servidor: nada sai do teu computador exceto pedidos aos RPCs/APIs que escolheres.
 */

export interface ProtocolProfile {
  id: string;
  name: string;
  notes: string;
  ecosystem: 'evm';
  chainId: number;
  address: string;
  abi: Abi;
  abiSource: string;
  officialSource: string;
  favorites: string[];
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  hash: string;
  chainId: number;
  contract: string;
  fn: string;
  from: string;
  status: 'pending' | 'success' | 'reverted';
  createdAt: number;
  /** Presente em transações Solana (chainId = 0 nesse caso). */
  sol?: { cluster: 'mainnet-beta' | 'devnet' | 'testnet' };
}

export interface Settings {
  etherscanKey: string;
  reduceMotion: boolean;
  customNetworks: NetworkConfig[];
  extraRpcs: Record<number, string[]>;
  guideDone: boolean;
  /** Autores cujos perfis assinados são considerados de confiança. */
  trustedSigners: string[];
  /** RPC Solana personalizado (https) por rede. Vazio = usar os públicos. */
  solRpcs: Record<string, string>;
  /** Idioma da interface. */
  lang: 'pt' | 'en' | 'de';
}

const KEYS = {
  profiles: 'dsl.profiles.v1',
  history: 'dsl.history.v1',
  settings: 'dsl.settings.v1',
} as const;

export const DEFAULT_SETTINGS: Settings = {
  etherscanKey: '',
  reduceMotion: false,
  customNetworks: [],
  extraRpcs: {},
  guideDone: false,
  trustedSigners: [],
  solRpcs: {},
  lang: 'pt',
};

/**
 * Autores de confiança incluídos na app. Quando publicares a versão final, coloca aqui
 * o endereço da carteira com que assinas os perfis "verificados pelo DeFi Surfers".
 */
export const BUILTIN_TRUSTED_SIGNERS: string[] = [
  '0xee5784c1914C3Bbd85f7d95615EAD733D813EAdC', // DeFi Surfers (Arribako-DeFi) — carteira dedicada só a assinar
];

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* armazenamento cheio ou bloqueado — a app continua a funcionar em memória */
  }
}

export const loadProfiles = (): ProtocolProfile[] => {
  const list = read<unknown[]>(KEYS.profiles, []);
  const out: ProtocolProfile[] = [];
  for (const p of Array.isArray(list) ? list : []) {
    try { out.push(validateProfile(p)); } catch { /* ignora entradas corrompidas */ }
  }
  return out;
};
export const saveProfiles = (p: ProtocolProfile[]) => write(KEYS.profiles, p);
export const loadHistory = (): HistoryEntry[] => {
  const h = read<HistoryEntry[]>(KEYS.history, []);
  return Array.isArray(h) ? h.slice(0, 200) : [];
};
export const saveHistory = (h: HistoryEntry[]) => write(KEYS.history, h.slice(0, 200));
export const loadSettings = (): Settings => {
  const raw = read<Partial<Settings> & { solRpc?: string }>(KEYS.settings, {});
  const { solRpc, ...rest } = raw;
  const s: Settings = { ...DEFAULT_SETTINGS, ...rest };
  // Migração: antes havia um único RPC Solana (era usado para a Mainnet).
  if (typeof solRpc === 'string' && solRpc && !s.solRpcs['mainnet-beta']) s.solRpcs = { ...s.solRpcs, 'mainnet-beta': solRpc };
  return s;
};
export const saveSettings = (s: Settings) => write(KEYS.settings, s);

export function newId(): string {
  return crypto.randomUUID();
}

/** Validação estrita de perfis (fundamental para ficheiros importados de terceiros). */
export function validateProfile(x: unknown): ProtocolProfile {
  if (!x || typeof x !== 'object') throw new Error('Perfil inválido.');
  const p = x as Record<string, unknown>;
  const str = (k: string, max = 500): string => {
    const v = p[k];
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string' || v.length > max) throw new Error(`Campo "${k}" inválido.`);
    return v;
  };
  const name = str('name', 80).trim();
  if (!name) throw new Error('Perfil sem nome.');
  const chainId = Number(p.chainId);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`Perfil "${name}": chainId inválido.`);
  const address = str('address', 60);
  if (!isAddress(address, { strict: false })) throw new Error(`Perfil "${name}": endereço inválido.`);
  const favorites = Array.isArray(p.favorites) ? p.favorites.filter((f): f is string => typeof f === 'string').slice(0, 100) : [];
  return {
    id: typeof p.id === 'string' && p.id.length < 60 ? p.id : newId(),
    name,
    notes: str('notes', 2000),
    ecosystem: 'evm',
    chainId,
    address: getAddress(address),
    abi: parseAbi(p.abi as unknown),
    abiSource: str('abiSource', 40) || 'manual',
    officialSource: str('officialSource', 300),
    favorites,
    createdAt: Number(p.createdAt) || Date.now(),
    updatedAt: Number(p.updatedAt) || Date.now(),
  };
}

// ---------- Exportar / importar com verificação de integridade ----------

export interface BundleSignature {
  signer: string;
  message: string;
  signature: string;
}

export interface ExportBundle {
  format: 'defi-surfers-lifeguard';
  version: 1;
  exportedAt: string;
  profiles: ProtocolProfile[];
  sha256: string;
  signature?: BundleSignature;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Texto exato que a carteira assina: liga a assinatura ao conteúdo (hash) e à data. */
export function buildSignMessage(hash: string, exportedAt: string): string {
  return `DeFi Surfers Lifeguard — kit de protocolos\nsha256:${hash}\nexportedAt:${exportedAt}`;
}

export type SignFn = (message: string) => Promise<{ signer: Address; signature: Hex }>;

export async function exportProfiles(profiles: ProtocolProfile[], sign?: SignFn): Promise<string> {
  const hash = await sha256Hex(JSON.stringify(profiles));
  const exportedAt = new Date().toISOString();
  const bundle: ExportBundle = { format: 'defi-surfers-lifeguard', version: 1, exportedAt, profiles, sha256: hash };
  if (sign) {
    const message = buildSignMessage(hash, exportedAt);
    const { signer, signature } = await sign(message);
    bundle.signature = { signer, message, signature };
  }
  return JSON.stringify(bundle, null, 2);
}

export type SignatureStatus =
  | { state: 'none' }
  | { state: 'invalid'; reason: string }
  | { state: 'valid'; signer: Address; trusted: boolean };

export interface ImportResult {
  profiles: ProtocolProfile[];
  hashOk: boolean;
  sha256: string;
  signature: SignatureStatus;
}

export function isTrustedSigner(addr: string, userTrusted: string[]): boolean {
  return [...BUILTIN_TRUSTED_SIGNERS, ...userTrusted].some((t) => isAddress(t) && isAddressEqual(t as Address, addr as Address));
}

export async function importProfiles(text: string, userTrusted: string[] = []): Promise<ImportResult> {
  if (text.length > 10_000_000) throw new Error('Ficheiro demasiado grande.');
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('O ficheiro não é JSON válido.'); }
  const b = data as Partial<ExportBundle>;
  if (b?.format !== 'defi-surfers-lifeguard' || !Array.isArray(b.profiles)) {
    throw new Error('Este ficheiro não é um perfil da DeFi Surfers Lifeguard.');
  }
  const hash = await sha256Hex(JSON.stringify(b.profiles));
  const profiles = b.profiles.map((p) => ({ ...validateProfile(p), id: newId() }));

  let signature: SignatureStatus = { state: 'none' };
  const sg = b.signature;
  if (sg) {
    try {
      if (typeof sg.signer !== 'string' || typeof sg.signature !== 'string' || typeof b.exportedAt !== 'string' || !isAddress(sg.signer)) {
        throw new Error('Assinatura mal formada.');
      }
      // A mensagem assinada TEM de corresponder ao conteúdo atual do ficheiro.
      if (sg.message !== buildSignMessage(hash, b.exportedAt)) {
        throw new Error('O conteúdo foi alterado depois de assinado.');
      }
      const recovered = await recoverMessageAddress({ message: sg.message, signature: sg.signature as Hex });
      if (!isAddressEqual(recovered, sg.signer as Address)) throw new Error('A assinatura não pertence ao autor indicado.');
      signature = { state: 'valid', signer: recovered, trusted: isTrustedSigner(recovered, userTrusted) };
    } catch (e) {
      signature = { state: 'invalid', reason: (e as Error).message };
    }
  }
  return { profiles, hashOk: hash === b.sha256, sha256: hash, signature };
}

export function validateCustomNetwork(n: Partial<NetworkConfig>): NetworkConfig {
  const chainId = Number(n.chainId);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error('Chain ID inválido.');
  const name = String(n.name ?? '').trim().slice(0, 60);
  if (!name) throw new Error('Dá um nome à rede.');
  const rpcUrls = (n.rpcUrls ?? []).map((u) => u.trim()).filter(Boolean);
  if (rpcUrls.length === 0) throw new Error('Adiciona pelo menos um RPC.');
  for (const u of rpcUrls) {
    const err = validateRpcUrl(u);
    if (err) throw new Error(`${u}: ${err}`);
  }
  let explorerUrl = n.explorerUrl?.trim() || undefined;
  if (explorerUrl && !/^https:\/\//.test(explorerUrl)) throw new Error('O explorer tem de começar por https://');
  return {
    chainId, name, rpcUrls, explorerUrl,
    nativeSymbol: (n.nativeSymbol ?? 'ETH').trim().slice(0, 10) || 'ETH',
    custom: true,
  };
}
