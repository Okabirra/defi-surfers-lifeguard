import { useState, type ReactNode } from 'react';
import { parseAbi, type Abi } from 'viem';
import { newId, type ProtocolProfile } from '../lib/storage';
import { useApp } from '../state';
import { useT } from '../lib/i18n';
import { Callout } from '../components/ui';

/** WETH9 oficial da Sepolia (verificado: name=Wrapped Ether, symbol=WETH, decimals=18). */
const TRAIN_WETH = '0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9';
const TRAIN_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function deposit() payable',
  'function withdraw(uint256 wad)',
  'function approve(address guy, uint256 wad) returns (bool)',
  'function transfer(address dst, uint256 wad) returns (bool)',
] as const;

interface Step {
  icon: string;
  title: string;
  summary: string;
  body: ReactNode;
}

const STEPS: Step[] = [
  {
    icon: '🛟',
    title: 'O que é a Lifeguard e quando usá-la',
    summary: 'Uma porta de emergência direta para os smart contracts.',
    body: (
      <>
        <p>
          Os teus fundos num protocolo DeFi <b>não estão no site</b> — estão num <b>smart contract</b> na
          blockchain, associados à tua carteira. O site (frontend) é só uma interface. Se o site cair,
          for bloqueado ou tiver problemas técnicos, a Lifeguard permite-te falar diretamente com o contrato.
        </p>
        <ul>
          <li>Frontend em baixo, bloqueado por região ou com erros.</li>
          <li>Protocolo abandonado ou domínio perdido.</li>
          <li>Emergência: precisas de levantar ou revogar aprovações rapidamente.</li>
        </ul>
        <Callout kind="info" title="Limites honestos">
          A Lifeguard só pode fazer o que o contrato permite. Um contrato pausado, com lista negra ou um token
          congelado pelo emissor (ex.: USDC) não se contorna com nenhum frontend.
        </Callout>
      </>
    ),
  },
  {
    icon: '🔐',
    title: 'As 5 regras de ouro da segurança',
    summary: 'Lê isto antes de tudo. A sério.',
    body: (
      <ol>
        <li><b>Nunca</b> escrevas a tua seed phrase ou chave privada em lado nenhum. A Lifeguard nunca as pede.</li>
        <li>Copia endereços de contratos <b>apenas de fontes oficiais</b> (documentação do protocolo, GitHub oficial). Nunca de mensagens privadas, anúncios ou "suporte" no Telegram.</li>
        <li>Lê sempre o <b>resumo da transação</b> e o semáforo de risco antes de assinar.</li>
        <li>Confirma que o destinatário dos fundos é <b>a tua carteira</b>.</li>
        <li>Na dúvida, <b>pratica primeiro na testnet Sepolia</b> ou pede ajuda à comunidade DeFi Surfers.</li>
      </ol>
    ),
  },
  {
    icon: '👛',
    title: 'Passo 1 — Liga a tua carteira',
    summary: 'Rabby, MetaMask, carteira de hardware via extensão…',
    body: (
      <>
        <p>Clica em <b>Ligar carteira</b> no topo. A Lifeguard deteta automaticamente as carteiras instaladas no browser.</p>
        <p>Só precisas da carteira para <b>enviar</b> transações. Para ler saldos e diagnosticar contratos não é necessário ligar nada.</p>
        <Callout kind="ok">Recomendado: usa uma carteira de hardware (Ledger/Trezor) ligada através da extensão (ex.: Rabby).</Callout>
      </>
    ),
  },
  {
    icon: '🌐',
    title: 'Passo 2 — Escolhe a rede e verifica o RPC',
    summary: 'A rede onde o protocolo está (Ethereum, Arbitrum, Base…).',
    body: (
      <>
        <p>Na <b>Consola</b>, escolhe a rede. O <b>RPC</b> é o "porteiro" que liga a Lifeguard à blockchain. Já vêm vários RPCs públicos configurados, com troca automática se um falhar.</p>
        <p>Carrega em <b>Testar RPCs</b> para ver quais respondem e confirmar que pertencem mesmo à rede escolhida.</p>
        <Callout kind="info">Tens um RPC privado (Alchemy, Infura, nó próprio)? Adiciona-o em <b>Definições</b> — é mais fiável em momentos de pânico no mercado.</Callout>
      </>
    ),
  },
  {
    icon: '📍',
    title: 'Passo 3 — Encontra o endereço OFICIAL do contrato',
    summary: 'O passo mais importante para não caíres em burlas.',
    body: (
      <>
        <p>Procura na documentação oficial uma página tipo <i>"Deployed Contracts"</i>, <i>"Contract Addresses"</i> ou <i>"Smart Contracts"</i>. Também podes ver o histórico da tua carteira no explorer: as transações que fizeste no protocolo mostram o contrato com que interagiste.</p>
        <ul>
          <li>Confirma a <b>rede</b> do endereço (o mesmo endereço pode não existir noutras redes).</li>
          <li>Compara os <b>primeiros e últimos 6 caracteres</b> com a fonte.</li>
          <li>Regista a fonte no campo "Fonte oficial" para referência futura.</li>
        </ul>
      </>
    ),
  },
  {
    icon: '📜',
    title: 'Passo 4 — Carrega a ABI',
    summary: 'O "manual de instruções" do contrato.',
    body: (
      <>
        <p>A <b>ABI</b> descreve as funções do contrato. A Lifeguard tenta obtê-la sozinha:</p>
        <ul>
          <li><b>Automático</b>: procura no Sourcify (sem chave) e no Etherscan (se tiveres chave nas Definições).</li>
          <li><b>Standard</b>: se o contrato segue um padrão (ERC-20, ERC-4626, Uniswap V3…), escolhe-o da lista.</li>
          <li><b>Manual</b>: cola a ABI copiada do explorer ou do GitHub do protocolo.</li>
        </ul>
        <p>Se for um <b>proxy</b>, a Lifeguard deteta-o e junta automaticamente as funções da implementação.</p>
      </>
    ),
  },
  {
    icon: '🩺',
    title: 'Passo 5 — Lê o diagnóstico',
    summary: 'Pausado? Atualizável? Quem manda no contrato?',
    body: (
      <>
        <p>O diagnóstico mostra num semáforo:</p>
        <ul>
          <li>🟢 Contrato existe, não está pausado.</li>
          <li>🟡 É proxy atualizável ou controlado por uma única carteira.</li>
          <li>🔴 Não há contrato no endereço, ou está pausado.</li>
        </ul>
      </>
    ),
  },
  {
    icon: '🔎',
    title: 'Passo 6 — Lê primeiro, escreve depois',
    summary: 'Confirma saldos e posições antes de levantar.',
    body: (
      <>
        <p>No separador <b>Ler</b> estão as funções que não custam nada (ex.: <code>balanceOf</code>, <code>positions</code>, <code>maxWithdraw</code>). Usa o botão <b>"a minha carteira"</b> para preencher o teu endereço.</p>
        <p>Assim sabes exatamente quanto tens e que valores usar no passo seguinte.</p>
      </>
    ),
  },
  {
    icon: '🚀',
    title: 'Passo 7 — Simula, confirma e assina',
    summary: 'Nada é enviado sem simulação e resumo claro.',
    body: (
      <>
        <p>No separador <b>Escrever</b>, escolhe a função de recuperação (ex.: <code>withdraw</code>, <code>redeem</code>, <code>decreaseLiquidity</code> + <code>collect</code>). Ao clicar em <b>Rever transação</b>:</p>
        <ol>
          <li>A Lifeguard <b>simula</b> a transação na blockchain sem gastar nada.</li>
          <li>Mostra o <b>resumo</b>, o custo estimado e o <b>semáforo de risco</b>.</li>
          <li>Só depois de confirmares as verificações é que a carteira pede a assinatura.</li>
        </ol>
        <Callout kind="warn">Para valores com casas decimais usa o <b>conversor de decimais</b>: 1 USDC = 1000000 (6 decimais), 1 ETH = 1000000000000000000 (18 decimais).</Callout>
      </>
    ),
  },
  {
    icon: '🪄',
    title: 'Passo 8 — Receitas guiadas (atalho)',
    summary: 'Para as emergências mais comuns, a Lifeguard faz as contas por ti.',
    body: (
      <>
        <p>No separador <b>Receitas</b> escolhes o que queres fazer e preenches só 1 ou 2 campos. A Lifeguard lê a tua posição na blockchain, mostra quanto tens e prepara as transações certas, uma a uma.</p>
        <ul>
          <li><b>Revogar uma aprovação</b> — a primeira coisa a fazer se suspeitares de um hack.</li>
          <li><b>Retirar de um vault (ERC-4626)</b> — Yearn, Morpho, Euler, Sky…</li>
          <li><b>Retirar liquidez da Uniswap V3</b> — lista as tuas posições, retira a liquidez e recolhe os tokens em 2 passos.</li>
          <li><b>Levantar da Aave V3</b> — respeita a liquidez disponível e avisa se tens dívida.</li>
        </ul>
        <Callout kind="info">Cada passo passa pela mesma revisão de segurança (simulação, avisos de risco, confirmação). Os fundos só podem ir para a tua carteira ligada.</Callout>
      </>
    ),
  },
  {
    icon: '☀️',
    title: 'Passo 9 — Solana (se os teus fundos estão lá)',
    summary: 'Mesmo método, separador próprio.',
    body: (
      <>
        <p>No separador <b>Solana</b> ligas uma carteira Solana (Phantom, Backpack, Solflare — a Rabby não serve) e escolhes a rede.</p>
        <ul>
          <li><b>A minha carteira</b> — vê o teu SOL e contas de token; revoga permissões antigas e fecha contas vazias para recuperar o SOL da renda.</li>
          <li><b>Falar com um programa</b> — indicas o endereço do programa, a Lifeguard procura o <b>IDL</b> (o manual de instruções) na blockchain ou colas tu o JSON, escolhes <code>withdraw</code>/<code>claim</code>… e preenches. As contas obrigatórias são sugeridas automaticamente.</li>
        </ul>
        <Callout kind="info" title="Para ver os teus tokens precisas de um RPC gratuito">
          1) Cria conta grátis em <a href="https://www.helius.dev" target="_blank" rel="noopener noreferrer">helius.dev</a>. 2) Copia o endereço <b>RPC Mainnet</b>. 3) Cola-o em <b>RPC personalizado</b> no separador Solana e grava. Sem isto, os servidores públicos bloqueiam a leitura de tokens.
        </Callout>
        <Callout kind="warn">O motor Solana é novo e ainda não foi testado com fundos reais. Treina na <b>Devnet</b> e começa por valores pequenos.</Callout>
      </>
    ),
  },
  {
    icon: '🗂️',
    title: 'Passo 10 — Guarda vários protocolos (kit de evacuação)',
    summary: 'Prepara tudo hoje, para não improvisares amanhã.',
    body: (
      <>
        <p>Depois de configurares um contrato, carrega em <b>Guardar protocolo</b>. Repete para cada protocolo onde tens fundos — por exemplo Aave na Arbitrum, Uniswap V3 na Base e um vault na Ethereum.</p>
        <p>Em <b>Protocolos</b> podes marcar funções favoritas, escrever notas com os passos de saída e <b>exportar tudo</b> para um ficheiro (o teu kit de evacuação), com verificação de integridade SHA-256. Se ligares a carteira, podes <b>exportar assinado</b>: quem importar vê se o ficheiro veio mesmo de ti. Em <b>Definições</b> adicionas os autores em quem confias.</p>
        <Callout kind="info">Recebeste um ficheiro de perfis da comunidade? Ao importar, confirma o hash e verifica os endereços nas fontes oficiais.</Callout>
      </>
    ),
  },
  {
    icon: '🧪',
    title: 'Passo 11 — Treina sem risco',
    summary: 'Faz um simulacro na testnet Sepolia.',
    body: <TrainingBody />,
  },
];

