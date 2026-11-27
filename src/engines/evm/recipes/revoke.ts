import { parseAbi } from 'viem';
import { fmt, makePlan, requireAddress, requireContract, tokenMeta, tryRead } from './common';
import { type Recipe, type RecipeOutput } from './types';

const ABI = parseAbi(['function allowance(address owner, address spender) view returns (uint256)']);

export const revokeRecipe: Recipe = {
  id: 'revoke',
  icon: '🧯',
  title: 'Revogar uma aprovação de token (ERC-20)',
  summary: 'Tira a um contrato a permissão de gastar os teus tokens. A primeira coisa a fazer se houver suspeita de hack.',
  info: 'Quando "aprovas" um contrato, ele pode gastar os teus tokens até ao limite aprovado, mesmo depois de deixares de usar o site. Revogar põe esse limite a 0.',
  supported: () => true,
  fields: [
    { key: 'token', label: 'Token', kind: 'address', placeholder: '0x…', info: 'O endereço do token cuja aprovação queres revogar (por exemplo o USDC).' },
    { key: 'spender', label: 'Contrato com permissão (spender)', kind: 'address', placeholder: '0x…', info: 'O endereço a quem deste permissão. Vê-o no explorer da tua carteira, na secção de aprovações (por exemplo "Token Approvals" no Etherscan).' },
  ],
  async run(ctx, v) {
    const token = requireAddress(v.token, 'Token');
    const spender = requireAddress(v.spender, 'Spender');
    await requireContract(ctx, token, 'Token');
    const out: RecipeOutput = { facts: [], findings: [], steps: [] };
    const meta = await tokenMeta(ctx, token);
    const allowance = await tryRead(() => ctx.client.readContract({ address: token, abi: ABI, functionName: 'allowance', args: [ctx.account, spender] }));
    if (allowance === undefined) {
      out.findings.push({ level: 'warn', title: 'Não foi possível ler a aprovação', detail: 'O token não respondeu a allowance(). Podes tentar revogar na mesma; a simulação dirá se funciona.' });
    } else {
      out.facts.push({ label: 'Aprovação atual', value: allowance >= 2n ** 255n ? 'ILIMITADA' : fmt(allowance, meta.decimals, meta.symbol) });
      if (allowance === 0n) {
        out.findings.push({ level: 'ok', title: 'Já não há aprovação', detail: 'Este contrato não tem permissão para gastar este token. Nada a fazer.' });
        return out;
      }
    }
    out.steps.push({
      title: 'Revogar a aprovação',
      explain: `Põe a permissão de ${spender} sobre ${meta.symbol} a 0. Custa só gas, não mexe nos teus tokens.`,
      plan: makePlan(ctx, token, 'function approve(address spender, uint256 amount) returns (bool)', [spender, 0n]),
    });
    return out;
  },
};
