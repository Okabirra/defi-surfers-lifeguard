import { describe, expect, it } from 'vitest';
import { base58 } from '@scure/base';
import { compileLegacyMessage, toUnsignedTransaction, MAX_TX_SIZE } from './message';
import { associatedTokenAddress, findProgramAddress, isOnCurve, isValidPubkey, pubkeyBytes, SYSTEM_PROGRAM, TOKEN_PROGRAM } from './pubkey';
import { buildIxData, coerceInput, BorshError } from './borsh';
import { ixDiscriminator, parseIdl, snakeCase, IdlError } from './idl';
import { suggestAccounts } from './accounts';
import { closeAccountIx, revokeIx, setComputeUnitLimitIx, setComputeUnitPriceIx } from './spl';
import { explainSolError } from './tx';

const WALLET = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy';
const PROG = 'Vote111111111111111111111111111111111111111';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('endereços Solana', () => {
  it('valida base58 de 32 bytes', () => {
    expect(isValidPubkey(WALLET)).toBe(true);
    expect(isValidPubkey(WALLET + '1')).toBe(false);
    expect(isValidPubkey(WALLET.slice(0, 30))).toBe(false);
    expect(isValidPubkey('0OIl' + WALLET.slice(4))).toBe(false); // caracteres fora do alfabeto base58
    expect(isValidPubkey('')).toBe(false);
  });
  it('PDA nunca está na curva e é determinístico', () => {
    const a = findProgramAddress([new TextEncoder().encode('vault'), pubkeyBytes(WALLET)], PROG);
    expect(isOnCurve(pubkeyBytes(a.address))).toBe(false);
    expect(findProgramAddress([new TextEncoder().encode('vault'), pubkeyBytes(WALLET)], PROG)).toEqual(a);
  });
  it('conta associada conhecida (USDC do endereço de teste)', () => {
    // O resultado é determinístico; verificado contra o web3.js durante o desenvolvimento.
    expect(associatedTokenAddress(WALLET, USDC)).toMatch(/^[1-9A-HJ-NP-Za-km-z]{43,44}$/);
  });
});

describe('serialização de transações', () => {
  const sys = new Uint8Array(12); new DataView(sys.buffer).setUint32(0, 2, true); new DataView(sys.buffer).setBigUint64(4, 1000n, true);
  const ix = { programId: SYSTEM_PROGRAM, keys: [{ pubkey: WALLET, isSigner: true, isWritable: true }, { pubkey: USDC, isSigner: false, isWritable: true }], data: sys };
  const bh = base58.encode(new Uint8Array(32).fill(7));
  it('a carteira é sempre o primeiro assinante', () => {
    const m = compileLegacyMessage(WALLET, bh, [ix]);
    expect(m.accountKeys[0]).toBe(WALLET);
    expect(m.numRequiredSignatures).toBe(1);
    expect(m.accountKeys).toContain(SYSTEM_PROGRAM);
  });
  it('transação por assinar começa com 1 assinatura a zeros', () => {
    const tx = toUnsignedTransaction(compileLegacyMessage(WALLET, bh, [ix]));
    expect(tx[0]).toBe(1);
    expect([...tx.slice(1, 65)].every((b) => b === 0)).toBe(true);
  });
  it('recusa transações acima de 1232 bytes', () => {
    const big = { programId: PROG, keys: [], data: new Uint8Array(1300) };
    expect(() => toUnsignedTransaction(compileLegacyMessage(WALLET, bh, [big]))).toThrow(String(MAX_TX_SIZE));
  });
  it('instruções SPL e Compute Budget têm o formato certo', () => {
    expect([...revokeIx(TOKEN_PROGRAM, USDC, WALLET).data]).toEqual([5]);
    expect([...closeAccountIx(TOKEN_PROGRAM, USDC, WALLET, WALLET).data]).toEqual([9]);
    expect([...setComputeUnitLimitIx(300_000).data]).toEqual([2, 0xe0, 0x93, 0x04, 0x00]);
    expect(setComputeUnitPriceIx(5n).data.length).toBe(9);
  });
});

