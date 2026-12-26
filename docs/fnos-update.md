# 飞牛 OS 首次配置与恢复

适用范围为独占 Docker Compose 项目 `ai-life` 的单个 `app` 服务。需要 Linux、Python 3.10+（含 sqlite3）、Git、GNU cp、Docker Engine 和 Compose v2。仅支持个人模式，SQLite 为容器内 `/app/server/data/personal.sqlite`，媒体位于同目录下的 `media`，允许 media 单独挂载。只允许本应用写这两个目录。其他路径、共享写入、多副本或不同项目名需先人工适配，不要直接使用。

## 一次性接入

1. 安排维护窗口，先独立冷备。核对现有容器的 Compose 项目标签、服务、完整源码提交、实际镜像 ID、数据卷和媒体挂载源。确认旧镜像含本页和更新接口。提交必须来自受信任的 `zhouStar7/ai-life` 主分支。宿主机须能通过 HTTPS 只读获取该仓库。私有仓库凭据只交宿主 Git 凭据管理器，禁止写入 URL、镜像、状态和日志。保护 main 审核权限，更新器信任该分支的构建脚本。
2. 使用管理员管理的专用目录 `/var/lib/ai-life-updater`，权限 0700。将本仓库的 `scripts/fnos_update.py` 安装到该目录，脚本、部署文件和状态均仅管理员可写。保留现有部署的 compose.yaml 和受保护的 .env，确保相对路径已换为原挂载的绝对路径，命名卷仍绑定原卷，端口和环境原样保留。不要用候选源码里的 Compose 文件覆盖现有部署。核对该目录所在分区足以保存源码、镜像及至少两份数据和媒体。
3. 在宿主机创建专属空系统组 `ai-life-update`（GID 不能为 `0` 或 `1000`，且不加入任何宿主成员，例如 `groupadd --system ai-life-update`），记下其数字 GID（`getent group ai-life-update`）。更新服务会用该专属组控制 `/run/ai-life`（`0750`）与 `update.sock`（`0660`），并通过 `SO_PEERCRED` 校验调用方 PID（见下方进程规则）、UID（`1000`）及容器 `GroupAdd` 包含该专属组。
4. 在 `/var/lib/ai-life-updater` 创建两个文件，替换下方镜像名、专属组 GID 和 40 位基线。先将实际旧镜像 ID 标记为 `ai-life-managed:initial`。不要对未知基线猜测版本。

`active.json` 是 Compose 覆盖文件，保留只读目录挂载与专属组 `group_add`。容器内 node 用户 UID 应为 1000。保留默认 `init: true` 时，Node 必须是运行中 app 的 docker-init 直接子进程，并与其共享 PID 命名空间。宿主更新服务须能读取对应 /proc 进程信息。关闭 init 时只允许容器首进程。两种配置均须保留镜像 CMD 的 exec node。不要挂载 Docker 套接字或宿主部署目录。

```json
{"services":{"app":{"image":"ai-life-managed:initial","group_add":["替换为ai-life-update的数字GID"],"volumes":[{"type":"bind","source":"/run/ai-life","target":"/run/ai-life","read_only":true}]}}}
```

`status.json` 记录版本、进度和结果。

```json
{"current":"替换为当前源码完整提交","busy":false,"phase":"等待查版"}
```

5. 将下列服务安装为宿主机的 ai-life-update.service，使用系统服务管理器启用并启动。宿主 Docker 访问权等同管理员权限。仅允许可信管理员管理此服务，禁止将套接字映射到网络。首次启动须先创建运行目录，再重建应用。宿主重启后确认容器挂载仍指向同一运行目录。

```ini
[Unit]
After=docker.service network-online.target
Requires=docker.service
[Service]
WorkingDirectory=/var/lib/ai-life-updater
ExecStart=/usr/bin/python3 /var/lib/ai-life-updater/fnos_update.py
Restart=on-failure
UMask=0077
[Install]
WantedBy=multi-user.target
```

6. 在部署目录使用 `docker compose -p ai-life -f compose.yaml -f active.json config --quiet` 检查语法，私下核对解析后的挂载和镜像。确认无误后以相同前缀执行 `up -d --no-build --no-deps --pull never app`。后续始终带上 active.json，否则可能误挂旧卷。不要执行 down -v。用 `docker top "$(docker compose -p ai-life -f compose.yaml -f active.json ps -q app)" -eo pid,ppid,comm` 核对 node 的父进程为 docker-init（默认配置），再进入设置的系统更新页确认版本。若查版失败，先核对进程关系、专属组和 /proc 可读性，禁止放宽套接字权限。服务启动及每小时查版，展示最近 12 条提交标题，仅接受管理员确认的完整目标提交。无自动安装。

## 更新与恢复

安装时暂停外部访问和其他写入直到结果明确。拉取或构建失败不切换容器。停服后保留旧镜像、原始卷、release 目录下的 manifest.json、rollback.json、backup-data 和可选 backup-media。检查 SQLite 完整性后，先用临时无网络隔离容器（`--network none`，不继承端口、网络、更新套接字和宿主凭据）在副本卷上执行启动迁移与健康检查，通过后再以 `--no-start` 预建切流容器并启动切流。服务中断时等待重连并刷新设置。状态文件在宿主机，应用重启不清空。

隔离迁移、隔离健康检查或切流前预建容器失败时，自动使用该次 rollback.json 指向的旧镜像和未修改的原始卷重建。一旦进入切流启动边界（`exposed=true`），容器可能已承接新写入，此时若启动超时或后续健康检查失败，更新器不会自动回滚覆盖新卷，而是保留当前卷并锁定安装（`blocked=true`）交由管理员人工核对，确保回退不丢写。恢复失败或宿主进程在更新中中断同样会锁定安装。此时停止更新服务和应用，按 status.json 中的 recovery 找到同一 release，核对 manifest.json 的 current、镜像 ID 与实际卷。未进入停写阶段时先核实当前容器未变。已进入停写阶段且确认无新写入时，可将匹配的 rollback.json 复制为 active.json，使用上面的启动命令恢复；若已过 `exposed=true` 边界，须先检查候选卷数据后再决定保留或合并。如果原卷损坏，先从同一次 backup-data 和 backup-media 分别复制到新目录并保留所有权，在恢复覆盖文件中按对应容器路径挂载副本。切勿混用不同批次。健康和数据核对通过后，将 status.json 重建为上述初始格式并填写已恢复版本，再启动更新服务。不要清理正在挂载的数据目录或仍需回退的镜像及备份。

本地回归可运行 `python3 -B scripts/test_fnos_update.py -v`。该测试使用临时 SQLite 和媒体，模拟 Git、Docker 和健康结果。上线前仍需在非生产飞牛设备验证挂载权限、构建、升级、故障注入、恢复及断电后的人工接管。

## 已部署主机更新宿主脚本

应用更新不会替换宿主服务。确认没有更新正在执行、没有待处理的恢复任务后，以管理员身份在可信版本的源码根目录执行以下命令，保留原有配置和状态文件。

```sh
install -o root -g root -m 0700 scripts/fnos_update.py /var/lib/ai-life-updater/fnos_update.py &&
systemctl restart ai-life-update.service
systemctl is-active ai-life-update.service
journalctl -u ai-life-update.service -n 30 --no-pager
```

重新打开系统更新页确认版本。官方镜像中的 Node 主进程可显示为 `MainThread` 或 `node`。若日志提示 `Node executable mismatch`，请核对容器内的 `/usr/local/bin/node` 与实际运行文件是否一致。若提示 `cannot verify process identity`，检查宿主服务对进程的 /proc 访问权限。
