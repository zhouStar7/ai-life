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
| `AI_LIFE_WEB_PORT` | `1117` | 宿主机回环端口。与本地开发端口冲突时可改为 `12117` 等。 |
| `AI_LIFE_TZ` | `Asia/Shanghai` | 工作台服务时区。 |
| `AI_LIFE_SHORTCUT_TOKEN` | 空 | 开启 [iOS 快捷指令记餐](ios-meal-shortcut.md) 的令牌。 |
| `AI_LIFE_LEGACY_PASSWORD` | 空 | 迁移仍在使用公开默认密码的旧管理员账号时设置的新密码。迁移后可移除变量并重建容器。 |
| `WEATHER_URL` | 空 | 可选的自定义天气来源。 |

默认端口只发布到宿主机的 `127.0.0.1`。手机或其他机器可通过宿主机上的受控 HTTPS 反向代理访问。代理将网页和 `/api` 转发到同一个端口，保留原始 `Host` 并设置 `X-Forwarded-Proto: https`。从外部提供访问前先在本机创建管理员账号。手机端步骤见[安装与离线打包清单](mobile-pwa.md)。

容器内的 `127.0.0.1` 指向容器本身。接入运行在宿主机的 Ollama 时，在工作台的模型设置填写 `http://host.docker.internal:11434/v1`。Linux 上宿主服务需监听容器可访问的地址。如果 Home Assistant 或模型服务也在容器中，可使用双方所在 Docker 网络中的服务名。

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
