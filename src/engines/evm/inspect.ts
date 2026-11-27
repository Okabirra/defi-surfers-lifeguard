import { getAddress, parseAbi as parseHumanAbi, type Address, type Hex, type PublicClient } from 'viem';

/** Slots standard EIP-1967 onde os proxies guardam implementação, admin e beacon. */
const SLOT_IMPL = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const SLOT_ADMIN = '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103';
const SLOT_BEACON = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';
/** OpenZeppelin legacy (zos) implementation slot. */
const SLOT_ZOS_IMPL = '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3';

export type ProxyKind = 'none' | 'eip1967' | 'beacon' | 'eip1167' | 'zos';

export interface Diagnostics {
  hasCode: boolean;
  codeSize: number;
  proxy: ProxyKind;
  implementation?: Address;
  proxyAdmin?: Address;
  owner?: Address;
  paused?: boolean;
  isContractOwnerAContract?: boolean;
  nativeBalance?: bigint;
  /** Avisos gerados (nível + texto), prontos para mostrar ao utilizador. */
  findings: Finding[];
}

export interface Finding {
  level: 'ok' | 'info' | 'warn' | 'danger';
  title: string;
  detail: string;
}

const PROBE_ABI = parseHumanAbi([
  'function owner() view returns (address)',
  'function paused() view returns (bool)',
  'function implementation() view returns (address)',
]);

function slotToAddress(v: Hex | undefined): Address | undefined {
  if (!v || /^0x0*$/.test(v)) return undefined;
  const addr = `0x${v.slice(-40)}`;
  if (/^0x0{40}$/.test(addr)) return undefined;
  return getAddress(addr);
}

async function tryRead<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

export async function inspectContract(client: PublicClient, address: Address): Promise<Diagnostics> {
  const findings: Finding[] = [];
  const code = (await client.getCode({ address })) ?? '0x';
  const codeSize = (code.length - 2) / 2;
  const hasCode = codeSize > 0;
  const nativeBalance = await tryRead(() => client.getBalance({ address }));

  if (!hasCode) {
    findings.push({
      level: 'danger',
      title: 'Não existe contrato neste endereço',
      detail: 'Nesta rede, o endereço é uma carteira normal (ou está vazio). Confirma que escolheste a rede certa e que o endereço é o oficial.',
    });
    return { hasCode, codeSize, proxy: 'none', findings, nativeBalance };
  }

  let proxy: ProxyKind = 'none';
  let implementation: Address | undefined;
  let proxyAdmin: Address | undefined;

  // EIP-1167 (minimal proxy / clone)
  const clone = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/i.exec(code);
  if (clone?.[1]) {
    proxy = 'eip1167';
    implementation = getAddress(`0x${clone[1]}`);
  } else {
    const [impl, admin, beacon, zos] = await Promise.all([
      tryRead(() => client.getStorageAt({ address, slot: SLOT_IMPL })),
      tryRead(() => client.getStorageAt({ address, slot: SLOT_ADMIN })),
      tryRead(() => client.getStorageAt({ address, slot: SLOT_BEACON })),
      tryRead(() => client.getStorageAt({ address, slot: SLOT_ZOS_IMPL })),
    ]);
    implementation = slotToAddress(impl);
    proxyAdmin = slotToAddress(admin);
    const beaconAddr = slotToAddress(beacon);
    if (implementation) proxy = 'eip1967';
    else if (beaconAddr) {
      proxy = 'beacon';
      implementation = await tryRead(() =>
        client.readContract({ address: beaconAddr, abi: PROBE_ABI, functionName: 'implementation' }),
      );
    } else if (slotToAddress(zos)) {
      proxy = 'zos';
      implementation = slotToAddress(zos);
    }
  }

  const [owner, paused] = await Promise.all([
    tryRead(() => client.readContract({ address, abi: PROBE_ABI, functionName: 'owner' })),
    tryRead(() => client.readContract({ address, abi: PROBE_ABI, functionName: 'paused' })),
  ]);

  let isContractOwnerAContract: boolean | undefined;
  const controller = proxyAdmin ?? owner;
  if (controller) {
    const c = await tryRead(() => client.getCode({ address: controller }));
    isContractOwnerAContract = Boolean(c && c.length > 2);
  }

  // ---- Conclusões legíveis ----
  findings.push({
    level: 'ok',
    title: 'Contrato encontrado',
    detail: `Existe código (${codeSize.toLocaleString('pt-PT')} bytes) neste endereço.`,
  });

  if (proxy === 'none') {
    findings.push({
      level: 'ok',
      title: 'Não parece ser um proxy atualizável',
      detail: 'Não foram detetados padrões de proxy standard. A lógica do contrato provavelmente não pode ser trocada (verifica sempre na documentação).',
    });
  } else {
    findings.push({
      level: 'warn',
      title: `Contrato proxy (${proxyLabel(proxy)})`,
      detail: `A lógica real está em ${implementation ?? 'endereço desconhecido'}. Quem controla o proxy pode trocar a lógica. A Lifeguard junta automaticamente as funções da implementação.`,
    });
  }

  if (controller) {
    findings.push({
      level: isContractOwnerAContract ? 'info' : 'warn',
      title: isContractOwnerAContract ? 'Controlado por um contrato (ex.: multisig/timelock)' : 'Controlado por uma única carteira (EOA)',
      detail: isContractOwnerAContract
        ? `O controlo pertence a ${controller}, que é um contrato. Costuma ser uma multisig ou timelock, o que é mais seguro.`
        : `O controlo pertence a ${controller}, uma carteira normal. Uma única chave pode alterar ou pausar o protocolo: risco centralizado.`,
    });
  }

  if (paused === true) {
    findings.push({
      level: 'danger',
      title: 'O contrato está PAUSADO',
      detail: 'Funções protegidas por pausa vão falhar. Isto é uma decisão do protocolo e nenhum frontend a contorna. Procura funções de emergência (ex.: emergencyWithdraw) ou acompanha os canais oficiais.',
    });
  } else if (paused === false) {
    findings.push({ level: 'ok', title: 'Não está pausado', detail: 'A função paused() devolve false.' });
  }

  return {
    hasCode, codeSize, proxy, implementation, proxyAdmin, owner, paused,
    isContractOwnerAContract, nativeBalance, findings,
  };
}

export function proxyLabel(p: ProxyKind): string {
  switch (p) {
    case 'eip1967': return 'EIP-1967';
    case 'beacon': return 'Beacon';
    case 'eip1167': return 'Clone EIP-1167';
    case 'zos': return 'OpenZeppelin legacy';
    default: return 'nenhum';
  }
}

/** Resumo comparável entre RPCs: se divergir, algo está errado. */
export function diagKey(d: Diagnostics) {
  return {
    hasCode: d.hasCode, proxy: d.proxy, implementation: d.implementation,
    proxyAdmin: d.proxyAdmin, owner: d.owner, paused: d.paused,
  };
}