function TrainingBody() {
  const t = useT();
  const { profiles, setProfiles, openProfile, toast } = useApp();
  const start = () => {
    const existing = profiles.find((p) => p.chainId === 11155111 && p.address.toLowerCase() === TRAIN_WETH.toLowerCase());
    if (existing) { openProfile(existing.id); return; }
    const now = Date.now();
    const profile: ProtocolProfile = {
      id: newId(), name: '🧪 Treino — WETH (Sepolia)',
      notes: 'Exercício: 1) deposit com 0.001 ETH de teste (campo "ETH enviado") 2) balanceOf para ver o saldo 3) withdraw para levantar de volta. Moeda de teste, sem valor real.',
      ecosystem: 'evm', chainId: 11155111, address: TRAIN_WETH, abi: parseAbi(TRAIN_ABI) as Abi, abiSource: 'standard',
      officialSource: 'Contrato WETH9 oficial usado pela Uniswap na Sepolia', favorites: ['deposit()', 'withdraw(uint256)', 'balanceOf(address)'],
      createdAt: now, updatedAt: now,
    };
    setProfiles([profile, ...profiles]);
    toast('ok', 'Exercício criado. Abre a Consola e segue as notas.');
    openProfile(profile.id);
  };
  return (
    <>
      <p>Escolhe a rede <b>Sepolia</b>, obtém ETH de teste num faucet e pratica todo o processo. Quando chegar uma emergência real, já sabes o caminho de cor.</p>
      <p>Para ser mais fácil, criámos um exercício pronto: <b>embrulhar ETH de teste em WETH</b> e depois <b>levantá-lo de volta</b> — exatamente o mesmo caminho de uma recuperação real (ligar, carregar o contrato, escolher a função, rever a simulação, assinar).</p>
      <ol>
        <li>Liga a carteira e muda-a para a rede <b>Sepolia</b>. Pede ETH de teste num faucet (pesquisa "Sepolia faucet").</li>
        <li>Carrega no botão abaixo; abre-se a Consola com o contrato já carregado.</li>
        <li>Função <code>deposit</code>: em "ETH enviado" escreve <code>0.001</code> e envia.</li>
        <li>Função <code>balanceOf</code>: confirma o teu saldo de WETH.</li>
        <li>Função <code>withdraw</code>: levanta de volta (lembra-te de converter com o conversor de decimais: 0.001 = 1000000000000000).</li>
      </ol>
      <button className="btn btn-primary" onClick={start}>{t('🧪 Começar o exercício na Sepolia')}</button>
      <Callout kind="info">Isto é só treino: é moeda de teste, sem valor. O contrato é o WETH9 da Sepolia; confirma o endereço sempre que o carregares.</Callout>
    </>
  );
}

