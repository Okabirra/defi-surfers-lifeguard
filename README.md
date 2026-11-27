# 🛟 DeFi Surfers Lifeguard

> **Quando o frontend afunda, tu voltas à superfície.**

Ferramenta **100% local** para aceder diretamente aos smart contracts e recuperar ativos quando o frontend de um protocolo DeFi está em baixo, bloqueado ou com problemas técnicos.

- Sem servidores. Sem contas. Sem chaves privadas.
- Os teus fundos estão no **contrato**, não no site — a Lifeguard fala diretamente com o contrato através da tua carteira.

---

## ✨ Funcionalidades (Fase 1 — EVM)

| Área | O que faz |
|---|---|
| 🧭 Guia | Passo a passo interativo na página inicial + checklist de emergência |
| 🌐 Redes | 19 redes EVM pré-configuradas (Ethereum, Arbitrum, Base, Optimism, Polygon, BSC, Avalanche, Linea, Scroll, zkSync, Mantle, Gnosis, Sonic, Berachain, Unichain, Blast, HyperEVM, Rootstock, Sepolia) + redes personalizadas |
| ⚡ RPC | Vários RPCs por rede com troca automática; teste de saúde (latência, bloco, confirmação de chain ID); RPCs privados |
| 📜 ABI | Automática (Sourcify, Etherscan V2 opcional), standards (ERC-20, ERC-4626, ERC-721, Uniswap V3) ou manual |
| 🩺 Diagnóstico | Existência de código, deteção de proxy (EIP-1967, Beacon, EIP-1167, OZ legacy), owner/admin (EOA vs contrato), `paused()` |
| 🧩 Interface automática | Formulários gerados a partir da ABI, com validação de cada campo, structs, listas, conversor de decimais, botões "a minha carteira", "+30 min", "máx" |
| 🛡️ Antes de assinar | Simulação obrigatória, resumo legível, semáforo de risco, verificação de rede/conta, dupla confirmação |
| 🗂️ Kit de evacuação | Guarda vários protocolos com notas e favoritos; exporta/importa com verificação SHA-256 |
| 🧾 Histórico | Hashes das transações enviadas com links para o explorer |

## 🚀 Como usar

Requisitos: **Node.js 18+** (no Linux Mint: `sudo apt install nodejs npm` ou via [nvm](https://github.com/nvm-sh/nvm)).

```bash
cd "blockchain contract recovery"
npm install          # instala dependências (uma única vez)
npm run build        # verifica os tipos e cria a versão final em dist/
npm start            # abre http://localhost:4173 no browser
```

Para desenvolvimento (recarrega ao editar): `npm run dev` → http://localhost:5173

> ⚠️ Abre sempre através de `http://localhost`. As extensões de carteira (Rabby, MetaMask) não funcionam em ficheiros abertos com `file://`.

### Sem Node.js?
Depois de existir a pasta `dist/`, qualquer servidor estático serve:
```bash
cd dist && python3 -m http.server 4173 --bind 127.0.0.1
```

## 🗂️ Estrutura

```
src/
├── engines/
│   ├── evm/            ← motor EVM (independente da interface)
│   │   ├── chains.ts       redes e validação de RPC
│   │   ├── rpc.ts          cliente com fallback + teste de saúde
│   │   ├── abi.ts          obter/validar/juntar ABIs
│   │   ├── standardAbis.ts ERC-20, ERC-4626, ERC-721, Uniswap V3
│   │   ├── inspect.ts      diagnóstico (proxy, owner, pausa)
│   │   ├── inputs.ts       validação e conversão de parâmetros
│   │   ├── tx.ts           análise de risco, simulação, envio
│   │   └── wallet.ts       EIP-6963, ligação, troca de rede
│   └── solana/         ← Fase 2
├── components/         UI reutilizável (formulários, revisão de transação…)
├── pages/              Guia, Consola, Protocolos, Histórico, Definições
├── lib/                armazenamento local, formatação
└── styles/             tema visual
```

## 🔐 Segurança
Ver [SECURITY.md](./SECURITY.md).

## 🗺️ Roadmap
Ver [ROADMAP.md](./ROADMAP.md).

---
Feito para a comunidade **DeFi Surfers / Finanças Privadas** por Arribako-DeFi. Licença MIT.
