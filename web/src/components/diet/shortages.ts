import { buildShoppingDiff, type DiffPantryInput } from '../../../../shared/diet';
import { localDate } from '../../localDate';
import type { Recipe } from '../../types';
export function shortages(recipe:Recipe,pantry:DiffPantryInput[],servings=recipe.servings||1){
  return buildShoppingDiff([{id:recipe.id,recipeId:recipe.id,status:'planned',plannedServings:servings}],[recipe],pantry,localDate());
}
