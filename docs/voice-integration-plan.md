# 小米音箱 × Home Assistant × ai-life 语音全链路接入规划

> **用途**：作为 [home-module-execution-plan.md](./home-module-execution-plan.md) 的 Phase 2（V1–V2）配套规格书，定义小米音箱（小爱同学）接入 Home Assistant 与 `ai-life` 后端的统一语音网关协议，实现**语音控全屋设备 + 语音调度衣食住行支**。

---

## 1. 接入路线评估：`yes999zc/home-mate` vs 免拆机桥接

### 1.1 `yes999zc/home-mate`（小瑞）能力与适配边界
[yes999zc/home-mate](https://github.com/yes999zc/home-mate) 是纯 Rust 边缘语音大脑，支持端侧离线唤醒、VAD、ASR/LLM/TTS 串流、HA 控家写后回读以及外部主脑 Agent 委派（AGPL-3.0 协议；北向 v2 协议 Apache-2.0）。

- **对小米音箱的硬件前提（务必先核对）**：
  - **仅支持黑色圆柱款 小米小爱音箱 Pro（底部型号 `LX06`）**，不支持白色 `L05C / L09A` 等其他小爱机型；
  - 需先通过 `idootop/open-xiaoai` 开启 **22 端口 Root SSH**（通常需拆机接 USB-TTL 串口线解锁一次）；
  - **256 MB 内存批次 LX06**：可本机独立运行并实现**双唤醒词**（喊「小爱同学」走原厂，喊「你好小瑞」走 Home Mate，零抢答、低延迟）；
  - **128 MB 内存批次 LX06**：需在 NAS/电脑跑 Docker 版 `hm-core`，音箱跑 `--thin` 瘦网关。
  - **额外硬件彩蛋**：同一套 `home-mate` 也可同时接 **安卓旧手机/平板/86 墙面屏（免 Root 装 APK）**、斐讯 R1、ESP32-S3 桌面屏。
- **与 `ai-life` 的最佳对接方式（零代码耦合，HTTP 解耦）**：
  - `home-mate` 的对话模型（LLM）与主脑（Master Brain）原生支持 **OpenAI 兼容接口（`/v1/chat/completions`）**；
  - 因此只需让 `ai-life` 暴露一个 **`POST /api/voice/v1/chat/completions`**（及 `GET /api/voice/v1/models`），在 `home-mate` 控制台（`:8930`）把 LLM 或主脑 `base_url` 指到 `http://<ai-life-ip>:<port>/api/voice/v1` 即可！
  - 好处：`home-mate` 负责音箱侧极低延迟的唤醒 + 降噪 + ASR + 流式 TTS 播报，**`ai-life` 作为唯一家庭主脑负责全屋设备控家 + 衣食住行支决策与数据落库**。

### 1.2 免拆机备选路线（非 LX06 或不想拆机刷 SSH）
如果你的小爱音箱不是 `LX06` 或暂不拆机：
- **下行播报**：Home Assistant 安装官方集成 `XiaoMi/ha_xiaomi_home`（或 `hass-xiaomi-miot`），通过 HA Service（`notify.send_message` / `text.set_value` 或 `xiaomi_miot.intelligent_speaker`）驱动小爱播报。
- **上行收音**：通过轻量 **XiaoAI Bridge**（基于 `xiaogpt` 思路监听小米对话记录并中止抢答）或 **HA `xiaomi_miot` conversation 传感器自动化 + `rest_command`**，将文本 POST 到 `ai-life` 的 `POST /api/voice/ingress`。

### 1.3 结论：一套 `Voice Gateway` 同时兼容两种上游
`ai-life` 不强绑定任何一种音箱接入方式，后端统一抽象 **Voice Gateway**，暴露两个薄入口并汇聚到同一个核心调度器：

| 入口路径 | 适用上游 | 鉴权方式 | 响应格式 |
|---|---|---|---|
| `POST /api/voice/v1/chat/completions` + `GET /api/voice/v1/models` | **`yes999zc/home-mate`**（LX06 / 安卓屏 / ESP32-S3 / R1）、任意 OpenAI 兼容语音终端 | 独立 Voice API Key（Bearer Token） | OpenAI Chat Completions JSON / SSE 流（供 `home-mate` 直接转 TTS） |
| `POST /api/voice/ingress` | **免拆机 XiaoAI Bridge** / **HA Automation Webhook** / **iOS 快捷指令** | 独立 Voice API Key（Bearer Token） | `{ replyText, ttsDispatched, executedActions, pendingConfirmationId?, cardHref }` |

---

## 2. 语音请求处理链路（快路径 + 慢路径）

```text
语音文本进入 Voice Gateway（附带 source, speakerId/areaId, memberId, sessionId）
  │
  ├─ Step 0：短时待确认会话拦截（15 秒 TTL）
  │   若当前 speakerId 存在未过期的 L2 待确认令牌：
  │   - 听到「确认 / 执行 / 好的 / 是的」→ 校验 fingerprint 并执行 HA 动作 → 播报回读结果
  │   - 听到「取消 / 算了 / 不要」→ 清除待确认令牌 → 播报「已取消」
  │
  ├─ Step 1：控设备 / 查状态快路径（规则 + 实体/房间别名匹配，目标 < 1.5s）
  │   - 支持：开关、调亮度/色温、调空调温度/模式、窗帘开合、查询某房间温湿度或未关设备
  │   - 房间消歧：未说房间名时，优先使用当前音箱绑定的 areaId
  │   - 安全分级：
  │     · L1 → 直接调 HA Service + 等待回读确认（超时标 uncertain）→ 返回简短口语播报
  │     · L2（场景/批量）→ 签发 15 秒待确认令牌 + 推 App 确认卡 → 语音反问是否确认
  │     · L3（门锁解锁/水阀/防误触插座）→ 语音拒绝直执，推 App 强确认卡 → 播报请在手机确认
  │
  └─ Step 2：衣食住行支 AI 管家慢路径（调用 ai-life Agent）
      - 注入全域实时上下文：天气 + 衣橱 + 今日饮食/营养缺口/冰箱/购物清单 + 全屋设备与环境 + 行程 + 预算
      - 产出结构化方案：`{ speakText, title, lines, href, actions }`
      - 自动执行 L1 业务动作：`adopt_outfit` / `add_meal` / `append_packing` / `add_expense` / `add_shopping_item` / `handle_alert`
      - 方案中若包含家居联动动作（`apply_scene` / `control_home` / `trigger_script`）：
        · L1 单体动作可按配置直执并回读
        · L2 场景/批量走 15 秒口头确认，同时把完整安排写入 `Arrangement` 供 App 首页查看
      - 返回口语化 `speakText`（限 1–3 句、无 Markdown 符号，便于 TTS 朗读）
```

---

## 3. 新增配置与数据模型

### 3.1 `VoiceSpeaker` 表（家庭共享）
```prisma
model VoiceSpeaker {
  id              String   @id                 // 唯一标识（如 lx06-living / ha-xiaoai-pro）
  name            String                       // 音箱名称（如「客厅小爱 Pro」）
  mode            String   @default("homemate") // "homemate" | "ha_xiaoai" | "webhook"
  haEntityId      String   @default("")        // HA 中的小爱播放文本/媒体实体（用于下行主动播报）
  areaId          String   @default("")        // 所在 HA 区域（用于就近控灯/空调消歧）
  defaultMemberId String   @default("local")   // 默认归属家庭成员（写衣/食/行/支私有表用）
  allowL1Voice    Boolean  @default(true)      // 允许语音直接执行 L1 设备动作
  allowL2Confirm  Boolean  @default(true)      // 允许语音 15 秒口头二次确认 L2 动作
  enabled         Boolean  @default(true)
  updatedAt       DateTime @updatedAt
}
```

### 3.2 `Profile` 增量字段
- `voiceApiKey String @default("")`：供 `home-mate` / Bridge / HA Webhook 调用的独立访问密钥（与 Web 登录会话隔离，仅 Owner 可在设置页查看与重置）。

---

## 4. 设置页与安全护栏

1. **设置页新增「语音与小米音箱」面板（Owner 可见）**：
   - 一键生成/复制 `Voice API Key` 与 `home-mate` 对接地址（`http://<host>:<port>/api/voice/v1`）；
   - 管理音箱列表（绑定所在房间 `areaId`、默认成员 `defaultMemberId`、HA 播报实体 `haEntityId`）；
   - 提供「测试语音播报」与「模拟说一句话」调试框，无需真音箱也能先验通全链路。
2. **严格安全边界**：
   - `L3` 高危操作（门锁解锁、水阀、冰箱/NAS/路由器等防误触插座）**永久禁止语音直执**；
   - 所有语音触发的设备与业务动作统一写入 `HomeControlLog`（`via: "voice"`）与 `Arrangement`（留痕可追溯）；
   - HA 下行播报采用 `external` 通道不阻塞数据库事务；使用 `ha_xiaoai` 上行模式时加入 3 秒回声去重窗口防止自播自听死循环。
