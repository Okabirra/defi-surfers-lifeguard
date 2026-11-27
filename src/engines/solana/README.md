# Motor Solana

Mesma filosofia do motor EVM, implementada de raiz (sem `@solana/web3.js`) com as bibliotecas `@noble/*` e `@scure/base`.

| EVM | Solana | Ficheiro |
|---|---|---|
| endereços | base58, PDA, ATA, createWithSeed | `pubkey.ts` |
| `eth_sendTransaction` | mensagem legacy compilada à mão (validada byte a byte contra o web3.js) | `message.ts` |
| RPC com fallback | JSON-RPC com fallback e tempo limite | `rpc.ts` |
| ABI | IDL Anchor (formato antigo e 0.30+), on-chain ou manual | `idl.ts` |
| `inputs.ts` | Borsh guiado pelo IDL | `borsh.ts` |
| — | sugestão automática de contas (assinante, fixas, PDAs) | `accounts.ts`, `seeds.ts` |
| tokens | SPL: revoke, close account, compute budget | `spl.ts` |
| `tx.ts` | simulação, variação de saldos, CPIs perigosas, risco, inspeção do programa | `tx.ts` |
| EIP-6963 | Wallet Standard | `wallet.ts` |

Testes: `solana.test.ts`. Não suportado ainda: transações versionadas (v0), tabelas de endereços, programas sem IDL (instruções manuais).
