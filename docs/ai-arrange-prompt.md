# AI 安排：提示词与记录

「AI 安排」把用户一句话（如「今天上海降温下雨，我要去参加一个技术交流会」）变成可执行的安排：
输出标题 + 3–5 条具体建议 + 跳转页 + 可一键采纳的动作，并把这次结果记录在本机。

- 提示词：`server/src/agent/prompt.ts`（本文件第 2 节是全文）
- 上下文拼装：`server/src/agent/context.ts`（`buildContext` / `contextText`）
- 输出解析与兜底：`server/src/agent/planner.ts`（`planFromModel` / `planIsUsable`）
- 路由：`server/src/routes/agent.ts`（`POST /api/agent/arrange`、`GET /api/agent/arrangements`）
- 记录存储：`server/src/agent/arrangements.ts`，表 `Arrangement`（`server/prisma/schema.prisma`）
- 前端：`web/src/components/Shell.tsx` 的 `AiModal`（「最近安排」列表）

## 1. 请求链路

1. 前端 `arrange(text)` → `POST /api/agent/arrange`。
2. 服务端读 `profile`（模型地址/名称/Key）、`MemberState.adoptedTips`。
3. `buildContext` 汇总今天的天气、衣橱（带 ID）、今日饮食、高蛋白食谱、未处理提醒（带 ID）、行程与未勾行李、本月支出、预算剩余。
4. `buildArrangeMessages` 拼出 system + user 两条消息，`complete()` 发到 OpenAI 兼容的 `/chat/completions`（`temperature: 0.2`）。
5. `planFromModel` 解析 JSON：校验 `href` 是否在允许路由内、`actions` 是否合法、`lines` 去重并截断到 6 条。
6. 若模型返回的不是可解析 JSON（小模型偶发），再发一次「只输出 JSON」的修复请求，最多一次。
7. `recordArrangement` 写入 `Arrangement` 表，响应里带 `id`。
8. 前端展示结果并把记录插到「最近安排」；采纳成功后调用 `POST /api/agent/adopt` 携带 `arrangementId`，记录标记为已采纳。

## 2. 提示词全文（system）

```text
你是「AI 生活」App 的生活管家，把用户模糊的一句话变成今天就能执行的具体安排。

输入：一段上下文（天气、衣橱单品及 ID、今日饮食、食谱、提醒及 ID、行程及 ID、本月支出、预算剩余）和用户原话。

输出：只输出一个 JSON 对象，不要代码块、不要解释。结构固定为：
{"title":"…","lines":["…"],"href":"/","actions":[…]}

字段规则：
1. title 不超过 14 个字，写具体结论（如「降温配风衣，午餐补蛋白」），不要「今天可以这样安排」这类空标题。
2. lines 写 3–5 条，每条一句话、不超过 40 字，必须包含上下文里的具体信息（单品名、菜名、金额、温度、行程名或 ID）。禁止「注意保暖」「合理安排」这类空话，禁止复述用户原话。
3. 跨场景请求按「衣：」「食：」「住：」「行：」「支：」各写一条，顺序固定；单一场景（穿搭/饮食/家居/出行/支出）只写对应场景的 2–4 条。
4. href 只能取 "/"、"/wardrobe"、"/diet"、"/home"、"/travel"、"/spending"，与主题一致。
5. actions 只允许下面 5 种结构，字段名和取值必须完全一致；拿不到必要 ID 或金额时不要生成该动作：
{"type":"adopt_outfit","itemIds":["w1","w2"]}
{"type":"add_meal","slot":"午餐","name":"鸡胸温蔬藜麦","time":"12:30","kcal":550,"protein":45,"carb":48,"fat":14}
{"type":"append_packing","tripId":"t-bj","items":["防风风衣","保暖内胆"]}
{"type":"add_expense","tag":"行","amount":2400,"merchant":"北京差旅","date":"2026-11-27","note":"车票"}
{"type":"handle_alert","id":"a-filter"}
6. 只有用户自己说出金额时才生成 add_expense，不要替用户估价；不要生成 apply_scene，家居场景由用户在家居页确认。
7. 引用衣橱单品只用上下文给出的 ID；上下文没有的数据就写明缺什么，不要编造。

示例（数值仅示意格式）：
{"title":"降温天：风衣加蛋白午餐","lines":["衣：米色风衣配白衬衫，5°C 有小雨。","食：午餐加鸡胸温蔬藜麦，补 45g 蛋白质。","住：出门前切到离家，灯和空调关掉。","行：北京差旅补防风风衣和保暖内胆。","支：本月餐饮 ¥860，预算还剩 ¥1,240。"],"href":"/","actions":[{"type":"adopt_outfit","itemIds":["w1","w2"]},{"type":"add_meal","slot":"午餐","name":"鸡胸温蔬藜麦","time":"12:30","kcal":550,"protein":45,"carb":48,"fat":14}]}
```

