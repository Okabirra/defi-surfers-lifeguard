import { parseAbi } from 'viem';
import { fmt, makePlan, requireAddress, requireContract, tokenMeta, tryRead } from './common';
import { RecipeError, type Recipe, type RecipeOutput } from './types';

const ABI = parseAbi([
  'function asset() view returns (address)',
  'function balanceOf(address) view returns (uint256)',
  'function maxRedeem(address) view returns (uint256)',
  'function previewRedeem(uint256) view returns (uint256)',
  'function totalAssets() view returns (uint256)',
]);

export const erc4626Recipe: Recipe = {
  id: 'erc4626',
  icon: '🏦',
  title: 'Retirar tudo de um vault (ERC-4626)',
  summary: 'Devolve as tuas shares ao vault e recebe de volta o ativo depositado (Yearn, Morpho, Euler, Sky…).',
  info: 'Muitos vaults seguem o standard ERC-4626. Esta receita lê quantas shares tens, quanto o vault te deixa resgatar agora e prepara o resgate para a tua carteira.',
  supported: () => true,
  fields: [
    {
      key: 'vault', label: 'Endereço do vault', kind: 'address', placeholder: '0x…',
      info: 'O endereço do contrato do vault (não o do token que depositaste). Encontras na documentação oficial do protocolo ou no explorer, na página da tua posição.',
    },
  ],
  async run(ctx, v) {
    const vault = requireAddress(v.vault, 'Vault');
    await requireContract(ctx, vault, 'Vault');
    const [asset, shares, maxRedeem, total] = await Promise.all([
      tryRead(() => ctx.client.readContract({ address: vault, abi: ABI, functionName: 'asset' })),
      tryRead(() => ctx.client.readContract({ address: vault, abi: ABI, functionName: 'balanceOf', args: [ctx.account] })),
      tryRead(() => ctx.client.readContract({ address: vault, abi: ABI, functionName: 'maxRedeem', args: [ctx.account] })),
      tryRead(() => ctx.client.readContract({ address: vault, abi: ABI, functionName: 'totalAssets' })),
    ]);
    if (!asset || shares === undefined) {
      throw new RecipeError('Este contrato não responde como um vault ERC-4626 (asset/balanceOf). Usa a Consola com a ABI do protocolo.');
    }
    const vMeta = await tokenMeta(ctx, vault);
    const aMeta = await tokenMeta(ctx, asset);
    const out: RecipeOutput = { facts: [], findings: [], steps: [] };
    out.facts.push({ label: 'Ativo do vault', value: `${aMeta.symbol} (${asset})` });
    out.facts.push({ label: 'As tuas shares', value: fmt(shares, vMeta.decimals, vMeta.symbol) });

    if (shares === 0n) {
      out.findings.push({ level: 'info', title: 'Não tens shares neste vault', detail: 'O saldo desta carteira é 0. Confirma que ligaste a carteira certa e que a rede é a correta.' });
      return out;
    }
    const redeemable = maxRedeem === undefined ? shares : maxRedeem < shares ? maxRedeem : shares;
    if (maxRedeem !== undefined) out.facts.push({ label: 'Máximo que o vault deixa resgatar agora', value: fmt(maxRedeem, vMeta.decimals, vMeta.symbol) });
    if (total !== undefined) out.facts.push({ label: 'Total no vault', value: fmt(total, aMeta.decimals, aMeta.symbol) });

    if (redeemable === 0n) {
      out.findings.push({ level: 'danger', title: 'O vault não deixa resgatar nada agora', detail: 'maxRedeem devolve 0: o vault pode estar pausado, sem liquidez ou com limites. Nenhum frontend contorna isto; espera pelos comunicados oficiais.' });
      return out;
    }
    if (redeemable < shares) {
      out.findings.push({ level: 'warn', title: 'Só podes resgatar uma parte agora', detail: 'O vault limita o resgate (liquidez ou limites). Vamos resgatar o máximo permitido; podes repetir mais tarde com o resto.' });
    }
    const assets = await tryRead(() => ctx.client.readContract({ address: vault, abi: ABI, functionName: 'previewRedeem', args: [redeemable] }));
    if (assets !== undefined) out.facts.push({ label: 'Vais receber (estimativa)', value: fmt(assets, aMeta.decimals, aMeta.symbol) });
    out.findings.push({ level: 'info', title: 'Sem proteção de slippage no resgate', detail: 'O standard ERC-4626 não tem valor mínimo. O que recebes depende do preço das shares no momento. Confirma a estimativa na simulação.' });

    out.steps.push({
      title: 'Resgatar as shares',
      explain: `Devolve ${fmt(redeemable, vMeta.decimals, vMeta.symbol)} ao vault e recebe ${aMeta.symbol} diretamente na tua carteira.`,
      plan: makePlan(ctx, vault, 'function redeem(uint256 shares, address receiver, address owner) returns (uint256 assets)', [redeemable, ctx.account, ctx.account]),
    });
    return out;
  },
};
