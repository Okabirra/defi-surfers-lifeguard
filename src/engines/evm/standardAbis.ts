import { parseAbi as parseHumanAbi, type Abi } from 'viem';

/**
 * ABIs padrão para quando o contrato não está verificado mas segue um standard conhecido.
 * Cobrem uma enorme parte dos casos de recuperação.
 */
export interface StandardAbi {
  id: string;
  name: string;
  description: string;
  abi: Abi;
}

export const STANDARD_ABIS: StandardAbi[] = [
  {
    id: 'erc20',
    name: 'ERC-20 (token)',
    description: 'Saldo, transferência e aprovações de qualquer token fungível. Útil para revogar aprovações (approve com valor 0).',
    abi: parseHumanAbi([
      'function name() view returns (string)',
      'function symbol() view returns (string)',
      'function decimals() view returns (uint8)',
      'function totalSupply() view returns (uint256)',
      'function balanceOf(address owner) view returns (uint256)',
      'function allowance(address owner, address spender) view returns (uint256)',
      'function transfer(address to, uint256 amount) returns (bool)',
      'function approve(address spender, uint256 amount) returns (bool)',
    ]),
  },
  {
    id: 'erc4626',
    name: 'ERC-4626 (vault)',
    description: 'Standard de vaults usado por centenas de protocolos (Yearn, Morpho, Euler, Sky…). Permite resgatar shares diretamente.',
    abi: parseHumanAbi([
      'function name() view returns (string)',
      'function symbol() view returns (string)',
      'function decimals() view returns (uint8)',
      'function asset() view returns (address)',
      'function totalAssets() view returns (uint256)',
      'function balanceOf(address owner) view returns (uint256)',
      'function convertToAssets(uint256 shares) view returns (uint256)',
      'function maxWithdraw(address owner) view returns (uint256)',
      'function maxRedeem(address owner) view returns (uint256)',
      'function previewRedeem(uint256 shares) view returns (uint256)',
      'function withdraw(uint256 assets, address receiver, address owner) returns (uint256)',
      'function redeem(uint256 shares, address receiver, address owner) returns (uint256)',
    ]),
  },
  {
    id: 'erc721',
    name: 'ERC-721 (NFT)',
    description: 'NFTs, incluindo posições de liquidez como as da Uniswap V3.',
    abi: parseHumanAbi([
      'function name() view returns (string)',
      'function balanceOf(address owner) view returns (uint256)',
      'function ownerOf(uint256 tokenId) view returns (address)',
      'function getApproved(uint256 tokenId) view returns (address)',
      'function isApprovedForAll(address owner, address operator) view returns (bool)',
      'function setApprovalForAll(address operator, bool approved)',
      'function safeTransferFrom(address from, address to, uint256 tokenId)',
    ]),
  },
  {
    id: 'univ3-npm',
    name: 'Uniswap V3 — NonfungiblePositionManager',
    description: 'Retirar liquidez de posições V3: decreaseLiquidity e depois collect (para receber os tokens e as fees).',
    abi: parseHumanAbi([
      'function balanceOf(address owner) view returns (uint256)',
      'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',
      'function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
      'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)',
      'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)',
    ]),
  },
];
