# 家居模块重构：仿 HomeSense 空间智控 + Home Assistant 实时同步 + 语音全链路 — 需求与执行规划

> **用途**：本文件为 `ai-life`「住」模块的正式需求基线与分阶段可执行规格书。结合 **局域网直连 Home Assistant**、**仿 [HomeSense（知家）](https://github.com/blueteenwang/smarthome) 的空间化与状态回读设计范式（独立自研，不直接搬运其非 OSI 商业受限源码）** 以及 **小米音箱语音联动衣食住行**（详见 [voice-integration-plan.md](./voice-integration-plan.md)），按 **Phase 1 → Phase 2 → Phase 3** 分期推进。

---

## 0. 已确认的需求基线与边界

### 0.1 已确认的产品决策
1. **总体分期顺序（已确认：P1 → P2 → P3）**：
   - **Phase 1（M0–M4）**：HA WebSocket 实时基座 + 全设备精细控制（含拟设值/回读值区分、状态新鲜度与终态追踪、L1/L2/L3 安全分级、实体治理）。
   - **Phase 2（M5–M6 + V1–V2）**：HA 场景/脚本/自动化 + 跨模块联动 + **小米音箱语音全链路**（统一 `Voice Gateway`，同时兼容 **`yes999zc/home-mate`** OpenAI 兼容模式与 **免拆机 XiaoAI Bridge / HA Webhook**，打通语音控设备与衣食住行调度）。
   - **Phase 3（S1–S3）**：**仿 HomeSense 2D/3D 空间视图**——本期聚焦 **「户型图导入 + 2D/3D 房间建模 + 家具/设备摆位 + 灯光实时光斑反馈 + 就地控设备」**（浏览与编辑严格分离，支持草稿/撤销重做/版本校验/布局导入导出）。
2. **网络部署形态**：`ai-life` 服务端与 Home Assistant 处于**同一局域网**（直连 `http://` + `ws://`，同时兼容 `https://` + `wss://`），支持断线自动重连与离线缓存降级。
3. **核心覆盖设备范围**：
   - **已有增强**：灯光（`light`）、空调/温控（`climate`）、窗帘（`cover`）、电视/音箱（`media_player`）。
   - **重点新增**：米家插座/墙壁开关（`switch` / `input_boolean`）、空气净化器与风扇（`fan`）、扫地机器人（`vacuum`）、加湿/除湿器（`humidifier`）、智能门锁（`lock`）、热水器/水阀（`water_heater` / `valve`）、温湿度与环境传感器（`sensor`）、人体存在/门窗/安防传感器（`binary_sensor`）。
   - **通用控制兜底**：`select` / `input_select`、`number` / `input_number`、`button` / `input_button`、`remote`，确保 HA 中任意米家/第三方设备的附加控制项都能被查看与控制。
   - **场景与自动化**：支持触发 HA 原生 `scene.*` 与 `script.*`，支持查看、启停及手动触发 `automation.*`，同时保留 `回家 / 离家 / 睡眠 / 影院` 4 大生活语义主场景供跨模块联动。
4. **本期明确不做（延后至 P4 可选增强）**：**摄像头（`camera.*`）实时流、本机视觉人/宠姿态检测与声纹/人脸识别** 暂不纳入，预留扩展点。
5. **状态真实性与回读约束（借鉴 HomeSense 事实层原则）**：
   - 记录状态来源、最后变化时间（`lastChanged`）与最后确认时间（`lastConfirmedAt`）；无回读/离线/未知显式展示「未知/待确认」，不伪造正常状态。
   - 控制滑杆与开关区分 **拟设值（发送中 / `accepted`）** 与 **HA 回读确认值（`confirmed`）**；超时未确认标记 `uncertain`，不静默伪造成功也不盲目重发。
6. **三级安全确认策略（已确认）**：
   - **L1 即时执行**：日常单体设备控制（灯、插座、开关、空调、净化器、风扇、窗帘、扫地机、电视、加湿器、通用 select/number/button 等）**点击即控、不弹确认窗**，支持拟设态反馈与失败回滚提示。
   - **L2 预览确认**：场景切换、脚本触发、批量动作（如“一键关全屋灯”）、AI 管家/语音发起的联动家电动作，走预览确认（Web 端弹窗 / 语音端 15 秒短会话口头确认）。
   - **L3 高危强确认**：智能门锁解锁（`lock.unlock`）、水阀开关，以及管理员手动标记为「防误触保护」的关键插座/开关（如冰箱、NAS、路由器），必须 Web/App 二次强确认（语音默认禁止直执）。
7. **权限与多成员边界（延续现有约定）**：
   - 家居设备、房间、户型布局、场景配置为**家庭共享**（不按 `memberId` 隔离）。
   - **家庭管理员（Owner）**：配置 HA 地址与令牌、管理实体显隐/重命名/语音别名/房间覆写/防误触标记、编辑并保存 2D/3D 户型布局、配置语音音箱与默认成员映射。
   - **普通家庭成员**：查看实时状态与 2D/3D 视图、执行 L1/L2 控制与触发场景/脚本（L3 防误触设备默认需二次确认）。

### 0.2 执行进度追踪表

| 阶段 | 里程碑 | 主题 | 状态 | 核心验收命令 |
|---|---|---|---|---|
| **Phase 1** | **M0** | 数据模型升级（Device / HomeArea / Preference / ControlLog）、共享域能力与安全策略 | `[x]` | `npm --prefix server exec prisma generate && npm --prefix server test` |
| **Phase 1** | **M1** | HA WebSocket 长连接引擎 + 四大注册表同步 + 事实新鲜度 + 服务端 SSE 实时推送 | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 1** | **M2** | 统一能力驱动控制 API + 回读终态校验 + L1/L2/L3 安全分级 + 审计日志 | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 1** | **M3** | 全类型精细控制 UI（拟设值/回读值分离滑杆）与统一详情抽屉 | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 1** | **M4** | 设备治理与空间筛选（物理设备聚合、显隐/语音别名、置顶、房间环境摘要、多维搜索） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 2** | **M5** | HA 全量场景 / 脚本 / 自动化控制中心与 4 大生活主场景升级 | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 2** | **M6** | 跨模块联动（今日概览、出行离家检查、住家支出耗材/能耗、AI 管家实时家居上下文与动作） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 2** | **V1** | 统一语音网关（`POST /api/voice/v1/chat/completions` 兼容 `home-mate` + `POST /api/voice/ingress` 兼容小爱桥/HA Webhook）与控设备快路径 | `[x]` | 语音网关集成测试 + 模拟 `home-mate` / Webhook 联调 |
| **Phase 2** | **V2** | 语音全链路调度衣食住行支 + HA 小爱 TTS 播报 + L2 15秒口头确认 / L3 App 确认卡片 | `[x]` | 全量 `server test` + 无硬件语音模拟器联调（真机音箱后续零改接入） |
| **Phase 3** | **S1** | `HomeLayout` 模型与共享校验 + 户型图导入与米制标定 + 2D 交互平面图（房间聚焦与就地控设备） | `[x]` | `npm --prefix server test && npm --prefix web run lint && npm --prefix web run build` |
| **Phase 3** | **S2** | Three.js 3D 房间建模（轮廓/墙体/门窗/地板材质）+ 家具库与设备外观摆位 + 编辑/浏览态分离与草稿撤销重做 | `[x]` | `npm --prefix web run lint && npm --prefix web run build` + 浏览器交互核验 |
| **Phase 3** | **S3** | 3D 灯光照射范围/实时光斑反馈 + 空间内就地快捷控制（灯/窗帘/空调/影音）+ 布局方案多版本与 JSON 导入导出 | `[x]` | 全量 `server test` + `web lint` + `web build` + 真实 HA 3D 联调 |

---

## 1. 架构硬约束与兼容性红线

开发过程中必须遵守 `ai-life` 仓库现有不变量：

1. **家庭共享模型不进 `privateModels`**：
   - 家居相关表（`Device`、`HomeArea`、`HomeEntityPreference`、`HomeControlLog`、`Alert`）由家庭共用，**不加入** `server/src/requestContext.ts` 的 `privateModels`。
2. **只读 / 外部长连接 / 实时接口与幂等中间件协调**：
   - `server/src/mutations.ts` 中，任何调用外部 HA 服务的写接口（例如 `POST /api/home/entities/:id/control`、`POST /api/home/scenes/:id/trigger`、`POST /api/home/scripts/:id/trigger`、`POST /api/home/automations/:id/toggle`）必须匹配 `external` 正则，避免在 SQLite 事务内阻塞等待网络 I/O。
   - SSE 流接口（`GET /api/home/events`）为 `GET` 请求，不受幂等中间件拦截，需在 `app.ts` 正常经过会话鉴权且设置 `Cache-Control: no-cache`、`X-Accel-Buffering: no`。
3. **SQLite 无损演进**：
   - 使用 `prisma db push`（非 `prisma migrate`），对 `Device`、`SessionState` 等老表的新增字段**必须可选或带 `@default(...)`**。
4. **Node 原生 WebSocket 优先**：
   - 服务端运行于 Node 22/24，HA WebSocket 鉴权通过 JSON 消息 `{ type: "auth", access_token }` 完成，无需额外 HTTP 头，直接使用原生 `WebSocket` 连接 `ws(s)://<haBase>/api/websocket`，尽量不引入多余第三方依赖；同时保留 REST `/api/states` 降级能力（兼容测试桩与受限环境）。
5. **安全边界**：
   - HA Long-Lived Access Token **严禁下发到前端**，所有 HA REST/WS 请求一律由服务端代理。
   - 后端统一控制接口必须做 **Domain + Service 白名单校验**，严禁放通 `homeassistant.*`、`hassio.*`、`shell_command.*`、`recorder.*` 等系统危险服务。
6. **向后兼容红线**：
   - 保留现有演示模式（`AI_LIFE_MODE=demo`）与离线缓存降级体验。
   - 保留既有路由与函数导出兼容：`POST /api/home/sync`、`POST /api/devices/:id/toggle`、`POST /api/scenes/:name`、`POST /api/home/scenes/:name`、`DELETE /api/devices/:id`、`POST /api/alerts/:id/handle`、`mapDevices`、`deriveAlerts`、`serviceCalls`，保证 `server/src/home.test.ts`、`phase1~3.test.ts`、`mutations.test.ts` 全绿。

---

## 2. 核心功能需求详细规格

### 2.1 双向实时同步引擎（HA WebSocket + Registry）

#### 2.1.1 连接生命周期
- 服务端启动后，若 `Profile.haToken` 已配置，自动建立后台 `HaBridge` 单例连接至 `<wsBase>/api/websocket`。
- 鉴权流程：`auth_required` → 发送 `{ type: "auth", access_token }` → 收到 `auth_ok` 后：
  1. 并行拉取全量快照：
     - `config/floor_registry/list`
     - `config/area_registry/list`
     - `config/device_registry/list`
     - `config/entity_registry/list`
     - `get_states`
  2. 订阅实时事件：
     - `subscribe_events` (`state_changed`)
     - `subscribe_events` (`area_registry_updated`)
     - `subscribe_events` (`device_registry_updated`)
     - `subscribe_events` (`entity_registry_updated`)
  3. 定期心跳 `ping`（如 30s），超时未收到 `pong` 立即断开重连。
- **断线重连**：指数退避（1s → 2s → 5s → 10s → 最大 30s），并在 `SessionState` 中记录 `haConnected` 与 `haSyncedAt`。
- **配置变更响应**：用户在设置页 `PUT /api/home` 修改地址或令牌后，自动重启 `HaBridge` 并触发重同步；点「同步设备」时触发一次全量 Registry + States 刷新（若 WS 不可用则自动降级走 REST `/api/states` + `/api/template`）。

#### 2.1.2 前端实时推送（SSE）
- 新增 `GET /api/home/events`（Server-Sent Events）：
  - 连接建立时推送 `connection` 事件（当前是否实时在线、上次同步时间）。
  - 收到 HA `state_changed` 时，经服务端标准化映射后推送 `entity_updated` 增量事件（含更新后的设备/实体快照与派生告警变更），前端 `store` 局部 patch 状态，**不触发全页重刷**。
  - 收到注册表变化或全量重同步时推送 `home_resynced` 事件，前端静默拉取最新家居视图。
  - 页面不可见切回前台或 SSE 断线重连后自动拉一次最新状态，避免遗漏事件。

---

### 2.2 设备与实体全量映射规范（含米家生态适配）

#### 2.2.1 物理设备与实体关系
HA 中一台物理设备（如“小米空气净化器 4 Pro”或“米家智能插座 3”）通常包含多个实体：
- **主实体（Primary Entity）**：例如 `fan.xiaomi_air_purifier`、`switch.mi_plug_3`、`vacuum.roborock_s8`、`lock.aqara_d100`。
- **关联读数实体（Attached Sensors）**：同属一个 `device_id` 下的温度、湿度、PM2.5、功率（W）、电量（%）、滤芯寿命（%）、门锁状态等 `sensor` / `binary_sensor`。
- **附属控制实体（Secondary Controls）**：同属一个 `device_id` 下的风速模式 `select`、滤芯复位 `button`、指示灯 `light`/`switch`、童锁 `switch`、提示音 `switch`、`number` 等。

**展示规则**：
- **卡片列表层**：以**主可控实体**为核心卡片，并在卡片副信息行自动聚合该物理设备最有价值的 1~2 个读数（如插座卡片直接显示 `42W` 实时功率，净化器卡片直接显示 `PM2.5 18 · 滤芯 72%`，扫地机显示 `清扫中 · 电量 84%`）。
- **设备详情抽屉层**：点击卡片标题/详情按钮打开抽屉，展示该物理设备完整的精细控制面板 + 同 `device_id` 下的所有附属传感器与次要控制项（如童锁、提示音、指示灯、重启按钮）。
- **独立传感器**（不挂靠在可控主设备下，如独立的米家温湿度计、人体存在传感器、门窗传感器）：
  - 自动归入对应房间的**房间环境状态条**（温度、湿度、PM2.5、光照、人体在场/无人、门窗开合）。
  - 同时在「传感器」分类 Tab 中可查看全部独立传感器的详细读数与电池电量。

#### 2.2.2 默认过滤（降噪）与手动覆盖
- **默认忽略域**：`camera`（本期不做）、`update`、`sun`、`zone`、`weather`、`conversation`、`tts`、`stt`、`event`、`persistent_notification`、`todo`、`calendar`。
- **默认折叠/隐藏实体**：
  - `entity_registry` 中 `disabled_by != null` 或 `hidden_by != null` 的实体；
  - `entity_category` 为 `diagnostic` 或 `config` 的实体默认不铺在主列表中（但可在设备详情抽屉的“更多/诊断项”或“实体管理”中展开查看与启用）。
- **用户自定义治理（持久化，同步不丢失）**：
  - 支持对任意实体设置：`pinned`（置顶常用）、`hidden`（手动隐藏或强制显示）、`customName`（自定义别名）、`customRoom`（房间覆写）、`safetyLevel`（`auto` / `confirm` / `protected` 防误触保护）。

#### 2.2.3 各设备域的能力与控制矩阵

| 域（Domain） | 展示分类 | 卡片快捷动作 | 详情抽屉精细控件 | 调用的 HA Services |
|---|---|---|---|---|
| `light` | 灯光 | 开关（L1）+ 亮度百分比显示/快捷条 | 亮度（0–100%）、色温滑块（`min_color_temp_kelvin`~`max_color_temp_kelvin`）、颜色盘（支持 `hs`/`rgb` 时）、灯效 `effect` | `light.turn_on` (`brightness_pct`, `color_temp_kelvin`, `rgb_color`, `effect`), `light.turn_off` |
| `climate` | 气候 | 开关（L1）+ 当前室温/目标温度 `-` `+` | 目标温度调节（遵守 `min_temp`/`max_temp`/`target_temp_step`）、HVAC 模式切换（制冷/制热/除湿/送风/自动/关）、风速 `fan_mode`、扫风 `swing_mode`、预设 `preset_mode` | `climate.turn_on`, `climate.turn_off`, `climate.set_hvac_mode`, `climate.set_temperature`, `climate.set_fan_mode`, `climate.set_swing_mode`, `climate.set_preset_mode` |
| `cover` | 窗帘 | 开 / 停 / 关（L1）+ 开合度% | 位置滑块（0–100%）、开/停/关按钮、百叶倾角（若支持） | `cover.open_cover`, `cover.close_cover`, `cover.stop_cover`, `cover.set_cover_position`, `cover.set_cover_tilt_position` |
| `switch` / `input_boolean` | 插座与开关 | 开关（L1，防误触标记则 L3）+ 关联实时功率(W) | 开关、实时功率与今日用电（如关联 sensor）、设为「防误触保护」开关 | `switch.turn_on`, `switch.turn_off`（及 `input_boolean.*`） |
| `fan` | 空气与风扇 | 开关（L1）+ 档位/风速% + 关联 PM2.5/滤芯 | 风速百分比滑块、预设模式（自动/睡眠/最爱等）、摇头开关、正反转、关联空气传感器 | `fan.turn_on`, `fan.turn_off`, `fan.set_percentage`, `fan.set_preset_mode`, `fan.oscillate`, `fan.set_direction` |
| `humidifier` | 气候 | 开关（L1）+ 当前/目标湿度% | 目标湿度滑块（`min_humidity`~`max_humidity`）、模式切换 `mode` | `humidifier.turn_on`, `humidifier.turn_off`, `humidifier.set_humidity`, `humidifier.set_mode` |
| `vacuum` | 清洁家电 | 清扫 / 暂停 / 回充（L1）+ 状态与电量 | 开始清扫、暂停、停止、回充、定位（响铃找机）、吸力档位 `fan_speed` | `vacuum.start`, `vacuum.pause`, `vacuum.stop`, `vacuum.return_to_base`, `vacuum.locate`, `vacuum.set_fan_speed` |
| `media_player` | 影音 | 开关或播放/暂停（L1）+ 当前播放态 | 开关、播放/暂停、上一首/下一首、音量滑块（0–100%）、静音、输入源 `source` 选择 | `media_player.turn_on/off`, `media_pause/play/play_pause`, `media_next_track`, `media_previous_track`, `volume_set`, `volume_mute`, `select_source` |
| `lock` | 安防门锁 | 锁定状态徽标（已锁/未锁/卡死）+ 上锁/解锁按钮（解锁 **L3 强确认**） | 上锁、解锁（二次确认）、电池电量、关联门磁开合状态与最近开锁状态 | `lock.lock`, `lock.unlock` |
| `water_heater` / `valve` | 家电 / 水阀 | 开关 + 温度/开闭状态（水阀默认 L3） | 目标温度、运行模式 / 阀门开关与开度 | `water_heater.turn_on/off`, `set_temperature`, `set_operation_mode`; `valve.open_valve/close_valve/stop_valve/set_valve_position` |
| `select` / `input_select` | 通用控制 | 下拉选择当前项（L1） | 选项列表切换 | `select.select_option` / `input_select.select_option` |
| `number` / `input_number` | 通用控制 | 当前值 + 步进/滑块（L1） | 滑块与精确数值输入（含单位） | `number.set_value` / `input_number.set_value` |
| `button` / `input_button` | 通用控制 | 单击触发（L1，受保护则 L3） | 触发执行 + 上次触发时间 | `button.press` / `input_button.press` |
| `remote` | 通用控制 | 电源开关（L1） | 电源开关 + 活动切换（如支持） | `remote.turn_on`, `remote.turn_off` |
| `sensor` / `binary_sensor` | 环境与安防 | 房间环境条聚合展示 + 传感器视图只读卡片 | 实时值、单位、`device_class` 语义化翻译（如 `occupancy: 有人/无人`、`door: 打开/关闭`、`moisture: 漏水告警`）、最后更新时间 | 只读（异常类自动派生到告警中心） |

---

### 2.3 智能异常与安防告警（自动派生）

扩展现有 `deriveAlerts`，从全量 HA 实体自动提取高价值提醒并分级：
- **高危告警（级别：高）**：
  - 安防 `binary_sensor` 触发：`moisture`（漏水）、`smoke`（烟雾）、`gas`（燃气）、`carbon_monoxide`（一氧化碳）、`tamper`（防拆）、门锁状态为 `jammed`（卡死）。
  - 常用/已启用可控设备离线（`unavailable`）。
  - 电池电量 `<= 10%` 或滤芯寿命 `<= 10%`。
- **中级提醒（级别：中）**：
  - 滤芯/耗材剩余 `11% ~ 20%`（提供快捷“记一笔耗材花销”入口）。
  - 门锁长时间处于 `unlocked`（未锁）状态提醒。
- **低级提醒（级别：低）**：
  - 传感器/门锁电池电量 `11% ~ 20%`。

---

### 2.4 场景、脚本与自动化中心

1. **生活主场景（4 个语义卡）**：保留 `回家 / 离家 / 睡眠 / 影院`，每个可绑定到任意 HA `scene.*` 或 `script.*`，或使用本地按设备规则（供出行模块与 AI 跨模块调用）。
2. **HA 场景与脚本库（全部同步）**：
   - 展示 HA 中所有 `scene.*`（场景）与 `script.*`（脚本），支持搜索、置顶到常用区。
   - 点击触发走 **L2 预览确认**（支持在设置中将单个高频无风险场景设为“一键直触”，默认走确认）。
3. **HA 自动化管理（`automation.*`）**：
   - 新增「自动化」折叠区或子 Tab，展示每条自动化的名称、开启/暂停状态、上次触发时间（`last_triggered`）。
   - 支持 **开启/停用开关**（`automation.turn_on` / `automation.turn_off`）及 **手动触发一次**（`automation.trigger`，走 L2 确认）。

---

### 2.5 页面信息架构与交互体验（`HomePage`）

面向 30~200+ 实体的家庭规模，重构 `web/src/pages/Home.tsx` 为清晰的分层布局：

1. **顶部状态栏**：
   - 标题 + 连接指示灯（`Home Assistant 实时在线` / `连接中…` / `已断开 · 显示上次同步状态`）+ 同步时间 + 在线/开启统计。
   - 操作按钮：`手动同步`、`实体管理`（Owner 可见）、`操作记录`。
2. **房间环境摘要条 & 快捷操作区**：
   - **置顶常用区**（如有置顶设备/场景/脚本，优先单行紧凑呈现）。
   - **场景与脚本条**：4 大生活主场景 + 置顶 HA 场景/脚本 + “全部场景/自动化”展开入口。
3. **主控区筛选栏**：
   - **房间胶囊**（按 HA Floor/Area 顺序自动生成，每个房间旁可轻标室内温度/有人图标）。
   - **类型筛选**：全部 / 灯光 / 气候 / 窗帘 / 插座开关 / 空气清洁 / 影音 / 门锁安防 / 传感器 / 通用控制 / 自动化。
   - **状态快捷过滤 + 搜索框**：关键词搜索、`仅看开启`、`仅看离线`。
4. **设备卡片网格（响应式）**：
   - 卡片内直接完成高频 L1 控制（开关、温度 ±、窗帘开/停/关、扫地机清扫/回充）。
   - 点击卡片主体打开 **设备控制与详情抽屉**（精细滑块/模式/颜色 + 同物理设备的所有附属传感器与次要控制项 + 置顶/隐藏/防误触保护设置）。
5. **底部双栏**：异常与告警中心 + 本月住家支出卡片（含耗材/能耗提示跳转）。

---

### 2.6 跨模块联动需求

1. **今日概览（`OverviewPage`）**：
   - 家居卡片升级展示：实时室内温湿度摘要 + 当前开启设备数 + 置顶快捷开关（最多 4 个，支持直接 L1 开关）+ 实时异常告警。
2. **出行模块（`TravelPage`）**：
   - 即将出发行程的准备卡片中，实时读取当前仍开启的电器数量及门窗/门锁状态（如“客厅空调开着、主卧窗户未关”），一键预览并执行「离家」场景。
3. **AI 管家（`server/src/agent/*`）**：
   - `buildContext` 注入精简后的实时家居摘要：各房间温湿度/人体在场状态、当前开启的设备清单、可触发的场景/脚本列表、未处理告警。
   - 新增 AI 结构化建议动作类型：`control_home`（含目标 `entityId`、动作描述、服务参数）与 `apply_scene` / `trigger_script`，**严禁后端静默执行**，采纳时一律弹出 `HomeConfirmation`（L2 预览确认）由用户点击确认后才真正下发 HA。

---

## 3. 数据模型与后端 API 设计

### 3.1 Prisma Schema 增量升级（`server/prisma/schema.prisma`）

保持向后兼容，对 `Device` 扩充字段并新增 3 张家庭共享表：

```prisma
// 1. 扩展现有 Device 表（保留老字段兼容现有查询与 demo 模式）
model Device {
  id               String   @id                 // HA entity_id 或 demo id
  name             String                       // 显示名称
  room             String                       // 房间名（Area 名或 "未分区"）
  kind             String                       // 中文分类：灯/空调/窗帘/电视/插座开关/空气净化/风扇/扫地机/加湿器/门锁/传感器/安防/通用/场景/脚本/自动化
  on               Boolean
  paramLabel       String?
  paramValue       String?
  offline          Boolean  @default(false)
  source           String   @default("demo")    // "demo" | "ha"

  // --- 新增 HA 全量同步与能力字段（全部带默认值，无损升级） ---
  domain           String   @default("")        // HA domain: light, switch, climate, fan, vacuum, lock, sensor, binary_sensor, ...
  state            String   @default("")        // HA 原始 state 字符串
  areaId           String   @default("")        // HA area_id
  floorName        String   @default("")        // HA floor 名称
  haDeviceId       String   @default("")        // HA device_registry id（用于聚合同一物理设备的多实体）
  haDeviceName     String   @default("")        // 物理设备名
  manufacturer     String   @default("")        // 厂商（如 Xiaomi / Aqara / Roborock）
  model            String   @default("")        // 型号
  deviceClass      String   @default("")        // HA device_class（temperature, humidity, power, occupancy, door, moisture...）
  unit             String   @default("")        // 单位（°C, %, W, µg/m³...）
  entityCategory   String   @default("")        // "" | "config" | "diagnostic"
  haDisabled       Boolean  @default(false)     // HA 中已禁用
  haHidden         Boolean  @default(false)     // HA 中已隐藏
  isPrimary        Boolean  @default(true)      // 是否为主展示实体
  attributesJson   String   @default("{}")      // 裁剪后的关键属性 JSON（用于能力驱动 UI 渲染）
  capabilitiesJson String   @default("{}")      // 标准化能力描述 JSON（共享解析结果）
  lastChanged      String   @default("")        // HA last_changed ISO 时间
  updatedAt        DateTime @updatedAt
}

// 2. 扩展 SessionState（新增实时连接元信息）
// haRealtimeConnected Boolean @default(false)
// haSyncedAt          String  @default("")
// haLastError         String  @default("")

// 3. 房间与楼层表（从 HA Area/Floor Registry 同步）
model HomeArea {
  id        String @id                // HA area_id
  name      String
  floorId   String @default("")
  floorName String @default("")
  sortOrder Int    @default(0)
}

// 4. 实体本地偏好表（跨同步持久化，Upsert 时不被覆盖）
model HomeEntityPreference {
  entityId    String  @id
  pinned      Boolean @default(false)
  visibility  String  @default("auto")  // "auto" | "show" | "hide"
  customName  String  @default("")
  customRoom  String  @default("")
  safetyLevel String  @default("auto")  // "auto" | "instant" | "confirm" | "protected"
  sortOrder   Int     @default(0)
}

// 5. 家居控制审计日志（保留最近 200 条）
model HomeControlLog {
  id         String   @id
  memberId   String   @default("local")
  memberName String   @default("")
  entityId   String
  entityName String
  action     String
  paramsJson String   @default("{}")
  via        String   @default("home-assistant") // "home-assistant" | "local"
  status     String                              // "done" | "failed"
  error      String   @default("")
  createdAt  DateTime @default(now())

  @@index([createdAt])
}
```

### 3.2 服务端接口规划

| 方法与路径 | 说明 | 权限 | 安全/幂等特性 |
|---|---|---|---|
| `GET /api/home/events` | SSE 实时推送流（`connection` / `entity_updated` / `home_resynced`） | 登录用户 | 长连接流，不经过 `mutations` |
| `POST /api/home/sync` | 触发全量 HA Registry + States 同步（兼容老接口） | 登录用户 | `external` |
| `POST /api/home/entities/:id/control` | 统一能力控制接口：支持 `{ action, params, confirmation? }`，根据 L1/L2/L3 自动决定立即执行或返回 `preview` | 登录用户 | `external`；白名单校验 domain/service |
| `POST /api/home/batch/control` | 批量动作控制（如关全屋灯、AI 多步动作），强制走 L2 预览+确认 | 登录用户 | `external` |
| `POST /api/home/scripts/:id/trigger` | 触发 HA Script（支持预览确认） | 登录用户 | `external` |
| `POST /api/home/automations/:id/toggle` | 启停 HA Automation（L1） | 登录用户 | `external` |
| `POST /api/home/automations/:id/trigger` | 手动触发 HA Automation（L2 确认） | 登录用户 | `external` |
| `PATCH /api/home/preferences/:entityId` | 更新实体偏好（置顶、显隐、别名、房间覆写、防误触级别） | Owner（置顶可放开或共享） | 事务写库 |
| `GET /api/home/catalog` | 返回全部已同步实体（含被默认隐藏/诊断实体）供「实体管理」勾选 | Owner | 只读 |
| `GET /api/home/logs` | 查询最近控制操作日志 | 登录用户 | 只读 |
| *(兼容保留)* `POST /api/devices/:id/toggle`、`POST /api/scenes/:name`、`POST /api/home/scenes/:name`、`DELETE /api/devices/:id`、`POST /api/alerts/:id/handle` | 保留既有契约，底层复用新控制引擎 | 同现有 | 同现有 |

---

## 4. 分阶段执行明细（M0 → M6）

### M0：数据模型升级与共享能力规范（`shared/home.ts`）
- 扩展 `server/prisma/schema.prisma`（`Device` 新字段 + `HomeArea`、`HomeEntityPreference`、`HomeControlLog` + `SessionState` 字段），运行 `prisma generate`。
- 新增 `shared/home.ts`：
  - 定义所有支持域的分类映射、过滤规则（含排除 `camera.*`）、能力解析纯函数（`parseEntityCapabilities`）、L1/L2/L3 安全级别判定纯函数（`resolveSafetyLevel`）、服务白名单与参数校验（`buildHaServiceCall`）、以及传感器中文语义格式化（温湿度、PM2.5、功率、人体在场、门窗、安防告警）。
- 补齐 `shared/home.ts` 单元测试，确保现有全量测试全绿。

### M1：HA WebSocket 实时同步引擎 + Registry 同步 + SSE 推送
- 新增 `server/src/adapters/ha-ws.ts`：基于原生 `WebSocket` 实现 HA WS 客户端（鉴权、RPC 请求队列、心跳、指数退避重连、事件订阅）。
- 新增 `server/src/homeBridge.ts`：管理 WS 生命周期、四大 Registry 拉取与 Upsert 持久化、物理设备主/从实体聚合、告警增量派生、SSE 客户端广播池。
- 升级 `server/src/homeLink.ts`：优先走 WS 全量拉取，若 WS 不可用优雅降级到 REST `/api/states` + `/api/template`；将 `deleteMany + createMany` 改为 Upsert + 清理已删除 HA 实体，保留 `HomeEntityPreference`。
- 新增 `GET /api/home/events` SSE 路由，并在 `server/src/index.ts` 启动时自动拉起 `HaBridge`；前端 `web/src/store.tsx` 接入 `EventSource` 实时增量更新。

### M2：统一控制 API、安全分级与审计日志
- 扩展 `server/src/homeActions.ts` 与 `server/src/routes/home.ts`：
  - 实现 `POST /api/home/entities/:id/control`、`POST /api/home/batch/control`、`POST /api/home/scripts/:id/trigger`、`POST /api/home/automations/:id/toggle`、`POST /api/home/automations/:id/trigger`、`PATCH /api/home/preferences/:entityId`、`GET /api/home/catalog`、`GET /api/home/logs`。
  - L1 动作直接调用 HA Service、立即更新本地状态并写入 `HomeControlLog`；L2/L3 动作签发带 fingerprint 的 `preview` token，确认后执行。
  - 更新 `server/src/mutations.ts` 的 `external` 正则与 `server/src/app.ts` 的 `ownerOnly` 规则。
- 补齐完整的后端集成测试（含模拟 HA WebSocket + REST 测试桩，覆盖灯/空调/插座/净化器/扫地机/门锁/传感器/脚本/自动化）。

### M3：全类型精细控制前端组件与详情抽屉
- 新增 `web/src/components/home/` 组件族：
  - `DeviceCard.tsx`：按域渲染紧凑的卡片内 L1 快捷控件与关联读数（如插座功率、净化器 PM2.5/滤芯、扫地机状态/电量、门锁锁定态、温湿度/人体状态），支持乐观更新。
  - `DeviceDetailDrawer.tsx`：点击卡片展开精细调节控件（色温/RGB/亮度、空调模式/温度/风速、窗帘开合滑块、净化器模式/风速、扫地机吸力/定位/回充、影音音量/信源、门锁 L3 强确认、通用 `select`/`number`/`button`）以及同 `haDeviceId` 下的附属实体列表。
  - 升级 `HomeConfirmation.tsx`：支持 L2 预览确认与 L3 高危强确认视觉区分（红标警示、显示防误触原因）。

### M4：设备治理、房间环境聚合与大数量级交互优化
- 新增 `EntityManagerModal.tsx`（实体管理）：浏览 HA 全量实体、搜索过滤、切换显隐/别名/房间覆写/防误触保护/置顶常用。
- 新增 `ControlLogModal.tsx`（最近操作记录）。
- 重构 `web/src/pages/Home.tsx` 与配套 `web/src/pages/home.css`：
  - 顶部实时连接状态条 + 置顶常用区 + 房间环境摘要条（温湿度/人体存在/门窗聚合）+ 楼层/房间胶囊 + 设备类型 Tab + 关键词搜索 + `仅看开启/仅看离线` 过滤。
  - 优化移动端/PWA 响应式交互（大触控热区、抽屉底部弹出）。

### M5：HA 场景、脚本与自动化中心
- 升级家居页场景区：4 大生活主场景支持绑定到 HA `scene.*` 或 `script.*`；展示全部已同步的 HA 场景与脚本（支持置顶与一键触发）。
- 新增「自动化」视图：展示全部 `automation.*` 启停开关、上次触发时间与手动触发入口。

### M6：跨模块联动与全链路验收
- `web/src/pages/Overview.tsx`：接入真实室内温湿度摘要、置顶设备 L1 快捷开关、安防/离线/耗材告警。
- `web/src/pages/Travel.tsx`：出行前自动检查当前未关设备与门窗/门锁状态。
- `server/src/agent/*`：将实时家居摘要（房间环境、开启中设备、可用场景/脚本、冰箱库存）注入 AI 上下文，开放 `control_home` / `apply_scene` / `trigger_script` 动作建议，并在前端采纳时强制走 L2 `HomeConfirmation` 确认。

### V1–V2：小米音箱双向语音与衣食住行全链路（Phase 2）
- 详见独立规格文档 [voice-integration-plan.md](./voice-integration-plan.md)。
- **V1**：落地 `POST /api/voice/v1/chat/completions`（直接承接 `yes999zc/home-mate` 的 LLM / Master Brain 委派）+ `POST /api/voice/ingress`（承接免拆机 XiaoAI Bridge / HA Automation Webhook），实现控设备/查状态快路径与房间消歧。
- **V2**：接入 HA 小爱音箱 TTS 下行播报，打通衣/食/住/行/支全域语音调度、L2 15 秒短会话口头确认与 L3 App 强确认推送。

---

## 5. Phase 3：仿 HomeSense 2D/3D 空间建模与就地控设备（S1 → S3）

> 本期范围已确认聚焦：**户型图导入 + 2D/3D 房间建模 + 家具/设备摆位 + 灯光反馈 + 就地控设备**（不含摄像头流与本机视觉姿态检测）。

### 5.1 新增数据模型（家庭共享，不进 `privateModels`）

```prisma
model HomeLayout {
  id           String   @id
  name         String                       // 方案名称，如「默认户型」
  active       Boolean  @default(false)     // 是否为当前生效展示方案
  version      Int      @default(1)         // 乐观锁版本号（防多端覆盖）
  layoutJson   String   @default("{}")      // 标准化房间/墙体/门窗/家具/设备3D坐标与灯光参数 JSON
  floorplanId  String   @default("")        // 关联导入的户型底图（PNG/JPG/WebP，存于私有数据目录）
  updatedAt    DateTime @updatedAt
}
```

### 5.2 S1：共享布局模型 + 户型图导入标定 + 2D 交互平面图
- 新增 `shared/homeLayout.ts`：定义前后端共用户型模型校验（房间多边形轮廓防自交、米制尺寸、门窗开口、家具与设备位置/朝向/灯具照射参数、版本号校验）。
- 后端 `server/src/routes/homeLayout.ts`：方案列表/保存（CAS 版本校验）/切换/复制/JSON 导入导出、底图上传与读取接口。
- 前端支持：
  - 导入 PNG/JPG/WebP 户型图并在图上两点拉线进行米制标尺校准；
  - 无底图时可从 HA `HomeArea` 一键生成初始示意房间布局；
  - **2D 平面兼容视图**：点击房间平滑聚焦、展示设备实时点位与温湿度徽标，无 WebGL2 或手机单手操作时直接可用。

### 5.3 S2：Three.js 3D 房间建模 + 家具与设备摆位 + 编辑/浏览分离
- 前端引入轻量 Three.js 渲染模块 `web/src/components/home3d/`（按需重绘、离屏暂停、状态原位更新，减少 GPU 占用）。
- **浏览态与编辑态严格分离**：
  - 浏览态：全屋鸟瞰 / 点击房间聚焦 / 俯视与环绕切换，点击设备仅触发真实控制或详情抽屉；
  - 编辑态：修改房间轮廓与层高、沿墙拖动门窗/推拉门/开放通道、切换地板材质与配色、从分类家具库（沙发/茶几/床/桌椅/柜体/绿植）摆放并调整尺寸/旋转/颜色、放置 HA 设备外观并绑定 `entityId`；编辑态任何操作绝不触发真实设备。
- 草稿与容错：所有编辑先进入前端草稿栈，支持 **撤销 / 重做（Undo/Redo）** 与版本冲突提醒，保存前不改线上生效方案。

### 5.4 S3：3D 灯光实时光斑反馈 + 空间内就地控制 + 方案导入导出
- **灯光实时光斑反馈**：在编辑态可配置灯具照射范围、亮度系数与朝向；浏览态根据 HA 实时回读的开关、亮度与色温/RGB 更新 3D 空间光斑（重点房间与其余已开灯回路均保留可见光照反馈）。
- **空间内就地快捷控制**：点选 3D/2D 空间中的设备标记即可弹出紧凑就地浮层——灯/风扇直接开关与调亮度、窗帘开/停/合与 25%/50%/75% 快捷开度、空调 +/- 目标温度、影音播放与音量，复杂参数一键展开统一 `DeviceDetailDrawer`，滑杆严格区分拟设值与 HA 回读值。
- **方案备份与迁移**：支持导出/导入 `ai-life-home-layout-v1` JSON 文件（本地校验格式与大小、展示摘要确认后建立可撤销草稿，不自动覆盖已有方案）。

### 5.5 全链路验收
- 每阶段执行 `npm --prefix server test`、`npm --prefix web run lint`、`npm --prefix web run build`；
- 在局域网连接真实 Home Assistant + 小爱音箱（`home-mate` 或免拆机桥）完成：实时同步 → 3D/2D 就地控制 → 语音控设备与衣食住行安排全链路实测。
