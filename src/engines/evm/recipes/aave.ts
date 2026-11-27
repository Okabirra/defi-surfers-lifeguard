import { maxUint256, parseAbi, type Address } from 'viem';
import { fmt, makePlan, requireAddress, requireContract, tokenMeta, tryRead } from './common';
import { RecipeError, type Recipe, type RecipeOutput } from './types';

/** Pool da Aave V3 por rede (fonte: aave.com/docs / address-book). */
const POOL: Record<number, Address> = {
  1: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
  42161: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  10: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  137: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  43114: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  8453: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
};

const POOL_ABI = parseAbi([
  'function getReserveData(address asset) view returns (uint256 configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt)',
  'function getUserAccountData(address user) view returns (uint256 totalCollateralBase, uint256 totalDebtBase, uint256 availableBorrowsBase, uint256 currentLiquidationThreshold, uint256 ltv, uint256 healthFactor)',
]);
const ATOKEN_ABI = parseAbi(['function POOL() view returns (address)', 'function balanceOf(address) view returns (uint256)']);
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)']);

export const aaveRecipe: Recipe = {
  id: 'aave-v3',
  icon: '👻',
  title: 'Retirar um depósito da Aave V3',
  summary: 'Levanta um ativo que depositaste na Aave, respeitando a liquidez disponível e a tua dívida.',
  info: 'Na Aave, ao depositar recebes aTokens. Levantar devolve o ativo original. Se tens empréstimos, retirar colateral pode pôr a tua posição em risco de liquidação — a receita mostra o health factor.',
  supported: (id) => id in POOL,
  fields: [
    {
      key: 'pool', label: 'Pool da Aave V3', kind: 'address', optional: true, placeholder: '0x… (preenchido automaticamente)',
      info: 'O contrato principal da Aave V3 nesta rede. Já vem preenchido. Confirma-o em aave.com/docs/resources/addresses se mudares.',
      defaultFor: (id) => POOL[id],
    },
    {
      key: 'asset', label: 'Ativo a levantar (token)', kind: 'address', placeholder: '0x… (ex.: USDC, WETH)',
      info: 'O endereço do token ORIGINAL que depositaste (por exemplo o USDC), não o do aToken. Copia-o do explorer ou da lista oficial de tokens.',
    },
  ],
  async run(ctx, v) {
    const pool = requireAddress(v.pool || POOL[ctx.network.chainId], 'Pool');
    const asset = requireAddress(v.asset, 'Ativo');
    await requireContract(ctx, pool, 'Pool');
    await requireContract(ctx, asset, 'Ativo');
    const out: RecipeOutput = { facts: [], findings: [], steps: [] };

    const reserve = await tryRead(() => ctx.client.readContract({ address: pool, abi: POOL_ABI, functionName: 'getReserveData', args: [asset] }));
    const aToken = reserve?.[8];
    if (!reserve || !aToken || /^0x0+$/.test(aToken)) {
      throw new RecipeError('Este ativo não existe neste Pool da Aave (ou o Pool não é da Aave V3). Confirma o token e a rede.');
    }
    const poolOfAToken = await tryRead(() => ctx.client.readContract({ address: aToken, abi: ATOKEN_ABI, functionName: 'POOL' }));
    if (poolOfAToken && poolOfAToken.toLowerCase() !== pool.toLowerCase()) {
      out.findings.push({ level: 'danger', title: 'O aToken aponta para outro Pool', detail: `O aToken diz pertencer a ${poolOfAToken}. O Pool indicado pode não ser o oficial — confirma o endereço.` });
      return out;
    }

    const meta = await tokenMeta(ctx, asset);
    const [bal, liquidity, acct] = await Promise.all([
      tryRead(() => ctx.client.readContract({ address: aToken, abi: ATOKEN_ABI, functionName: 'balanceOf', args: [ctx.account] })),
      tryRead(() => ctx.client.readContract({ address: asset, abi: ERC20, functionName: 'balanceOf', args: [aToken] })),
      tryRead(() => ctx.client.readContract({ address: pool, abi: POOL_ABI, functionName: 'getUserAccountData', args: [ctx.account] })),
    ]);
    if (bal === undefined) throw new RecipeError('Não foi possível ler o teu saldo na Aave.');
    out.facts.push({ label: `Depositado (${meta.symbol})`, value: fmt(bal, meta.decimals, meta.symbol) });
    if (liquidity !== undefined) out.facts.push({ label: 'Liquidez disponível no Pool', value: fmt(liquidity, meta.decimals, meta.symbol) });

    if (bal === 0n) {
      out.findings.push({ level: 'info', title: 'Sem depósito deste ativo', detail: 'O teu saldo de aTokens é 0 nesta rede. Confirma o ativo, a rede e a carteira.' });
      return out;
    }

    if (acct) {
      const [, debt, , , , hf] = acct;
      if (debt > 0n) {
        const hfNum = hf === maxUint256 ? Infinity : Number(hf) / 1e18;
        out.facts.push({ label: 'Health factor', value: Number.isFinite(hfNum) ? hfNum.toFixed(2) : '∞' });
        out.findings.push({
          level: hfNum < 1.5 ? 'danger' : 'warn',
          title: 'Tens dívida na Aave',
          detail: 'Retirar colateral baixa o health factor e pode levar a liquidação. Se a simulação falhar, repaga primeiro parte da dívida (na Consola, função repay).',
        });
      }
    }

    const all = liquidity === undefined || bal <= liquidity;
    const amount = all ? maxUint256 : liquidity;
    if (!all) {
      out.findings.push({ level: 'warn', title: 'O Pool não tem liquidez para tudo', detail: `Só há ${fmt(liquidity!, meta.decimals, meta.symbol)} disponíveis. Vamos levantar esse máximo; repete quando houver mais liquidez.` });
    }
    out.steps.push({
      title: `Levantar ${meta.symbol}`,
      explain: all
        ? `Levanta todo o teu depósito (${fmt(bal, meta.decimals, meta.symbol)}, juros incluídos) diretamente para a tua carteira.`
        : `Levanta ${fmt(liquidity!, meta.decimals, meta.symbol)} (o máximo disponível) para a tua carteira.`,
      plan: makePlan(ctx, pool, 'function withdraw(address asset, uint256 amount, address to) returns (uint256)', [asset, amount, ctx.account]),
    });
    return out;
  },
};
