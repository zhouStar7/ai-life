# 饮食模块重构与支出结算升级 — AI 逐步执行文档

> **用途**：本文件是面向 AI 编码代理的**分阶段可执行规格书**。AI 应严格按 **M0 → M7** 顺序逐步执行；每完成一个里程碑，必须先通过该里程碑的测试与构建验收，并更新顶部进度表，再进入下一阶段。

---

## 0. 已确认的需求基线与模块边界

### 0.1 六大核心日常场景
1. **拍照记餐 + 大致热量估算**：手机/桌面拍照或选图记录每日餐食，AI 识别并拆分为单道食物及大致热量/三大营养素；模型不可用时可先存照片和名称、事后补估。
2. **菜单数据库 + 每日挑菜单**：维护结构化菜谱库（食材、步骤、份数、耗时、封面、来源），并把**「打算吃（每日餐单）」**与**「已经吃（实际摄入）」**彻底分离，同时区分**「做几份」**与**「吃几份」**。
3. **刷到想做的菜，导入链接生成菜谱**：重点适配 **小红书、B站、下厨房**，提供「链接抓取 + 分享文案解析 + 菜谱截图多模态识别」三级导入管道，先生成可编辑草稿再保存到菜单数据库，并保留 `sourceUrl`。
4. **家中食材库 + 保质期与临期提醒**：记录家里所有食材（生鲜/主料按数量管理，调料粮油按状态管理），支持保质期录入与快捷预设，自动计算**已过期 / 临期 / 新鲜**并在饮食页与总览页提醒。
5. **备菜差集与购买清单**：选定一日或多日菜单后，系统将菜谱所需食材与家中有效库存自动比对，输出三态清单（**需购买 / 需确认 / 家里已有**）；买完勾选后可**一键入库家中食材**，做完餐单后可**轻量确认扣减库存**。
6. **消费记账与周/月/年结算（职责清晰分离）**：
   - **饮食模块只提供快捷记账入口**（买菜清单完成后顺手记一笔/拍小票、记餐时可选同时记账），直接写入唯一账本 `Expense`，**不在饮食页重复建设结算看板**。
   - **支出模块（`SpendingPage`）统一承担全局消费的周 / 月 / 年度结算分析**，支持按 `衣/食/住/行` 及二级分类（如 `买菜食材 / 外卖 / 堂食 / 零食饮品`）钻取，饮食页提供直达 `/spending?tag=食` 的跳转链接。

### 0.2 执行进度追踪表（AI 每完成一项必须勾选）

| 里程碑 | 主题 | 状态 | 核心验收命令 |
|---|---|---|---|
| **M0** | 数据模型、通用图片存储、多成员隔离与向后兼容基础 | `[x]` | `npm --prefix server exec prisma generate && npm --prefix server test` |
| **M1** | 拍照记餐 + 多模态热量估算（一图多菜 + 降级兜底） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **M2** | 结构化菜谱库 + 每日餐单（打算吃 vs 已吃分离） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **M3** | 菜谱导入管道（小红书 / B站 / 下厨房 + 文案/截图兜底） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **M4** | 家中食材库 + 保质期 + 临期提醒（饮食页 & 总览页） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **M5** | 备菜差集引擎 + 购买清单 + 买完入库 / 做完扣减 | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **M6** | 饮食快捷记账入口 + 支出模块周/月/年统一结算分析 | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **M7** | 全链路联调、响应式交互打磨与回归验收 | `[x]` | 全量 `server test` + `web lint` + `web build` + 人工/浏览器走查 |

---

## 1. AI 执行前必读：项目架构硬约束（严禁违反）

执行任何里程碑前，必须遵守以下 `ai-life` 仓库的 7 条代码不变量：

1. **多成员隔离（必查）**：
   - `server/src/requestContext.ts` 中的 `privateModels` 集合决定了哪些 Prisma 模型自动按 `memberId` 隔离。
   - **每新增一个用户私有表**（如 `dietPhoto`、`mealPlan`、`pantryItem`、`shoppingItem`），**必须**同步把它的 camelCase 模型名加入 `privateModels`，并在 Prisma 模型定义 `memberId String @default("local")` 及合适索引。
2. **只读 / AI 预览 POST 路由白名单（必查）**：
   - `server/src/mutations.ts` 会把非白名单的 `POST/PUT/PATCH/DELETE` 请求纳入幂等事务。
   - 任何不写库、或含外部网络/模型调用的预览接口（例如 `POST /api/meals/recognize-photo`、`POST /api/recipes/import/preview`）**必须**加入 `noWrite` 集合，否则会在 SQLite 写事务中长时间阻塞。
3. **数据库 Schema 更新方式**：
   - 本项目使用 SQLite + `prisma db push`（见 `server/src/prepareDatabase.ts`），**不使用** `prisma migrate`。
   - 修改 `server/prisma/schema.prisma` 时，所有对老表（`Meal`、`Recipe`、`Expense`、`Notice`）的新增字段**必须可选或带 `@default(...)`**，保证已有个人数据库无损升级。
   - 修改完 Schema 后，执行 `npm --prefix server exec prisma generate` 重新生成 Prisma Client。
4. **金额精度**：
   - 所有金额在后端数据库一律存整数分 `BigInt`（`amountCents`），复用 `server/src/money.ts` 中的 `yuanToCents` / `centsToYuan` / `expenseToYuan`，严禁存浮点元。
5. **本地日期规范**：
   - 日期一律使用本地 `YYYY-MM-DD` 字符串，服务端复用 `server/src/localDate.ts`（`localDate`, `isLocalDate`），前端复用 `web/src/localDate.ts`，禁止直接用 `new Date().toISOString().slice(0, 10)` 导致跨时区错天。
6. **图片存储与防嗅探**：
   - 图片入库前校验 `data:image/(png|jpeg|webp|gif);base64,...` 且限制大小（参考 `server/src/photos.ts` 的 `1_500_000` 字节上限），前端先压缩为 JPEG（参考 `web/src/wardrobePhotos.ts` 的 `coverFromFile`）。
   - 图片读取路由一律返回 `Cache-Control: private, no-store`、`Content-Type` 精确值、`X-Content-Type-Options: nosniff`，并经由 `contextualDb` 做归属校验。
7. **向后兼容红线**：
   - 保留现有路由契约不破坏：`POST /api/meals/estimate`、`POST /api/meals`、`PATCH /api/meals/:id`、`DELETE /api/meals/:id`、`POST /api/recipes/:id/apply`、`POST /api/shortcuts/meal-drafts`、`GET /api/expenses`、`GET /api/spending/summary`。
   - 现有测试文件 `server/src/diet.test.ts`、`server/src/mutations.test.ts`、`server/src/auth.test.ts`、`server/src/phase1.test.ts`、`server/src/phase2.test.ts`、`server/src/phase3.test.ts` 必须在每个里程碑保持全绿。

