<h1><img src="assets/readme/hero.svg" alt="AI Life · 生活管家" width="1200" /></h1>

AI Life 是一个本机运行的生活工作台。每天在同一页看穿搭、饮食、家居、行程和预算，也可以用一句话生成跨模块的安排，核对后再采纳。

[快速体验](#快速体验) · [功能一览](#功能一览) · [个人模式](#个人模式) · [Docker 部署](#docker-部署) · [项目文档](#项目文档)

![AI Life 演示模式的今日概览，包含天气与穿搭、衣食住行卡片、AI 建议和本月账本](assets/readme/overview.webp)

*「今日概览」实机截图，使用演示数据。*

## 快速体验

在 macOS 或 Linux 上安装 Node.js 24 和 npm，然后运行：

```sh
git clone https://github.com/zhouStar7/ai-life.git
cd ai-life
npm run setup
npm run dev:demo
```

打开 [127.0.0.1:1118](http://127.0.0.1:1118)。演示库会自动填充示例数据，无需登录或配置模型。按 Ctrl+C 可同时停止页面和 API。

在顶栏点「今天想安排什么？」，选中「今天上海降温下雨，我要去参加一个技术交流会」。演示会给出雨天穿搭、午餐、离家场景、行李和差旅预算建议。顶栏搜索也可以用 ⌘K 或 Ctrl+K 打开。

## 功能一览

| 模块 | 可以做什么 |
| --- | --- |
| **衣 · 衣橱** | 根据天气看穿搭建议，从订单文字或照片生成衣物草稿，保存前检查相似单品。 |
| **食 · 饮食** | 从常用餐食或一句话估算开始，核对份量后记餐，查看热量和营养目标。 |
| **住 · 家居** | 接入 Home Assistant 后同步设备、绑定场景。确认设备动作后可逐项查看执行结果。 |
| **行 · 出行** | 从铁路短信或航班邮件生成行程草稿，复用打包模板，集中查看穿搭、行李和预算。 |
| **支 · 支出** | 按月份和衣食住行分类统计，金额精确到分。导入微信或支付宝 CSV 时先核对重复和待补全项，再确认入账。 |

在「设置」配置 Ollama 或 OpenAI 兼容模型后，可使用自由文本安排、照片识衣和账单截图识别。发送前界面会显示处理位置。自由文本安排会把输入和衣食住行支摘要发送到所配置的模型，按下「采纳」才应用建议。涉及 Home Assistant 的设备操作需要单独确认。

## 个人模式

在同一个仓库根目录运行 `npm run dev`，打开 [127.0.0.1:1117](http://127.0.0.1:1117) 并创建管理员账号。管理员可添加成员。衣橱、饮食、行程和账单按成员隔离，天气、模型和 Home Assistant 配置由管理员维护。

| 模式 | 页面端口 | API 端口 | SQLite 数据库 |
| --- | --- | --- | --- |
| 演示 `npm run dev:demo` | `1118` | `8788` | `server/data/demo.sqlite` |
| 个人 `npm run dev` | `1117` | `8787` | `server/data/personal.sqlite` |

两个模式默认只监听本机回环地址。手机安装和离线打包清单需要手机可访问的受控 HTTPS 地址和生产构建，步骤见[手机安装与离线打包清单](docs/mobile-pwa.md)。

### 备份、恢复与旧库迁移

升级前先备份个人库。备份可能包含模型密钥和家居令牌，请保存在私有位置。

```sh
npm run db:backup -- server/data/personal.sqlite server/data/personal-backup.sqlite
```

旧版本使用 `server/data/ai-life.sqlite`。首次启动新个人库前，先备份旧库，再恢复到新路径。启动后核对流水、衣物和行程数量。

```sh
npm run db:backup -- server/data/ai-life.sqlite server/data/legacy-backup.sqlite
npm run db:restore -- server/data/legacy-backup.sqlite server/data/personal.sqlite
```

目标库已存在时，先停止使用该库的服务，再在恢复命令末尾加 `--replace`。工具会输出替换前的回滚副本路径。需要回滚时，停止服务并以该副本为源文件恢复。

从旧分支升级时，启动会迁移原有个人记录和成员数据。若旧版 `xingyu` 账号仍使用公开默认密码，启动会使旧凭据和会话失效。可在个人模式启动时设置 `AI_LIFE_LEGACY_PASSWORD` 为 6–72 个字符的新密码，迁移后移除此变量。已使用自定义密码的账号照常登录。

## Docker 部署

安装 Docker Engine 和 Docker Compose v2 后，在项目根目录运行以下命令。

```sh
docker compose up --build -d --wait
```

打开 [127.0.0.1:1117](http://127.0.0.1:1117) 创建首个账号。SQLite 数据保存在命名卷，可随容器重建保留。端口配置、宿主机 Ollama、HTTPS 访问和数据迁移见 [Docker 部署指南](docs/docker.md)。

## 项目文档

工作台前端使用 React、TypeScript 和 Vite。本机 API 使用 Hono，通过 Prisma 读写 SQLite。

- **产品与设计** · [功能需求](docs/requirements.md) · [视觉与导航规范](docs/design-system.md) · [静态设计稿](designs/README.md) · [交互原型](ai-life-designs/README.md)
- **使用与集成** · [iOS 快捷指令记餐](docs/ios-meal-shortcut.md) · [只读 MCP 服务](server/mcp/README.md) · [支出分类口径](docs/spending-taxonomy.md)
- **项目记录** · [优化方案和分期验收](docs/optimization-plan.md) · [可行性分析](docs/feasibility-analysis.md)
