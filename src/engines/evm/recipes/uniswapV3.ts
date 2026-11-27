import { maxUint128, parseAbi, type Address } from 'viem';
import { fmt, makePlan, requireAddress, requireContract, requireUint, tokenMeta, tryRead } from './common';
import { RecipeError, type Recipe, type RecipeOutput } from './types';

/** NonfungiblePositionManager oficial da Uniswap V3, por rede (fonte: docs.uniswap.org). */
const NPM: Record<number, Address> = {
  1: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
  42161: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
  10: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
  137: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
  8453: '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1',
  56: '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613',
};

const ABI = parseAbi([
  'function name() view returns (string)',
  'function balanceOf(address) view returns (uint256)',
  'function tokenOfOwnerByIndex(address,uint256) view returns (uint256)',
  'function ownerOf(uint256) view returns (address)',
  'function positions(uint256) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
]);

const DECREASE = 'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)';
const COLLECT = 'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)';

const MAX_LIST = 40;

export const uniswapV3Recipe: Recipe = {
  id: 'uniswap-v3',
  icon: '🦄',
  title: 'Retirar liquidez de uma posição Uniswap V3',
  summary: 'Remove a liquidez da tua posição (NFT) e recolhe os tokens e as comissões, em 2 passos.',
  info: 'As posições da Uniswap V3 são NFTs. Retirar tem 2 passos: "decreaseLiquidity" transforma a liquidez em tokens e "collect" envia-os para a tua carteira. Se deixares o ID em branco, listamos as tuas posições.',
  supported: (id) => id in NPM,
  fields: [
    {
      key: 'npm', label: 'Contrato das posições (NonfungiblePositionManager)', kind: 'address', optional: true,
      placeholder: '0x… (preenchido automaticamente)',
      info: 'O contrato oficial da Uniswap V3 que guarda as tuas posições. Já vem preenchido para as redes principais. Por segurança, só aceitamos contratos que se identifiquem como o oficial da Uniswap V3 (forks como a PancakeSwap não são suportados aqui; usa a Consola).',
      defaultFor: (id) => NPM[id],
    },
    {
      key: 'tokenId', label: 'ID da posição (tokenId)', kind: 'uint', optional: true, placeholder: 'ex.: 123456',
      info: 'O número do NFT da tua posição. Vê-o em app.uniswap.org/positions ou no explorer. Em branco = listamos as tuas posições para escolheres.',
    },
    {
      key: 'slippageBps', label: 'Tolerância de preço (pontos base)', kind: 'uint', optional: true, placeholder: '100',
      info: 'Proteção contra bots MEV: o mínimo que aceitas receber no passo 1 é a previsão menos esta tolerância. 100 = 1%. Valores mais baixos protegem mais, mas podem falhar se o preço mexer.',
      defaultFor: () => '100',
    },
  ],
  async run(ctx, v) {
    const npm = requireAddress(v.npm || NPM[ctx.network.chainId], 'Contrato das posições');
    await requireContract(ctx, npm, 'Contrato das posições');
    const out: RecipeOutput = { facts: [], findings: [], steps: [] };

    const name = await tryRead(() => ctx.client.readContract({ address: npm, abi: ABI, functionName: 'name' }));
    if (name !== 'Uniswap V3 Positions NFT-V1') {
      out.findings.push({ level: 'danger', title: 'Este contrato não parece o oficial da Uniswap V3', detail: `O nome devolvido é "${String(name)}". Por segurança não preparamos nenhuma transação. Confirma o endereço na documentação oficial.` });
      return out;
    } else {
      out.findings.push({ level: 'ok', title: 'Contrato oficial da Uniswap V3', detail: 'O nome do contrato corresponde ao NonfungiblePositionManager da Uniswap V3.' });
    }

    // Sem tokenId: listar as posições da carteira.
    if (!v.tokenId?.trim()) {
      const bal = await tryRead(() => ctx.client.readContract({ address: npm, abi: ABI, functionName: 'balanceOf', args: [ctx.account] }));
      if (bal === undefined) throw new RecipeError('Não foi possível ler as tuas posições neste contrato.');
      out.facts.push({ label: 'Posições (NFTs) na carteira', value: bal.toString() });
      if (bal === 0n) {
        out.findings.push({ level: 'info', title: 'Sem posições nesta carteira', detail: 'Se tinhas liquidez, o NFT pode estar em staking/farm (noutro contrato) ou noutra carteira/rede.' });
        return out;
      }
      const count = Number(bal > BigInt(MAX_LIST) ? BigInt(MAX_LIST) : bal);
      const ids = await Promise.all(Array.from({ length: count }, (_, i) =>
        tryRead(() => ctx.client.readContract({ address: npm, abi: ABI, functionName: 'tokenOfOwnerByIndex', args: [ctx.account, BigInt(i)] }))));
      out.picks = [];
      for (const id of ids) {
        if (id === undefined) continue;
        const p = await tryRead(() => ctx.client.readContract({ address: npm, abi: ABI, functionName: 'positions', args: [id] }));
        if (!p) continue;
        const [, , t0, t1, fee, , , liquidity, , , owed0, owed1] = p;
        if (liquidity === 0n && owed0 === 0n && owed1 === 0n) continue; // posição vazia
        const [m0, m1] = await Promise.all([tokenMeta(ctx, t0), tokenMeta(ctx, t1)]);
        out.picks.push({
          label: `#${id} · ${m0.symbol}/${m1.symbol} · ${(fee / 10000).toString()}%${liquidity > 0n ? '' : ' · só comissões'}`,
          values: { tokenId: id.toString() },
        });
      }
      out.findings.push(out.picks.length
        ? { level: 'info', title: 'Escolhe uma posição', detail: 'Carrega numa das posições abaixo para a preencher e volta a analisar.' }
        : { level: 'info', title: 'Todas as posições estão vazias', detail: 'Não há liquidez nem comissões por recolher nas tuas posições.' });
      return out;
    }

    const tokenId = requireUint(v.tokenId, 'ID da posição');
    const owner = await tryRead(() => ctx.client.readContract({ address: npm, abi: ABI, functionName: 'ownerOf', args: [tokenId] }));
    if (!owner) throw new RecipeError(`A posição #${tokenId} não existe neste contrato/rede.`);
    if (owner.toLowerCase() !== ctx.account.toLowerCase()) {
      out.findings.push({ level: 'danger', title: 'O NFT não está na tua carteira', detail: `O dono atual é ${owner}. Se está num contrato de staking/farm, tens de o desbloquear lá primeiro. Só o dono pode retirar a liquidez.` });
      return out;
    }
    const p = await ctx.client.readContract({ address: npm, abi: ABI, functionName: 'positions', args: [tokenId] });
    const [, , t0, t1, fee, , , liquidity, , , owed0, owed1] = p;
    const [m0, m1] = await Promise.all([tokenMeta(ctx, t0), tokenMeta(ctx, t1)]);
    out.facts.push(
      { label: 'Par', value: `${m0.symbol} / ${m1.symbol} (${(fee / 10000).toString()}%)` },
      { label: 'Liquidez', value: liquidity.toString() },
      { label: 'Comissões já acumuladas', value: `${fmt(owed0, m0.decimals, m0.symbol)} + ${fmt(owed1, m1.decimals, m1.symbol)}` },
    );

    if (liquidity === 0n && owed0 === 0n && owed1 === 0n) {
      out.findings.push({ level: 'info', title: 'Posição vazia', detail: 'Não há liquidez nem comissões por recolher.' });
      return out;
    }

    const bps = v.slippageBps?.trim() ? requireUint(v.slippageBps, 'Tolerância') : 100n;
    if (bps > 5000n) throw new RecipeError('Tolerância demasiado alta (máx. 5000 = 50%).');
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 30 * 60);

    if (liquidity > 0n) {
      // Prever quanto sai e usar essa previsão (menos tolerância) como mínimo.
      const probe = makePlan(ctx, npm, DECREASE, [{ tokenId, liquidity, amount0Min: 0n, amount1Min: 0n, deadline }]);
      const sim = await tryRead(() => ctx.client.simulateContract({
        address: npm, abi: probe.abi, functionName: 'decreaseLiquidity', args: probe.args, account: ctx.account,
      } as never)) as { result: readonly [bigint, bigint] } | undefined;
      let min0 = 0n; let min1 = 0n;
      if (sim) {
        const [a0, a1] = sim.result;
        min0 = (a0 * (10000n - bps)) / 10000n;
        min1 = (a1 * (10000n - bps)) / 10000n;
        out.facts.push({ label: 'Vais libertar (estimativa)', value: `${fmt(a0, m0.decimals, m0.symbol)} + ${fmt(a1, m1.decimals, m1.symbol)}` });
      } else {
        out.findings.push({ level: 'warn', title: 'Não foi possível prever os montantes', detail: 'A simulação falhou, por isso o mínimo ficou a 0 (sem proteção de preço). Revê com muito cuidado.' });
      }
      out.steps.push({
        title: 'Passo 1 — Retirar a liquidez',
        explain: 'Transforma toda a liquidez da posição em tokens (ficam "por recolher" no contrato). Ainda não chegam à carteira.',
        plan: makePlan(ctx, npm, DECREASE, [{ tokenId, liquidity, amount0Min: min0, amount1Min: min1, deadline }]),
      });
    }
    out.steps.push({
      title: liquidity > 0n ? 'Passo 2 — Recolher os tokens' : 'Recolher as comissões',
      explain: 'Envia para a tua carteira todos os tokens e comissões da posição.',
      plan: makePlan(ctx, npm, COLLECT, [{ tokenId, recipient: ctx.account, amount0Max: maxUint128, amount1Max: maxUint128 }]),
    });
    out.findings.push({ level: 'info', title: 'O NFT vazio fica contigo', detail: 'Depois de recolher, o NFT continua na carteira sem valor. Podes queimá-lo na Consola (função burn) ou ignorá-lo.' });
    return out;
  },
};