### 通用单步执行流程（每个 Milestone 重复）
1. 阅读本里程碑涉及的现有文件。
2. 先实现 `shared/` 纯逻辑与后端 Schema/Adapter/Route，并补齐单元测试。
3. 再实现前端 `web/src/types.ts`、`web/src/store.tsx` 与页面/组件。
4. 运行验收命令：
   ```bash
   npm --prefix server test
   npm --prefix web run lint
   npm --prefix web run build
   ```
5. 若全通过，勾选进度表中对应里程碑，再开始下一个里程碑。

---

## 2. 分阶段执行明细（M0 → M7）

---

### M0：数据模型扩展、通用图片存储与基础类型搭建

#### 目标
完成整个饮食升级与支出结算所需的 SQLite Schema、通用图片读写封装、多成员隔离注册和共享纯函数骨架，确保在不改动现有行为的前提下所有老测试全绿。

#### 涉及文件
- 修改：`server/prisma/schema.prisma`
- 修改：`server/src/requestContext.ts`
- 修改：`server/src/photos.ts`
- 修改：`server/src/snapshot.ts`
- 修改：`server/src/seed.ts`、`server/src/seedData.ts`
- 新增：`shared/diet.ts`
- 修改：`web/src/types.ts`

#### 具体实现规范

1. **Prisma Schema（`server/prisma/schema.prisma`）**：
   - **新增 `DietPhoto` 表**（与 `WardrobePhoto` 同构，避免与衣橱照片引用计数耦合）：
     ```prisma
     model DietPhoto {
       id       String @id
       memberId String @default("local")
       data     String

       @@index([memberId])
     }
     ```
   - **扩展 `Meal` 表**（全部带默认值，兼容历史数据）：
     ```prisma
     // 在现有字段基础上追加：
     photo           String  @default("")          // "diet-photo:<uuid>" 或 ""
     itemsJson       String  @default("[]")        // JSON: MealFoodItem[] (一图多菜拆分明细)
     accuracy        String  @default("estimated") // "exact" | "estimated" | "unknown"
     source          String  @default("manual")    // "photo" | "text" | "recipe" | "plan" | "shortcut" | "manual"
     recipeId        String  @default("")          // 若源自某食谱/餐单，记录溯源 ID（修改食谱不影响已吃记录）
     servings        Float   @default(1)           // 实际吃的份数
     note            String  @default("")
     ```
   - **扩展 `Recipe` 表**（全部带默认值）：
     ```prisma
     // 在现有字段基础上追加：
     servings        Float   @default(1)           // 菜谱基准份数（如 2 人份）
     prepMinutes     Int     @default(0)           // 预计耗时（分钟）
     ingredientsJson String  @default("[]")        // JSON: RecipeIngredient[]
     stepsJson       String  @default("[]")        // JSON: string[]
     sourceUrl       String  @default("")          // 原链接（小红书/B站/下厨房/网页）
     sourcePlatform  String  @default("manual")    // "xiaohongshu" | "bilibili" | "xiachufang" | "web" | "manual"
     cover           String  @default("")          // "diet-photo:<uuid>" 或 ""
     notes           String  @default("")
     ```
   - **新增 `MealPlan` 表（每日餐单 — 打算吃）**：
     ```prisma
     model MealPlan {
       id              String   @id
       memberId        String   @default("local")
       date            String                       // YYYY-MM-DD
       slot            String                       // 早餐 | 午餐 | 晚餐 | 加餐
       recipeId        String   @default("")
       title           String
       plannedServings Float    @default(1)         // 打算做几份（供备菜算量）
       status          String   @default("planned") // "planned" | "cooked" | "skipped"
       mealId          String   @default("")        // 确认已吃后关联的 Meal.id
       note            String   @default("")
       createdAt       DateTime @default(now())

       @@index([memberId, date])
     }
     ```
   - **新增 `PantryItem` 表（家中食材库 + 保质期）**：
     ```prisma
     model PantryItem {
       id               String   @id
       memberId         String   @default("local")
       name             String
       normalizedName   String                       // 归一化名称，用于与菜谱食材匹配
       category         String   @default("其他")     // 蔬菜|肉禽蛋|海鲜|乳品|主食|水果|调料粮油|零食饮品|其他
       storage          String   @default("冷藏")     // 冷藏 | 冷冻 | 常温
       trackingMode     String   @default("quantity") // "quantity" | "status"
       quantity         Float?
       unit             String   @default("")
       stockStatus      String   @default("plenty")   // "plenty" | "low" | "out"
       purchasedAt      String   @default("")         // YYYY-MM-DD
       expiresAt        String?                       // YYYY-MM-DD 或 null
       remindDaysBefore Int      @default(3)          // 提前几天临期提醒
       note             String   @default("")
       updatedAt        DateTime @updatedAt

       @@index([memberId, storage])
       @@index([memberId, normalizedName])
     }
     ```
   - **新增 `ShoppingItem` 表（备菜购买清单）**：
     ```prisma
     model ShoppingItem {
       id             String   @id
       memberId       String   @default("local")
       name           String
       normalizedName String
       category       String   @default("其他")
       quantity       Float?
       unit           String   @default("")
       rawAmount      String   @default("")          // 模糊量或合并展示文案（如 "2 个" / "少许"）
       status         String   @default("need_buy")  // "need_buy" | "need_confirm" | "in_stock" | "bought"
       pantrySummary  String   @default("")          // 比对时的家中库存提示
       sourcePlanIds  String   @default("[]")        // JSON: string[]
       dateRange      String   @default("")          // 生成清单的餐单日期区间
       checked        Boolean  @default(false)
       pantrySynced   Boolean  @default(false)       // 是否已一键入库，防止重复入库
       createdAt      DateTime @default(now())

       @@index([memberId, status])
     }
     ```
   - **扩展 `Expense` 表**（为 M6 提前预留二级分类字段，一次 push 完毕）：
     ```prisma
     // 在现有 Expense 字段基础上追加：
     subCategory String @default("") // 食类可选：买菜食材 | 外卖 | 堂食 | 零食饮品；其他模块留空或自定义
     ```

2. **多成员隔离注册（`server/src/requestContext.ts`）**：
   - 将 `'dietPhoto'`, `'mealPlan'`, `'pantryItem'`, `'shoppingItem'` 加入 `privateModels`。

3. **饮食图片封装（`server/src/photos.ts`）**：
   - 在现有 `WardrobePhoto` 函数之外，导出通用的饮食图片方法：`storeDietPhoto(db, data)`（返回 `diet-photo:<uuid>`）、`readDietPhoto(db, ref)`、`removeUnusedDietPhoto(db, ref)`、`mealPhotoUrl(mealId, photo)`（`/api/meals/:id/photo?v=...`）、`recipeCoverUrl(recipeId, cover)`（`/api/recipes/:id/cover?v=...`）。

