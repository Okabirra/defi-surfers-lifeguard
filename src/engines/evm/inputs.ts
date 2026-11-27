import { getAddress, isAddress, isHex, maxUint256, parseUnits, type AbiParameter } from 'viem';

/**
 * Valor de formulário:
 *  - tipos simples → string
 *  - tuple → objeto com um valor por componente
 *  - arrays → string JSON (validada elemento a elemento)
 */
export type FormValue = string | { [key: string]: FormValue };

export class InputError extends Error {}

export function paramKey(p: AbiParameter, i: number): string {
  return p.name && p.name.length > 0 ? p.name : `#${i}`;
}

export function emptyValue(p: AbiParameter): FormValue {
  if (p.type === 'tuple') {
    const comps = (p as { components?: readonly AbiParameter[] }).components ?? [];
    const o: { [k: string]: FormValue } = {};
    comps.forEach((c, i) => { o[paramKey(c, i)] = emptyValue(c); });
    return o;
  }
  if (p.type === 'bool') return 'false';
  return '';
}

const ARRAY_RE = /^(.*)\[(\d*)\]$/;

export function isArrayType(type: string): boolean {
  return ARRAY_RE.test(type);
}

function intBounds(type: string): { min: bigint; max: bigint } | null {
  const m = /^(u?)int(\d*)$/.exec(type);
  if (!m) return null;
  const bits = BigInt(m[2] ? Number(m[2]) : 256);
  if (m[1] === 'u') return { min: 0n, max: (1n << bits) - 1n };
  return { min: -(1n << (bits - 1n)), max: (1n << (bits - 1n)) - 1n };
}

/** Converte e valida o valor de um parâmetro. Mensagens claras em PT para não haver dúvidas. */
export function parseParam(p: AbiParameter, raw: FormValue | unknown, label = p.name || p.type): unknown {
  const type = p.type;

  const arr = ARRAY_RE.exec(type);
  if (arr) {
    let list: unknown = raw;
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (!s) throw new InputError(`${label}: preenche a lista (formato JSON, ex.: ["0x…", "0x…"]).`);
      try { list = JSON.parse(s); } catch { throw new InputError(`${label}: lista inválida. Usa formato JSON, ex.: ["valor1", "valor2"].`); }
    }
    if (!Array.isArray(list)) throw new InputError(`${label}: tem de ser uma lista [ … ].`);
    if (arr[2] && list.length !== Number(arr[2])) {
      throw new InputError(`${label}: a lista tem de ter exatamente ${arr[2]} elementos.`);
    }
    const inner = { ...p, type: arr[1] ?? '' } as AbiParameter;
    return list.map((v, i) => parseParam(inner, typeof v === 'object' && v !== null ? v : String(v), `${label}[${i}]`));
  }

  if (type === 'tuple') {
    const comps = (p as { components?: readonly AbiParameter[] }).components ?? [];
    if (typeof raw !== 'object' || raw === null) throw new InputError(`${label}: estrutura inválida.`);
    const obj = raw as Record<string, unknown>;
    const isArrayInput = Array.isArray(raw);
    const named = comps.every((c) => c.name);
    if (named && !isArrayInput) {
      const out: Record<string, unknown> = {};
      comps.forEach((c, i) => {
        const k = paramKey(c, i);
        out[c.name as string] = parseParam(c, obj[k] ?? obj[c.name as string] ?? '', `${label}.${k}`);
      });
      return out;
    }
    return comps.map((c, i) => parseParam(c, isArrayInput ? (raw as unknown[])[i] : obj[paramKey(c, i)], `${label}.${paramKey(c, i)}`));
  }

  const s = typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();

  if (type === 'address') {
    if (!s) throw new InputError(`${label}: endereço em falta.`);
    if (!isAddress(s, { strict: false })) throw new InputError(`${label}: endereço inválido (tem de ser 0x seguido de 40 caracteres hexadecimais).`);
    if (s !== s.toLowerCase() && s !== s.toUpperCase().replace('0X', '0x') && !isAddress(s, { strict: true })) {
      throw new InputError(`${label}: o checksum (maiúsculas/minúsculas) não bate certo. Pode haver um erro de cópia — volta a copiar da fonte oficial.`);
    }
    return getAddress(s);
  }

  if (type === 'bool') {
    if (s === 'true') return true;
    if (s === 'false') return false;
    throw new InputError(`${label}: escolhe verdadeiro ou falso.`);
  }

  const bounds = intBounds(type);
  if (bounds) {
    if (!s) throw new InputError(`${label}: número em falta.`);
    if (!/^-?\d+$/.test(s)) {
      throw new InputError(`${label}: só números inteiros, sem pontos nem vírgulas. Para valores com casas decimais usa o conversor de decimais.`);
    }
    const v = BigInt(s);
    if (v < bounds.min || v > bounds.max) throw new InputError(`${label}: fora do intervalo permitido para ${type}.`);
    return v;
  }

  if (type === 'bytes') {
    if (!isHex(s) || s.length % 2 !== 0) throw new InputError(`${label}: bytes em hexadecimal (0x…, número par de caracteres).`);
    return s;
  }
  const bm = /^bytes(\d+)$/.exec(type);
  if (bm) {
    const n = Number(bm[1]);
    if (!isHex(s) || s.length !== 2 + n * 2) throw new InputError(`${label}: tem de ser 0x seguido de exatamente ${n * 2} caracteres hex.`);
    return s;
  }

  if (type === 'string') return typeof raw === 'string' ? raw : s;

  throw new InputError(`${label}: tipo ${type} não suportado.`);
}

/** Converte "1.5" com N decimais no inteiro bruto que o contrato espera. */
export function humanToRaw(human: string, decimals: number): string {
  const s = human.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new InputError('Valor inválido. Exemplo: 1.5');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new InputError('Decimais inválidos (0–36).');
  const frac = s.split('.')[1] ?? '';
  if (frac.length > decimals) throw new InputError(`Este token só tem ${decimals} casas decimais.`);
  return parseUnits(s, decimals).toString();
}

export function isUnlimited(v: unknown): boolean {
  return typeof v === 'bigint' && v >= maxUint256 / 2n;
}

/** Texto de ajuda para cada tipo de campo — evita erros antes de acontecerem. */
export function typeHelp(type: string): string {
  if (isArrayType(type)) return 'Lista em formato JSON. Exemplo: ["valor1", "valor2"]. Cada elemento é validado individualmente.';
  if (type === 'address') return 'Endereço de 42 caracteres começado por 0x. Cola-o sempre a partir de uma fonte oficial e confirma o início e o fim.';
  if (type === 'bool') return 'Verdadeiro (true) ou falso (false).';
  if (/^uint/.test(type)) return 'Número inteiro positivo no formato bruto do contrato (sem decimais). Ex.: 1 USDC (6 decimais) = 1000000. Usa o conversor de decimais para não errar zeros.';
  if (/^int/.test(type)) return 'Número inteiro (pode ser negativo) no formato bruto do contrato.';
  if (type === 'bytes') return 'Dados em hexadecimal começados por 0x. Usa 0x se não houver dados.';
  if (/^bytes\d+$/.test(type)) return 'Valor hexadecimal de tamanho fixo começado por 0x.';
  if (type === 'string') return 'Texto livre.';
  if (type === 'tuple') return 'Estrutura com vários campos — preenche cada um.';
  return '';
}
