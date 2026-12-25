# 离线食谱库

日常运行使用仓库内的成品。Node 24 首次请求时把公共文本载入独立的 SQLite 内存库，建立 FTS5 逐字短语索引与标准食材索引，随后切为只读。每次最多返回 18 道。库存通过本次查询参数传入，不保存到索引。全局搜索和成员快照只读取私有食谱。系统菜谱收藏或排进计划后复制成个人记录，后续版本不会覆盖个人修改。

## 重建

在仓库根目录使用以下命令，两个参数分别指向已有的本地 Git 数据源。构建读取指定提交，不读取工作树。生成缩略图时使用本机 FFmpeg 9.1，线上运行不需要它。

```sh
server/node_modules/.bin/tsx server/buildRecipes.mts "$EVERYDAY_FOOD" "$HOW_TO_COOK"
```

- Jiayu-zheng1/EveryDay_Food 取 4f378a3721189a3d22bd8b6e8c06f27779af60e1。仅白名单 TypeScript 文件参与构建。入口移除 meishichina-import（9,786 道）、lxj-home-a/b/c 和 lxj-extra（138 道）以及二次导入的 HowToCook。禁止使用聚合 meals.json。自有候选 1,137 道，去重后保留 1,117 道。
- Anduin2017/HowToCook 取 060a7433067336951686c23c9c9c0cf0bc87a32b。读取 dishes 下 374 份非模板 Markdown，按标准菜名和重合食材去重后保留 284 道。使用小于 2 MiB 的同名或标记成品、摆盘的图片，生成 113 张最长 320×240 的 JPEG。配图均来自 HowToCook，缺图显示菜名首字。
- 输出位于 server/src，分别为 recipes.ndjson、recipeCovers.json、recipes.LICENSE。首次导入和更新都需复核来源、协议、数量及去重差异，再执行服务端测试。更换提交前须重新审查白名单和排除批次。
- 食材数量按原文解析，模糊量保留备注。营养为估算值，按食材类别和家用单位估重，来源有热量时用于校准，按蛋白质、碳水每克 4 kcal 和脂肪每克 9 kcal 校验。批量配方、油炸及非标准单位应先核对份量。扣库仅处理明确数量和相同单位，按到期日优先，跳过已过期和状态型库存。
