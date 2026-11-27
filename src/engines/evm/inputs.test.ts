import { describe, expect, it } from 'vitest';
import { maxUint256, type AbiParameter } from 'viem';
import { humanToRaw, parseParam } from './inputs';
import { parseAbi } from './abi';
import { assessRisk, exactAbi, flattenArgs, overallRisk, type TxPlan } from './tx';
import { STANDARD_ABIS } from './standardAbis';

const p = (type: string, name = 'x', components?: AbiParameter[]) => ({ type, name, components }) as AbiParameter;

describe('parseParam', () => {
  it('aceita endereços em minúsculas e devolve checksum', () => {
    expect(parseParam(p('address'), '0xd8da6bf26964af9d7eed9e03e53415d37aa96045')).toBe('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
  });
  it('rejeita checksum errado', () => {
    expect(() => parseParam(p('address'), '0xD8da6bf26964af9d7eed9e03e53415d37aa96045')).toThrow(/checksum/);
  });
  it('rejeita decimais em uint', () => {
    expect(() => parseParam(p('uint256'), '1.5')).toThrow(/inteiros/);
  });
  it('valida limites de uint8', () => {
    expect(parseParam(p('uint8'), '255')).toBe(255n);
    expect(() => parseParam(p('uint8'), '256')).toThrow(/intervalo/);
  });
  it('aceita int negativo', () => {
    expect(parseParam(p('int24'), '-887220')).toBe(-887220n);
  });
  it('processa arrays JSON', () => {
    expect(parseParam(p('uint256[]'), '["1","2"]')).toEqual([1n, 2n]);
  });
  it('processa tuples com nomes', () => {
    const t = p('tuple', 'params', [p('uint256', 'tokenId'), p('address', 'recipient')]);
    expect(parseParam(t, { tokenId: '7', recipient: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045' })).toEqual({
      tokenId: 7n,
      recipient: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
    });
  });
  it('valida bytes32', () => {
    expect(() => parseParam(p('bytes32'), '0x1234')).toThrow(/64/);
  });
});

describe('humanToRaw', () => {
  it('converte USDC', () => expect(humanToRaw('1.5', 6)).toBe('1500000'));
  it('aceita vírgula', () => expect(humanToRaw('2,25', 18)).toBe('2250000000000000000'));
  it('rejeita casas a mais', () => expect(() => humanToRaw('1.1234567', 6)).toThrow());
});

describe('parseAbi', () => {
  it('aceita artefactos Hardhat', () => {
    expect(parseAbi('{"abi":[{"type":"function","name":"a","inputs":[],"outputs":[],"stateMutability":"view"}]}')).toHaveLength(1);
  });
  it('rejeita JSON inválido', () => expect(() => parseAbi('[{')).toThrow(/JSON/));
  it('rejeita nomes estranhos', () => {
    expect(() => parseAbi('[{"type":"function","name":"<img>","inputs":[]}]')).toThrow();
  });
});

describe('assessRisk', () => {
  const me = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' as const;
  const other = '0x000000000000000000000000000000000000dEaD' as const;
  const erc4626 = STANDARD_ABIS.find((s) => s.id === 'erc4626')!.abi;
  const erc20 = STANDARD_ABIS.find((s) => s.id === 'erc20')!.abi;
  const fn = (abi: typeof erc20, name: string) => abi.find((x) => x.type === 'function' && x.name === name) as never;
  const base = { network: { chainId: 1, name: 'Ethereum', nativeSymbol: 'ETH', rpcUrls: [] }, contract: other, value: 0n, account: me };

  it('redeem para a própria carteira é seguro', () => {
    const plan: TxPlan = { ...base, abi: erc4626, fn: fn(erc4626, 'redeem'), args: [10n, me, me] };
    expect(overallRisk(assessRisk(plan))).toBe('safe');
  });
  it('redeem para outro endereço é perigoso', () => {
    const plan: TxPlan = { ...base, abi: erc4626, fn: fn(erc4626, 'redeem'), args: [10n, other, me] };
    expect(overallRisk(assessRisk(plan))).toBe('danger');
  });
  it('approve ilimitado é perigoso; approve 0 é seguro (revogação)', () => {
    const a: TxPlan = { ...base, abi: erc20, fn: fn(erc20, 'approve'), args: [other, maxUint256] };
    const r: TxPlan = { ...base, abi: erc20, fn: fn(erc20, 'approve'), args: [other, 0n] };
    expect(overallRisk(assessRisk(a))).toBe('danger');
    expect(assessRisk(r).some((n) => /REVOGA/.test(n.text))).toBe(true);
  });
});

describe('structs e ABI exata', () => {
  const me = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' as const;
  const other = '0x000000000000000000000000000000000000dEaD' as const;
  const npm = STANDARD_ABIS.find((s) => s.id === 'univ3-npm')!.abi;
  const collect = npm.find((x) => x.type === 'function' && x.name === 'collect') as never;
  const base = { network: { chainId: 1, name: 'Ethereum', nativeSymbol: 'ETH', rpcUrls: [] }, contract: other, abi: npm, fn: collect, value: 0n, account: me };

  it('collect com recipient de outro endereço (dentro da struct) é perigoso', () => {
    const plan: TxPlan = { ...base, args: [{ tokenId: 1n, recipient: other, amount0Max: 1n, amount1Max: 1n }] };
    const notes = assessRisk(plan);
    expect(overallRisk(notes)).toBe('danger');
    expect(notes.some((n) => /params\.recipient/.test(n.text))).toBe(true);
  });
  it('collect para a própria carteira é seguro', () => {
    const plan: TxPlan = { ...base, args: [{ tokenId: 1n, recipient: me, amount0Max: 1n, amount1Max: 1n }] };
    expect(overallRisk(assessRisk(plan))).toBe('safe');
  });
  it('flattenArgs percorre listas de endereços', () => {
    const leaves = flattenArgs([{ type: 'address[]', name: 'tos' }] as never, [[me, other]]);
    expect(leaves.map((l) => l.path)).toEqual(['tos[0]', 'tos[1]']);
  });
  it('exactAbi contém só a função escolhida', () => {
    expect(exactAbi({ fn: collect })).toHaveLength(1);
  });
});

import { privateKeyToAccount } from 'viem/accounts';
import { exportProfiles, importProfiles, DEFAULT_SETTINGS } from '../../lib/storage';

describe('perfis assinados', () => {
  const acct = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
  const profile = { id: 'x', name: 'Teste', chainId: 1, address: '0x0000000000000000000000000000000000000001', notes: '', abi: [], createdAt: 1 } as never;
  const sign = async (message: string) => ({ signer: acct.address, signature: await acct.signMessage({ message }) });

  it('aceita assinatura válida e reconhece autor de confiança', async () => {
    const text = await exportProfiles([profile], sign);
    const r = await importProfiles(text, [acct.address]);
    expect(r.signature).toEqual({ state: 'valid', signer: acct.address, trusted: true });
    const r2 = await importProfiles(text, []);
    expect(r2.signature.state === 'valid' && r2.signature.trusted).toBe(false);
  });

  it('rejeita conteúdo alterado depois de assinado', async () => {
    const text = await exportProfiles([profile], sign);
    const tampered = JSON.parse(text);
    tampered.profiles[0].name = 'Burla';
    const r = await importProfiles(JSON.stringify(tampered), [acct.address]);
    expect(r.signature.state).toBe('invalid');
    expect(r.hashOk).toBe(false);
  });

  it('rejeita signer forjado', async () => {
    const text = await exportProfiles([profile], sign);
    const forged = JSON.parse(text);
    forged.signature.signer = '0x000000000000000000000000000000000000dEaD';
    const r = await importProfiles(JSON.stringify(forged), []);
    expect(r.signature.state).toBe('invalid');
  });

  it('ficheiro sem assinatura', async () => {
    const r = await importProfiles(await exportProfiles([profile]));
    expect(r.signature.state).toBe('none');
    expect(DEFAULT_SETTINGS.trustedSigners).toEqual([]);
  });
});
