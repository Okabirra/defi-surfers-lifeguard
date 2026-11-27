import { describe, expect, it } from 'vitest';
import { maxUint128, maxUint256, type Address, type PublicClient } from 'viem';
import { PRESET_NETWORKS } from '../chains';
import { assessRisk, overallRisk } from '../tx';
import { RECIPES, RecipeError, type RecipeCtx } from './index';

const ME = '0x1111111111111111111111111111111111111111' as Address;
const VAULT = '0x2222222222222222222222222222222222222222' as Address;
const ASSET = '0x3333333333333333333333333333333333333333' as Address;
const ATOKEN = '0x4444444444444444444444444444444444444444' as Address;
const NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88' as Address;
const POOL = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2' as Address;
const network = PRESET_NETWORKS.find((n) => n.chainId === 1)!;

type Handler = (args: readonly unknown[], address: Address) => unknown;
function fakeClient(h: Record<string, Handler>, noCode: Address[] = []): RecipeCtx {
  const client = {
    getCode: async ({ address }: { address: Address }) => (noCode.includes(address) ? '0x' : '0x6080'),
    readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      const f = h[functionName];
      if (!f) throw new Error(`sem handler ${functionName}`);
      return f(args ?? [], address);
    },
    simulateContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === 'decreaseLiquidity') return { result: [1000n, 2000n] };
      throw new Error('revert');
    },
  } as unknown as PublicClient;
  return { client, network, account: ME };
}
const recipe = (id: string) => RECIPES.find((r) => r.id === id)!;
const erc20 = { symbol: () => 'TKN', decimals: () => 6 };

describe('receita ERC-4626', () => {
  const base = { ...erc20, asset: () => ASSET, totalAssets: () => 10n ** 12n };
  it('resgata o máximo permitido, para a própria carteira', async () => {
    const ctx = fakeClient({ ...base, balanceOf: () => 5_000_000n, maxRedeem: () => 3_000_000n, previewRedeem: () => 3_100_000n });
    const out = await recipe('erc4626').run(ctx, { vault: VAULT });
    expect(out.steps).toHaveLength(1);
    expect(out.steps[0]!.plan.args).toEqual([3_000_000n, ME, ME]);
    expect(out.findings.some((f) => f.level === 'warn')).toBe(true);
    expect(overallRisk(assessRisk(out.steps[0]!.plan))).not.toBe('danger');
  });
  it('sem shares → sem passos', async () => {
    const ctx = fakeClient({ ...base, balanceOf: () => 0n, maxRedeem: () => 0n });
    expect((await recipe('erc4626').run(ctx, { vault: VAULT })).steps).toHaveLength(0);
  });
  it('maxRedeem = 0 → perigo e sem passos', async () => {
    const ctx = fakeClient({ ...base, balanceOf: () => 5n, maxRedeem: () => 0n });
    const out = await recipe('erc4626').run(ctx, { vault: VAULT });
    expect(out.steps).toHaveLength(0);
    expect(out.findings[0]!.level).toBe('danger');
  });
  it('rejeita endereços inválidos e não-contratos', async () => {
    const ctx = fakeClient({ ...base }, [VAULT]);
    await expect(recipe('erc4626').run(ctx, { vault: 'abc' })).rejects.toBeInstanceOf(RecipeError);
    await expect(recipe('erc4626').run(ctx, { vault: VAULT })).rejects.toBeInstanceOf(RecipeError);
  });
});

describe('receita Uniswap V3', () => {
  const pos = (liq: bigint, o0 = 0n, o1 = 0n) => [0n, ME, ASSET, VAULT, 3000, -1, 1, liq, 0n, 0n, o0, o1] as const;
  const common = { ...erc20, name: () => 'Uniswap V3 Positions NFT-V1', ownerOf: () => ME };
  it('2 passos: decrease com mínimos protegidos + collect para a carteira', async () => {
    const ctx = fakeClient({ ...common, positions: () => pos(500n) });
    const out = await recipe('uniswap-v3').run(ctx, { npm: NPM, tokenId: '7', slippageBps: '100' });
    expect(out.steps).toHaveLength(2);
    const dec = out.steps[0]!.plan.args[0] as { amount0Min: bigint; amount1Min: bigint; liquidity: bigint };
    expect(dec.liquidity).toBe(500n);
    expect(dec.amount0Min).toBe(990n); // 1000 - 1%
    expect(dec.amount1Min).toBe(1980n);
    const col = out.steps[1]!.plan.args[0] as { recipient: string; amount0Max: bigint };
    expect(col.recipient).toBe(ME);
    expect(col.amount0Max).toBe(maxUint128);
    for (const s of out.steps) expect(overallRisk(assessRisk(s.plan))).not.toBe('danger');
  });
  it('só comissões → apenas collect', async () => {
    const ctx = fakeClient({ ...common, positions: () => pos(0n, 5n, 0n) });
    const out = await recipe('uniswap-v3').run(ctx, { npm: NPM, tokenId: '7' });
    expect(out.steps).toHaveLength(1);
    expect(out.steps[0]!.plan.fn.name).toBe('collect');
  });
  it('NFT de outro dono (staking) → perigo, sem passos', async () => {
    const ctx = fakeClient({ ...common, ownerOf: () => VAULT, positions: () => pos(1n) });
    const out = await recipe('uniswap-v3').run(ctx, { npm: NPM, tokenId: '7' });
    expect(out.steps).toHaveLength(0);
    expect(out.findings.at(-1)!.level).toBe('danger');
  });
  it('contrato que não é o oficial → aviso de perigo', async () => {
    const ctx = fakeClient({ ...common, name: () => 'Burla NFT' });
    const out = await recipe('uniswap-v3').run(ctx, { npm: NPM, tokenId: '7' });
    expect(out.findings[0]!.level).toBe('danger');
  });
  it('sem tokenId lista posições e ignora as vazias', async () => {
    const ctx = fakeClient({
      ...common, balanceOf: () => 2n,
      tokenOfOwnerByIndex: (a) => (a[1] === 0n ? 11n : 12n),
      positions: (a) => (a[0] === 11n ? pos(5n) : pos(0n)),
    });
    const out = await recipe('uniswap-v3').run(ctx, { npm: NPM });
    expect(out.picks).toHaveLength(1);
    expect(out.picks![0]!.values.tokenId).toBe('11');
  });
});