export function Guide() {
  const t = useT();
  const { setTab, updateSettings } = useApp();
  const [open, setOpen] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
  const progress = Math.round((seen.size / STEPS.length) * 100);

  const toggle = (i: number) => {
    setOpen((o) => (o === i ? -1 : i));
    setSeen((s) => new Set(s).add(i));
  };

  return (
    <div className="page guide">
      <section className="hero">
        <img className="hero-logo" src="./logo.png" alt="Logótipo DeFi Surfers Lifeguard" />
        <div>
          <h1>
            <span className="grad-text">DeFi Surfers</span> <span className="coral-text">Lifeguard</span>
          </h1>
          <p className="hero-sub">Quando o frontend afunda, tu voltas à superfície.</p>
          <p className="hero-desc">
            Acede diretamente aos smart contracts e recupera os teus ativos — sem depender do site do protocolo.
            100% local, sem servidores, sem chaves privadas.
          </p>
          <div className="hero-actions">
            <button className="btn btn-primary" onClick={() => { updateSettings({ guideDone: true }); setTab('console'); }}>
              Abrir a consola →
            </button>
            <button className="btn btn-ghost" onClick={() => toggle(1)}>Ler as regras de segurança</button>
          </div>
        </div>
      </section>

      <section className="card quickstart">
        <h2>🚀 Começar em 6 passos</h2>
        <ol className="qs-list">
          <li><b>Abre a ferramenta</b> — na pasta do projeto corre <code>npm install</code> (só da primeira vez) e <code>npm run preview</code>; abre o endereço que aparece (normalmente <code>http://localhost:4173</code>).</li>
          <li><b>Escolhe a conta certa no Rabby</b> — a Lifeguard liga à conta que estiver ativa na extensão. Confirma o endereço.</li>
          <li><b>Liga a carteira</b> — botão <i>Ligar carteira</i> (topo direito) → Rabby → aprova. O teu endereço aparece no topo.</li>
          <li><b>Carrega o contrato</b> — separador <i>Consola</i>: rede + endereço do contrato → <i>Carregar e diagnosticar</i> → lê os avisos e os sinais de legitimidade.</li>
          <li><b>Guarda o protocolo</b> — botão <i>Guardar protocolo</i>. Sem pelo menos um protocolo guardado, os botões de exportar ficam desativados.</li>
          <li><b>Exporta o kit</b> — separador <i>Protocolos</i>: <i>Exportar</i> (simples) ou <i>Exportar assinado</i> (a carteira assina um texto, sem gas e sem mexer em fundos). Para receber kits de outros, usa <i>Importar</i> e confirma o autor.</li>
        </ol>
        <p className="muted small">Cada passo tem mais detalhe no guia abaixo. Nunca pedimos frase-semente nem chave privada.</p>
      </section>

      <div className="guide-progress" aria-label={`Progresso do guia: ${progress}%`}>
        <div className="guide-progress-bar" style={{ width: `${progress}%` }} />
        <span>Guia passo a passo · {seen.size}/{STEPS.length} lidos</span>
      </div>

      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className={`step ${open === i ? 'open' : ''} ${seen.has(i) ? 'seen' : ''}`} style={{ animationDelay: `${i * 60}ms` }}>
            <button className="step-head" aria-expanded={open === i} onClick={() => toggle(i)}>
              <span className="step-icon">{s.icon}</span>
              <span className="step-text">
                <span className="step-title">{t(s.title)}</span>
                <span className="step-summary">{t(s.summary)}</span>
              </span>
              <span className="step-chev">{open === i ? '−' : '+'}</span>
            </button>
            {open === i && <div className="step-body">{s.body}</div>}
          </li>
        ))}
      </ol>

      <section className="card emergency">
        <h2>🚨 Checklist de emergência (versão rápida)</h2>
        <ol>
          <li>Mantém a calma. Não cliques em links de "suporte" que te enviem.</li>
          <li>Se houver suspeita de hack: <b>revoga aprovações primeiro</b> (ABI ERC-20 → <code>approve(spender, 0)</code>).</li>
          <li>Abre o teu protocolo guardado em <b>Protocolos</b> e verifica o diagnóstico.</li>
          <li>Lê o saldo/posição → simula o levantamento → confirma o destinatário → assina.</li>
          <li>Guarda o hash da transação (fica no <b>Histórico</b>).</li>
        </ol>
        <button className="btn btn-primary" onClick={() => { updateSettings({ guideDone: true }); setTab('console'); }}>
          Estou pronto — ir para a consola
        </button>
      </section>
    </div>
  );
}