4. **共享纯函数与类型骨架（`shared/diet.ts`）**：
   - 导出前后端共用的核心类型与常量：
     - `PANTRY_CATEGORIES`、`PANTRY_STORAGES`、`FOOD_SUBCATEGORIES = ['买菜食材', '外卖', '堂食', '零食饮品'] as const`
     - `MealFoodItem`、`RecipeIngredient`、`PantryExpiryStatus = 'expired' | 'expiring_soon' | 'fresh' | 'none'`
     - `normalizeIngredientName(name: string): string`（去前后空格、转小写、常见同义词映射表如 `西红柿→番茄`、`马铃薯→土豆`、`鸡蛋/土鸡蛋→鸡蛋`、`生抽酱油→生抽`）
     - `normalizeUnit(unit: string): string`（如 `克/g/G→g`、`千克/公斤/kg→kg`、`毫升/ml→ml`、`升/L→l`、`个/颗/枚→个`）
   - 同步更新 `server/src/snapshot.ts` 输出新字段及 `mealPlans`、`pantryItems`、`shoppingItems`（同时确保 `seed.ts` 与 `seedData.ts` 在 demo 模式下可正常写入示范食材与结构化食谱，且老测试不受破坏）。

#### M0 验收清单
- [ ] `npm --prefix server exec prisma generate` 成功。
- [ ] `npm --prefix server test` 全量通过（含 `diet.test.ts`、`auth.test.ts`、`mutations.test.ts`）。
- [ ] 新增单元测试验证多成员模式下 `mealPlan`、`pantryItem`、`shoppingItem`、`dietPhoto` 严格隔离，跨账号不可读不可删。

---

### M1：拍照记餐 + 多模态热量估算（场景 1）

#### 目标
将「拍照记一餐」设为饮食页首要快捷入口：用户拍照/上传餐食图片后，后端调用已配置的多模态模型拆解出食物清单与大致热量/营养素；用户核对修改后连同照片一起保存为 `Meal`。无模型或识别失败时优雅降级为保留照片的手工记录。

#### 前置依赖
- M0 已完成。

#### 涉及文件
- 新增：`server/src/adapters/mealVision.ts`
- 修改：`server/src/routes/diet.ts`
- 修改：`server/src/mutations.ts`（将 `/api/meals/recognize-photo` 加入 `noWrite`）
- 新增：`web/src/components/PhotoMealModal.tsx`（或拆分至 `web/src/components/diet/`）
- 修改：`web/src/pages/Diet.tsx`、`web/src/store.tsx`、`web/src/types.ts`
- 新增测试：`server/src/dietPhoto.test.ts`

#### 具体实现规范

1. **多模态识图适配器（`server/src/adapters/mealVision.ts`）**：
   - 复用 `complete()`（`server/src/adapters/model.ts`）与 `extractJson()`（`server/src/json.ts`）。
   - Prompt 要求模型只输出严格 JSON：
     ```json
     {
       "name": "番茄炒蛋配米饭",
       "slot": "午餐",
       "items": [
         { "name": "米饭", "portion": "1碗(约180g)", "kcal": 210, "protein": 4, "carb": 46, "fat": 0 },
         { "name": "番茄炒蛋", "portion": "1盘", "kcal": 260, "protein": 13, "carb": 12, "fat": 18 }
       ],
       "kcal": 470,
       "protein": 17,
       "carb": 58,
       "fat": 18,
       "confidence": "medium",
       "note": "估算含炒菜用油，仅供参考"
     }
     ```
   - 导出纯解析函数 `mealFromModel(content: string, now?: Date)` 以便单元测试：
     - 若 `items` 非空，自动按 `items` 汇总校正顶层 `kcal/protein/carb/fat`（防止模型口算加法出错）。
     - `slot` 若缺失或不在 `['早餐','午餐','晚餐','加餐']`，按当前本地小时数推断（`<10` 早餐、`10-15` 午餐、`15-21` 晚餐、其余加餐）。
     - 过滤负数和 `NaN`，保证返回结构永远安全。

2. **后端路由（`server/src/routes/diet.ts`）**：
   - `POST /api/meals/recognize-photo`（加入 `mutations.ts` 的 `noWrite`）：
     - 入参：`{ image: string, note?: string }`，用 `photoData(image)` 校验。
     - 读取 `profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } })`。
     - 若 `!profile.modelBase` 返回 `503 { error: 'model_unavailable' }`；若模型抛出 `ModelError` 返回 `503 { error: err.code, message: err.message }`；若解析失败返回 `422 { error: 'unreadable' }`。
     - 成功返回 `{ draft: PhotoMealDraft }`（带 `accuracy: 'estimated'`, `source: 'photo'`）。
   - `GET /api/meals/:id/photo`：
     - 通过 `db.meal.findUnique` + `readDietPhoto` 返回二进制图片，头信息同 `GET /api/items/:id/cover`（`Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`）。
   - 升级 `POST /api/meals`、`PATCH /api/meals/:id`、`DELETE /api/meals/:id`：
     - `POST /api/meals` 支持可选 `photo`（base64 data URL → `storeDietPhoto`）、`items`（数组序列化进 `itemsJson`）、`accuracy`、`source`、`recipeId`、`servings`、`note`。
     - `DELETE /api/meals/:id` 在事务内删餐次后调用 `removeUnusedDietPhoto` 清理孤立照片。
     - **完全兼容旧请求体**（只传 `{ name, slot, kcal, protein, carb, fat }` 照常成功）。

3. **前端体验（`web/src/components/PhotoMealModal.tsx` & `web/src/pages/Diet.tsx`）**：
   - 饮食页顶部「今日」区放醒目的 **「拍照记一餐」** 主按钮（`<input type="file" accept="image/*" capture="environment" />` + 相册选择），复用压缩函数（长边限制 `960px`、JPEG `0.78`，控制在 `1.5MB` 内）。
   - 上传后弹出识别确认弹窗：
     - 顶部展示餐食缩略图 + 识图状态标签（`AI 拍照估算` / `未配置视觉模型，可先保存照片`）。
     - 中间展示 **食物明细列表**（可增删单道菜、编辑单项热量，或整体乘以份数倍率如 `0.5x / 1x / 1.5x`，顶部总热量实时联动）。
     - 若识图失败/未配置模型，不阻断流程：保留照片，允许填餐名并直接以 `accuracy: 'unknown'` 保存（热量显示“待估算”而非误导性的 `0 kcal` 精确值）；已保存的带照片餐次在卡片上展示缩略图和「估算」徽标，支持点击编辑或重估。
   - 保留原有「一句话记餐」「常用餐食」「iOS 快捷指令草稿」作为次级快速入口。

#### M1 验收清单
- [ ] `server/src/dietPhoto.test.ts` 覆盖：`mealFromModel` 一图多菜汇总校正、坏 JSON 兜底、带照片餐次创建/读取 `/api/meals/:id/photo`/删除清理照片、跨成员访问 `/api/meals/:id/photo` 返回 404、无模型配置时前端可走 `accuracy: 'unknown'` 降级保存。
- [ ] `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` 全通过。

