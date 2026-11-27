/** Mostra qualquer valor devolvido por um contrato de forma legível. */
export function formatValue(v: unknown, depth = 0): string {
  if (depth > 6) return '…';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true (verdadeiro)' : 'false (falso)';
  if (v === null || v === undefined) return '—';
  if (Array.isArray(v)) return `[${v.map((x) => formatValue(x, depth + 1)).join(', ')}]`;
  if (typeof v === 'object') {
    return `{ ${Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${k}: ${formatValue(x, depth + 1)}`)
      .join(', ')} }`;
  }
  return String(v);
}

export function shortAddr(a?: string): string {
  if (!a) return '';
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/** Agrupa um inteiro grande com separadores para facilitar a leitura (ex.: 1 000 000). */
export function groupDigits(s: string): string {
  if (!/^-?\d+$/.test(s)) return s;
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
