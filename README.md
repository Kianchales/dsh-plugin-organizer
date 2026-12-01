# dsh-plugin-organizer（插件分类管理）

把市场里两个互不重叠的插件合并成一个 bundle：**分类页签**（`dsh-plugin-groups` 的能力）+ **插件管家**（`dsh-plugin-manager` 的能力），共享同一份插件清单。

> **一个维度就够**：早期版本同时有「分组（单选）」和「标签（多选）」，两套语义重叠、用户要记两次。现在**标签即分类**，一个插件可以贴多个标签，筛选、卡片、按标签分组列示全部围绕这一套。

- 目标 DSH：`>=0.2.2-rc.1 <0.3.0`（本机 0.2.2-rc.5）
- 当前版本：`0.4.0`
- 状态：**已安装（junction 到本目录），改动重启 DSH 生效**

> **标签交互对齐 [WH3-Mod-Manager](https://github.com/Shazbot/WH3-Mod-Manager)**：分类是用户自定义的有序注册表、每个分类一色、组头带彩色徽章与计数、整组一键启停。差异只有一处 —— 我们用 ↑/↓ 排序而不是拖拽（不引入拖拽库，键盘也能用）。打标签本身照 WH3 的做法做成**右键菜单**，不用先点 ▾ 展开再进选择器。

## 一、它长在哪里

| 位置 | 插槽 | 干什么 |
| --- | --- | --- |
| 侧边栏「插件」页 | `plugins.tab` | **主入口**：已安装插件列表上的「分类」页签，按标签筛/分组 |
| 设置 → 插件（页签） | `settings.plugins.tab` | 同一份视图，藏在设置页里 |
| 设置 → 插件（分节） | `settings.section` | 「插件分类管理」管家页：标签注册表 + 同一份列表 |

三个入口注册在**独立 try/catch** 里，一个插槽坏掉不会连带打掉其他。

## 二、功能

1. **标签（＝分类，多选）**：内置 6 个（MCP / 市场 / 界面 / 会话 / 运维 / 工具）。首次打开时按**关键词打分**给 0–2 个初始标签（`tagSource = auto`）：包名权重 3、描述权重 1，总分达 3 才入选，同分按注册表顺序。一旦你手工改过就再也不会被规则覆盖（`tagSource = manual`）；**手工清空 = 明确标为未分类**（`tagSource = manual-empty`），同样不会被自动规则重新贴回去。自动结果不写盘，只做显示。
2. **调色板与排序**：每个标签可选 12 色调色板中的一色（`slate / blue / sky / teal / emerald / lime / amber / orange / red / rose / fuchsia / purple`），点色块即时生效；标签顺序用 ↑/↓ 调整，顺序**决定分组视图里组的先后**，也是备份清单的排列依据。颜色与顺序都存在 `state.json` 的 `tags` 里，照 WH3 的「分类是注册表数据、不是显示偏好」。
3. **四列表格**：中文名 / 英文名（别称）+ 版本 / 作者 / 标签，一个插件占一行。点 ▾ 展开才出现编辑区。
4. **资料覆盖**：中文名、别称、作者都可改，只存用户覆盖值，不改包本身。
5. **备注**：每个插件一条，最长 500 字，失焦/回车才写盘。
6. **搜索**：顶部搜索框匹配中文名 / 包名 / 别称 / 作者 / 描述 / 备注 / 标签名。
7. **筛选与分组**：标签卡片（带计数）点选即筛；「按标签分组」开关改成一段段分标签列示。一个插件多标签会出现在多个组里。组头（照 WH3 的 `ModListCategoryHeader`）带**同色徽章 + `停用 N/M` 计数 + 折叠箭头 + 整组启停**，未分类永远排第一组；挂着已删除标签的插件归入「其它」组，绝不从列表里消失。
8. **标签管理**：新建（可选色）/ 改名 / 改色 / 排序 / 删除。删除会级联把该标签从所有插件上摘掉。
9. **状态**：区分「正常启用」「你在补丁层停用」「所属 bundle 停用」「包缺失」四种来源，不是简单的开关。
10. **一键启停**：改 profile 的 `cordis.patch.yml`。默认只返回**计划**（改哪一行、update 还是 append、文件末 14 行预览），必须 `confirm: true` 才落盘。
11. **批量操作**：勾选若干插件（表头可全选当前可见项）后，底部出现操作条 —— **批量写标签**（追加 / 移除 / 覆盖为，一次写入）与**批量启停**（同样带二次确认，整批只备份一次、只写一次 `cordis.patch.yml`）。单次上限 100 个。组头的「整组启停」复用同一条批量通道。
12. **备案清单导出**：一键生成 Markdown（按标签顺序分组、未分类单列、含版本/作者/状态/备注/标签），可下载 `.md` 或复制全文。
13. **右键打标签**：**右键任意插件行**直接弹出标签菜单 —— 注册表里的标签全部列出，已打上的带 ✓，点一下即打上 / 取消，不用先点 ▾ 展开。菜单还会带上「清空标签」与「启用/停用」；若该行在批量勾选里，动作自动作用到**整批勾选**。菜单项带标签颜色圆点。走宿主自带的 `@deepseek-ai/dsh-client-ui-context-menu`（自定义 target `plugin`），不自己造浮层，所以与宿主菜单的键盘（Shift+F10 / 菜单键）、焦点与关闭逻辑完全一致。菜单动作统一走批量端点，一次写入、只留一份 `.bak`。
14. **Agent 工具** `plugin_organizer`：`action = state | pluginTags | tag | note | meta | toggle`，与界面走同一套实现。`tagAction` 支持 `create / rename / delete / color / reorder`。批量操作与右键菜单目前只在界面提供。

## 三、安装

```bash
# 方式一：DSH 内置（推荐）
# plugin_manager install_bundle，target 指向本目录
# 方式二：CLI
dsh plugin --profile desktop add "D:\Git-data\dsh-project\dsh-plugin-organizer"
```

**本机已装**：`dsh.profile.bundles` 里有 `dsh-plugin-organizer`，规格是 `link:D:/Git-data/dsh-project/dsh-plugin-organizer`（junction，改源码即时可见）。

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
11. 勾选 3 个插件 → 批量写标签（追加「运维」）→ 三个插件都多出该标签，刷新后仍在。
12. 勾选 2 个插件 → 批量停用 → 点确认后 `cordis.patch.yml` 里两条各多一行 `disabled: true`，且**只生成一个** `.bak-*` 备份。
13. 点「导出备案清单」→ 预览按标签分组；下载的 `.md` 打开后中文正常、未分类插件在单独一节。
14. 展开标签管理 → 点另一个色块 → 该标签的徽章、标签卡、组头**同时变色**；刷新后仍是新色（`state.json` 的 `tags[].color`）。
15. 点 ↑/↓ 调整标签顺序 → 「按标签分组」时组的先后跟着变；刷新后顺序仍在。
16. 打开「按标签分组」→ 每个组头有彩色徽章与 `停用 N/M` 计数 → 点箭头能折叠 → 点组头按钮能整组启停（确认后 `cordis.patch.yml` 一次改多条、**只生成一个** `.bak-*`）。
17. **右键任意插件行** → 弹出标签菜单：已打的标签带 ✓ 且带同色圆点；点一个未打的标签 → 提示「已添加标签…」，列表/计数/分组同步更新。
18. 右键一个已打的标签 → 取消它；右键「清空标签」→ 该插件标签清空且**不会被自动规则贴回去**（`tagSource` 变成 `manual-empty`）。
19. 勾选 2 个插件 → 右键其中**任意一个** → 菜单首项显示「共 2 个」，点标签作用于两个插件。
20. 右键菜单里点「停用」→ 确认后 `cordis.patch.yml` 相应条目多一行 `disabled: true`，`.bak-*` 只有一个。
21. 右键行后用键盘 `Shift+F10` 也能打开菜单（焦点落在该行上时）。

## 五、边界与风险

- **只写一个文件**：`<profile>/cordis.patch.yml`。不碰 `package.json`、不跑包管理器、不删任何文件。
- **原子写**：先备份 `<file>.bak-<ISO>`，再写临时文件 + rename 替换。
- **行级改写**：只动顶层条目（缩进 0）的直接子行，保留手写注释和顺序；不用 YAML lib dump 重排整份文件。
- **包名白名单**：写盘前校验 `^(@scope/)?name$` 形式，拒绝路径穿越。
- **回环围栏**：所有端点只接受 127.0.0.1 / ::1 来源。
- **核心 bundle 不算「包缺失」**：`@deepseek-ai/*` 由 DSH 自带、不在 profile 的 `node_modules` 里，界面标「随 DSH 安装」而不是报红。
- **内置 bundle 的疑问点仍显示灰点**：内置包的状态点跟随其真实 `enabled`（正常启用为绿）；「内置」是身份不是异常，由卡片徽章单独标注。
- **批量写标签一次落盘**：勾选 N 个插件只做一次 `state.json` 读改写，不会出现改了一半的状态。
- **批量启停同样只备份一次**：N 个插件的改动折叠进同一份 `cordis.patch.yml` 文本，`applyToggle` 只调用一次。
- **整组启停走的是批量端点**：组头不是新通道，因此同样「一次备份、一次写入」，组里有多少插件都一样。
- **颜色是白名单**：`normalizeTagColor` 只认调色板里的 id 名或 hex，其余一律回落灰 —— 防止借颜色字段把任意字符串写进 `state.json`。0.2.0 用过的三个旧自定义色会在读盘时迁移到最接近的调色板颜色，不会变灰。
- **折叠状态不落盘**：分组折叠只是阅读辅助，刷新后回到全展开，不写进 `state.json`。
- **右键菜单依赖宿主服务**：注册的是自定义 target 家族 `plugin`（target 值只是 `{ name, names }` 这样的不可变标识），与宿主会话 / 工作区菜单互不干扰。`useContextMenu` 没注进来时退回自己的 `onContextMenu`，右键仍能开菜单；服务整个不可用则右键没有反应，其余功能不受影响。
- **菜单里的写操作全部走批量端点**：一个插件算「长度 1 的批量」，因此右键改标签/启停同样是「一次写入、一份 `.bak`」。
- **菜单数据来自视图**：菜单贡献在 `apply()` 里注册、拿不到 React 状态，所以各视图渲染时把最新清单同步进 `menuBridge.state`；菜单写完广播 `plugin-organizer:changed`，所有挂着的视图一起重拉。极端情况下（视图一次都没渲染过）菜单只有启停项可用。
- **合并的代价**：两个上游仓库的更新不会自动进来；插槽故障域变宽（已用独立 try/catch 缓解）。

## 六、文件结构

```
dsh-plugin-organizer/
├── package.json          # dsh.bundle.patch + dsh.client（inject 5 个客户端服务，含 context-menu）
├── cordis.patch.yml      # 插入 plugin-organizer 这一行
├── icon.svg
├── locale/{zh,en}.json   # meta.title / meta.description / meta.detail
├── docs/PLAN.md          # 迭代方案（Phase 0–3）
├── test/                 # node --test，76 个用例
│   ├── autotag.test.js       # 打分制多标签归类
│   ├── normalize.test.js     # 标签/备注/资料规范化
│   ├── tag-color.test.js     # 调色板白名单与旧色迁移
│   ├── reorder.test.js       # 标签排序（宽松不丢标签）
│   ├── grouping.test.js      # 分组分桶（未分类在前、不漏人）
│   ├── markdown.test.js      # 备案清单导出
│   ├── pluginmenu.test.js    # 右键菜单内容与手势绑定
│   ├── patch-layer.test.js   # patch 行级改写
│   ├── bulk-toggle.test.js   # 批量启停折叠为一次写入
│   ├── routes.test.js        # 8 条路由全部注册
│   └── store.test.js         # state.json 读写与迁移
└── lib/
    ├── index.js          # 宿主：8 条路由 + plugin_organizer 工具
    ├── http.js           # 回环围栏、方法白名单、JSON 读写
    ├── inventory.js      # 读 profile 磁盘 -> 插件清单（含子插件归父）
    ├── store.js          # state.json 读写（v3 单维度：标签即分类）
    ├── patchfile.js      # cordis.patch.yml 的计划/落盘（含批量）
    └── client.js         # 三个插槽 + 全部 React 组件
```

## 七、开发

```bash
node --test          # 全部测试（必须从项目根跑，不要传目录参数）
```

> 注意：Windows 上 `node --test test/` 会报 `Cannot find module`，直接不带参数即可自动发现 `test/**/*.test.js`。
