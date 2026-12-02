# UI 风格方案（待选）

> 交互与结构不动，只换「皮肤」。五个方案共用同一份 DOM，所以选哪个都不影响已有的
> 右键菜单、批量操作、标签管理逻辑。
> 可交互预览：[`ui-preview.html`](./ui-preview.html)（点「选这个」会记录你的选择；`#light` 直接打开浅色）。

---

## 先说约束

1. **只能内联样式** —— 组件通过 `window.__ModuleLoader__` 加载，不引 UI 库、不引 CSS 框架，也不带样式文件。
2. **深浅色都要成立** —— 颜色只能走 CSS 变量，且必须带兜底色（变量缺失时不能崩成黑底黑字）。
3. **要和宿主同呼吸** —— DSH 自己是克制的编辑器风；插件越像宿主，越不像外挂。
4. **顺带修一个旧账** —— 现在用的 `--dsw-alias-fg-primary` / `-bg-secondary` / `-border-primary` / `-accent-primary` 这些名字**不在 DSH 官方 token 清单里**（官方只有 14 个：`--dsw-alias-bg-base|bg-layer-1|bg-layer-2|bg-overlay|border-l1|border-l2|brand-primary|label-primary|label-secondary|state-{error,idle,success,warn}-primary` 与 `--dsw-specific-sidebar-fill`）。有兜底色所以不崩，但切主题时不会跟着变。无论选哪个方案，这一项都建议一起修。

改动范围：`lib/client.js` 的 `C`（10 行）与 `S`（约 150 行）两个常量，加少量组件结构微调；不碰数据、接口与测试骨架。

---

## 五个方案

| | 方案 | 参考 | 一句话 | 改动量 |
|---|---|---|---|---|
| **A** | 克制极简 | [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui) / Vercel | 低饱和、发丝线、高密度，强调色只在「选中」出现 | 重写 `S`，结构不动 |
| **B** | Fluent 2 | [Microsoft Fluent 2](https://fluent2.microsoft.design/design-principles) | 卡片行 + 柔和投影 + 8px 圆角，层级靠 elevation | 重写 `S` + 行容器加包裹 |
| **C** | Material 3 Expressive | [M3 Expressive](https://m3.material.io/blog/building-with-m3-expressive) | 大圆角、填充 chip、tonal 容器，最「现代」 | 重写 `S` + 组件结构 |
| **D** | 瑞士网格 | Swiss / Editorial | 零圆角、可见网格线、等宽大写小标题 | 重写 `S` + 表头结构 |
| **E** | Bento 卡片 | [Bento Grid](https://www.xenotixlabs.com/blog/bento-box-ui-design-2025-complete-guide-to-modular-interfac/) | 每个插件一张卡、两列铺开 | 重写 `S` + 列表改 grid |

### A · 克制极简（推荐）

- **特征**：4px 间距栅格；行高 28px；描边 `1px rgba(…,.08)`；除浮层外**不用阴影**；标签不画底色，只有彩色圆点 + 文字；强调色仅用于主按钮、选中态、焦点环。
- **为什么适合这里**：22 行插件列表，密度就是可用性。Linear 那套的做法是把「装饰」压到零、把「层级」交给字重与留白，深色下尤其稳。
- **代价**：因为几乎没有装饰，**排版必须准**（对齐、行高、字重）—— 这是最难的一步，但也是最能拉开差距的一步。
- **落地要点**：选中 = `accent` 8% 底 + `1px accent` inset ring；hover = 背景提亮一档；禁用行 = `opacity .7` 但**不要**整行变灰（会看不清标签颜色）。

### B · Fluent 2

- **特征**：每行一张卡（8px 圆角 + 三级 elevation）；选中时左侧 3px 强调条；hover 轻微抬升；需要「acrylic」感的半透明浮层。
- **优点**：层次最清楚，行与行不会糊在一起；适合以后加更多列。
- **代价**：卡片行会让一行多占 10px 高，22 个插件要多滚一屏；深色下阴影很容易脏。

### C · Material 3 Expressive

- **特征**：外容器 22px 圆角、行卡 14px；chip 填充式（选中是实心药丸）；tonal 色阶分层；有状态层（state layer）与动效。
- **优点**：最有「新产品」气质，标签 chip 是全场最好看的。
- **代价**：和 DSH 的克制作风差得最远，容易显得像嵌进来的第三方面板；动效要额外处理 `prefers-reduced-motion`。

### D · 瑞士网格

- **特征**：零圆角、可见网格线、等宽大写小标题、大留白；数字用 tabular-nums。
- **优点**：信息感最强，像一份排版讲究的清单；插件多的时候扫读最快。
- **代价**：最「硬」，和小屏幕/窄面板兼容性最差（网格线一多容易碎）。

### E · Bento 卡片

- **特征**：每个插件一张卡，两列（或自适应）铺开；组头是一个大数字 + 眉标。
- **优点**：插件少时非常好看，一屏看完。
- **代价**：20 个以上就要滚很久；行内对比（作者、版本、标签）会被挤掉，信息密度最低。

---

## 我的建议

**选 A，吸收 B 的两个细节**：

1. 浮层（右键菜单、下拉、提示条）用一级阴影 —— 这是我们唯一真正需要「浮起来」的地方；
2. 焦点可见性做足（`:focus-visible` 用 2px accent ring），因为现在已经有 `Tab` / `↑↓` / `Shift+F10` 的键盘路径，键盘用户必须看得见自己在哪。

理由：A 的改动最小、深色最稳、和 DSH 最像一家人；B 的卡片会让列表变长，C/D/E 都会让插件「看起来像另一个产品」。

---

## 下一步

你选定后我会按这个顺序做：

1. 先把 `C` 的变量名换成 DSH 官方 token（带兜底色），这一步独立、可单独验证；
2. 再重写 `S`，逐组件对照预览稿；
3. 加一条「视觉回归」测试：断言颜色变量只来自白名单、不出现硬编码 hex（标签色除外）；
4. 深色 + 浅色各截一张图，贴进 README。
