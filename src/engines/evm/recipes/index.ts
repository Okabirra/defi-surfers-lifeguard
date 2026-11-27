import { aaveRecipe } from './aave';
import { erc4626Recipe } from './erc4626';
import { revokeRecipe } from './revoke';
import { uniswapV3Recipe } from './uniswapV3';
import type { Recipe } from './types';

/** Ordem pensada para emergências: primeiro proteger, depois recuperar. */
export const RECIPES: Recipe[] = [revokeRecipe, erc4626Recipe, uniswapV3Recipe, aaveRecipe];
export * from './types';
