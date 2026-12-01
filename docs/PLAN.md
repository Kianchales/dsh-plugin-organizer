# dsh-plugin-organizer 下一轮开发方案

> 状态：**待确认**（用户已选定四项范围：工程兜底 / 修自动归类 / 批量操作 / 界面细节）
> 目标版本：`0.1.0` → `0.2.0`（自动归类行为变更属 minor，不是 patch）
> 日期：2026-12-01

---

## 零、先决条件与已核实事实

| 事实 | 结论 |
| --- | --- |
| `git` | 可用，`git version 2.55.0.windows.3` |
| `node` / `npm` / `pnpm` | **不在 PATH**。可用绝对路径 `C:\Users\Kian_\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`（v24.21.0） |
| 测试框架 | Node 24 内置 `node:test` + `node:assert`，**零依赖**，无需装包 |
| 项目 VCS | 当前**不是 git 仓库**，改坏了无法回退 |
| 内置 bundle 源码 | 在 `D:\Programs\DeepseekHarness\resources\app.asar\dsh\node_modules\@deepseek-ai\<pkg>`；外部 node 读不到（asar 是虚拟路径），但**宿主进程内的 `fs` 能读**（`read` 工具已成功读出 `dsh-web-app/locale/zh.json`） |
| 安装方式 | profile `desktop` 的 `node_modules/dsh-plugin-organizer` 是 symlink → 本目录，改源码即所见；**宿主与 client 代码均需重启 DSH 生效** |

---

## 一、工程兜底（Phase 0）

### 1.1 初始化 git

在 **`D:\dsh-project\dsh自身相关\dsh-plugin-organizer`** 单独 `git init`（不含上级目录里的 25 个 `_*.mjs` 探针脚本）。

`.gitignore`：

```gitignore
node_modules/
*.bak-*
state.json
.DS_Store
Thumbs.db
*.log
```

> 注意：`*.bak-*` 是 `patchfile.js:140` 写出的补丁备份，不应入库。

**基线提交**：`chore: 初始化仓库并提交 0.1.0 基线`，把当前全部源码原样入库 —— 之后任何改动都能 `git diff` / `git revert`。

### 1.2 测试（`node:test`，零依赖）

新建 `test/` 目录，优先覆盖**纯函数**（安全性最高、收益最大）：

| 测试文件 | 覆盖对象 | 为什么先测它 |
| --- | --- | --- |
| `test/store.test.js` | `normalizeTagId` / `normalizeNote` / `normalizeTags` / `normalizeMeta` / `autoTagsFor` / `migrateFromV2` | 输入清洗是防御面，规则改动全靠它兜住 |
| `test/patchfile.test.js` | `rewritePatch` / `assertSafePackageName` | **最高风险**：直接改写用户的 `cordis.patch.yml`。必须验证：只动顶层条目、保留注释、重复调用幂等、`disabled` 子行增删正确、非法包名拒绝 |
| `test/inventory.test.js` | `parsePatchRows` / `shortName` / `overrideFor`（经 `readProfileInventory`） | 用 `test/fixtures/` 假 profile 验证子插件归父、内置包不报红 |
| `test/http.test.js` | `endpoint()` 的回环围栏与方法白名单 | 用假 req/res 断言非回环得 403 `loopback-only`、错方法得 405 |

`package.json` 加：

```json
"scripts": {
  "test": "node --test",
  "test:watch": "node --test --watch"
}
```

> **已实测的坑**：`node --test test`（给目录参数）在 Windows 上会报
> `Error: Cannot find module '...\test'` —— Node 把目录当成了入口模块。
> 正确写法是从项目根跑**不带参数**的 `node --test`（自动发现 `test/**/*.test.js`），
> 或显式给 glob：`node --test "test/*.test.js"`。两者均已验证通过。
>
> 本机验证命令：
> `& "C:\Users\Kian_\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" --test`

### 1.3 顺手清理

`package.json:14-15` 的 `"./icon"` 键**重复了两次**，删掉一行。

---

## 二、修自动归类误判（Phase 1）

### 2.1 问题复现（已实测）

```
dsh-windows-mcp    -> mcp   ✅ 正确
dsh-config-manager -> mcp   ❌ 应为 ops
dsh-market-pro     -> mcp   ❌ 应为 market
```

根因：`lib/store.js:24-31` 的 `DEFAULT_TAGS` 中 `mcp` 排第一、正则 `/(mcp|windows-mcp)/` 过宽，而 haystack 把 **description 也算进去**；`autoTagsFor`（`lib/store.js:223-228`）命中首条即 `return`，因此只可能产出**一个**标签 —— 与「标签即分类、可多个」的产品定位直接矛盾。

