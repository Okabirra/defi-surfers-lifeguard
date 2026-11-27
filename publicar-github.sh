#!/usr/bin/env bash
# Publica o DeFi Surfers Lifeguard no GitHub. Corre dentro da pasta do projeto:  bash publicar-github.sh
set -e
REPO="defi-surfers-lifeguard"
git init -b main
git add -A
git status --short | head -20
git commit -m "DeFi Surfers Lifeguard v0.2 (EVM + Solana)"
if command -v gh >/dev/null 2>&1; then
  gh auth status >/dev/null 2>&1 || gh auth login
  gh repo create "$REPO" --public --source=. --push \
    --description "Ferramenta 100% local para interagir com smart contracts e recuperar ativos quando o frontend de um protocolo DeFi está em baixo (EVM + Solana)."
else
  echo "gh não instalado. Cria o repositório vazio '$REPO' em https://github.com/new e depois corre:"
  echo "  git remote add origin git@github.com:O_TEU_UTILIZADOR/$REPO.git && git push -u origin main"
fi