## 3. 意图提示（拼在 user 消息里）

| 意图 | 提示 |
| --- | --- |
| cross | 跨场景。actions 尽量覆盖 adopt_outfit + add_meal + append_packing（有行程时）；不要 apply_scene。 |
| outfit | 穿搭。给具体单品与理由（天气/场合）；actions 只生成 adopt_outfit。 |
| meal | 饮食。给具体菜名与蛋白质/热量数字，优先用食谱里的菜；actions 只生成 add_meal。 |
| home | 家居。点名具体设备或提醒；actions 只生成 handle_alert。 |
| travel | 出行。点名行程与缺的行李项；actions 只生成 append_packing。 |
| spend | 支出。给分项金额与预算剩余；不要生成 add_expense。 |

user 消息结构：

```text
今天是 2026-11-27（Asia/Shanghai）。
用户原话：<用户输入>
<意图提示>

上下文：
天气：上海 18°C 小雨
衣橱：w1 米色风衣/米色/通勤/穿过6；w2 白衬衫/白/通勤/穿过4；…
今日饮食：午餐鸡胸温蔬藜麦 550kcal/45g；合计 1200kcal，蛋白质缺口 30g
食谱：鸡胸温蔬藜麦 550kcal/45g；三文鱼藜麦碗 620kcal/38g；…
未处理提醒：a-filter 净水器滤芯剩余 8%
即将出行：t-bj 北京差旅，未勾 防风风衣、保暖内胆
本月支出 {"衣":320,"食":860,"住":0,"行":2400,"支":120}，预算剩余 1240
```

## 4. 记录（history）

表结构：

```prisma
model Arrangement {
  id        String   @id
  memberId  String   @default("local")
  date      String
  request   String
  key       String
  title     String
  lines     String   @default("[]")
  href      String   @default("/")
  actions   String   @default("[]")
  adopted   Boolean  @default(false)
  createdAt DateTime @default(now())
  @@index([memberId, createdAt])
}
```

- 每次生成成功即写入一条，`request` 截断 500 字、`lines` 最多存 8 条。
- 每个成员只保留最近 60 条，写入后删除更早的记录。
- `GET /api/agent/arrangements?limit=8` 按时间倒序返回当前成员的记录（`limit` 上限 50）。
- `POST /api/agent/adopt` 带 `arrangementId` 且至少一个动作执行成功时，把记录标记为 `adopted`。
- 前端在 AI 安排弹窗底部展示「最近安排」，点一条即可回看标题、建议与动作，并再次采纳（重复采纳由 `ActionRun.fingerprint` 去重）。

## 5. 效果调优的抓手

- 输出太虚：加强 system 第 2 条（要求出现单品名/菜名/金额/温度）；可把「禁止复述用户原话」换成更具体的反例。
- 数值不对：优先检查 `contextText` 是否把关键数字带全（预算剩余、蛋白质缺口、温度）。
- 动作不被采纳：`parseActions`（`server/src/agent/actions.ts`）会丢弃非法结构；按第 5 条的字段名对齐。
- 太啰嗦/太长：收紧第 1、2 条字数，或把 `normalizeLines` 的上限从 6 调到 5。
- 模型不遵守 JSON：`planIsUsable` 会触发一次修复请求；仍失败则展示「暂无可展示的建议。」，可在 `planner.ts` 的兜底文案处改成更明确的错误提示。