### 2.2 改法：分级打分 + 允许多标签

把 `rule` 单正则改成「名字权重 3 / 描述权重 1 / 阈值 3」：

```js
// 名字命中才算定性（3 分）；描述命中只作加权（1 分），单靠描述到不了阈值。
const THRESHOLD = 3;
const MAX_TAGS = 2;
```

`autoTagsFor(plugin)` 改为**返回数组**（内部 API，调用方只有 `lib/index.js:104` 与本方案新增的测试）。

「描述」侧用更严格的短语模式（如 `/\bmcp servers?\b/`），避免 `config-manager` 里一句 "MCP bridge support" 就被判成 MCP 类。

### 2.3 预期效果（已在真实 22 个插件上离线跑通）

| 插件 | 现状 | 改后 |
| --- | --- | --- |
| `dsh-config-manager` | mcp ❌ | **ops** ✅ |
| `dsh-market-pro` | mcp ❌ | **market** ✅ |
| `dsh-cost-meter` | session ❌ | **ops** ✅ |
| `dsh-sessions-manager` | session | **session + ops**（多标签生效） |
| `@deepseek-ai/dsh-web-app` | 未分类 | **ui** |
| `@xmanrui/dsh-im` | ui | 未分类 |
| 其余 16 个 | — | 不变 |

计数变化：`mcp 3→1`、`market 2→3`、`ops 2→5`、`session 5→4`。**22 个中归类变化 6 个**，且每一处都是变好或中性。

> 有 3 个仍落在「未分类」（`dsh-base`、`dsh-experimental-auto-review`、`@xmanrui/dsh-im`）。它们确实不属于现有 6 类中任何一类 —— 保留「未分类」是诚实的结果，用户可用第 2.4 节的清空能力或批量打标签处理。

### 2.4 附带修复：让「手工清空」成为可能

当前 `lib/index.js:223` 在标签数组为空时 `delete state.pluginTags[name]`，而 `store.js:99-107` 只认「有值时才是 manual」—— 于是**用户永远无法取消自动标签**（删光后会立刻被规则重新贴上）。

改法：
- 写侧：`state.pluginTags[name] = tags`（**保留空数组**，不再 delete）；
- 读侧：`if (Array.isArray(stored)) return { tags: kept, source: 'manual' }` —— 空数组即「我确认它没有分类」。

这样「未分类」才是一个可保存的用户意图，而不是规则的回潮。

---

## 三、批量打标签 / 批量启停（Phase 2）

### 3.1 先重构：让补丁改写可链式

`lib/patchfile.js:58` 的 `rewritePatch(text, input)` 已是**纯函数**（text → text）。批量启停只需把 N 次改写折叠到同一份文本上，最后**一次备份 + 一次写入**：

```js
export async function planToggleBatch(profileDir, inputs) { /* 折叠 rewritePatch */ }
```

`applyToggle(plan)` 形状不变即可复用（`plan.nextText` 已是全部结果）—— 避免「改 10 个插件写 10 次文件、留 10 份备份」的灾难。

### 3.2 新端点（两条，仍守同一套围栏）

| 端点 | 请求体 | 行为 |
| --- | --- | --- |
| `POST /api/dsh-plugin-organizer/bulkTags` | `{ plugins: string[], tags: string[], mode: 'add'\|'remove'\|'replace' }` | 一次改多个插件的标签 |
| `POST /api/dsh-plugin-organizer/bulkToggle` | `{ plugins: string[], enabled: boolean, confirm?: boolean }` | 不带 `confirm` 只返回 **N 条计划汇总**；带 `confirm: true` 才落盘 |

护栏：`plugins` 数组上限 100、去重、逐个校验必须存在于当前清单（否则整体 400，不做半套）。

### 3.3 界面

在 `FilterBar` 下方加**批量操作条**（仅在有勾选时出现）：

- 每行左侧加勾选框；表头勾选框 = 全选 / 反选；
- 「选择当前筛选结果」按钮（先筛选再批量打标签，这是最常用的真实路径）；
- 批量打标签：选标签 → 加 / 减 / 覆盖；
- 批量启停：**必须**走二次确认条，且确认条上如实显示「将改写 N 个条目，备份 1 份」。

---

## 四、界面细节（Phase 3）

### 4.1 内置 bundle 中文名

`lib/inventory.js:170-186` 对 `@deepseek-ai/*` 直接 `shortName()` 兜底 → 显示成 `base` / `web-app`。改为：

