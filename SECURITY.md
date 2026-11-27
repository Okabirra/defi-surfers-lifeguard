# 🔐 Modelo de segurança — DeFi Surfers Lifeguard

## Princípios

1. **Nunca pedimos seed phrases nem chaves privadas.** Não existe nenhum campo para isso. Todas as assinaturas são feitas pela carteira do utilizador (EIP-1193 / EIP-6963).
2. **Sem servidor.** A app é estática e corre localmente. Os únicos pedidos de rede são:
   - aos RPCs escolhidos (leitura da blockchain / envio de transações assinadas);
   - ao Sourcify e, opcionalmente, ao Etherscan (só para obter ABIs públicas).
   Todos os pedidos usam `credentials: 'omit'` e `referrerPolicy: 'no-referrer'`.
3. **Simulação obrigatória.** Nenhuma transação pode ser enviada sem uma simulação (`eth_call` + estimativa de gas) bem-sucedida.
4. **Revalidação no último momento.** Imediatamente antes de enviar, a app volta a confirmar que a carteira está na rede certa e com a conta certa.
5. **Dados externos nunca são confiados.** ABIs, perfis importados e respostas de APIs são validados estruturalmente (tipos, tamanhos, nomes de funções, profundidade).

## Defesas técnicas

| Ameaça | Defesa |
|---|---|
| Injeção de scripts (XSS) | React escapa todo o texto; sem `dangerouslySetInnerHTML`; CSP `script-src 'self'` no build |
| Código de terceiros em runtime | Sem CDNs, sem fontes externas, sem analytics. Dependências mínimas: `react`, `react-dom`, `viem` e as bibliotecas criptográficas auditadas `@noble/curves`, `@noble/hashes`, `@scure/base` (as mesmas que o viem já usa) |
| Clickjacking | A app recusa-se a funcionar dentro de iframes |
| Ícones maliciosos de carteiras | Só são aceites ícones `data:image/…`; CSP `img-src 'self' data:` |
| Endereço com erro de cópia | Validação de checksum EIP-55 |
| Zeros a mais/menos | Conversor de decimais + leitura agrupada de números grandes |
| Destinatário errado | Aviso vermelho se `to/recipient/receiver` não for a carteira ligada |
| Aprovações perigosas | `approve`, `setApprovalForAll`, `upgradeTo`, etc. são marcadas como sensíveis; valores "ilimitados" geram alerta |
| Deadline expirado / slippage 0 | Avisos específicos antes de assinar |
| RPC malicioso ou da rede errada | O teste de saúde compara o `chainId` devolvido; aceitamos apenas HTTPS (http só para localhost) |
| Perfis adulterados / autor falso | Hash SHA-256 + assinatura opcional EIP-191 com a carteira do autor; a importação recupera o signatário, confirma que o conteúdo não mudou e só marca ✅ se o autor estiver na lista de confiança |
| Contratos suspeitos / burlas | Sinais de legitimidade: verificação do código, idade, upgrades recentes de proxy, blacklist do token (informativos, não provam segurança) |
| RPC que mente (diagnóstico/simulação) | Cada diagnóstico e simulação corre em até 3 RPCs de hosts diferentes; se divergirem, aviso vermelho; se só um responder, aviso amarelo |
| Função com nome enganador (ex.: `withdraw` maliciosa) | Previsão de saldos via `eth_simulateV1`: mostra o que sai/entra na tua carteira. Se o RPC não suportar, avisa que o nome da função não prova nada |
| Destinatário escondido numa struct (ex.: Uniswap `collect.params.recipient`) | A análise de risco percorre structs e listas recursivamente |
| Cliques por reflexo em transações perigosas | Risco alto exige escrever CONFIRMO e mostra o endereço do contrato em destaque |
| Função com overloads (ex.: dois `permit`) | A simulação e o envio usam uma ABI só com a função escolhida |
| Serviços de ABI sem resposta | Tempo limite de 10 s por pedido e botão Cancelar |
| **Solana** — função com nome enganador | Simulação com `simulateTransaction`: compara saldos de SOL e tokens antes/depois e mostra o que sai da carteira; se não houver variação num levantamento, avisa para não assinar |
| **Solana** — permissões escondidas em chamadas internas (CPI) | A simulação devolve as instruções internas; `Approve`, `SetAuthority`, `Assign` geram risco ALTO (exige CONFIRMO) |
| **Solana** — programa alterado/suspeito | Lê o programa on-chain: atualizável ou imutável, quem o pode alterar, há quanto tempo foi publicado, build verificada (OtterSec) |
| **Solana** — assinante errado | Qualquer conta que assine tem de ser a carteira ligada; não há assinaturas por chaves que a app conheça |
| **Solana** — blockhash expirado | A transação final é reconstruída com blockhash novo no momento de enviar; a taxa de computação usa o consumo simulado +30 % |
| **Solana** — RPC personalizado | Só https, sem utilizador/palavra-passe; fica apenas no browser |
| **Entradas maliciosas (IDL / perfis / RPC)** | IDL on-chain limitado a 2 MB descomprimido; profundidade de tipos e alias limitada (sem recursão infinita); nomes `__proto__`/`constructor`/`prototype` rejeitados; dados da instrução limitados a 1232 bytes; transação recusada se exigir assinaturas além da carteira ligada |
| Contrato falso | Campo "fonte oficial", guia dedicado e diagnóstico (existência de código, proxy, owner) |

## Limites (honestos)

- A Lifeguard não consegue contornar contratos pausados, listas negras ou tokens congelados pelo emissor.
- O hash SHA-256 só deteta corrupção; a autoria só é garantida em ficheiros assinados por um autor que tu aceitaste como de confiança. Confirma o endereço do autor num canal oficial.
- **Solana:** o envio e a proteção anti-MEV dependem da carteira e do RPC dela; a simulação usa os RPCs configurados (blockhash substituído), por isso resultados podem diferir ligeiramente na execução real. A serialização das transações foi validada byte a byte contra a biblioteca oficial (`@solana/web3.js`) em testes aleatórios, mas **ainda não foi testada com fundos reais** — começa pela Devnet.
- Transações são enviadas pelo RPC da carteira: para proteção MEV, configura um RPC anti-MEV (ex.: Flashbots Protect) na própria carteira.
- A análise de risco é heurística: ajuda, mas não substitui ler o que se assina.
- Se o computador ou o browser estiverem comprometidos (malware, extensão maliciosa), nenhuma app web é segura. Usa uma carteira de hardware sempre que possível.

## Reportar problemas
Abre uma issue privada ou contacta Arribako-DeFi na comunidade.
