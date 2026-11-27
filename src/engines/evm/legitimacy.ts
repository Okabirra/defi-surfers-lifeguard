import { parseAbiItem, type Abi, type Address, type PublicClient } from 'viem';
import { getFunctions } from './abi';
import type { Diagnostics, Finding } from './inspect';

export interface LegitInput {
  client: PublicClient;
  address: Address;
  diag: Diagnostics;
  abi: Abi;
  /** Dados da verificação do contrato principal (Sourcify). undefined = sem verificação conhecida. */
  verification?: { source: string; match?: string; deploymentBlock?: bigint };
  account?: Address;
}

const UPGRADED = parseAbiItem('event Upgraded(address indexed implementation)');
/** Janela de blocos para procurar upgrades recentes (limite prudente para RPCs públicos). */
const LOG_WINDOW = 40_000n;

const DAY = 86_400;

function ageText(seconds: number): string {
  const d = Math.floor(seconds / DAY);
  if (d < 1) return 'menos de 1 dia';
  if (d < 60) return `${d} dias`;
  if (d < 730) return `${Math.floor(d / 30)} meses`;
  return `${(d / 365).toFixed(1)} anos`;
}

async function safe<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch { return undefined; }
}

/** Sinais de legitimidade: nenhum prova segurança, mas ajudam a detetar contratos suspeitos. */
export async function assessLegitimacy(i: LegitInput): Promise<Finding[]> {
  const out: Finding[] = [];
  const nowSec = Math.floor(Date.now() / 1000);

  // 1) Verificação do código-fonte
  if (!i.verification) {
    out.push({
      level: 'warn',
      title: 'Código-fonte não verificado publicamente',
      detail: 'Não encontrámos o código deste contrato verificado no Sourcify. Qualquer pessoa pode ter publicado um contrato com o mesmo aspeto. Confirma o endereço na documentação oficial com redobrado cuidado.',
    });
  } else if (i.verification.source === 'sourcify' && i.verification.match && !/^exact/.test(i.verification.match)) {
    out.push({
      level: 'info',
      title: 'Verificação parcial (Sourcify)',
      detail: 'O bytecode corresponde ao código publicado, mas os metadados de compilação diferem. É normal em muitos projetos; apenas confirma na fonte oficial.',
    });
  } else {
    out.push({
      level: 'ok',
      title: `Código verificado (${i.verification.source})`,
      detail: 'O código-fonte publicado corresponde ao contrato nesta rede.',
    });
  }

  // 2) Idade do contrato
  if (i.verification?.deploymentBlock !== undefined) {
    const blk = await safe(() => i.client.getBlock({ blockNumber: i.verification!.deploymentBlock! }));
    if (blk) {
      const age = nowSec - Number(blk.timestamp);
      out.push({
        level: age < 14 * DAY ? 'danger' : age < 90 * DAY ? 'warn' : 'ok',
        title: `Contrato com ${ageText(age)}`,
        detail: age < 90 * DAY
          ? 'Contratos recentes têm menos historial. Muitas burlas usam contratos criados há poucos dias. Confirma bem que é o endereço oficial.'
          : 'Existe há bastante tempo, o que é um bom sinal (embora não seja garantia).',
      });
    }
  } else if (i.verification) {
    out.push({ level: 'info', title: 'Idade do contrato desconhecida', detail: 'A fonte de verificação não indicou o bloco de criação. Vê a data de criação no explorer.' });
  }

  // 3) Upgrades recentes de proxy
  if (i.diag.proxy === 'eip1967' || i.diag.proxy === 'zos' || i.diag.proxy === 'beacon') {
    const latest = await safe(() => i.client.getBlockNumber());
    if (latest !== undefined) {
      const from = latest > LOG_WINDOW ? latest - LOG_WINDOW : 0n;
      const logs = await safe(() => i.client.getLogs({ address: i.address, event: UPGRADED, fromBlock: from, toBlock: latest }));
      if (logs === undefined) {
        out.push({ level: 'info', title: 'Upgrades recentes: não foi possível verificar', detail: 'O RPC não permitiu consultar eventos. Vê o separador "Events" do contrato no explorer e procura "Upgraded".' });
      } else if (logs.length === 0) {
        out.push({ level: 'ok', title: 'Sem upgrades nos blocos recentes', detail: `Nenhum evento Upgraded nos últimos ${LOG_WINDOW.toLocaleString('pt-PT')} blocos.` });
      } else {
        const last = logs[logs.length - 1]!;
        const blk = await safe(() => i.client.getBlock({ blockNumber: last.blockNumber! }));
        const age = blk ? nowSec - Number(blk.timestamp) : undefined;
        out.push({
          level: age !== undefined && age < 7 * DAY ? 'danger' : 'warn',
          title: `Implementação alterada${age !== undefined ? ` há ${ageText(age)}` : ' recentemente'}`,
          detail: `${logs.length} upgrade(s) nos blocos recentes. Uma troca de implementação logo antes de problemas é um sinal de alerta clássico. Confirma o que mudou nos canais oficiais antes de interagires.`,
        });
      }
    }
  }

  // 4) Blacklist do token (USDC/USDT e semelhantes)
  const fn = getFunctions(i.abi).find((f) =>
    /^(isBlacklisted|blacklisted|isBlocked|isBlackListed)$/.test(f.name)
    && f.inputs.length === 1 && f.inputs[0]?.type === 'address'
    && (f.stateMutability === 'view' || f.stateMutability === 'pure'));
  if (fn) {
    if (!i.account) {
      out.push({ level: 'info', title: 'Lista negra do token', detail: 'Este token pode congelar endereços. Liga a carteira para verificar se o teu endereço está bloqueado.' });
    } else {
      const res = await safe(() => i.client.readContract({
        address: i.address, abi: [fn] as unknown as Abi, functionName: fn.name, args: [i.account],
      } as Parameters<PublicClient['readContract']>[0]));
      if (res === true) {
        out.push({ level: 'danger', title: 'A tua carteira está na LISTA NEGRA deste token', detail: 'O emissor bloqueou o teu endereço: transferências e levantamentos deste token vão falhar. Nenhum frontend contorna isto.' });
      } else if (res === false) {
        out.push({ level: 'ok', title: 'A tua carteira não está na lista negra', detail: `${fn.name}(a tua carteira) devolve false.` });
      }
    }
  }

  return out;
}
