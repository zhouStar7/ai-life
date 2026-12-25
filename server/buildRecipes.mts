// From repo root: server/node_modules/.bin/tsx server/buildRecipes.mts <EveryDay_Food git> <HowToCook git>
// Offline. Read pinned Git objects only. Never load the upstream aggregate or its excluded imports.
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs'
import {normalizeIngredientName,inferIngredientCategory,normalizeUnit} from '../shared/diet.js'
import {estimateIngredients} from '../shared/recipeNutrition.js'
const [food,cook]=process.argv.slice(2)
const version='4f378a3721189a3d22bd8b6e8c06f27779af60e1', htc='060a7433067336951686c23c9c9c0cf0bc87a32b'
function git(dir:string,...args:string[]){
 return execFileSync('git',['-C',dir,'-c','core.quotePath=false',...args],{encoding:'utf8',env:{...process.env,GIT_NO_LAZY_FETCH:'1'}})
}
const dir=mkdtempSync(import.meta.dirname+'/recipe-build-')
const read=(file:string)=>git(food,'show',version+':src/data/'+file+'.ts')
const allowed=/^(home-meals\/[a-f]|category-(expansion|extra-(fatloss|maintain|muscle|nutrition))|cuisine-(hui|min|dongbei|dian|shan|xinjiang|xiang2)|(snack|bakery)-(meals|extra-[ab])|therapy-meals|(original|classics)-extra|bulk-import|recipe-builder)$/
const rows:any[]=[],seen=new Set<string>()
function ingredient(raw:string){
 const text=raw.replace(/\s*\*\s*份数.*$/,'').replace(/[*`]/g,'').trim()
 const match=text.match(/^([^\d=：:]+?)\s*[=：:]?\s*(\d+(?:\.\d+)?)(?:\s*[-~至–]\s*([\d.]+))?\s*(千克|公斤|毫升|大勺|小勺|克|kg|ml|g|个|根|片|颗|瓣|块|枚|勺|只|杯|条|把|碗|斤|袋|罐|张|粒|朵|匙|两)/i)
 const name=(match?.[1]??text.split(/[=：:（(，,\s]/)[0]).replace(/适量$|少许$/,'').trim()
 const quantity=match?Number(match[3]||match[2])||null:null
 return {name,quantity,unit:normalizeUnit(match?.[4]??''),note:match?text.slice(match[0].length).trim():text.slice(name.length).trim(),category:inferIngredientCategory(name)}
}
function add(row:any){
 const key=normalizeIngredientName(row.name)+'|'+[...new Set(row.ingredients.map((i:any)=>normalizeIngredientName(i.name)))].sort().join(',')
 const names=new Set(row.ingredients.map(i=>normalizeIngredientName(i.name)))
 if(rows.some(other=>normalizeIngredientName(other.name)===normalizeIngredientName(row.name)&&other.ingredients.some(i=>names.has(normalizeIngredientName(i.name))&&!/^(盐|糖|水|油|食用油)$/.test(i.name))))return
 if(seen.has(key)||!row.ingredients.length||!row.steps.length)return
 seen.add(key)
 row.kcal=Math.round(4*(row.protein+row.carb)+9*row.fat)
 if(!row.kcal||/美食天下|老乡鸡|下厨房|meishichina|xiachufang|\blxj/i.test(JSON.stringify(row)))throw Error(row.name)
 rows.push({...row,servings:1,id:'builtin-'+createHash('sha256').update(key).digest('hex').slice(0,20)})
}
try{
 mkdirSync(dir+'/home-meals')
 // Exclude meishichina-import.json (9786), lxj-home-a/b/c + lxj-extra (138), and the duplicate HowToCook batch.
 const root=read('meals').split('\n').filter(line=>!/(lxj|meishichina|howtocook)/i.test(line)).join('\n')
 for(const file of [...Array.from(root.matchAll(/from '\.\/(.*?)'/g),m=>m[1]),'bulk-import','recipe-builder']){
  if(!allowed.test(file))throw Error(file)
  writeFileSync(dir+'/'+file+'.ts',read(file))
 }
 writeFileSync(dir+'/meals.ts',root)
 const {meals,CATEGORY_META}=await import(dir+'/meals.ts')
 if(meals.length!==1137)throw Error(String(meals.length))
 const cuisine={generic:'家常',bei:'北方',chuan:'川菜',dian:'滇菜',dongbei:'东北菜',e:'鄂菜',hui:'徽菜',lu:'鲁菜',min:'闽菜',shan:'陕菜',suzhe:'江浙菜',xiang:'湘菜',xinjiang:'新疆菜',yue:'粤菜'}
 for(const m of meals){
  const {protein,carbs:carb,fat}=m.nutrition
  const tags=[CATEGORY_META[m.category].label,cuisine[m.cuisine]||'家常',...m.methods||[],...m.flavors||[]]
  add({name:m.name,protein,carb,fat,tags:[...new Set(tags)],slot:m.category==='snack'?'加餐':({breakfast:'早餐',lunch:'午餐',dinner:'晚餐'})[m.mealType[0]]||'晚餐',ingredients:m.ingredients.map(ingredient).filter(i=>i.name),steps:m.steps,prepMinutes:minutes(m.steps.join('')),notes:'EveryDay_Food · MIT · 营养和耗时为估算'})
 }
}finally{rmSync(dir,{recursive:true,force:true})}
function minutes(text:string){return Math.min(720,10+[...text.matchAll(/(\d+)\s*(小时|分钟)/g)].reduce((n,m)=>n+Number(m[1])*(m[2]==='小时'?60:1),0))}
const count=rows.length
for(const file of git(cook,'ls-tree','-r','--name-only',htc,'dishes').split('\n').filter(f=>f.endsWith('.md')&&!f.includes('/template/'))){
 const md=git(cook,'show',htc+':'+file).replaceAll('\r','')
 const sections=md.split(/^## /m)
 const lines=(title:RegExp)=>(sections.find(s=>title.test(s))||'').split('\n').slice(1).map(s=>s.trim().replace(/^([-*+] |\d+[.、] )/,'').replace(/!\[.*?\]\(.*?\)|`/g,'').trim()).filter(s=>s&&!s.startsWith('#')&&!s.includes('http'))
 const name=file.split('/').pop()!.slice(0,-3)
 const steps=lines(/^(操作|步骤|制作|做法)/)
 const qty=lines(/^计算/).map(ingredient).filter(i=>i.quantity&&i.name.length<=12)
 const ingredients=qty.length>=2?qty:lines(/^必备/).map(ingredient).filter(i=>i.name&&i.name.length<=12&&!/锅|刀|碗|盆|筷子|烤箱|工具|砧板|厨房纸/.test(i.name))
 const {protein,carb,fat}=estimateIngredients(ingredients,Number(md.match(/预估卡路里[：:]\s*(\d+)/)?.[1]))
 if(!protein&&!carb&&!fat)continue
 const tags=['家常菜','家常',...['炒','煮','烤','炖','蒸','炸','凉拌','红烧','酸甜','辣'].filter(t=>name.includes(t))]
 add({name,ingredients,steps,tags,protein,carb,fat,slot:file.includes('/breakfast/')?'早餐':/dessert|drink/.test(file)?'加餐':/汤|炖/.test(name)?'晚餐':'午餐',prepMinutes:minutes(steps.join('')),notes:'HowToCook · Unlicense · 营养和耗时为估算'})
}
console.log({everyDay:count,howToCook:rows.length-count,total:rows.length})
if(rows.length<1400||rows.length>1500)throw Error('Unexpected library size')
// Pinned photo checkout (local blobs below 2 MiB). Pick only finished dishes, strip metadata and downsample offline.
const photos=process.argv[4]||cook
if(photos){
 const available=new Set(git(photos,'cat-file','--batch-all-objects','--batch-check=%(objectname)').split('\n'))
 const covers:Record<string,string>={}
 for(const entry of git(photos,'ls-tree','-r',htc,'dishes').split('\n')){
  const [head,file]=entry.split('\t')
  if(!file||!/[.](jpe?g|png|webp)$/i.test(file))continue
  const oid=head.split(' ')[2]
  const parts=file.split('/')
  const name=parts.at(-2)
  if(!available.has(oid)||Number(git(photos,'cat-file','-s',oid))>=2097152||!(parts.at(-1).split('.')[0]===name||/成品|摆盘/.test(file)))continue
  const row=rows.find(d=>d.name===name)
  if(!row||covers[row.id])continue
  const input=execFileSync('git',['-C',photos,'cat-file','blob',oid],{maxBuffer:4<<20})
  const scratch=mkdtempSync(import.meta.dirname+'/recipe-photo-')
  let bytes:Buffer
  try {
   writeFileSync(scratch+'/original',input)
   bytes=execFileSync('ffmpeg',['-v','error','-i',scratch+'/original','-map_metadata','-1','-frames:v','1','-vf','scale=320:240:force_original_aspect_ratio=decrease','-q:v','7','-f','mjpeg','pipe:1'])
   if(bytes.readUInt16BE()!==0xffd8)throw Error(file)
  }finally{rmSync(scratch,{recursive:true,force:true})}
  covers[row.id]=bytes.toString('base64')
  row.cover='/api/recipes/'+row.id+'/catalog-cover'
 }
 if(Object.keys(covers).length!==113)throw Error('Missing pinned cover blobs: use the full source or blob:limit=2m')
 console.log({covers:Object.keys(covers).length})
 writeFileSync('server/src/recipeCovers.json',JSON.stringify(covers)+'\n')
}
writeFileSync('server/src/recipes.ndjson',rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
writeFileSync('server/src/recipes.LICENSE','EveryDay_Food '+version+'\n'+git(food,'show',version+':LICENSE')+'\nHowToCook '+htc+'\n'+git(cook,'show',htc+':LICENSE'))
