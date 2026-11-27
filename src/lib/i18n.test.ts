import { describe, expect, it } from 'vitest';
import { DICTS, translate } from './i18n';

describe('i18n', () => {
  it('EN e DE têm exatamente as mesmas chaves', () => {
    expect(Object.keys(DICTS.de).sort()).toEqual(Object.keys(DICTS.en).sort());
  });
  it('português devolve o texto original; chave em falta cai para português', () => {
    expect(translate('pt', 'Consola')).toBe('Consola');
    expect(translate('en', 'texto que não existe')).toBe('texto que não existe');
    expect(translate('de', 'Consola')).toBe('Konsole');
  });
  it('substitui variáveis', () => {
    expect(translate('pt', 'Olá {nome}', { nome: 'Ana' })).toBe('Olá Ana');
  });
  it('nenhuma tradução está vazia', () => {
    for (const d of [DICTS.en, DICTS.de]) for (const [k, v] of Object.entries(d)) expect(v.trim(), k).not.toBe('');
  });
});