describe('receita Aave V3', () => {
  const reserve = [0n, 0n, 0n, 0n, 0n, 0n, 0, 0, ATOKEN, ASSET, ASSET, ASSET, 0n, 0n, 0n] as const;
  const mk = (bal: bigint, liq: bigint, debt = 0n) => ({
    ...erc20,
    getReserveData: () => reserve,
    POOL: () => POOL,
    getUserAccountData: () => [10n, debt, 0n, 0n, 0n, debt ? 12n * 10n ** 17n : maxUint256] as const,
    balanceOf: (_a: readonly unknown[], addr: Address) => (addr === ATOKEN ? bal : liq),
  });
  it('levanta tudo (max) quando há liquidez, e o aviso é "seguro"', async () => {
    const out = await recipe('aave-v3').run(fakeClient(mk(100n, 1000n)), { pool: POOL, asset: ASSET });
    const plan = out.steps[0]!.plan;
    expect(plan.args).toEqual([ASSET, maxUint256, ME]);
    expect(overallRisk(assessRisk(plan))).toBe('safe');
  });
  it('limita à liquidez disponível', async () => {
    const out = await recipe('aave-v3').run(fakeClient(mk(100n, 40n)), { pool: POOL, asset: ASSET });
    expect(out.steps[0]!.plan.args[1]).toBe(40n);
  });
  it('avisa quando há dívida', async () => {
    const out = await recipe('aave-v3').run(fakeClient(mk(100n, 1000n, 5n)), { pool: POOL, asset: ASSET });
    expect(out.findings.some((f) => f.level === 'danger')).toBe(true);
  });
  it('aToken de outro Pool → perigo e sem passos', async () => {
    const h = { ...mk(100n, 1000n), POOL: () => VAULT };
    const out = await recipe('aave-v3').run(fakeClient(h), { pool: POOL, asset: ASSET });
    expect(out.steps).toHaveLength(0);
  });
  it('ativo desconhecido → erro claro', async () => {
    const h = { ...mk(1n, 1n), getReserveData: () => [0n, 0n, 0n, 0n, 0n, 0n, 0, 0, '0x0000000000000000000000000000000000000000', ASSET, ASSET, ASSET, 0n, 0n, 0n] as const };
    await expect(recipe('aave-v3').run(fakeClient(h), { pool: POOL, asset: ASSET })).rejects.toBeInstanceOf(RecipeError);
  });
});

describe('receita revogar', () => {
  it('prepara approve(spender, 0) marcado como seguro', async () => {
    const ctx = fakeClient({ ...erc20, allowance: () => 123n });
    const out = await recipe('revoke').run(ctx, { token: ASSET, spender: VAULT });
    expect(out.steps[0]!.plan.args).toEqual([VAULT, 0n]);
    expect(overallRisk(assessRisk(out.steps[0]!.plan))).toBe('safe');
  });
  it('sem aprovação → nada a fazer', async () => {
    const ctx = fakeClient({ ...erc20, allowance: () => 0n });
    expect((await recipe('revoke').run(ctx, { token: ASSET, spender: VAULT })).steps).toHaveLength(0);
  });
});

import { latestApprovals, APPROVAL_TOPIC } from '../approvals';

describe('revogador: eventos Approval', () => {
  const owner = '0x1111111111111111111111111111111111111111' as const;
  const pad = (a: string) => `0x${'0'.repeat(24)}${a.slice(2).toLowerCase()}`;
  const tokenA = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const sp1 = '0x2222222222222222222222222222222222222222';
  const sp2 = '0x3333333333333333333333333333333333333333';
  const log = (token: string, spender: string, block: number, extra: Partial<{ topics: string[]; idx: string }> = {}) => ({
    address: token, topics: extra.topics ?? [APPROVAL_TOPIC, pad(owner), pad(spender)], data: '0x', blockNumber: '0x' + block.toString(16), logIndex: extra.idx ?? '0x0',
  });

  it('fica com o evento mais recente de cada par token+spender', () => {
    const r = latestApprovals([log(tokenA, sp1, 5), log(tokenA, sp1, 9), log(tokenA, sp2, 7)], owner);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ spender: sp1, blockNumber: 9n });
  });
  it('ignora NFTs (4 tópicos), outros donos e lixo', () => {
    const nft = log(tokenA, sp1, 3, { topics: [APPROVAL_TOPIC, pad(owner), pad(sp1), pad('0x5')] });
    const other = log(tokenA, sp1, 4, { topics: [APPROVAL_TOPIC, pad('0x9999999999999999999999999999999999999999'), pad(sp1)] });
    const junk = { address: 'xyz', topics: 'no', data: '', blockNumber: 'zz' } as never;
    expect(latestApprovals([nft, other, junk, null as never], owner)).toEqual([]);
  });
  it('desempata pelo logIndex no mesmo bloco', () => {
    const r = latestApprovals([log(tokenA, sp1, 5, { idx: '0x1' }), log(tokenA, sp1, 5, { idx: '0x7' })], owner);
    expect(r[0]!.logIndex).toBe(7n);
  });
});
