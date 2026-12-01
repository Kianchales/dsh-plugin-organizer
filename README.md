# dsh-plugin-organizer（插件分类管理）

把市场里两个互不重叠的插件合并成一个 bundle：**分类页签**（`dsh-plugin-groups` 的能力）+ **插件管家**（`dsh-plugin-manager` 的能力），共享同一份插件清单。

> **一个维度就够**：早期版本同时有「分组（单选）」和「标签（多选）」，两套语义重叠、用户要记两次。现在**标签即分类**，一个插件可以贴多个标签，筛选、卡片、按标签分组列示全部围绕这一套。

- 目标 DSH：`>=0.2.2-rc.1 <0.3.0`（本机 0.2.2-rc.5）
- 状态：**已安装（symlink 到本目录），改动重启 DSH 生效**

## 一、它长在哪里

| 位置 | 插槽 | 干什么 |
| --- | --- | --- |
| 侧边栏「插件」页 | `plugins.tab` | **主入口**：已安装插件列表上的「分类」页签，按标签筛/分组 |
| 设置 → 插件（页签） | `settings.plugins.tab` | 同一份视图，藏在设置页里 |
| 设置 → 插件（分节） | `settings.section` | 「插件分类管理」管家页：标签注册表 + 同一份列表 |

三个入口注册在**独立 try/catch** 里，一个插槽坏掉不会连带打掉其他。

## 二、功能

1. **标签（＝分类，多选）**：内置 6 个（MCP / 市场 / 界面 / 会话 / 运维 / 工具）。首次打开时按包名/描述正则给一个**初始标签**（`tagSource = auto`），一旦你手工改过就再也不会被规则覆盖（`tagSource = manual`）。自动结果不写盘，只做显示。
2. **四列表格**：中文名 / 英文名（别称）+ 版本 / 作者 / 标签，一个插件占一行。点 ▾ 展开才出现编辑区。
3. **资料覆盖**：中文名、别称、作者都可改，只存用户覆盖值，不改包本身。
4. **备注**：每个插件一条，最长 500 字，失焦/回车才写盘。
5. **搜索**：顶部搜索框匹配中文名 / 包名 / 别称 / 作者 / 描述 / 备注 / 标签名。
6. **筛选与分组**：标签卡片（带计数）点选即筛；「按标签分组」开关改成一段段分标签列示。一个插件多标签会出现在多个组里。
7. **标签管理**：新建 / 改名 / 删除。删除会级联把该标签从所有插件上摘掉。
8. **状态**：区分「正常启用」「你在补丁层停用」「所属 bundle 停用」「包缺失」四种来源，不是简单的开关。
9. **一键启停**：改 profile 的 `cordis.patch.yml`。默认只返回**计划**（改哪一行、update 还是 append、文件末 14 行预览），必须 `confirm: true` 才落盘。
10. **Agent 工具** `plugin_organizer`：`action = state | pluginTags | tag | note | meta | toggle`，与界面走同一套实现。

## 三、安装

```bash
# 方式一：DSH 内置（推荐）
# plugin_manager install_bundle，target 指向本目录
# 方式二：CLI
dsh plugin --profile desktop add "D:\dsh-project\dsh自身相关\dsh-plugin-organizer"
```

**本机已装**：`dsh.profile.bundles` 里有 `dsh-plugin-organizer`，规格是 `link:D:/dsh-project/dsh自身相关/dsh-plugin-organizer`（symlink，改源码即时可见）。

- **宿主侧代码（`lib/index.js`、`lib/store.js` 等）改动必须彻底退出 DSH 再启动** —— ESM 模块已在进程里驻留，热改不生效。
- **客户端代码（`lib/client.js`）** 由 DSH 启动时 compose 一次并缓存，同样需要重启。

## 四、验证清单

1. 侧边栏「插件」页出现「分类」页签；设置里出现「插件分类管理」分节。
2. 列表一行一个插件，四列（中文名 / 英文名+版本 / 作者 / 标签）对齐；点 ▾ 展开编辑区。
3. 顶部标签卡片显示计数，「全部」= 插件总数。
4. 给某插件贴两个标签 → 刷新后仍在（`~/.dsh/plugin-organizer/state.json` 的 `pluginTags`）。
5. 改中文名 / 别称 / 作者 → 刷新后仍在（`state.json` 的 `meta`）。
6. 新建标签 → 出现在卡片行；删除标签 → 从所有插件上消失。
7. 点「停用」→ 出现行内确认条 → 确认后 `cordis.patch.yml` 里该条目多一行 `disabled: true`，同时生成 `.bak-*` 备份。
8. 停用后界面状态变成「你在补丁层停用」，再点「启用」应能删掉该 `disabled:` 行。
9. `GET http://127.0.0.1:<当前端口>/api/dsh-plugin-organizer/state` 返回 JSON；非回环地址访问应得 403 `loopback-only`。
10. agent 侧：`plugin_organizer({ action: "state" })` 应返回同一份清单。

## 五、边界与风险

- **只写一个文件**：`<profile>/cordis.patch.yml`。不碰 `package.json`、不跑包管理器、不删任何文件。
- **原子写**：先备份 `<file>.bak-<ISO>`，再写临时文件 + rename 替换。
- **行级改写**：只动顶层条目（缩进 0）的直接子行，保留手写注释和顺序；不用 YAML lib dump 重排整份文件。
- **包名白名单**：写盘前校验 `^(@scope/)?name$` 形式，拒绝路径穿越。
- **回环围栏**：所有端点只接受 127.0.0.1 / ::1 来源。
- **核心 bundle 不算「包缺失」**：`@deepseek-ai/*` 由 DSH 自带、不在 profile 的 `node_modules` 里，界面标「随 DSH 安装」而不是报红。
- **合并的代价**：两个上游仓库的更新不会自动进来；插槽故障域变宽（已用独立 try/catch 缓解）。

## 六、文件结构

```
dsh-plugin-organizer/
├── package.json          # dsh.bundle.patch + dsh.client（inject 4 个客户端服务）
├── cordis.patch.yml      # 插入 plugin-organizer 这一行
├── icon.svg
├── locale/{zh,en}.json   # meta.title / meta.description / meta.detail
└── lib/
    ├── index.js          # 宿主：6 条路由 + plugin_organizer 工具
    ├── http.js           # 回环围栏、方法白名单、JSON 读写
    ├── inventory.js      # 读 profile 磁盘 -> 插件清单（含子插件归父）
    ├── store.js          # state.json 读写（v3 单维度：标签即分类）
    ├── patchfile.js      # cordis.patch.yml 的计划/落盘
    └── client.js         # 三个插槽 + 全部 React 组件
```