1. 从 `process.env.DSH_INSTALL_DIR` 推出 scope 目录（`...\node_modules\@deepseek-ai`）；
2. 复用已有的 `readDisplayName()` 读 `<scope>/<pkg>/locale/zh.json` 的 `meta.title` 与 `meta.description`；
3. **读不到就静默回退**到现在行为（不新增红点、不报错）—— asar 可读性属于运行时能力，不能假设必然成立。

效果：`dsh-base` → 「共享核心」、`dsh-web-app` → 「Web 应用运行支持」等（以实际 locale 为准）。

> 该能力需重启 DSH 后验证。若不可读，界面与今天完全一致，属安全降级。

### 4.2 导出备案清单

`D:\dsh-project\dsh自身相关\插件备案清单.md` 是 2026-11-28 手写的 12 条，现已过时（22 个）。改为**从界面一键导出**：

- 纯前端生成 Markdown（不再加端点，零写盘风险）；
- 内容：插件名 / 中文名 / 版本 / 作者 / 标签 / 启停状态 / 备注，按标签分组；
- 用 `Blob` + `a[download]` 下载；**同时**在下方 textarea 里显示全文，桌面端下载被拦时可手工复制。

### 4.3 卡片视觉（最小改动）

- 内置 bundle 加「随 DSH 安装」徽章（`badge.builtin` 已有字典键，`client.js:388` 已在用，但卡片上未渲染）；
- 未分类行左侧状态点用中性灰，避免与「已停用」混淆。

---

## 五、提交计划（每步可独立回退）

| # | 提交 | 触及文件 |
| --- | --- | --- |
| 0 | `chore: 初始化仓库并提交 0.1.0 基线` | `.gitignore` |
| 1 | `chore: 移除 package.json 中重复的 ./icon 导出` | `package.json` |
| 2 | `test: 用 node:test 补齐 store/patchfile/inventory/http 单测` | `test/**`, `package.json` |
| 3 | `fix: 自动归类改为分级打分并支持多标签` | `lib/store.js`, `lib/index.js` |
| 4 | `fix: 允许手工清空标签（空数组即明确未分类）` | `lib/store.js`, `lib/index.js` |
| 5 | `feat: 内置 bundle 从安装目录读取中文名与说明` | `lib/inventory.js` |
| 6 | `refactor: 抽出可链式的批量补丁计划` | `lib/patchfile.js` |
| 7 | `feat: 批量打标签与批量启停端点` | `lib/index.js`, `lib/http.js` |
| 8 | `feat: 界面批量操作条 + 导出备案清单` | `lib/client.js`, `locale/*.json` |
| 9 | `docs: README 与 CHANGELOG 更新到 0.2.0` | `README.md`, `CHANGELOG.md` |

---

## 六、验证方式（每阶段都要过）

1. **单测**：`node --test test` 全绿（目标 ≥ 25 个断言组）。
2. **回归**：`GET http://127.0.0.1:9744/api/dsh-plugin-organizer/state`
   - `counts.mcp === 1`（不再误吸）
   - `dsh-config-manager` 的 `tags === ['ops']`
3. **补丁层安全**（最关键，必须手工验）：
   - 先 `copy cordis.patch.yml cordis.patch.yml.manual-bak`；
   - 批量启停 2 个插件 → 确认只生成 **1 份** `.bak-*`、注释与排版未乱、`diff` 只多两处 `disabled:`；
   - 再反向操作 → 文件回到原样（幂等）；
   - 确认无误后删除手工备份。
4. **界面**：三个入口（`plugins.tab` / `settings.plugins.tab` / `settings.section`）均正常，批量操作条只在勾选时出现。
5. **重启后**验证内置 bundle 中文名是否生效（asar 可读性）。

---

## 七、风险与边界

| 风险 | 缓解 |
| --- | --- |
| 自动归类是**行为变更** | 只影响 `tagSource === 'auto'` 的插件；手工标签永不被覆盖；版本号升 `0.2.0` 并在 CHANGELOG 说明 |
| 批量启停可能一次改坏多处 | 默认 `confirm` 才落盘、单次备份、plan 可先预览、上限 100 |
| asar 读不到 | 静默回退，界面与今天一致 |
| 无 npm/pnpm | 测试用 `node --test`，零依赖，绝对路径可跑 |
| 改完需重启 DSH | 每阶段结束提示重启，不承诺热更新 |

---

## 八、本轮**不做**的事（明确排除）

- ❌ 不做插件市场 / 安装 / 卸载（那是 `dshmarket`、`dsh-market-pro` 的领域）
- ❌ 不重构客户端为构建产物（继续用 `__ModuleLoader__` 老式打包，改动面最小）
- ❌ 不改 `state.json` 的 v3 结构版本号（本次改动向后兼容，无需 v4）
- ❌ 不碰上级目录里的 25 个 `_*.mjs` 探针脚本
