# Docker 部署

在安装了 Docker Engine 和 Docker Compose v2 的机器上，从项目根目录启动个人工作台。

```sh
docker compose up --build -d --wait
```

打开 [127.0.0.1:1117](http://127.0.0.1:1117)，首次启动时创建管理员账号。镜像包含生产版网页和 API，SQLite 数据保存在 Compose 的 `data` 命名卷。容器启动时会初始化数据库并执行现有迁移。

```sh
docker compose ps
docker compose logs -f app
docker compose down
```

`down` 会保留数据卷。更新时先[备份数据库](#备份与恢复)，把部署目录更新到目标 Git 提交，再运行 `docker compose up --build -d --wait`。镜像里的网页来自构建时的源码，本地开发服务器上的修改需要同步到部署目录才会进入镜像。

如果浏览器或已安装的 PWA 仍显示旧界面，联网打开一次应用，让浏览器检查更新，然后关闭该地址下的所有标签页和 PWA 窗口，再重新打开。

## 配置与访问

可在运行 Compose 前设置环境变量。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `AI_LIFE_BIND_HOST` | `127.0.0.1` | 宿主机监听地址。仅本机或反代访问保持默认；若需局域网内的 `home-mate` 音箱或 Home Assistant Webhook 直连语音网关，可设为 `0.0.0.0`（务必先在应用内创建管理员账号并启用 Voice API Key）。 |
| `AI_LIFE_WEB_PORT` | `1117` | 宿主机发布端口。与本地开发端口冲突时可改为 `12117` 等。 |
| `AI_LIFE_TZ` | `Asia/Shanghai` | 工作台服务时区。 |
| `AI_LIFE_SHORTCUT_TOKEN` | 空 | 开启 [iOS 快捷指令记餐](ios-meal-shortcut.md) 的令牌。 |
| `AI_LIFE_LEGACY_PASSWORD` | 空 | 迁移仍在使用公开默认密码的旧管理员账号时设置的新密码。迁移后可移除变量并重建容器。 |
| `WEATHER_URL` | 空 | 可选的自定义天气来源。 |

默认端口只发布到宿主机的 `127.0.0.1`。手机或其他机器可通过宿主机上的受控 HTTPS 反向代理访问。代理将网页和 `/api` 转发到同一个端口，保留原始 `Host` 并设置 `X-Forwarded-Proto: https`；为保证家居实时推送（`GET /api/home/events` SSE）生效，反向代理需关闭响应缓冲（例如 Nginx 设置 `proxy_buffering off;`）。从外部提供访问前先在本机创建管理员账号。手机端步骤见[安装与离线打包清单](mobile-pwa.md)。

容器内的 `127.0.0.1` 指向容器本身。接入运行在宿主机的 Ollama 时，在工作台的模型设置填写 `http://host.docker.internal:11434/v1`；接入同一局域网的 Home Assistant 时，填写局域网地址（如 `http://192.168.x.x:8123`，服务端会自动建立 WebSocket 实时订阅与 SSE 推送）。如果 Home Assistant 或模型服务也在容器中，可使用双方所在 Docker 网络中的服务名。

### 3D 户型数据与语音网关（home-mate / 小米音箱）

- **3D 户型与底图持久化**：2D/3D 户型方案（`HomeLayout`）、上传的 PNG/JPG/WebP 户型底图（`HomeFloorplanImage`）、家居实体偏好与语音别名均保存在 `data` 命名卷的 SQLite 数据库中，随下方标准备份脚本一并备份恢复，无需额外挂载目录。
- **接入 `yes999zc/home-mate` 或小爱桥**：在设置页「语音助手与小米音箱接入」生成 Voice API Key 后，将 `home-mate` 的 LLM / Master Brain 地址设为 `http://<宿主机局域网IP>:1117/api/voice/v1`（模型 `ai-life-butler`），或将小爱桥 / HA Automation Webhook 指向 `/api/voice/ingress`。

## 备份与恢复

运行中的工作台可以在线备份。以下命令会在宿主机当前目录写入 `ai-life-backup.sqlite`，若同名文件已存在会停止。备份可能包含模型密钥和家居令牌，请保存在私有位置。

```sh
(
  umask 077
  set -C
  docker compose run --rm --no-deps -T app sh -ec '
    backup_dir=$(mktemp -d)
    node /app/scripts/database.mjs backup data/personal.sqlite "$backup_dir/personal.sqlite" >&2
    cat "$backup_dir/personal.sqlite"
  ' > ai-life-backup.sqlite
)
```

恢复前停止工作台，再将备份传入临时容器。首次迁移本地安装时，可使用[本地备份步骤](../README.md#备份恢复与旧库迁移)产生的 SQLite 备份。

```sh
docker compose stop app &&
docker compose run --rm --no-deps -T app sh -ec '
  umask 077
  restore_dir=$(mktemp -d)
  cat > "$restore_dir/backup.sqlite"
  node /app/scripts/database.mjs restore "$restore_dir/backup.sqlite" data/personal.sqlite --replace
' < ai-life-backup.sqlite &&
docker compose up -d --wait
```

若目标库已存在，恢复命令会在数据卷内保留替换前的回滚副本，并输出其路径。
