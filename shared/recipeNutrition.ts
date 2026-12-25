import { normalizeUnit, type RecipeIngredient } from './diet';

// Rough per-100 g estimates for drafts without a model. Count units use household weights.
export function estimateIngredients(items: RecipeIngredient[], referenceKcal?: number) {
  const weights:Record<string,number>={g:1,克:1,ml:1,毫升:1,kg:1000,斤:500,两:50,个:60,勺:10,小勺:5,片:5,瓣:4};
  const totals=[0,0,0];
  for (const item of items) {
    const name=item.name.trim();
    if (!name || /^(清水|水|盐|食盐|开水|冰块)$/.test(name)) continue;
    const grams=item.quantity ? item.quantity*(weights[normalizeUnit(item.unit)]||30) : /油|盐|糖|酱|蒜|姜|葱|椒/.test(name)?5:80;
    const density=/油$/.test(name)&&!/[酱蚝]油/.test(name)?[0,0,100]:
      /鸡蛋|鸭蛋/.test(name)?[13,1,9]:
      /鱼|虾|鸡胸/.test(name)?[19,1,3]:
      /肉|鸡|牛|排骨/.test(name)?[18,1,10]:
      /糖$/.test(name)?[0,100,0]:
      /米饭|土豆/.test(name)?[2,23,0.3]:
      /米|面|粉/.test(name)?[6,68,1]:
      /奶|豆腐/.test(name)?[5,4,4]:[1,5,0.3];
    density.forEach((v,j)=>totals[j]+=v*grams/100);
  }
  // Use the source's per-portion energy when supplied (especially batches and frying oil).
  const energy=4*(totals[0]+totals[1])+9*totals[2];
  const scale=referenceKcal && energy ? referenceKcal/energy : 1;
  const [protein,carb,fat]=totals.map(v=>Math.round(v*scale));
  return {protein,carb,fat,kcal:4*(protein+carb)+9*fat};
}
