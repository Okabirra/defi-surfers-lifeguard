# 🗺️ Roadmap — DeFi Surfers Lifeguard

## ✅ Fase 1 — MVP EVM (atual)
- Guia passo a passo + checklist de emergência
- 19 redes EVM + redes personalizadas + RPCs privados com fallback
- ABI automática (Sourcify/Etherscan V2), standards e manual; resolução de proxies
- Diagnóstico (proxy, owner/admin, pausa)
- Interface automática com validação total, structs, listas e conversor de decimais
- Simulação + resumo + semáforo de risco + dupla confirmação
- Kit de evacuação (perfis, notas, favoritos, export/import SHA-256) e histórico
- Perfis assinados com a carteira (EIP-191) e lista de autores de confiança
- Sinais de legitimidade (verificação, idade, upgrades recentes, blacklist)

## ✅ Fase 1.1 — Pacote de segurança
- Análise de risco dentro de structs/listas · verificação em RPCs independentes · previsão de saldos (eth_simulateV1) · confirmação CONFIRMO · timeout/cancelar nas ABIs · ABI exata por função (favoritos por assinatura)

## ✅ Fase 2a — Receitas e Solana
- **Receitas guiadas EVM**: revogar aprovação, retirar de vault ERC-4626, Uniswap V3 (decrease + collect), Aave V3 (withdraw)
- **Receitas Solana**: limpeza de contas de token (revogar/fechar em lote) e stake nativo (desativar → levantar), com deteção de lockup
- **Radar de aprovações EVM** (precisa de chave Etherscan), **modo treino Sepolia** e interface em **PT / EN / DE** (parcial: navegação, revisões e títulos)
- **RPC por rede** (mainnet/devnet/testnet separados)
- **Motor Solana**: Wallet Standard (Phantom, Backpack, Solflare…), IDL Anchor (on-chain ou manual), codificação Borsh, PDAs automáticos, simulação com variação de saldos, inspeção do programa, revogar delegações e fechar contas de token vazias

## 🔜 Fase 2b — Poder extra
- **Solana**: receitas de protocolos (Jupiter, Marinade, Kamino, Meteora — exigem verificação das contas de cada programa), programas não-Anchor, transações versionadas, taxa de prioridade
- **Receitas EVM adicionais**: Compound V3, Lido, Aave repay
- **Radar de exposição**: dado um endereço, encontrar posições e saldos nos protocolos guardados
- **Revogador de aprovações**: listar allowances ativas e revogar num clique
- **Leitura automática de decimals()** do token associado a cada campo
- **Multilingue**: PT / EN / DE
- **Modo treino** com contratos de demonstração na Sepolia

## 🌊 Fase 3 — Profissional
- Envio por **RPC privado anti-MEV** (Flashbots Protect, MEV Blocker)
- Propostas para **Safe multisig**
- **Monitorização + alertas no Telegram** (pausa, troca de implementação de proxy)
- Simulação em fork (Anvil/Tenderly) com variação de saldos
- Publicação em **IPFS** + builds reprodutíveis com hash publicado
- Biblioteca de perfis **verificados pela comunidade DeFi Surfers**

## 💡 Opcional futuro
- TRON (ABIs compatíveis com EVM)
- Sui / Aptos (Move)
- Bitcoin (PSBT, multisig, timelocks)