---

### M2：菜单数据库升级与每日餐单计划（场景 2 — 打算吃 vs 已吃分离）

#### 目标
把 `Recipe` 升级为真正的菜单数据库（支持食材表、步骤、份数、耗时、封面、标签筛选、编辑与删除），并建立独立的每日/本周餐单（`MealPlan`），彻底解决当前点「加入」直接污染已吃摄入统计的问题。

#### 前置依赖
- M0 已完成（可与 M1 顺序或并行，建议按序执行）。

#### 涉及文件
- 修改：`server/src/routes/diet.ts`
- 修改：`server/src/snapshot.ts`
- 新增：`web/src/components/diet/RecipeLibraryPanel.tsx`
- 新增：`web/src/components/diet/MealPlanPanel.tsx`
- 修改：`web/src/pages/Diet.tsx`、`web/src/store.tsx`、`web/src/types.ts`
- 新增测试：`server/src/mealPlan.test.ts`

#### 具体实现规范

1. **后端接口（`server/src/routes/diet.ts`）**：
   - **菜谱 CRUD 补齐**：
     - `POST /api/recipes`：支持保存 `servings`、`prepMinutes`、`ingredients`（`RecipeIngredient[]`）、`steps`（`string[]`）、`sourceUrl`、`sourcePlatform`、`cover`（可选 data URL → `storeDietPhoto`）、`notes`。
     - `PATCH /api/recipes/:id`：更新菜谱字段（换封面时清理旧孤立图）；**严禁级联改动历史 `Meal` 的营养值**。
     - `DELETE /api/recipes/:id`：删除菜谱并清理孤立封面图；关联的 `MealPlan` 保留 `title` 并将 `recipeId` 置空（不破坏历史餐单）。
     - `GET /api/recipes/:id/cover`：输出菜谱封面图（同 `private, no-store` 安全头）。
     - **保留 `POST /api/recipes/:id/apply`**（支持可选 `servings` 参数）以兼容 `agent/adopt.ts` 与既有测试。
   - **每日餐单接口（`MealPlan`）**：
     - `GET /api/meal-plans?from=YYYY-MM-DD&to=YYYY-MM-DD`：按日期区间查询餐单（同时 `snapshot` 默认携带最近 14 天到未来 14 天或全部餐单）。
     - `POST /api/meal-plans`：创建一条计划餐单 `{ date, slot, recipeId?, title?, plannedServings?, note? }`。若提供 `recipeId` 且未传 `title`，自动取菜谱名；**绝不写入 `Meal` 表**。
     - `PATCH /api/meal-plans/:id`：修改日期、餐次、`plannedServings`、`status`（`planned` / `skipped`）、`note`。
     - `DELETE /api/meal-plans/:id`：删除计划条目（不删除已确认生成的 `Meal`）。
     - `POST /api/meal-plans/:id/complete`（**确认实吃，核心状态流转**）：
       - 入参：`{ actualServings?: number, time?: string, photo?: string, kcal?, protein?, carb?, fat? }`。
       - 幂等防重：在事务内检查 `plan.status === 'cooked' && plan.mealId`，若已确认则直接返回现有快照，**重复确认只记一次**。
       - 否则按 `actualServings / recipe.servings` 比例计算本次实吃营养快照，创建一条 `Meal`（`source: 'plan'`, `recipeId: plan.recipeId`, `servings: actualServings`），并把 `plan` 更新为 `status: 'cooked', mealId: meal.id`。
       - 返回 `{ snapshot, mealId, recipeIngredients }`（供 M5 弹出“是否顺手扣减已用食材”轻量提示）。

2. **饮食页导航架构（在 M2 确立 4 分区 Tabs，为 M3–M5 留好承载位）**：
   - 将 `DietPage` 顶部升级为清晰的 4 个子视图 Tab（URL 查询参数 `?tab=today|menu|pantry|shopping` 持久化，刷新不丢）：
     1. **`今日`（默认）**：拍照记餐 + 一句话/常用餐食 + 今日餐单（打算吃 → 点「记为已吃」弹出确认实吃份数）+ 今日已吃记录与营养进度条 + 底部直达「去支出模块看饮食账单 → `/spending?tag=食`」。
     2. **`菜单与菜谱`**：左侧/上方「周/日餐单排期」，右侧/下方「菜谱数据库」（按名称/标签/餐次/耗时搜索，点菜谱可查看食材与步骤，提供「**排进餐单**」主按钮与「直接记已吃」次按钮）。
     3. **`家中食材`**（M4 填充，M2 可先显示占位入口或随 M4 启用）。
     4. **`备菜清单`**（M5 填充，M2 可先显示占位入口或随 M5 启用）。

#### M2 验收清单
- [ ] `server/src/mealPlan.test.ts` 覆盖：
  - 排进餐单后 `Meal` 数量与当日摄入总热量**严格不变**；
  - 做了 2 份、实吃 0.5 份时，确认实吃后生成的 `Meal` 热量正确按比例折算；
  - 并发/重复调用 `POST /api/meal-plans/:id/complete` **只生成 1 条 `Meal`**；
  - 修改菜谱热量后，历史上已确认的 `Meal` 热量保持原值不变；
  - 删除菜谱不影响历史 `Meal` 与 `MealPlan` 标题。
- [ ] `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` 全通过。

---

### M3：链接 / 分享文案 / 截图导入菜谱（场景 3 — 小红书 / B站 / 下厨房）

#### 目标
实现贴合中文真实生态的菜谱导入管道：用户刷到想做的菜，粘贴链接、App 分享口令文案，或上传菜谱长截图，系统自动提取结构化食材、步骤、耗时和估算热量，先进入可编辑草稿预览，确认后一键存入菜单数据库并保留原链接。

#### 前置依赖
- M2 已完成。

#### 涉及文件
- 新增：`server/src/adapters/recipeImport.ts`
- 修改：`server/src/routes/diet.ts`
- 修改：`server/src/mutations.ts`（将 `/api/recipes/import/preview` 加入 `noWrite`）
- 新增：`web/src/components/diet/RecipeImportModal.tsx`
- 修改：`web/src/components/diet/RecipeLibraryPanel.tsx`、`web/src/store.tsx`、`web/src/types.ts`
- 新增测试：`server/src/recipeImport.test.ts`

#### 具体实现规范

