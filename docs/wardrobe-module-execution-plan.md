# 衣橱模块升级与基础设施改造 — AI 逐步执行文档

> **用途**：本文件是面向研发与 AI 编码代理的**分阶段可执行规格书**，对应需求基线 [wardrobe-requirements.md](./wardrobe-requirements.md)。应严格按 **M0 → M10** 顺序推进；每完成一个里程碑，必须先通过该里程碑的测试与构建验收、提 GitHub PR 并审阅合入后，更新进度表与对应 Linear Issue，再进入下一阶段。

---

## 0. 分期总览与执行进度追踪

- Linear 项目：`life` / [ai-life](https://linear.app/superstar/project/ai-life-86ce3915c45f)（`P-ZXX-17`）
- Linear 需求文档：[衣橱需求与改造计划（PRD）](https://linear.app/superstar/document/衣橱需求与改造计划prd-87e47dd3e351)
- Linear 总览 Epic：[ZXX-1](https://linear.app/superstar/issue/ZXX-1/epic-衣橱模块升级与基础设施改造m0-m10)

| 分期 | 里程碑 | Linear Issue | 主题 | 状态 | 核心验收命令 |
| --- | --- | --- | --- | --- | --- |
| **P0-1** | **M0** | [ZXX-2](https://linear.app/superstar/issue/ZXX-2/m0-nas-本地媒体目录存储透明底保留与-8-分类schema-基座) | NAS 本地媒体目录存储、透明底保留与 8 分类/全模型 Schema 基座 | `[ ]` | `npm --prefix server exec prisma generate && npm --prefix server test` |
| **P0-1** | **M1** | [ZXX-3](https://linear.app/superstar/issue/ZXX-3/m1-设置页升级模型配置重构含图片生成-和风天气按需接入) | 设置页升级：模型配置重构（新增图片生成模型）+ 和风天气 QWeather 按需接入 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P0-1** | **M2** | [ZXX-4](https://linear.app/superstar/issue/ZXX-4/m2-计划实穿口径分离单品归档软删除与跨模块全量统一) | 计划/实穿口径分离、单品归档（软删除）与跨模块全量统一 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P0-1** | **M3** | [ZXX-5](https://linear.app/superstar/issue/ZXX-5/m3-多套差异化自动排版点选换件自然语言微调与-ai-穿搭顾问) | 多套差异化自动排版、点选换件、自然语言微调与 AI 穿搭顾问 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P0-1** | **M4** | [ZXX-6](https://linear.app/superstar/issue/ZXX-6/m4-内部统一日历基础串联衣橱计划实穿-餐食记录-场合备注) | 内部统一日历基础（串联衣橱计划/实穿 + 餐食记录 + 场合备注） | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P0-2** | **M5** | [ZXX-7](https://linear.app/superstar/issue/ZXX-7/m5-透明底图片标准化管道与自由画布工作台拖拽缩放旋转层级) | 透明底图片标准化管道与自由画布工作台（拖拽/缩放/旋转/层级） | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P0-2** | **M6** | [ZXX-8](https://linear.app/superstar/issue/ZXX-8/m6-实穿照两阶段单品匹配与随穿随录顺手建档入库) | 实穿照两阶段单品匹配与「随穿随录」顺手建档入库 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P1** | **M7** | [ZXX-9](https://linear.app/superstar/issue/ZXX-9/m7-个人穿搭档案ai-审美学习与纠偏面板首页明日静默准备) | 个人穿搭档案、AI 审美学习与纠偏面板、首页明日静默准备 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P1** | **M8** | [ZXX-10](https://linear.app/superstar/issue/ZXX-10/m8-参考图复刻多渠道录入含单图多件与出差旅行多日少带多搭) | 参考图复刻、多渠道录入（含单图多件）与出差旅行多日少带多搭 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P2** | **M9** | [ZXX-11](https://linear.app/superstar/issue/ZXX-11/m9-想买清单模拟搭配对比一键转入衣橱买前分析与闲置整理) | 想买清单（模拟搭配/对比/一键转入衣橱）、买前分析与闲置整理 | `[ ]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **P2** | **M10** | [ZXX-12](https://linear.app/superstar/issue/ZXX-12/m10-3d-家庭衣柜双向联动对接已有-homelayout-空间与衣柜家具) | 3D 家庭衣柜双向联动（对接已有 `HomeLayout` 空间与衣柜家具） | `[ ]` | 全量 `server test` + `web lint` + `web build` + 浏览器走查 |

---

## 1. 执行前必读：项目架构硬约束（严禁违反）

1. **多成员隔离（必查）**：
   - `server/src/requestContext.ts` 中的 `privateModels` 决定哪些 Prisma 模型自动按 `memberId` 隔离。
   - 每新增用户私有表（如 `outfitPlan`、`wearLog`、`wardrobeProfile`、`styleSignal`、`wishlistItem`、`calendarEntry`），**必须**将 camelCase 模型名注册到 `privateModels`，并定义 `memberId String @default("local")` 及索引。
2. **只读 / AI 预览 POST 白名单（必查）**：
   - `server/src/mutations.ts` 会将非白名单写请求纳入幂等 SQLite 写事务。
   - 所有不写库或含外部模型/网络请求的 `POST` 接口（如单品识图、抠图/生图预览、AI 点评、自然语言微调、参考图复刻、实穿照匹配、商品链接解析、买前分析、图片模型测试、天气按需刷新等）**必须**加入 `noWrite` 集合（或匹配白名单），避免阻塞 SQLite 写事务。
3. **SQLite 无损 Schema 升级**：
   - 项目使用 SQLite + `prisma db push`（见 `server/src/prepareDatabase.ts`），不使用 `prisma migrate`。
   - 对老表（`Profile`、`SessionState`、`WardrobeItem`、`Outfit`、`Notice` 等）新增字段**必须可选或带 `@default(...)`**；修改后运行 `npm --prefix server exec prisma generate`。
4. **金额精度与本地日期**：
   - 金额一律存整数分 `BigInt`（复用 `server/src/money.ts`）；日期一律用本地 `YYYY-MM-DD`（复用 `server/src/localDate.ts` / `web/src/localDate.ts`）。
5. **NAS 本地媒体存储安全**：
   - 媒体根目录通过环境变量 `AI_LIFE_MEDIA_DIR` 配置（默认 `<dataDir>/media`），文件名由服务端生成 UUID + 白名单扩展名（`.png` / `.webp` / `.jpg`），严禁信任客户端路径，读/删操作前校验目标路径位于根目录内防止目录穿越。
   - 图片读取接口必须做成员归属校验，返回精确 `Content-Type`、`Cache-Control: private, no-store` 与 `X-Content-Type-Options: nosniff`。
   - 兼容历史存储在 `WardrobePhoto` 表的 `photo:<uuid>` 记录读取。
6. **密钥安全**：
   - 和风天气 API Key、图片生成模型 API Key 仅存服务端（数据库或环境变量），接口绝不回传明文给前端，严禁写入 Git 仓库代码、文档或测试日志。
7. **向后兼容红线**：
   - 老成员数据无损升级；改造 `adopt_outfit` 与穿次口径时，同步更新受影响的测试契约并保证 `npm --prefix server test`、`npm --prefix web run lint`、`npm --prefix web run build` 全绿。

---

## 2. 分阶段执行明细（M0 → M10）

### M0：NAS 本地媒体目录存储、透明底保留与 8 分类/全模型 Schema 基座

#### 目标
搭好 NAS Docker 本地图片存储层、去白底透明图处理能力、8 分类枚举与老数据兼容逻辑，以及衣橱升级所需的数据模型基座。

#### 涉及文件
- 新增：`shared/wardrobe.ts`、`server/src/mediaStorage.ts`、`server/src/mediaStorage.test.ts`
- 修改：`server/prisma/schema.prisma`、`server/src/requestContext.ts`、`server/src/photos.ts`、`server/src/databaseEnvironment.ts`
- 修改：`server/src/seedData.ts`、`server/src/seed.ts`、`server/src/snapshot.ts`
- 修改：`web/src/wardrobePhotos.ts`、`web/src/types.ts`
- 修改：`compose.yaml`、`docs/docker.md`

#### 实现要点
1. **NAS 本地媒体目录存储（`server/src/mediaStorage.ts`）**：
   - 支持 `AI_LIFE_MEDIA_DIR`（默认 `<server data dir>/media`），按 `media/<memberId>/<bucket>/<uuid>.<ext>` 分目录存储（`bucket` 如 `wardrobe-orig`、`wardrobe-std`、`outfit-photo`、`reference`）。
   - 返回统一引用格式 `media:<bucket>/<uuid>.<ext>`；`photos.ts` 兼容读取旧 `photo:<uuid>`（SQLite）与新 `media:...`（本地文件），引用计数归零时同步清理磁盘文件。
   - 更新 `compose.yaml` 增加 `AI_LIFE_MEDIA_DIR` 环境变量与默认卷/NAS 宿主机绑定示例，更新 `docs/docker.md` 说明备份媒体目录。
2. **去除白底铺底，保留透明底（`web/src/wardrobePhotos.ts` & `server/src/photos.ts`）**：
   - 修改 `coverFromFile`：不再默认填充 `#fff` 并强制转 `image/jpeg`；对 PNG/WebP 保留透明通道并导出为 `image/webp` 或 `image/png`，普通不透明照片导出压缩 WebP/JPEG；按需保留原图与透明标准图两份引用（`originalCover` / `cover`）。
3. **8 分类体系与老数据兼容（`shared/wardrobe.ts`）**：
   - 枚举：`['上衣', '裤装', '半身裙', '连衣裙', '外套', '鞋', '包袋', '配饰']`。
   - 提供纯函数 `migrateLegacyCategory(category, name)`：兼容老 `裙装`（连衣裙关键词 → `连衣裙`，其余 → `半身裙`）与老 `鞋包`（包关键词 → `包袋`，鞋关键词 → `鞋`，其余保留兜底提示）。
4. **Prisma Schema 无损扩展**：
   - 扩展 `WardrobeItem`：追加 `originalCover`（原图引用）、`status`（默认 `"wearing"`，枚举 `wearing | seasonal | idle | archived`）、`archivedAt`（可选字符串）、`brand`、`purchaseDate`、`purchaseChannel`、`sourceUrl`、`sizeInfo`、`style`、`fit`、`material`、`thickness`、`tempMin`、`tempMax`、`careInfo`、`comfort`、`liking`、`fitFeeling`、`storageLocation`、`homeRoomId`、`homeFurnitureId`、`legacyWears`（历史参考穿次）。
   - 新增模型并注册 `privateModels`：`OutfitPlan`（某日穿搭计划，支持 `date`、`title`、`itemIds`、`layoutJson`、`source`、`occasion`、`weatherSummary`、`tripId`）、`WearLog`（某日确认实穿记录，含 `date`、`photo`、`itemIds`、`confirmed`、`weatherSnapshot`、`occasion`、`note`）、`WardrobeProfile`（基础资料与偏好设置）、`StyleSignal`（带场景偏好信号）、`WishlistItem`（想买清单）、`CalendarEntry`（内部日历日常日程/场合备注）。
   - 扩展 `Profile`：新增图片生成模型配置字段（`imageModelBase`、`imageModelName`、`imageModelKey`、`imageModelUseSameEndpoint`）与和风天气配置字段（`weatherProvider` 默认 `"open-meteo"`、`weatherApiHost`、`weatherApiKey`）。

#### 验收标准
- `prisma generate` 与 `server test` 全绿；`mediaStorage.test.ts` 覆盖写入/读取/跨成员隔离/路径穿越拦截/历史 `photo:` 兼容；透明 PNG 经前端处理后保留 Alpha 通道。

---

### M1：设置页升级（模型配置重构含图片生成 + 和风天气 QWeather 按需接入）

#### 目标
重构设置页「模型连接」交互并支持图片生成模型配置；接入和风天气（QWeather）专属 Host + API Key 配置与按需当日/近期天气查询，未配置自动回退默认 Open-Meteo。

#### 涉及文件
- 修改：`server/src/adapters/model.ts`、`server/src/adapters/weather.ts`、`server/src/routes/settings.ts`、`server/src/mutations.ts`、`server/src/snapshot.ts`
- 新增：`server/src/adapters/imageModel.ts`、`server/src/weather.test.ts`
- 修改：`web/src/components/ModelCheck.tsx`、`web/src/components/model-connection.css`、`web/src/components/WeatherSettings.tsx`、`web/src/pages/Settings.tsx`、`web/src/store.tsx`

#### 实现要点
1. **模型配置模块升级与交互优化**：
   - 后端：`PUT /api/model` 支持同时保存对话/识图模型与图片生成/编辑模型（可勾选「复用对话模型地址与密钥」或独立配置）；`POST /api/model/check` 扩展 `capability: 'image_gen'` 探测（验证 `/images/generations` 或兼容图像编辑端点）。密钥绝不回传明文，仅返回 `configured` 布尔态。
   - 前端：将 `ModelCheck.tsx` 重构为清晰的分块卡片交互（区块一：对话与视觉识别模型；区块二：图片生成/标准化模型），展示连接状态徽标、可搜索模型下拉、分能力一键测试（文本 / 识图 / 生图）与耗时/排障指引、未保存更改提示。
2. **和风天气 QWeather 接入与按需预报（`server/src/adapters/weather.ts`）**：
   - 服务端优先读取 `Profile` 中的 `weatherApiHost` + `weatherApiKey`（也支持环境变量兜底），使用和风天气规范请求头 `X-QW-Api-Key`：
     - 城市地理编码查询（`/geo/v2/city/lookup`），解除 12 城市硬编码；
     - 实时天气（`/v7/weather/now`）与近期逐日预报（`/v7/weather/7d`，获取最高/最低温、降水、风力、湿度、天气状况、体感温度）。
   - 未配置和风天气时，自动回退 Open-Meteo（补充 Open-Meteo Geocoding + `daily` 近期预报）。
   - 仅在查询/刷新/生成搭配/规划旅行时**按需调用**，附内存/库内短时缓存（如 30 分钟），**不做后台轮询或动态推送**。
   - 设置页 `WeatherSettings.tsx` 支持填写和风天气专属 API Host、API Key（密码框脱敏、留空保持已存密钥、支持清空回退默认 API）、默认城市输入/选择与一键测试查询。

#### 验收标准
- 设置页可分别配置并测试对话/识图与图片生成模型；配置和风天气 Host/Key 后按需查任意城市当日与近期预报成功，清空配置无缝回退 Open-Meteo；不回传任何明文 API Key。

---

### M2：计划/实穿口径分离、单品归档（软删除）与跨模块全量统一

#### 目标
落地「计划 vs 实穿」统计口径与单品归档（软删除）机制，全量修复所有误增穿次的跨模块入口。

#### 涉及文件
- 修改：`server/src/routes/wardrobe.ts`、`server/src/agent/adopt.ts`、`server/src/agent/context.ts`、`server/src/routes/travel.ts`、`server/src/voice/gateway.ts`
- 修改：`web/src/store.tsx`、`web/src/components/Shell.tsx`、`web/src/pages/Overview.tsx`、`web/src/pages/Wardrobe.tsx`、`web/src/components/WardrobeEntry.tsx`
- 修改/新增测试：`server/src/wardrobe.test.ts`、`server/src/phase1.test.ts`、`server/src/travel.test.ts`、`server/src/voice.test.ts`

#### 实现要点
1. **单品归档（软删除）**：
   - `DELETE /api/items/:id`：检查该单品是否被 `WearLog`、`Outfit` 或 `OutfitPlan` 引用；若已被引用，标记 `status = 'archived'`、`archivedAt = localDate()`（支持 `?force=true` 仅在无引用时物理删除），并提供「查看已归档单品 / 恢复在穿」操作。
   - 推荐池与默认单品库自动过滤 `status === 'archived'`；历史日历与实穿记录仍正常读取归档单品的名称与图片。
2. **计划与实穿 API 及重算口径**：
   - 新增/规范接口：`OutfitPlan`（`GET/POST/PATCH/DELETE /api/wardrobe/plans`）、`WearLog`（`GET/POST/PATCH/DELETE /api/wardrobe/wear-logs`）、搭配模板（现有 `Outfit` 无日期或显式 `kind = 'template'`）。
   - 穿次统计函数 `recomputeWears(tx, memberId, affectedItemIds)`：仅统计 `WearLog` 中 `confirmed === true` 的关联单品，按 `(memberId, date, itemId)` 去重；新增、修改、删除实穿记录时重算相关单品真实穿次；保留老 `legacyWears` 供历史参考展示。
3. **跨模块采纳全量改口径**：
   - `POST /api/wardrobe/suggestion/adopt`、`POST /api/outfits/:id/apply`、`agent/adopt.ts`（`adopt_outfit`）、`voice/gateway.ts`（语音采纳穿搭）、`routes/travel.ts`（`adopt-prep`）：**全部不再递增 `wears`**，改为写入目标日期的 `OutfitPlan`。
   - `agent/context.ts` 与 `Shell.tsx` 同步适配多方案/今日计划上下文。

#### 验收标准
- 采纳推荐、套用历史、AI 安排、语音采纳、出行准备包均只生成计划、`wears` 不变；保存/编辑/删除实穿记录后穿次准确且同日去重；归档单品后历史日历完整保留不出现「单品已移除」。

---

### M3：多套差异化自动排版、点选换件、自然语言微调与 AI 穿搭顾问

#### 目标
重做衣橱默认主视图，跑通「一次看多套 → 点击替换单品 / 自然语言微调 → AI 点评与替换对比 → 保存计划」核心闭环。

#### 涉及文件
- 修改：`server/src/wardrobePlan.ts`、`server/src/adapters/outfit.ts`、`server/src/routes/wardrobe.ts`、`server/src/mutations.ts`
- 新增：`web/src/components/OutfitWorkbench.tsx`、`web/src/components/OutfitCollage.tsx`
- 修改：`web/src/pages/Wardrobe.tsx`、`web/src/pages/wardrobe.css`、`web/src/store.tsx`

#### 实现要点
1. **多套差异化推荐引擎（`wardrobePlan.ts` & `adapters/outfit.ts`）**：
   - 去掉「低穿次优先」偏置；结合按需查到的当日/明日天气、场合与 8 分类规则（连衣裙互斥、秋冬叠穿、鞋与包袋分离、过滤归档及 `excludeItemIds`「本次不用这件」），一次返回默认 3 套风格有区分的候选方案。
   - 支持：`anchorItemId`（围绕指定单品搭配）、`prompt`（单行自然语言微调，仅作用于本轮）、`excludeItemIds`（本轮临时排除，可撤销）。库存不足时少给方案并显式标注缺件，不重复凑数；无模型时降级规则引擎，仍可全手动搭配。
2. **自动排版选搭工作台（`OutfitWorkbench.tsx` & `OutfitCollage.tsx`）**：
   - 衣橱页调整为四入口导航：**穿搭（默认） / 单品 / 日历 / 想买**。
   - 自动排版展示单品透明底拼图；点击任意单品弹出同分类衣橱候选条，点选立即替换并保留其他单品，支持撤销/重做、一键保存为搭配模板或今日/明日穿搭计划。
3. **AI 穿搭顾问（`POST /api/wardrobe/advise`，加入 `noWrite`）**：
   - 对当前搭配从配色/版型、天气适配、场合适配给出评价，并返回衣橱内可替换单品建议；前端支持**一键预览替换前后效果对比**，用户确认后再应用。

#### 验收标准
- 一次展示多套有区别的搭配拼图；点鞋换运动鞋即时更新且可撤销；输入自然语言微调仅影响本轮；「围绕它搭配」每套必含指定单品；「本次不用这件」本轮排除且可恢复；AI 顾问替换对比可用。

---

### M4：内部统一日历基础（串联衣橱计划/实穿 + 餐食记录 + 场合备注）

#### 目标
在 AI Life 内部构建统一日历底座，串联衣橱（计划与实穿）、饮食（餐单与实吃记录）与每日场合/出行备注。

#### 涉及文件
- 新增：`server/src/routes/calendar.ts`、`web/src/components/UnifiedCalendar.tsx`、`web/src/pages/Calendar.tsx`（或衣橱/饮食共用视图组件）
- 修改：`server/src/app.ts`、`server/src/snapshot.ts`、`web/src/components/WardrobeCalendar.tsx`、`web/src/pages/Diet.tsx`、`web/src/components/Shell.tsx`

#### 实现要点
1. **日期聚合 API（`GET /api/calendar?month=YYYY-MM`、`PUT /api/calendar/entries/:date`）**：
   - 按月聚合返回每日的：衣橱计划（`OutfitPlan`）、衣橱实穿（`WearLog`）、饮食餐单（`MealPlan`）、饮食实吃（`Meal`）、当日出行（`Trip`）与用户填写的日程/场合备注（`CalendarEntry`）。
2. **统一日历组件（`UnifiedCalendar.tsx`）**：
   - 月视图单元格同时呈现衣橱与餐食状态标记（支持按「全部 / 衣橱 / 饮食」筛选）。
   - 日详情面板展示：当日场合备注（可一键选通勤/休闲/正式/运动/约会）、穿搭计划 vs 穿搭实穿（支持补记/上传照片/手选单品/修改日期/一键复用生成新计划）、当日餐单与餐食记录（快捷跳转或记餐）。
   - 补记历史日期缺少可靠历史天气时天气留空，不写入今日天气；衣橱「单品」详情同步支持收纳位置文字编辑（底层透传预留的 `homeRoomId / homeFurnitureId`）。

#### 验收标准
- 同一天在内部日历中可同时查看衣橱计划/实穿与餐食记录；衣橱穿搭推荐可读取当日内部日历场合；补记/纠错/删除实穿记录后穿次统计一致。

---

### M5：透明底图片标准化管道与自由画布工作台（P0-2）

#### 目标
接通透明底自动抠图/标准化图片管道，并在搭配工作台开放透明底自由画布编辑能力。

#### 涉及文件
- 新增：`server/src/adapters/imageStandardize.ts`、`web/src/components/FreeformCanvas.tsx`
- 修改：`server/src/routes/wardrobe.ts`、`server/src/mutations.ts`、`web/src/components/OutfitWorkbench.tsx`、`web/src/components/WardrobeEntry.tsx`

#### 实现要点
1. **透明底标准化图片管道（`POST /api/wardrobe/standardize`，加入 `noWrite`）**：
   - 优先调用 M1 已配置的图片生成/编辑模型生成透明底居中单品图（Prompt 强约束保持真实颜色、花纹、版型，透明背景）；未配置图片模型或调用失败时，降级到本地透明去背或保留原图，并提示用户可手动重试。
   - 单品详情支持切换查看「标准化图 / 原图」及重新生成。
2. **自由画布模式（`FreeformCanvas.tsx`）**：
   - 在 `OutfitWorkbench` 中支持在「自动排版」与「自由画布」间切换：自由画布支持透明底单品拖拽定位、缩放、旋转、上下层级调整（置顶/置底/上移/下移）、锁定单品、撤销/重做，并以相对坐标（0–1 比例）持久化至 `layoutJson`。
   - 手机端默认自动排版 + 点击替换，自由拖拽缩放作为显式切换的微调模式。

#### 验收标准
- 上传单品后同时保留原图与透明标准图（模型不可用时优雅降级）；自由画布可拖动/缩放/旋转/调层级并保存后还原布局，替换单品保留既有坐标。

---

### M6：实穿照两阶段单品匹配与「随穿随录」顺手建档（P0-2）

#### 目标
让拍照记实穿真正低维护：视觉识别先抽特征再由服务端筛候选，未入库单品可在核对页顺手建档入库。

#### 涉及文件
- 新增：`server/src/adapters/wearMatch.ts`
- 修改：`server/src/routes/wardrobe.ts`、`server/src/mutations.ts`、`web/src/components/WardrobeCalendar.tsx`、`web/src/components/UnifiedCalendar.tsx`

#### 实现要点
1. **两阶段匹配接口（`POST /api/wardrobe/wear-logs/match`，加入 `noWrite`）**：
   - 第一阶段：视觉模型分析实穿照，输出画面中可见衣物的结构化特征列表（分类、颜色、风格、版型、显著细节描述）。
   - 第二阶段：服务端基于分类 + 颜色 + 名称/材质/版型相似度，在当前成员未归档单品中为每个部位匹配 Top-K（如 Top 3）候选，并标注匹配度与未命中部位。
2. **核对与「顺手建档入库」闭环**：
   - 核对页逐部位展示 AI 推荐的 Top-K 相似款供点选确认，支持留空或手动加选；对未入库部位提供「顺手建档入库」按钮，打开预填特征的单品确认抽屉，确认入库后自动回填到当前实穿记录。
   - 与直接「拍照建新单品」明确隔离，未点击顺手建档不会自动往衣橱写新单品。

#### 验收标准
- 即使衣橱有数十件衣服，单次匹配也不发送全量单品图；相似款可点选纠正，未入库衣物可顺手建档并关联到当天实穿记录，穿次只计最终确认项。

---

### M7：个人穿搭档案、AI 审美学习与纠偏面板、首页明日静默准备（P1）

#### 目标
让推荐随日常使用越来越懂用户，并在首页静默展示今日/明日建议。

#### 涉及文件
- 新增：`server/src/styleLearning.ts`、`web/src/components/WardrobeProfileSettings.tsx`
- 修改：`server/src/routes/wardrobe.ts`、`server/src/routes/settings.ts`、`server/src/wardrobePlan.ts`、`server/src/adapters/outfit.ts`、`web/src/pages/Overview.tsx`、`web/src/pages/Settings.tsx`

#### 实现要点
1. **个人档案与审美纠偏面板**：
   - 设置页新增基础资料与生活场景表单（性别、年龄、身高、体重、职业、工作环境、生活习惯、常见场合）。
   - 记录带场景信号（`StyleSignal`：采纳计划、收藏、单品替换、实穿确认），区分通勤/休闲等场景汇总偏好权重；设置页展示 AI 归纳出的偏好摘要，支持单条删除或一键重置。
2. **首页明日穿搭静默准备与开关**：
   - `Overview.tsx` 穿搭卡片支持切换/展示今日与明日建议（结合内部日历场合与按需近期天气），并提供「拍照记穿搭」快捷入口。
   - 设置页提供独立开关控制首页明日穿搭建议等模块显隐，默认不发外部推送；按成员 + 目标日期缓存，绝不覆盖用户手动编辑过的计划。

#### 验收标准
- 多次在通勤/休闲场景下选择或替换后，后续推荐排序体现偏好；偏好面板可查看与删除单条信号；关闭开关后首页不再显示对应模块。

---

### M8：参考图复刻、多渠道录入（含单图多件）与出差旅行多日少带多搭（P1）

#### 目标
补齐灵感复刻、移动端低成本多平台录入（含单图拆多件）与旅行多日少带多搭联动。

#### 涉及文件
- 新增：`server/src/adapters/outfitReplica.ts`、`server/src/adapters/productImport.ts`
- 修改：`server/src/adapters/vision.ts`、`server/src/routes/wardrobe.ts`、`server/src/routes/travel.ts`、`server/src/tripPlan.ts`、`server/src/mutations.ts`
- 修改：`web/src/wardrobePhotos.ts`、`web/src/components/WardrobeEntry.tsx`、`web/src/pages/Wardrobe.tsx`、`web/src/pages/Travel.tsx`

#### 实现要点
1. **参考图复刻（`POST /api/wardrobe/replica`，加入 `noWrite`）**：
   - 识别参考图单品、版型与搭配结构 → 从已有衣橱匹配最接近单品生成复刻方案 → 结合个人基础资料输出适配性分析与差异说明（缺件标明，不将参考图商品算作拥有）→ 一键进入搭配工作台微调。
2. **多渠道商品导入与单图多件拆分**：
   - 复用 `recipeImport.ts` 的 URL 解析、SSRF 拦截与三级降级架构，支持淘宝/天猫/京东/抖音/小红书的分享文案、商品链接与商品截图识图（移动端主路径），全部生成草稿核对后入库。
   - 扩展 `vision.ts` 与 `wardrobePhotos.ts` 支持「一张照片拆分多件衣物」，前端逐件核对后批量入库，并补全完整单品档案编辑表单。
3. **旅行多日少带多搭**：
   - 升级 `tripPlan.ts` 与 `travel.ts`：调用 M1 按需近期天气查询目的地多日预报，为行程每一天生成搭配方案，优先复用外套/裤装/鞋减少行李件数，展示「每日搭配 + 跨天复用清单」；行程改期/延长/换城后局部更新受影响日期的 `OutfitPlan`，保留既有实穿记录，超预报范围标「待临近更新」。

#### 验收标准
- 上传参考图可还原已有衣橱组合并说明缺件；粘贴链接/文案或传商品截图可生成草稿；单图多件可拆出多条草稿逐件核对；旅行改期后局部更新每日方案且不加穿次。

---

### M9：想买清单（模拟搭配/对比/一键转入衣橱）、买前分析与闲置整理（P2）

#### 目标
闭环理性消费辅助与按需闲置整理，避免重复购买与过度打扰。

#### 涉及文件
- 新增：`server/src/routes/wishlist.ts`、`server/src/wardrobeAudit.ts`、`web/src/components/WishlistTab.tsx`、`web/src/components/IdleAuditModal.tsx`
- 修改：`server/src/app.ts`、`server/src/wardrobePlan.ts`、`server/src/mutations.ts`、`web/src/pages/Wardrobe.tsx`

#### 实现要点
1. **想买清单**：
   - 支持通过商品链接/截图/拍照收藏候选单品（带透明标准图与明确「想买」角标），支持将想买单品带入 `OutfitWorkbench` 与真实衣橱模拟拼搭、多件候选 AI 对比、以及**「已购入，一键转入我的衣橱」**（保留图与属性，仅补收纳位置等）。
   - 严禁想买清单进入日常与旅行真实推荐候选池。
2. **按需买前分析与闲置整理**：
   - 买前分析（仅用户主动触发）：基于增强后的 `similarItems` 与衣橱结构，分析相似已有款、潜在闲置原因与真实缺口，数据不足时显式说明证据局限。
   - 闲置整理（仅用户主动触发）：按适穿季节结合 `WearLog` 实穿记录、合身感与喜欢程度生成待整理清单；记录稀疏时明确标「缺少记录」，不断定闲置或自动淘汰。

#### 验收标准
- 想买单品可拼搭、对比并一键转入衣橱，绝不出现在日常推荐；实穿记录稀疏时不误判闲置。

---

### M10：3D 家庭衣柜双向联动（P2）

#### 目标
复用家居模块已实现的 2D/3D 户型数据，实现单品收纳位置与 3D 家庭衣柜的双向定位。

#### 涉及文件
- 修改：`server/src/routes/wardrobe.ts`、`web/src/components/WardrobeEntry.tsx`、`web/src/pages/Home.tsx`、`web/src/components/home3d/Scene3DView.tsx`、`web/src/components/home3d/Floorplan2DView.tsx`

#### 实现要点
1. 单品编辑页的收纳位置支持从当前生效 `HomeLayout` 中选择房间（`LayoutRoom`）与衣柜家具（`kind: 'wardrobe'`），未绑定时继续保留自由文字位置。
2. 双向跳转：单品详情点击收纳位置携带 `?focusRoom=<id>&focusFurniture=<id>` 跳转家居 3D/2D 视图并高亮对应衣柜；在 3D/2D 视图点击衣柜家具时弹出柜内收纳单品列表（按当前成员过滤）。

#### 验收标准
- 单品绑定衣柜后点击可直达 3D 家庭高亮对应柜体；未绑定单品文字位置正常展示；点击 3D 衣柜可查看当前成员存放在该衣柜的衣物。