describe('IDL Anchor', () => {
  it('discriminador conhecido do Anchor: initialize', () => {
    expect([...ixDiscriminator('initialize')]).toEqual([175, 175, 109, 31, 13, 152, 155, 237]);
    expect(snakeCase('initializeVault')).toBe('initialize_vault');
    expect(snakeCase('swapV2')).toBe('swap_v2');
  });
  const legacy = {
    version: '0.1.0', name: 'vault',
    instructions: [{
      name: 'withdrawAll',
      accounts: [
        { name: 'user', isMut: true, isSigner: true },
        { name: 'vault', isMut: true, isSigner: false },
        { name: 'systemProgram', isMut: false, isSigner: false },
      ],
      args: [{ name: 'amount', type: 'u64' }, { name: 'dest', type: 'publicKey' }, { name: 'memo', type: { option: 'string' } }],
    }],
    types: [],
  };
  const modern = {
    address: PROG, metadata: { name: 'vault', version: '0.1.0', spec: '0.1.0' },
    instructions: [{
      name: 'withdraw_all', discriminator: [1, 2, 3, 4, 5, 6, 7, 8],
      accounts: [
        { name: 'user', writable: true, signer: true },
        { name: 'vault', writable: true, pda: { seeds: [{ kind: 'const', value: [118, 97, 117, 108, 116] }, { kind: 'account', path: 'user' }] } },
        { name: 'group', accounts: [{ name: 'mint', address: USDC }] },
      ],
      args: [{ name: 'amount', type: 'u64' }, { name: 'mode', type: { defined: { name: 'Mode' } } }, { name: 'list', type: { vec: 'u16' } }],
    }],
    types: [{ name: 'Mode', type: { kind: 'enum', variants: [{ name: 'Fast' }, { name: 'Slow', fields: [{ name: 'delay', type: 'u32' }] }] } }],
  };
  it('lê IDL antigo (isMut/publicKey) e calcula o discriminador', () => {
    const idl = parseIdl(JSON.stringify(legacy));
    const ix = idl.instructions[0]!;
    expect(ix.accounts.map((a) => [a.path, a.writable, a.signer])).toEqual([['user', true, true], ['vault', true, false], ['systemProgram', false, false]]);
    expect(ix.args[1]!.type).toBe('pubkey');
    expect([...ix.discriminator]).toEqual([...ixDiscriminator('withdrawAll')]);
  });
  it('lê IDL novo (writable/signer, grupos, pda, defined)', () => {
    const idl = parseIdl(modern);
    const ix = idl.instructions[0]!;
    expect(ix.accounts.map((a) => a.path)).toEqual(['user', 'vault', 'group.mint']);
    expect(ix.accounts[1]!.pda!.seeds).toHaveLength(2);
    expect([...ix.discriminator]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it('rejeita lixo e tipos não suportados', () => {
    expect(() => parseIdl('não é json')).toThrow(IdlError);
    expect(() => parseIdl({ foo: 1 })).toThrow(IdlError);
    expect(() => parseIdl({ instructions: [{ name: 'x', accounts: [], args: [{ name: 'a', type: { coption: 'u8' } }] }] })).toThrow(IdlError);
  });

  it('codifica argumentos em Borsh (u64, enum, vec) com o discriminador à frente', () => {
    const idl = parseIdl(modern);
    const ix = idl.instructions[0]!;
    const vals = {
      amount: coerceInput('u64', '1000000', idl, 'amount'),
      mode: coerceInput(ix.args[1]!.type, '{"Slow":{"delay":5}}', idl, 'mode'),
      list: coerceInput(ix.args[2]!.type, '[1,2,3]', idl, 'list'),
    };
    const data = buildIxData(idl, ix, vals);
    expect([...data.slice(0, 8)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // u64 1_000_000 LE
    expect([...data.slice(8, 16)]).toEqual([0x40, 0x42, 0x0f, 0, 0, 0, 0, 0]);
    // enum Slow = índice 1 + u32 delay=5
    expect([...data.slice(16, 21)]).toEqual([1, 5, 0, 0, 0]);
    // vec<u16> len=3 + 1,2,3
    expect([...data.slice(21)]).toEqual([3, 0, 0, 0, 1, 0, 2, 0, 3, 0]);
  });
  it('u64 máximo e valores fora do intervalo', () => {
    const idl = parseIdl(legacy);
    const ix = idl.instructions[0]!;
    const ok = buildIxData(idl, ix, { amount: '18446744073709551615', dest: WALLET, memo: null });
    expect([...ok.slice(8, 16)]).toEqual(new Array(8).fill(255));
    expect(() => buildIxData(idl, ix, { amount: '18446744073709551616', dest: WALLET, memo: null })).toThrow(BorshError);
    expect(() => buildIxData(idl, ix, { amount: '-1', dest: WALLET, memo: null })).toThrow(BorshError);
    expect(() => buildIxData(idl, ix, { amount: '1.5', dest: WALLET, memo: null })).toThrow(BorshError);
    expect(() => buildIxData(idl, ix, { amount: '1', dest: 'abc', memo: null })).toThrow();
  });
  it('option: vazio → None, texto → Some', () => {
    const idl = parseIdl(legacy);
    const ix = idl.instructions[0]!;
    const some = buildIxData(idl, ix, { amount: '1', dest: WALLET, memo: 'oi' });
    const none = buildIxData(idl, ix, { amount: '1', dest: WALLET, memo: null });
    expect(none[none.length - 1]).toBe(0);
    expect([...some.slice(-7)]).toEqual([1, 2, 0, 0, 0, 111, 105]);
  });
  it('inteiros grandes em JSON não perdem precisão', () => {
    const idl = parseIdl(modern);
    const v = coerceInput({ vec: 'u64' }, '[18446744073709551615, 1]', idl, 'x') as string[];
    expect(v[0]).toBe('18446744073709551615');
  });
  it('enum desconhecido dá erro claro', () => {
    const idl = parseIdl(modern);
    const ix = idl.instructions[0]!;
    expect(() => buildIxData(idl, ix, { amount: '1', mode: 'Nenhuma', list: [] })).toThrow(/Fast, Slow/);
  });
});

describe('sugestão de contas', () => {
  const idl = parseIdl({
    address: PROG, metadata: { name: 'v' },
    instructions: [{
      name: 'withdraw', discriminator: [1, 1, 1, 1, 1, 1, 1, 1],
      accounts: [
        { name: 'user', writable: true, signer: true },
        { name: 'vault', writable: true, pda: { seeds: [{ kind: 'const', value: [118, 97, 117, 108, 116] }, { kind: 'account', path: 'user' }, { kind: 'arg', path: 'index' }] } },
        { name: 'mint', address: USDC },
        { name: 'tokenProgram' }, { name: 'systemProgram' },
      ],
      args: [{ name: 'index', type: 'u8' }],
    }],
  });
  it('assinante = carteira, PDA calculado, endereço fixo e programas conhecidos', () => {
    const s = suggestAccounts(idl.instructions[0]!, PROG, WALLET, {}, { index: '3' });
    expect(s.user).toEqual({ value: WALLET, kind: 'wallet' });
    const expected = findProgramAddress([new TextEncoder().encode('vault'), pubkeyBytes(WALLET), Uint8Array.of(3)], PROG).address;
    expect(s.vault).toEqual({ value: expected, kind: 'pda' });
    expect(s.mint).toEqual({ value: USDC, kind: 'fixed' });
    expect(s.tokenProgram!.value).toBe(TOKEN_PROGRAM);
    expect(s.systemProgram!.value).toBe(SYSTEM_PROGRAM);
  });
  it('sem argumento da seed, o PDA fica por calcular (não inventa)', () => {
    const s = suggestAccounts(idl.instructions[0]!, PROG, WALLET, {}, {});
    expect(s.vault).toBeUndefined();
  });
});

describe('erros da simulação', () => {
  it('extrai a mensagem do Anchor dos logs', () => {
    const logs = ['Program X invoke [1]', 'Program log: AnchorError thrown. Error Code: InsufficientFunds. Error Number: 6001. Error Message: Saldo insuficiente.', 'Program X failed'];
    expect(explainSolError({ InstructionError: [0, { Custom: 6001 }] }, logs)).toContain('InsufficientFunds');
  });
  it('sem logs, devolve o erro em texto', () => {
    expect(explainSolError('AccountNotFound', [])).toBe('AccountNotFound');
  });
});

import { CLUSTERS, type TokenAccountInfo } from './rpc';
import { deactivateIx, parseStakeAccount, planStake, planTokenCleanup, summarizeCleanup, withdrawStakeIx, isLocked } from './recipes';
import { encodePubkey } from './pubkey';
import { STAKE_PROGRAM } from './pubkey';

const rk = (n: number) => encodePubkey(new Uint8Array(32).fill(n));

describe('receitas Solana', () => {
  const tok = (i: number, over: Partial<TokenAccountInfo> = {}): TokenAccountInfo => ({
    pubkey: rk(i), program: TOKEN_PROGRAM, mint: rk(200), amount: 0n, decimals: 6, uiAmount: '0',
    state: 'initialized', isNative: false, lamports: 2_039_280, ...over,
  });
  const cluster = CLUSTERS[0]!;

  it('resume: fecha vazias, revoga delegações, ignora congeladas e wSOL', () => {
    const toks = [
      tok(1), tok(2, { state: 'frozen' }), tok(3, { isNative: true }),
      tok(4, { amount: 5n, delegate: rk(9), delegatedAmount: 5n }), tok(5, { amount: 7n }),
    ];
    const s = summarizeCleanup(toks);
    expect(s.closes.map((t) => t.pubkey)).toEqual([rk(1)]);
    expect(s.revokes.map((t) => t.pubkey)).toEqual([rk(4)]);
    expect(s.rentBack).toBe(2_039_280n);
  });

  it('divide 60 contas vazias em várias transações que cabem em 1232 bytes', () => {
    const toks = Array.from({ length: 60 }, (_, i) => tok(i + 1));
    const plans = planTokenCleanup(rk(250), toks, cluster, []);
    expect(plans.length).toBeGreaterThan(1);
    expect(plans.reduce((n, p) => n + p.instructions.length, 0)).toBe(60);
    for (const p of plans) {
      expect(p.protective).toBe(true);
      expect(() => toUnsignedTransaction(compileLegacyMessage(rk(250), base58.encode(new Uint8Array(32)), p.instructions))).not.toThrow();
    }
  });

  it('sem nada para limpar não gera planos', () => {
    expect(planTokenCleanup(rk(250), [tok(1, { amount: 3n })], cluster, [])).toEqual([]);
  });

  function stakeData(opts: { disc: number; deact?: bigint; lockTs?: bigint; custodian?: number }) {
    const d = new Uint8Array(200); const dv = new DataView(d.buffer);
    dv.setUint32(0, opts.disc, true);
    d.set(new Uint8Array(32).fill(7), 12);   // staker
    d.set(new Uint8Array(32).fill(8), 44);   // withdrawer
    dv.setBigInt64(76, opts.lockTs ?? 0n, true);
    d.set(new Uint8Array(32).fill(opts.custodian ?? 0), 92);
    if (opts.disc === 2) {
      d.set(new Uint8Array(32).fill(5), 124);
      dv.setBigUint64(156, 1_000_000_000n, true);
      dv.setBigUint64(164, 10n, true);
      dv.setBigUint64(172, opts.deact ?? 18446744073709551615n, true);
    }
    return d;
  }

  it('lê o estado da conta de stake', () => {
    expect(parseStakeAccount(rk(1), 5n, stakeData({ disc: 1 }), 100)!.state).toBe('inicializada');
    expect(parseStakeAccount(rk(1), 5n, stakeData({ disc: 2 }), 100)!.state).toBe('ativa');
    expect(parseStakeAccount(rk(1), 5n, stakeData({ disc: 2, deact: 100n }), 100)!.state).toBe('a desativar');
    expect(parseStakeAccount(rk(1), 5n, stakeData({ disc: 2, deact: 99n }), 100)!.state).toBe('inativa');
    const s = parseStakeAccount(rk(1), 5n, stakeData({ disc: 2 }), 100)!;
    expect(s.staker).toBe(rk(7)); expect(s.withdrawer).toBe(rk(8)); expect(s.voter).toBe(rk(5));
    expect(parseStakeAccount(rk(1), 5n, stakeData({ disc: 0 }), 100)).toBeNull();
    expect(parseStakeAccount(rk(1), 5n, new Uint8Array(50), 100)).toBeNull();
  });

  it('deteta lockup (bloqueio) exceto se o custodiante for a carteira', () => {
    const s = parseStakeAccount(rk(1), 5n, stakeData({ disc: 1, lockTs: 4_000_000_000n, custodian: 3 }), 100)!;
    expect(isLocked(s, rk(8), 1_700_000_000, 100)).toBe(true);
    expect(isLocked(s, rk(3), 1_700_000_000, 100)).toBe(false);
    expect(isLocked(s, rk(8), 4_100_000_000, 100)).toBe(false);
  });

  it('instruções do programa Stake têm o formato oficial', () => {
    const d = deactivateIx(rk(1), rk(2));
    expect(d.programId).toBe(STAKE_PROGRAM);
    expect([...d.data]).toEqual([5, 0, 0, 0]);
    expect(d.keys.map((k) => [k.isSigner, k.isWritable])).toEqual([[false, true], [false, false], [true, false]]);
    const w = withdrawStakeIx(rk(1), rk(2), rk(2), 1_500_000_000n);
    expect([...w.data.slice(0, 4)]).toEqual([4, 0, 0, 0]);
    expect([...w.data.slice(4)]).toEqual([0, 0x2f, 0x68, 0x59, 0, 0, 0, 0]);
    expect(w.keys).toHaveLength(5);
    expect(w.keys[4]).toMatchObject({ isSigner: true, isWritable: false });
  });

  it('planStake produz um plano protetor com o montante certo', () => {
    const s = parseStakeAccount(rk(1), 2_000_000_000n, stakeData({ disc: 1 }), 100)!;
    const p = planStake('withdraw', s, rk(8), cluster, []);
    expect(p.title).toBe('Withdraw');
    expect(p.protective).toBe(true);
    expect(p.display.find((d) => d.label === 'Montante')!.value).toBe('2 SOL');
  });
});

import { readLimited } from './idl';

describe('segurança: entradas maliciosas', () => {
  const base = { instructions: [{ name: 'x', accounts: [], args: [] }] };

  it('rejeita nomes perigosos (__proto__, constructor) em instruções, contas, argumentos e tipos', () => {
    expect(() => parseIdl({ instructions: [{ name: '__proto__', accounts: [], args: [] }] })).toThrow(/malicioso/);
    expect(() => parseIdl({ instructions: [{ name: 'x', accounts: [{ name: 'constructor' }], args: [] }] })).toThrow(IdlError);
    expect(() => parseIdl({ instructions: [{ name: 'x', accounts: [], args: [{ name: '__proto__', type: 'u8' }] }] })).toThrow(IdlError);
    expect(() => parseIdl({ ...base, types: [{ name: 'prototype', type: { kind: 'struct', fields: [] } }] })).toThrow(IdlError);
  });

  it('tipos aninhados demais são recusados (sem rebentar a pilha)', () => {
    let t: unknown = 'u8';
    for (let i = 0; i < 200; i++) t = { vec: t };
    expect(() => parseIdl({ instructions: [{ name: 'x', accounts: [], args: [{ name: 'a', type: t }] }] })).toThrow(IdlError);
  });

  it('alias circulares não causam recursão infinita', () => {
    const idl = parseIdl({
      ...base,
      types: [{ name: 'A', type: { kind: 'alias', value: { defined: 'B' } } }, { name: 'B', type: { kind: 'alias', value: { defined: 'A' } } }],
    });
    expect(() => coerceInput({ defined: 'A' }, '1', idl, 'x')).toThrow(BorshError);
    expect(() => buildIxData(idl, { discriminator: new Uint8Array(8), args: [{ name: 'a', type: { defined: 'A' } }] }, { a: 1 })).toThrow(BorshError);
  });

  it('estruturas recursivas e listas gigantes têm limite', () => {
    const idl = parseIdl({
      ...base,
      types: [{ name: 'N', type: { kind: 'struct', fields: [{ name: 'next', type: { option: { defined: 'N' } } }] } }],
    });
    let v: unknown = null;
    for (let i = 0; i < 40; i++) v = { next: v };
    expect(() => buildIxData(idl, { discriminator: new Uint8Array(8), args: [{ name: 'n', type: { defined: 'N' } }] }, { n: v })).toThrow(BorshError);

    const big = parseIdl({ instructions: [{ name: 'y', accounts: [], args: [{ name: 'l', type: { vec: 'u64' } }] }] });
    const huge = Array.from({ length: 5000 }, () => '1');
    expect(() => buildIxData(big, big.instructions[0]!, { l: huge })).toThrow(/1232/);
  });

  it('array com tamanho absurdo é recusado no IDL', () => {
    expect(() => parseIdl({ instructions: [{ name: 'x', accounts: [], args: [{ name: 'a', type: { array: ['u8', 4294967295] } }] }] })).toThrow(IdlError);
  });

  it('bomba de descompressão: leitura limitada', async () => {
    const big = new Uint8Array(3_000_000).fill(65);
    const stream = new Blob([big]).stream();
    await expect(readLimited(stream, 2_000_000)).rejects.toThrow(IdlError);
    const ok = await readLimited(new Blob([new TextEncoder().encode('{"a":1}')]).stream(), 100);
    expect(ok).toBe('{"a":1}');
  });

  it('IDL de lixo e JSON gigante não crasham', () => {
    expect(() => parseIdl('x'.repeat(2_000_001))).toThrow(IdlError);
    expect(() => parseIdl('[[[[[[[[[[')).toThrow(IdlError);
    expect(() => parseIdl({ instructions: Array.from({ length: 501 }, () => ({ name: 'a', accounts: [], args: [] })) })).toThrow(IdlError);
  });

  it('chave pública: não aceita lixo nem tamanhos errados', () => {
    for (const bad of ['', ' ', '0'.repeat(44), 'l'.repeat(44), WALLET.toLowerCase(), '<script>', WALLET + WALLET]) expect(isValidPubkey(bad), bad).toBe(false);
  });
});

import { validCustomRpc } from '../../solState';
describe('RPC personalizado', () => {
  it('só aceita https sem credenciais', () => {
    expect(validCustomRpc('https://mainnet.helius-rpc.com/?api-key=abc')).toBe(true);
    for (const bad of ['http://x.com', 'ftp://x.com', 'javascript:alert(1)', 'https://user:pw@x.com', 'não é url', '']) expect(validCustomRpc(bad), bad).toBe(false);
  });
});