1. **输入识别与 SSRF 安全防护（`server/src/adapters/recipeImport.ts`）**：
   - 支持从整段分享文本中自动抽取第一个 `http(s)://...` URL（例如小红书分享文本 `"超好吃的番茄牛腩... https://xhslink.com/xxx 复制后打开小红书"`），保留剩余文字作为 `shareText`。
   - 平台识别函数 `detectPlatform(url: string)`：
     - `xiaohongshu.com` / `xhslink.com` → `'xiaohongshu'`
     - `bilibili.com` / `b23.tv` → `'bilibili'`
     - `xiachufang.com` → `'xiachufang'`
     - 其他公网 HTTP(S) → `'web'`
   - **强制 SSRF 防护**：
     - 仅允许 `http:` / `https:`；解析主机名后通过 `dns.lookup` 拒绝回环（`127.0.0.0/8`, `::1`）、内网保留段（`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `fc00::/7`, `fe80::/10`）和 `localhost`。
     - 自行处理重定向（最多 3 跳，每跳重新做 SSRF 校验），单次抓取超时 `8s`，响应体读取上限 `1MB`。

2. **三平台解析策略 + 三级降级管道**：
   - **下厨房 (`xiachufang`)**：
     - 服务端带常规浏览器 `User-Agent` 抓取页面，优先解析 `<script type="application/ld+json">` 中的 `Recipe` schema，其次提取标题、食材列表 DOM 文本与步骤文本；再交由文本 LLM 归一化为 `RecipeIngredient[]`（拆分 `name / quantity / unit / note`）与 `steps[]` 并估算营养值。
   - **B站 (`bilibili`)**：
     - 短链 `b23.tv` 安全跟随重定向解析出 `BV...` 号。
     - 优先调用 B 站公开视频元数据接口 `https://api.bilibili.com/x/web-interface/view?bvid=<BV>`（无登录态公开字段：标题 `title`、简介 `desc`、分 P 标题、标签），若拿到足够菜谱信息则由 LLM 提炼结构化菜谱；
     - 若简介仅有短短一句话（纯口播视频），返回 `fetchStatus: 'partial'` 并附带已提取的 `title`、`sourceUrl` 与友好提示「该 B 站视频简介缺少完整配方，可补充粘贴简介/评论区配方或上传 1–3 张截图一键提取」。
   - **小红书 (`xiaohongshu`)**：
     - 尝试抓取公开页面 meta（`og:title`、`og:description`、`__INITIAL_STATE__` 文本片段），结合用户粘贴的 `shareText`；
     - 因小红书强反爬/登录墙，**抓不到正文时绝不报错崩溃**：返回 `fetchStatus: 'blocked'` + 已提取的 `sourceUrl` / 标题，并直接在弹窗内引导用户「粘贴正文文字」或「上传 1–4 张图文截图」调用多模态识图补全。
   - **通用兜底（文案 + 1–4 张截图）**：
     - `POST /api/recipes/import/preview` 同时接受 `{ urlOrText?: string, text?: string, images?: string[] }`（最多 4 张，每张经 `photoData` 校验）。
     - 有 `images` 时使用多模态模型联合阅读截图 + 文字，直接输出结构化 `RecipeDraft`；即使未配置模型，也能返回基础草稿（保留 `sourceUrl`、`sourcePlatform` 和原文进 `notes`），保证“解析失败也能先存链接与手工补录”。

3. **接口契约（`server/src/routes/diet.ts`）**：
   - `POST /api/recipes/import/preview`（注册到 `mutations.ts` 的 `noWrite`）：
     - 返回：
       ```ts
       {
         fetchStatus: 'ok' | 'partial' | 'blocked' | 'manual',
         message: string,
         draft: {
           name: string;
           slot: MealSlot;
           tags: string[];
           servings: number;
           prepMinutes: number;
           kcal: number; protein: number; carb: number; fat: number;
           ingredients: RecipeIngredient[];
           steps: string[];
           sourceUrl: string;
           sourcePlatform: 'xiaohongshu' | 'bilibili' | 'xiachufang' | 'web' | 'manual';
           notes: string;
         }
       }
       ```
   - 用户确认编辑后，调用已有 `POST /api/recipes` 写入数据库。

4. **前端体验（`web/src/components/diet/RecipeImportModal.tsx`）**：
   - 单入口「导入菜谱」弹窗：
     - 顶部一个智能粘贴框（支持直接贴下厨房链接、B站链接、小红书整段分享口令或纯文字配方）；
     - 紧邻一个可选「附带菜谱截图（最多 4 张）」上传区，专门照顾小红书图文和 B 站配方帧截图；
     - 点击「解析生成草稿」后，展示结构化可编辑表单（名称、份数、耗时、可增删行的食材表、步骤列表、原链接跳转图标），用户微调后点「保存到菜谱库」。

#### M3 验收清单
- [ ] `server/src/recipeImport.test.ts` 覆盖：
  - 小红书口令抽 URL、B站 `BV` 号提取、下厨房 JSON-LD 解析（均使用本地 mock fetch/HTML，不依赖公网）；
  - SSRF 防护拦截 `http://127.0.0.1/...`、`http://169.254.169.254/...`、`file:///etc/passwd` 返回 400/blocked；
  - 抓取受阻（模拟 403/登录墙）时优雅降级返回 `fetchStatus: 'blocked'` 且保留 `sourceUrl`；
  - 多图 + 文案模式正常组装多模态请求并解析出结构化食材与步骤；
  - 预览接口不写入数据库，仅在确认调用 `POST /api/recipes` 后入库。
- [ ] `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` 全通过。

---

### M4：家中食材库 + 保质期 + 临期提醒（场景 4）

#### 目标
建立轻量低摩擦的家中食材库，支持按存放区（冷藏/冷冻/常温）与分层记量模式（生鲜按数量、调料按状态）管理，内置保质期与临期计算引擎，并在饮食页和总览页提供清晰的临期/过期提醒。

#### 前置依赖
- M0 已完成（建议在 M2 后衔接，便于「用临期食材找能做的菜」）。

#### 涉及文件
- 扩展：`shared/diet.ts`（保质期状态与剩余天数计算纯函数）
- 新增：`server/src/routes/pantry.ts`（并在 `server/src/app.ts` 注册）
- 修改：`server/src/snapshot.ts`
- 新增：`web/src/components/diet/PantryPanel.tsx`
- 修改：`web/src/pages/Diet.tsx`、`web/src/pages/Overview.tsx`、`web/src/store.tsx`、`web/src/types.ts`
- 新增测试：`server/src/pantry.test.ts`

#### 具体实现规范

1. **保质期与临期纯逻辑（`shared/diet.ts`）**：
   - `pantryExpiryInfo(expiresAt: string | null | undefined, today: string, remindDaysBefore = 3)`：
     - 若 `!expiresAt` → `{ status: 'none', daysLeft: null, label: '未设保质期' }`
     - 按本地 `YYYY-MM-DD` 计算精确天数差 `daysLeft = diffDays(today, expiresAt)`：
       - `daysLeft < 0` → `{ status: 'expired', daysLeft, label: '已过期 N 天' }`
       - `daysLeft === 0` → `{ status: 'expiring_soon', daysLeft: 0, label: '今天到期' }`
       - `0 < daysLeft <= remindDaysBefore` → `{ status: 'expiring_soon', daysLeft, label: '剩 N 天' }`
       - `daysLeft > remindDaysBefore` → `{ status: 'fresh', daysLeft, label: '剩 N 天' }`
   - 排序辅助函数 `sortPantryItems(items, today)`：按 `expired` → `expiring_soon`（按 `daysLeft` 升序）→ `fresh` → `none`，`stockStatus === 'out'` 排最后。
   - 常用保质期快捷预设常量（供前端一键点选）：`+3天（叶菜/鲜肉）`、`+7天（果蔬/鲜奶）`、`+14天（鸡蛋/菌菇）`、`+30天（冷冻/干货）`、`+180天（调料/米面）`。

2. **后端路由（`server/src/routes/pantry.ts`）**：
   - `GET /api/pantry`：返回当前成员所有食材列表（附带 `snapshot` 同步）。
   - `POST /api/pantry`：新增食材（支持单条或批量 `{ items: [...] }`），自动填充 `normalizedName = normalizeIngredientName(name)`、归一化 `unit`；校验 `purchasedAt` / `expiresAt`（若非空必须 `isLocalDate`）、`storage`、`trackingMode`、`stockStatus`、`remindDaysBefore`（0–60 整数）。
   - `PATCH /api/pantry/:id`：修改数量、状态（如一键切换 `充足 / 偏少 / 缺货`）、保质期、存放区、提前提醒天数。
   - `DELETE /api/pantry/:id`：删除（用完/丢弃）。
   - `POST /api/pantry/:id/consume`：轻量消耗接口（数量模式按 `delta` 扣减，减到 `<= 0` 自动标记 `stockStatus = 'out'` 或按参数 `removeWhenZero` 删除；状态模式切换为 `low` / `out`）。

3. **前端体验（`web/src/components/diet/PantryPanel.tsx` & `web/src/pages/Overview.tsx`）**：
   - **饮食页「家中食材」Tab**：
     - 顶部 **临期与过期提醒横幅**：汇总“已过期 X 项 · 临期 Y 项”，每项提供一键动作：**「找能做的菜」**（跳转到菜谱 Tab 并自动按该食材名过滤）、**「已用完」**、**「丢弃」**。
     - 按 **冷藏 / 冷冻 / 常温 / 调料粮油** 分组筛选，并支持“仅看临期/缺货”开关。
     - **快录入口**：表单默认只需填「食材名 + 存放区 + 数量/状态 + 一键点选保质期预设（如 +7天）」，调料类自动建议切换到 `status` 模式（`充足 / 偏少 / 缺货`），极大降低维护负担。
     - 卡片直接内联 `- / +` 改数量或点状态标签循环切换，无需反复开弹窗。
   - **总览页（`web/src/pages/Overview.tsx`）联动**：
     - 当存在 `expired` 或 `expiring_soon`（且 `stockStatus !== 'out'`）的食材时，在总览页今日建议/提醒区自动出现一条「食材临期提醒」卡片（例如：`冰箱有 2 项食材即将到期：鲜牛奶（今天到期）、生菜（剩 2 天）`），点击直达 `/diet?tab=pantry`。

#### M4 验收清单
- [ ] `server/src/pantry.test.ts` 覆盖：
  - `pantryExpiryInfo` 精确边界测试（过期 1 天、今天到期、刚好等于 `remindDaysBefore`、超出 1 天、跨闰年 2 月 29 日、无保质期）；
  - CRUD、批量录入、`consume` 扣减到 0 自动标 `out`、非法日期返回 400；
  - 多成员隔离验证。
- [ ] `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` 全通过。

---

### M5：备菜差集引擎 + 购买清单 + 入库/扣减闭环（场景 5）

#### 目标
打通「选定菜单 → 与家中食材库做自动差集 → 生成三态购买清单 → 买完一键入库 → 做完餐单轻量扣减」的完整自炊闭环。

#### 前置依赖
- M2（`MealPlan` & 结构化 `Recipe`）与 M4（`PantryItem`）已完成。

#### 涉及文件
- 扩展：`shared/diet.ts`（备菜差集纯函数 `buildShoppingDiff`）
- 新增：`server/src/routes/shopping.ts`（并在 `server/src/app.ts` 注册）
- 修改：`server/src/snapshot.ts`
- 新增：`web/src/components/diet/ShoppingPanel.tsx`
- 修改：`web/src/pages/Diet.tsx`、`web/src/components/diet/MealPlanPanel.tsx`、`web/src/store.tsx`、`web/src/types.ts`
- 新增测试：`server/src/shopping.test.ts`

#### 具体实现规范

1. **备菜差集纯引擎（`shared/diet.ts` 中的 `buildShoppingDiff`）**：
   - 输入：`plans`（仅取选定日期范围内 `status === 'planned'` 的餐单）、`recipes`、`pantryItems`、`today`。
   - **第一步 — 汇总需求**：
     - 对每条餐单对应菜谱的每个 `ingredient`，计算所需量 `needed = ingredient.quantity != null ? ingredient.quantity * (plan.plannedServings / Math.max(recipe.servings, 0.1)) : null`。
     - 合并规则（务实防误算）：
       - 仅当 `normalizedName` 相同 **且** 两者都有数值且 `normalizeUnit(unit)` 相同 → 累加 `quantity`；
       - 模糊量（`quantity == null`，如 `少许/适量`）或单位不同（如 `番茄 2 个` vs `番茄 300g`）→ **不强行换算**，保留在同食材的拼接展示文本 `rawAmount` 中（例如 `"2 个 + 300g"`），交给人工确认。
   - **第二步 — 与家中库存比对（自动排除 `stockStatus === 'out'` 与已过期 `expired` 食材！）**：
     - 若家里无匹配有效库存（或全部已过期/缺货）：
       - 归入 **`need_buy`**（若家里有已过期同名食材，`pantrySummary` 提示 `"家中已有但已过期，建议重新购买"`）。
     - 若家里匹配库存为 `status` 模式（如常备调料）：
       - `plenty` → **`in_stock`**（`pantrySummary: "家中常备充足"`）；
       - `low` → **`need_confirm`**（`pantrySummary: "家中偏少，确认是否补货"`）。
     - 若家里匹配库存为 `quantity` 模式：
       - 若需求与库存为同一标准单位且均有明确数量：
         - `pantryTotal >= needed` → **`in_stock`**（`pantrySummary: "家中余 X 单位"`，若临期额外标注 `"含临期优先使用"`）；
         - `0 < pantryTotal < needed` → **`need_buy`**，缺口数量设为 `round2(needed - pantryTotal)`，`pantrySummary: "需 A，家中有 B，补买 C"`；
       - 若单位不一致或需求为模糊量 → **`need_confirm`**（`pantrySummary: "家中有 B（单位不同，请核对）"`）。

2. **后端路由（`server/src/routes/shopping.ts`）**：
   - `POST /api/shopping/generate`：
     - 入参：`{ from: YYYY-MM-DD, to: YYYY-MM-DD, planIds?: string[], mode?: 'replace_unbought' | 'append' }`。
     - 默认保留手动添加且未买完的项或按 `mode` 刷新该日期区间的自动生成项，写入 `ShoppingItem` 并返回 `{ snapshot, summary: { needBuy, needConfirm, inStock } }`。
   - `POST /api/shopping`：手工补加一条要买的食材。
   - `PATCH /api/shopping/:id`：切换勾选（`checked`）、把 `need_confirm` 移入 `need_buy` 或标记 `in_stock`、修改数量。
   - `DELETE /api/shopping/:id` / `POST /api/shopping/clear-bought`：删除单项或清理已买项。
   - `POST /api/shopping/restock`（**买完一键入库**）：
     - 入参：`{ items: Array<{ shoppingItemId: string, name: string, category?: string, storage: string, trackingMode: 'quantity' | 'status', quantity?: number, unit?: string, expiresAt?: string | null, remindDaysBefore?: number }> }`。
     - 在**单个 Prisma 事务**中：
       - 跳过 `pantrySynced === true` 的项（严格防重入库）；
       - 若家中已存在同 `normalizedName + storage + unit` 且同保质期（或状态模式）的食材则合并累加/改回 `plenty`，否则新建 `PantryItem`（`purchasedAt = localDate()`）；
       - 将对应 `ShoppingItem` 标记为 `status: 'bought', checked: true, pantrySynced: true`。
   - **做完餐单轻量扣库存**：
     - 前端在 `POST /api/meal-plans/:id/complete` 返回 `recipeIngredients` 后，若命中了家中已有库存的生鲜/主料，弹出轻量 Toast/抽屉列出命中的食材，默认勾选可一键批量调用 `POST /api/pantry/:id/consume`（不做静默自动扣减，用户点「跳过」即不扣）。

3. **前端体验（`web/src/components/diet/ShoppingPanel.tsx`）**：
   - 顶部日期区间选择器（快捷选项：「今天」「明后两天」「本周」）+ **「按餐单生成购买清单」** 主按钮。
   - 清晰三分组展示：
     1. **需购买（默认展开）**：按食材分类分组，支持点击勾选；
     2. **需确认（高亮橙色提示卡）**：每行显示需求量 + 家中余量，提供两个快捷按钮「加入购买」「够用跳过」；
     3. **家里已有（默认折叠）**：可展开核对，避免买重。
   - 底部固定操作栏（当有已勾选项时出现）：
     - **「已买食材一键入库（N 项）」** → 打开轻量入库确认弹窗（可批量改存放区和一键点保质期预设）；
     - **「顺手记买菜账」**（M6 接通）。

#### M5 验收清单
- [ ] `server/src/shopping.test.ts` 覆盖：
  - `buildShoppingDiff` 全分支测试：无库存→`need_buy`、已过期库存不抵扣→`need_buy`、同单位充足→`in_stock`、同单位部分不足→`need_buy` 精确差额、不同单位→`need_confirm`、模糊量→`need_confirm`、常备调料 `plenty/low/out` 三态、`plannedServings` 倍率缩放；
  - `POST /api/shopping/restock` 事务测试：入库后 `PantryItem` 增加、`pantrySynced = true`，重复提交同一 `shoppingItemId` **不会重复加库存**。
- [ ] `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` 全通过。

---

### M6：饮食快捷记账入口 + 支出模块周 / 月 / 年度统一结算（场景 6）

#### 目标
贯彻「**饮食模块只记账单，结算分析统一归支出模块**」原则：
1. 在饮食模块补齐 2 个极低阻力的记账入口（买菜采购完成记账/拍小票、记餐时可选同时记一笔外卖/堂食账），直接写入 `Expense`；
2. 全面升级支出模块（`shared/spending.ts`、`server/src/routes/spending.ts`、`web/src/pages/Spending.tsx`），提供全局统一的 **周 / 月 / 年度** 三档结算分析，并支持 `subCategory` 细分透视（如看清自炊买菜 vs 外卖堂食花销）。

#### 前置依赖
- M0、M1、M5 已完成。

#### 涉及文件
- 扩展：`shared/spending.ts`（新增周/月/年结算纯函数）
- 修改：`server/src/routes/spending.ts`、`server/src/routes/diet.ts`、`server/src/money.ts`
- 修改：`web/src/pages/Spending.tsx`
- 修改：`web/src/components/diet/ShoppingPanel.tsx`、`web/src/components/PhotoMealModal.tsx`、`web/src/pages/Diet.tsx`
- 修改：`web/src/store.tsx`、`web/src/types.ts`
- 新增测试：`server/src/spendingSettlement.test.ts`

#### 具体实现规范

1. **饮食模块快捷记账入口（只写入 `Expense`，不建结算图）**：
   - `POST /api/expenses`（`server/src/routes/spending.ts`）支持可选 `subCategory`（字符串，上限 20 字，默认 `''`），`expenseToYuan`（`server/src/money.ts`）和 `GET /api/expenses` 返回 `subCategory`。
   - **入口 A — 备菜清单「顺手记买菜账」**：
     - 在 `ShoppingPanel` 底部提供「顺手记买菜账」按钮，弹窗默认：`tag = '食'`、`subCategory = '买菜食材'`、`date = today`、`note = 已勾食材摘要（如 "买菜：番茄、鸡蛋、鸡胸肉 等 5 项"）`，支持直接填金额/商户保存，或点击「拍小票/截账单」复用现有 `store.previewBills({ image })` + `store.importExpenses(...)`。
   - **入口 B — 记餐时可选「同时记一笔账」**：
     - 在 `PhotoMealModal` 与手动记餐弹窗底部提供折叠开关「同时记一笔餐饮账」（默认关闭，不增加只想记热量时的负担）；
     - 展开后可填金额、商户（默认用菜名或外食商户）、二级分类（`外卖 / 堂食 / 零食饮品 / 买菜食材`）；
     - `POST /api/meals` 支持可选 `expense?: { amount: number, merchant?: string, subCategory?: string, note?: string }`：若传入且金额 `> 0`，在**同一数据库事务**中同时创建 `Meal` 和 `Expense`（`tag: '食'`），保证原子性。
   - **饮食页头部/底部直达链接**：保留简洁入口「查看饮食支出与周/月/年结算 →」跳转 `/spending?tag=食`。

2. **支出模块周 / 月 / 年度结算引擎（`shared/spending.ts`）**：
   - 保留现有 `spendingSummary` 签名与行为不变（兼容老调用与测试）。
   - 新增工具函数与类型：
     - `type SettlementGranularity = 'week' | 'month' | 'year'`
     - `weekRange(anchorDate: string)`: 计算 `anchorDate` 所在自然周（**周一至周日**）的 `{ start, end, prevStart, prevEnd, label }`。
     - `spendingSettlement(rows, { granularity, anchorDate, tag? })`：
       - **周结算 (`week`)**：
         - 当前周期总支出、上一周总支出、环比变化率；
         - `dailyAvg`（按已过去天数或 7 天平均）；
         - `buckets`：周一到周日 7 天柱状图数据；
         - `byTag`（衣/食/住/行金额与占比）+ `bySubCategory`（非空二级分类明细，如 `买菜食材` vs `外卖`）。
       - **月结算 (`month`)**：
         - 当月总支出、上月环比、预算进度（由调用方结合 `budgets` 渲染）；
         - `buckets`：近 6 个月趋势（沿用并兼容当前月视图）+ 按周拆分摘要；
         - `byTag` + `bySubCategory`。
       - **年结算 (`year`)**：
         - 当年总支出、上一年同比、月均支出、最高消费月份；
         - `buckets`：1 月–12 月 12 根柱状图数据；
         - `byTag` + `bySubCategory` + Top 5 商户汇总。
       - 当传入 `tag`（如 `?tag=食`）时，同步输出聚焦该模块的周期趋势与 `bySubCategory` 占比，方便从饮食页跳转后一眼看清「本周/本月/今年买菜花了多少、外卖花了多少」。

3. **支出模块后端接口（`server/src/routes/spending.ts`）**：
   - 新增 `GET /api/spending/settlement?granularity=week|month|year&date=YYYY-MM-DD&tag=...`：
     - 参数严格校验：`granularity` 仅限 `'week' | 'month' | 'year'`，`date` 必须 `isLocalDate`（缺省取 `localDate()`）。
     - 按周期最小必要日期范围查库（周查 14 天，月查 6 个月，年查 2 年用于同比），调用 `spendingSettlement` 返回完整结算 JSON（全部使用 `BigInt` 分聚合后再转元，杜绝浮点误差）。
   - 扩展 `GET /api/expenses`：支持可选 `from=YYYY-MM-DD&to=YYYY-MM-DD` 与 `subCategory` 过滤，供周/年视图下方的账单明细分页联动。

4. **支出模块前端升级（`web/src/pages/Spending.tsx`）**：
   - 页面顶部增加清晰的分段切换器：**`周结算` | `月结算` | `年结算`**（同步到 URL 参数 `?granularity=week|month|year&date=...&tag=...`）。
   - 根据当前粒度切换周期选择器：
     - 周视图：`< 上一周 | 2026-11-30 ~ 2026-12-06 | 下一周 >`
     - 月视图：保留 `<input type="month" />` 与预算对比卡片
     - 年视图：`< 2025年 | 2026年 | 2027年 >`
   - 核心展示区统一复用设计系统卡片：
     - KPI 4 卡：本期总支出、较上期环比/同比、日均/月均支出、最高分类或预算结余；
     - 趋势柱状图（7 天 / 近 6 月 / 12 个月自适应）；
     - 分类占比环图（衣食住行）+ 当选中 `食`（或存在二级分类流水）时展示 **子分类拆分条形图**（买菜食材 / 外卖 / 堂食 / 零食饮品）；
     - 「记一笔」弹窗在选 `食` 时露出可选二级分类下拉框。

#### M6 验收清单
- [ ] `server/src/spendingSettlement.test.ts` 覆盖：
  - 周边界（跨月、跨年、周一与周日边界日期）计算精准；
  - 周/月/年三档金额聚合与同比/环比计算精确无浮点漂移；
  - `POST /api/meals` 携带 `expense` 时原子同时写入 `Meal` 与 `Expense`（带 `subCategory`）；
  - `GET /api/spending/settlement` 对非法 `granularity` / `date` 返回 400。
- [ ] 确认饮食页不包含任何冗余结算图表，仅提供记账入口和跳转 `/spending?tag=食`。
- [ ] `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` 全通过。

---

### M7：端到端联调、响应式打磨与全量回归验收

#### 目标
验证六大日常场景完整串通、移动端（手机拍照/买菜逛超市单手操作）和桌面端布局整洁无溢出，清理临时调试代码，确保整个仓库达到可长期日常使用状态。

#### 验收走查脚本（执行 AI 必须逐条核验）

1. **端到端业务闭环走查（6 场景全覆盖）**：
   - **场景 1**：在饮食页上传餐食图 → 识别出多道菜与估算热量 → 修改其中一道分量 → 保存成功，餐次卡片显示图片与「估算」标记；断网/无模型情况下也能保存图片餐次（`unknown`）。
   - **场景 2**：在菜谱库筛选菜谱 → 点「排进餐单」排入今日晚餐（做 2 份）→ 核对今日已吃热量**未变化** → 点「记为已吃」并把实吃份数改为 `1` 份 → 今日已吃热量按 1 份精确增加，重复点击不重复入账。
   - **场景 3**：点「导入菜谱」分别测试下厨房链接、B站链接、小红书分享文案+截图 → 均先呈现可编辑草稿且保留 `sourceUrl` → 保存后出现在菜单数据库。
   - **场景 4**：在「家中食材」录入生鲜（设 2 天后到期）和常备调料（状态 `偏少`）→ 饮食页与总览页均展示临期提醒 → 点击「找能做的菜」正确筛选相关菜谱。
   - **场景 5**：在「备菜清单」选择今日–后天餐单生成清单 → 正确分出「需购买 / 需确认 / 家里已有」且已过期食材未被抵扣 → 勾选已买 → 点「一键入库家中食材」→ 家中食材库更新且再次点不会重复入库。
   - **场景 6**：在备菜清单点「顺手记买菜账」并记入一笔 `买菜食材` → 跳转 `/spending?tag=食` → 切换 **周 / 月 / 年** 结算视图，数据、环比/同比、二级分类拆分及下方账单明细全部一致。

2. **工程质量红线检查**：
   - 执行全量测试与静态检查：
     ```bash
     npm --prefix server test
     npm --prefix web run lint
     npm --prefix web run build
     ```
   - 核对无 `console.log` 调试残留、无未注册进 `privateModels` 的新表、无遗漏的 `noWrite` 预览路由。
   - 使用桌面（`1280×800`）与移动（`390×844`）两个视口检查 `/diet` 四个 Tab 和 `/spending` 三档结算页无横向滚动溢出、按钮触控区清晰。

---

## 3. 给执行 AI 的启动提示词模板

每次启动新的 AI 会话执行某个里程碑时，可以直接发送下面这段指令：

```text
请阅读 @docs/diet-module-execution-plan.md ，严格遵守第 1 节的项目架构硬约束，
按进度表执行下一个未完成的里程碑（例如 M0）。
完成后运行该里程碑要求的全部测试、lint 和 build 命令，确认全部通过后更新文档进度表并汇报改动与验收结果。
```
