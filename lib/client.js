/**
 * dsh-plugin-organizer —— 浏览器侧。
 *
 * 一个工厂里注册两个视图，共用同一份「本机 17 条端点」：
 *   1. settings.section        → 设置页「插件分类管理」分节（管家页：分组/备注/启停）
 *   2. settings.plugins.tab    → 插件页「分类」页签（按组浏览，组内也能量启停）
 *
 * 纪律（均来自真机教训，别改）：
 *   · 每个 `ctx.slots.inject` 各自 try/catch —— 一个槽位注册失败不许打挂另一个；
 *   · 组件不 import 宿主 UI 基元包，只用 `require("react")` + createElement + 内联样式；
 *   · 显示层与写入层分离：启停默认只拿「计划」，必须用户在确认条上点确认才带 confirm:true。
 */

window.__ModuleLoader__.load({
    id: "dsh-plugin-organizer",
    factory: (require) => {
        var module = { exports: {} };
        var exports = module.exports;

        const React = require("react");
        const h = React.createElement;

        const NS = "plugin-organizer";
        const API_PATH = "/api/dsh-plugin-organizer";
        /**
         * 新建标签的默认色。与 `lib/store.js` 的 `DEFAULT_TAGS` / `normalizeTagColor` 兜底色一致，
         * 改这里必须同步改那边 —— 否则新建标签的预览色和落盘色会对不上。
         */
        const TAG_DEFAULT_COLOR = "#8a8a8a";

        /* --------------------------------------------------------------- 语言 */

        const DICT = {
            zh: {
                "section.label": "插件分类管理",
                "tab.label": "分类",
                "title": "插件分类管理",
                "subtitle": "给已安装插件打标签（标签就是分类，一个插件可以有多个），写备注，一键启停。启停会修改插件配置，并自动备份原文件。",
                "profile.dir": "清单来源",
                "profile.updated": "最后修改：{time}",
                "refresh": "刷新清单",
                "note.placeholder": "加一句备注，例如「设置页增强，停用后丢失 X」",
                "note.saved": "备注已保存",
                "note.unsaved": "还没保存",
                "enable": "启用",
                "disable": "停用",
                "status.enabled": "已启用",
                "status.disabledByYou": "你在配置里停用的",
                "status.disabledByBundle": "被所属插件包停用",
                "badge.client": "有界面",
                "badge.children": "子插件：{n}",
                "badge.missing": "包缺失",
                "badge.builtin": "随 DSH 安装",
                "confirm.title": "确认{action}「{name}」？",
                "confirm.body": "会修改插件的启用配置，原文件会自动备份。一般立即生效，个别情况需要重启 DSH。",
                "confirm.ok": "确认{action}",
                "confirm.cancel": "取消",
                "done.toggle": "已{action}「{name}」。原文件已备份，需要时可以还原。",
                "filter.all": "全部",
                "filter.untagged": "未分类",
                "col.cnName": "中文名",
                "col.enName": "英文名或别称",
                "col.author": "作者",
                "col.tags": "标签",
                "tag.title": "标签",
                "tag.hint": "标签就是分类，一个插件可以有多个。点卡片筛选，也可以按标签分组显示。",
                "tag.namePlaceholder": "标签名，例如「界面增强」",
                "tag.create": "新建标签",
                "tag.rename": "改名",
                "tag.save": "保存",
                "tag.delete": "删除",
                "tag.deleteConfirm": "删除「{name}」？这个标签会从所有插件上移除。",
                "tag.none": "未分类",
                "tag.saved": "标签已保存",
                "tag.add": "标签",
                "tag.groupBy": "按标签分组",
                "tag.auto": "自动归类",
                "tag.manual": "手工标注",
                "tag.color": "颜色",
                "tag.colorHint": "点一下色块就换色，立刻生效。",
                "tag.reordered": "标签顺序已保存",
                "tag.created": "已新建「{name}」",
                "tag.renamed": "已改名为「{name}」",
                "tag.deleted": "已删除「{name}」",
                "tag.moveUp": "上移",
                "tag.moveDown": "下移",
                "group.count": "{off}/{total} 已停用",
                "group.toggleAll": "整组启用或停用",
                "group.collapse": "折叠分组",
                "group.expand": "展开分组",
                "meta.edit": "编辑资料",
                "meta.cnName": "中文名",
                "meta.alias": "英文名或别称",
                "meta.author": "作者",
                "meta.save": "保存资料",
                "meta.saved": "资料已保存",
                "search.placeholder": "搜索名称、作者、标签、备注…",
                "search.clear": "清除搜索",
                "search.category": "类别",
                "search.resultCount": "找到 {n} 个",
                "empty.state": "这里还没有已安装的插件。",
                "empty.search": "没有匹配的插件。",
                "loading": "正在读取清单…",
                "error": "加载失败",
                "error.profile": "找不到 profile 目录。可以在插件配置里指定 profileDir，或设置环境变量 DSH_PROFILE_DIR。",
                "busy": "处理中…",
                "tab.hint": "按标签浏览已安装插件。点行尾 ▾ 可以打标签、改资料、写备注；启停需要再确认一次。",
                "bulk.picked": "已选 {n} 个",
                "bulk.pickedHidden": "已选 {n} 个，其中 {hidden} 个不在当前筛选里",
                "bulk.selectVisible": "选中这 {n} 个",
                "bulk.selectAll": "全选",
                "bulk.clear": "取消选择",
                "bulk.tagMode": "操作",
                "bulk.add": "追加",
                "bulk.remove": "移除",
                "bulk.replace": "改为",
                "bulk.added": "追加",
                "bulk.removed": "移除",
                "bulk.replaced": "改为",
                "bulk.pickTag": "选择标签…",
                "bulk.applyTag": "应用到所选",
                "bulk.toggleHint": "整批启停",
                "bulk.confirmTitle": "确认{action}这 {n} 个插件？",
                "bulk.confirmBody": "这 {n} 个插件会一次改完，只备份一份原文件。一般立即生效，个别情况需要重启 DSH。",
                "bulk.confirmOk": "确认{action}",
                // 批量「替换标签」是覆盖写：原来挂着的标签会被整份抹掉，且没有撤销。
                // 只在作用于多个插件时才要求二次确认（单个插件改动范围小，保持顺手）。
                "bulk.replaceConfirmTitle": "确认用「{tag}」覆盖这 {n} 个插件的标签？",
                "bulk.replaceConfirmBody": "这 {n} 个插件原有的标签会被整份替换，不能撤销。",
                "bulk.tagDone": "已给 {n} 个插件{action}标签「{tag}」",
                "bulk.toggleDone": "已{action}这 {n} 个插件。原文件已备份，需要时可以还原。",
                "export.title": "导出备案清单",
                "export.hint": "按标签分组生成 Markdown，只在本机生成，不会改动任何文件。",
                "export.download": "下载 .md",
                "export.copy": "复制全文",
                "export.copied": "已复制",
                "menu.hint": "右键插件行即可打标签",
                "menu.batch": "已选 {n} 个插件",
                // 右键菜单第一行先说清作用范围：单选时只动这一行，勾选里右键时
                // 动整批。以前只有多选才有一条计数，单选时用户看不出「只动这一行」。
                "menu.scopeBatch": "以下操作作用于已选的 {n} 个插件",
                "menu.scopeSingle": "以下操作只作用于这一行",
                "menu.clearTagsConfirm": "确认清空这 {n} 个插件的标签",
                "menu.toggleConfirmOne": "确认{action}「{name}」",
                "menu.toggleConfirmMany": "确认{action}这 {n} 个插件",
                "menu.noTags": "还没有标签，可以在这里新建",
                "menu.clearTags": "清空标签",
                "menu.tagged": "已给 {n} 个插件{verb}标签「{tag}」",
                "menu.added": "添加",
                "menu.removed": "移除",
                "menu.failed": "没有生效，请再试一次",
                "menu.newTagTitle": "输入标签名，回车新建并打上",
                "menu.newTagPlaceholder": "新标签名…",
                "menu.newTagAdd": "新建并打上",
                "menu.newTagDone": "已新建「{tag}」，并给 {n} 个插件打上",
                "menu.newTagReused": "「{tag}」已经有了，已给 {n} 个插件打上",
                "menu.newTagEmpty": "输入标签名后回车",
                "menu.tagHint": "右键标签可改名、改色、删除",
                "menu.tagRenameTitle": "输入新名字，回车保存",
                "menu.tagRenamePlaceholder": "标签名…",
                "menu.tagRenamed": "已改名为「{name}」",
                "menu.tagColor": "改颜色",
                "menu.tagDelete": "删除标签",
                "menu.tagDeleteConfirm": "确认删除「{name}」",
                "menu.tagDeleted": "已删除「{name}」",
                "menu.remove": "卸载插件",
                "menu.removeConfirm": "确认卸载「{name}」",
                "menu.removeDone": "已卸载「{name}」，重启 DSH 后生效",
                "menu.removeBlocked": "这个插件不能卸载",
                "menu.tags": "标签",
                "col.index": "序号",
                "sort.tip": "点击按这一列排序",
                "sort.manual": "回到手工顺序",
                "menu.tagMissing": "这个标签已经不在了",
                "tag.colorSaved": "颜色已更新",
                "bulk.selectNone": "取消全选",
                "plugins.one": "个插件",
                "plugins.many": "个插件",
                "preset.button": "预设",
                "preset.title": "预设快照",
                "preset.hint": "把当前的启停、标签、备注、名字整份存下来，需要时一键恢复。",
                "preset.namePlaceholder": "快照名字，例如「日常」",
                "preset.save": "存一份",
                "preset.saved": "已存下「{name}」",
                "preset.empty": "还没有快照",
                "preset.restore": "恢复",
                "preset.rename": "改名",
                "preset.delete": "删除",
                "preset.deleted": "已删除「{name}」",
                "preset.deleteConfirm": "确认删除「{name}」",
                "preset.diffTitle": "恢复「{name}」会改动",
                "preset.diffLine": "启用 {on}、停用 {off} · 标签变化 {tags} · 备注 {notes} · 名字 {meta}",
                "preset.noDiff": "和现在完全一样，不用恢复",
                "preset.confirm": "确认恢复",
                "preset.restored": "已恢复「{name}」",
                "backup.button": "备份",
                "backup.title": "备份与恢复",
                "backup.hint": "导出本插件的配置（标签、备注、名字、快照、目录源、顺序）。导入只增不删。",
                "backup.export": "导出 JSON",
                "backup.import": "导入…",
                "backup.previewTitle": "导入会新增",
                "backup.previewLine": "标签 {tags} · 指派 {pluginTags} · 备注 {notes} · 名字 {meta} · 快照 {presets} · 目录源 {sources}",
                "backup.confirm": "确认导入",
                "backup.done": "导入完成",
                "backup.bad": "这不是本插件导出的文件",
                "catalog.title": "双语目录",
                "catalog.hint": "给插件补上中英文名字和一句话说明。来源按顺序叠加，后面的覆盖前面的。",
                "catalog.size": "当前有 {n} 条目录",
                "catalog.add": "加一个源",
                "catalog.sourceId": "源 id（小写字母数字短横线）",
                "catalog.sourceTarget": "绝对路径或 http(s) 地址",
                "catalog.remove": "移除",
                "catalog.builtin": "内置",
                "catalog.error": "没读到",
                "drag.hint": "拖动可排序",
                "drag.saved": "顺序已保存",
                "common.close": "收起",
            },
            en: {
                "section.label": "Plugin Organizer",
                "tab.label": "Categories",
                "title": "Plugin Organizer",
                "subtitle": "Tag installed plugins (a tag is a category — a plugin can have several), keep notes, and toggle them. Toggling edits the plugin config and backs up the original file first.",
                "profile.dir": "Inventory from",
                "profile.updated": "Last updated: {time}",
                "refresh": "Refresh",
                "note.placeholder": "Add a note, e.g. \"settings UI extras\"",
                "note.saved": "Note saved",
                "note.unsaved": "Unsaved",
                "enable": "enable",
                "disable": "disable",
                "status.enabled": "enabled",
                "status.disabledByYou": "disabled by you",
                "status.disabledByBundle": "disabled by its package",
                "badge.client": "has UI",
                "badge.children": "sub-plugins: {n}",
                "badge.missing": "package missing",
                "badge.builtin": "bundled with DSH",
                "confirm.title": "Really {action} \"{name}\"?",
                "confirm.body": "This edits the plugin config and backs up the original file first. It usually applies right away; occasionally DSH needs a restart.",
                "confirm.ok": "{action} now",
                "confirm.cancel": "Cancel",
                "done.toggle": "\"{name}\" is now {action}d. The original file is backed up.",
                "filter.all": "All",
                "filter.untagged": "Uncategorized",
                "col.cnName": "Chinese name",
                "col.enName": "English name or alias",
                "col.author": "Author",
                "col.tags": "Tags",
                "tag.title": "Tags",
                "tag.hint": "A tag is a category; a plugin can have several. Click a card to filter, or group the list by tag.",
                "tag.namePlaceholder": "Tag name, e.g. UI extras",
                "tag.create": "New tag",
                "tag.rename": "Rename",
                "tag.save": "Save",
                "tag.delete": "Delete",
                "tag.deleteConfirm": "Delete \"{name}\"? It will be removed from every plugin.",
                "tag.none": "Uncategorized",
                "tag.saved": "Tags saved",
                "tag.add": "Tags",
                "tag.groupBy": "Group by tag",
                "tag.auto": "auto-tagged",
                "tag.manual": "manual",
                "tag.color": "Colour",
                "tag.colorHint": "Click a swatch to recolour — it applies immediately.",
                "tag.reordered": "Tag order saved",
                "tag.created": "Created \"{name}\"",
                "tag.renamed": "Renamed to \"{name}\"",
                "tag.deleted": "Deleted \"{name}\"",
                "tag.moveUp": "Move up",
                "tag.moveDown": "Move down",
                "group.count": "{off}/{total} off",
                "group.toggleAll": "Enable or disable every plugin in this group",
                "group.collapse": "Collapse group",
                "group.expand": "Expand group",
                "meta.edit": "Edit info",
                "meta.cnName": "Chinese name",
                "meta.alias": "English name or alias",
                "meta.author": "Author",
                "meta.save": "Save info",
                "meta.saved": "Info saved",
                "search.placeholder": "Search name, author, tags, notes…",
                "search.clear": "Clear search",
                "search.category": "Category",
                "search.resultCount": "Results: {n}",
                "empty.state": "No plugins installed here yet.",
                "empty.search": "No plugins match your search.",
                "loading": "Reading inventory…",
                "error": "Could not load",
                "error.profile": "Profile directory not found. Set profileDir in the plugin config, or the DSH_PROFILE_DIR environment variable.",
                "busy": "Working…",
                "tab.hint": "Browse installed plugins by tag. Use ▾ at the end of a row to tag it, edit its info, or add a note; toggling asks for confirmation.",
                "bulk.picked": "{n} selected",
                "bulk.pickedHidden": "{n} selected — {hidden} outside the current filter",
                "bulk.selectVisible": "Select these {n}",
                "bulk.selectAll": "Select all",
                "bulk.clear": "Clear selection",
                "bulk.tagMode": "Tag action",
                "bulk.add": "add",
                "bulk.remove": "remove",
                "bulk.replace": "replace with",
                "bulk.added": "added",
                "bulk.removed": "removed",
                "bulk.replaced": "replaced",
                "bulk.pickTag": "Pick a tag…",
                "bulk.applyTag": "Apply to selected",
                "bulk.toggleHint": "Batch toggle",
                "bulk.confirmTitle": "Really {action} these {n} plugins?",
                "bulk.confirmBody": "All {n} are changed in one go, with a single backup of the original file. It usually applies right away; occasionally DSH needs a restart.",
                "bulk.confirmOk": "{action} now",
                "bulk.replaceConfirmTitle": "Replace tags on these {n} plugins with \"{tag}\"?",
                "bulk.replaceConfirmBody": "Existing tags on all {n} plugins are replaced, and this cannot be undone.",
                "bulk.tagDone": "{action} tag \"{tag}\" on {n} {plugins}",
                "bulk.toggleDone": "{action}d {n} {plugins}. The original file is backed up.",
                "export.title": "Export inventory",
                "export.hint": "Builds Markdown grouped by tag — generated locally, nothing is changed.",
                "export.download": "Download .md",
                "export.copy": "Copy all",
                "export.copied": "Copied",
                "menu.hint": "Right-click a plugin row to tag it",
                "menu.batch": "{n} {plugins} selected",
                "menu.scopeBatch": "These actions apply to the {n} selected plugins",
                "menu.scopeSingle": "These actions apply to this row only",
                "menu.clearTagsConfirm": "Really clear tags on these {n} plugins?",
                "menu.toggleConfirmOne": "{action} \"{name}\" now",
                "menu.toggleConfirmMany": "{action} these {n} plugins now",
                "menu.noTags": "No tags yet — you can create one here",
                "menu.clearTags": "Clear tags",
                "menu.tagged": "{verb} tag \"{tag}\" on {n} {plugins}",
                "menu.added": "added",
                "menu.removed": "removed",
                "menu.failed": "That did not work — please try again",
                "menu.newTagTitle": "Type a tag name, then press Enter to create and apply it",
                "menu.newTagPlaceholder": "New tag name…",
                "menu.newTagAdd": "Create and apply",
                "menu.newTagDone": "Created \"{tag}\" and applied it to {n} {plugins}",
                "menu.newTagReused": "\"{tag}\" already existed — applied it to {n} {plugins}",
                "menu.newTagEmpty": "Type a tag name first",
                "menu.tagHint": "Right-click a tag to rename, recolour or delete it",
                "menu.tagRenameTitle": "Type the new name, then press Enter",
                "menu.tagRenamePlaceholder": "Tag name…",
                "menu.tagRenamed": "Renamed to \"{name}\"",
                "menu.tagColor": "Change colour",
                "menu.tagDelete": "Delete tag",
                "menu.tagDeleteConfirm": "Really delete \"{name}\"?",
                "menu.tagDeleted": "Deleted \"{name}\"",
                "menu.remove": "Uninstall plugin",
                "menu.removeConfirm": "Really uninstall \"{name}\"?",
                "menu.removeDone": "\"{name}\" uninstalled — restart DSH to finish",
                "menu.removeBlocked": "This plugin cannot be uninstalled",
                "menu.tags": "Tags",
                "col.index": "#",
                "sort.tip": "Click to sort by this column",
                "sort.manual": "Back to manual order",
                "menu.tagMissing": "That tag is gone already",
                "tag.colorSaved": "Colour updated",
                "bulk.selectNone": "Clear selection",
                "plugins.one": "plugin",
                "plugins.many": "plugins",
                "preset.button": "Presets",
                "preset.title": "Preset snapshots",
                "preset.hint": "Save the current enabled state, tags, notes and names, then restore them in one click.",
                "preset.namePlaceholder": "Snapshot name, e.g. Daily",
                "preset.save": "Save snapshot",
                "preset.saved": "Saved \"{name}\"",
                "preset.empty": "No snapshots yet",
                "preset.restore": "Restore",
                "preset.rename": "Rename",
                "preset.delete": "Delete",
                "preset.deleted": "Deleted \"{name}\"",
                "preset.deleteConfirm": "Really delete \"{name}\"?",
                "preset.diffTitle": "Restoring \"{name}\" will change",
                "preset.diffLine": "enables {on}, disables {off} · tags {tags} · notes {notes} · names {meta}",
                "preset.noDiff": "Identical to the current state",
                "preset.confirm": "Restore now",
                "preset.restored": "Restored \"{name}\"",
                "backup.button": "Backup",
                "backup.title": "Backup & restore",
                "backup.hint": "Export this plugin's settings (tags, notes, names, snapshots, catalog sources, order). Import only adds.",
                "backup.export": "Export JSON",
                "backup.import": "Import…",
                "backup.previewTitle": "Import will add",
                "backup.previewLine": "tags {tags} · assignments {pluginTags} · notes {notes} · names {meta} · snapshots {presets} · sources {sources}",
                "backup.confirm": "Import now",
                "backup.done": "Imported",
                "backup.bad": "That is not a backup from this plugin",
                "catalog.title": "Bilingual catalog",
                "catalog.hint": "Adds Chinese/English names and one-line descriptions. Sources stack in order, later ones win.",
                "catalog.size": "{n} entries loaded",
                "catalog.add": "Add source",
                "catalog.sourceId": "Source id (lowercase letters, digits, dashes)",
                "catalog.sourceTarget": "Absolute path or http(s) URL",
                "catalog.remove": "Remove",
                "catalog.builtin": "Built-in",
                "catalog.error": "Failed to load",
                "drag.hint": "Drag to reorder",
                "drag.saved": "Order saved",
                "common.close": "Collapse",
            },
        };

        /* --------------------------------------------------------------- 主题 */

        /**
         * 只用 --dsw-alias-* 令牌并给足兜底色：令牌名若在某版本里变了，界面仍可读。
         * 不注入 <style>、不改 app root —— 全部走内联样式。
         */
        /* --------------------------------------------------------------- 主题 */

        /**
         * 颜色只走 DSH 官方令牌（带兜底色），不再自造 --dsw-alias-fg-primary 这类名字 ——
         * 那些名字不在官方清单里，切主题时不会跟着变。
         * 官方清单：bg-base / bg-layer-1 / bg-layer-2 / bg-overlay、border-l1 / border-l2、
         * brand-primary、label-primary / label-secondary、state-{error,idle,success,warn}-primary。
         */
        const C = {
            fg: "var(--dsw-alias-label-primary, #f3f2f1)",
            muted: "var(--dsw-alias-label-secondary, #b9b6b3)",
            faint: "color-mix(in srgb, var(--dsw-alias-label-secondary, #8f8b87) 88%, transparent)",
            card: "var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.10))",
            cardHover: "var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.16))",
            border: "var(--dsw-alias-border-l1, rgba(127,127,127,0.26))",
            borderStrong: "var(--dsw-alias-border-l2, rgba(127,127,127,0.42))",
            accent: "var(--dsw-alias-brand-primary, #4c8dff)",
            /** 强调色的两种淡淡用法：底色与描边。 */
            accentSoft: "color-mix(in srgb, var(--dsw-alias-brand-primary, #4c8dff) 12%, transparent)",
            accentLine: "color-mix(in srgb, var(--dsw-alias-brand-primary, #4c8dff) 48%, transparent)",
            danger: "var(--dsw-alias-state-error-primary, #ff6b6b)",
            ok: "var(--dsw-alias-state-success-primary, #4caf7d)",
            warn: "var(--dsw-alias-state-warn-primary, #d4a72c)",
        };

        /**
         * Fluent 2 的三件套：圆角、阴影、控件高度。
         * 阴影只给两层 —— 卡片一层、浮层一层；再多就脏了。
         */
        const E = {
            radius: "8px",
            radiusSm: "4px",
            radiusPill: "999px",
            shadow1: "0 1px 2px rgba(0,0,0,0.14), 0 0 2px rgba(0,0,0,0.12)",
            shadow2: "0 8px 16px rgba(0,0,0,0.16), 0 0 2px rgba(0,0,0,0.16)",
        };

        const S = {
            wrap: { display: "flex", flexDirection: "column", gap: "14px", color: C.fg, fontSize: "13px", lineHeight: 1.6 },
            header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" },
            title: { fontSize: "15px", fontWeight: 600, margin: 0 },
            subtitle: { color: C.muted, margin: "2px 0 0", fontSize: "12px" },
            meta: { color: C.faint, fontSize: "11.5px", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", wordBreak: "break-all" },
            button: {
                appearance: "none",
                border: `1px solid ${C.border}`,
                background: "transparent",
                color: C.fg,
                borderRadius: E.radiusSm,
                padding: "4px 12px",
                fontSize: "12px",
                cursor: "pointer",
                lineHeight: "18px",
            },
            buttonPrimary: {
                appearance: "none",
                border: `1px solid ${C.accent}`,
                background: C.accent,
                color: "#fff",
                borderRadius: E.radiusSm,
                padding: "4px 12px",
                fontSize: "12px",
                cursor: "pointer",
                lineHeight: "18px",
            },
            linkButton: {
                appearance: "none",
                border: "none",
                background: "transparent",
                color: C.accent,
                padding: 0,
                fontSize: "12px",
                cursor: "pointer",
            },
            /* 外层容器：只描边不填色 —— 填了的话行卡片（同一层底色）会和容器糊在一起。 */
            card: {
                border: `1px solid ${C.border}`,
                borderRadius: E.radius,
                padding: "14px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
                background: "transparent",
            },
            /* 每个插件一行卡片：Fluent 的一级抬升。背景与阴影交给样式表管（要 hover）。 */
            rowCard: {
                border: `1px solid ${C.border}`,
                borderRadius: E.radius,
                padding: "7px 12px",
                marginBottom: "6px",
            },
            name: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "12.5px", wordBreak: "break-all" },
            badge: {
                display: "inline-block",
                border: `1px solid ${C.border}`,
                borderRadius: E.radiusPill,
                padding: "0 7px",
                fontSize: "11px",
                color: C.muted,
                lineHeight: "17px",
                whiteSpace: "nowrap",
            },
            badgeOn: { borderColor: C.accentLine, color: C.accent, background: C.accentSoft },
            input: {
                appearance: "none",
                border: `1px solid ${C.border}`,
                background: "transparent",
                color: C.fg,
                borderRadius: E.radiusSm,
                padding: "4px 8px",
                fontSize: "12px",
                fontFamily: "inherit",
                minWidth: 0,
            },
            select: {
                appearance: "none",
                border: `1px solid ${C.border}`,
                background: "transparent",
                color: C.fg,
                borderRadius: E.radiusSm,
                padding: "3px 6px",
                fontSize: "12px",
                fontFamily: "inherit",
            },
            /* 右键菜单顶部的「新建标签」行：贴着菜单内边距，下方一条分隔线。 */
            menuCreator: {
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "8px 10px",
                borderBottom: `1px solid ${C.border}`,
                minWidth: "240px",
            },
            menuCreatorTitle: { color: C.muted, fontSize: "11.5px" },
            menuCreatorHint: { color: C.danger, fontSize: "11.5px" },
            /* 搜索命中高亮：只加底色，不改字色与字号，避免整行被拉花。 */
            mark: { background: C.accentSoft, color: "inherit", borderRadius: "2px", padding: "0 1px" },
            error: { border: `1px solid ${C.danger}`, color: C.danger, borderRadius: E.radius, padding: "8px 10px", fontSize: "12px", background: "transparent" },
            okBar: { border: `1px solid ${C.border}`, color: C.muted, borderRadius: E.radius, padding: "8px 10px", fontSize: "11.5px", background: C.card },
            confirm: { border: `1px solid ${C.accentLine}`, borderRadius: E.radius, padding: "10px 12px", fontSize: "12px", display: "flex", flexDirection: "column", gap: "8px", background: C.accentSoft },
            chipRow: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" },
            /* 「选中」只有一种画法：强调色描边 + 淡淡强调底 + 加粗，再配前面的 ✓。
               标签卡、标签选择器、「按标签分组」开关共用这一套。 */
            chipOn: {
                borderColor: C.accentLine,
                background: C.accentSoft,
                color: C.fg,
                fontWeight: 600,
            },
            /* 勾的固定占位：宽 11px，未选中时是空格，所以点选不会让整行文字抖动。 */
            tick: { display: "inline-block", width: "11px", color: C.accent, fontWeight: 700, textAlign: "center" },
            /* 标签卡片（比 chip 大一圈，带颜色圆点，可筛选）。 */
            tagCard: {
                display: "inline-flex", alignItems: "center", gap: "6px",
                border: `1px solid ${C.border}`, borderRadius: E.radiusSm,
                padding: "5px 11px", fontSize: "12px", cursor: "pointer",
                background: "transparent", color: C.fg,
            },
            /* 调色板色块：点一下即改色，当前色加一圈描边。 */
            swatch: {
                width: "16px", height: "16px", borderRadius: "999px",
                border: "2px solid transparent", padding: 0, cursor: "pointer",
                display: "inline-block", flex: "0 0 auto",
            },
            swatchActive: { borderColor: C.fg, boxShadow: `0 0 0 2px ${C.card}` },
            /* 排序用的小方块箭头：比普通按钮窄，两个凑一起正好一格。 */
            iconButton: {
                width: "22px", height: "22px", padding: 0, lineHeight: "20px",
                fontSize: "11px", borderRadius: E.radiusSm, cursor: "pointer",
                background: "transparent", color: C.muted,
                border: `1px solid ${C.border}`,
            },
            /* 分组组头：彩色标签徽章 + 计数 + 折叠 + 整组开关。 */
            groupHeader: {
                display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap",
                padding: "6px 4px", marginBottom: "4px",
                borderBottom: `1px solid ${C.border}`,
            },
            groupBadge: {
                display: "inline-flex", alignItems: "center", gap: "6px",
                borderRadius: E.radiusSm, padding: "1px 9px", fontSize: "12px",
                fontWeight: 600, lineHeight: "19px", color: "#fff",
            },
            tagDot: { width: "8px", height: "8px", borderRadius: "999px", display: "inline-block", flex: "0 0 auto" },
            tagMini: {
                display: "inline-flex", alignItems: "center", gap: "4px",
                border: `1px solid ${C.border}`, borderRadius: E.radiusSm,
                padding: "1px 7px", fontSize: "11px", color: C.muted, lineHeight: "17px",
            },
            searchBox: {
                appearance: "none", border: `1px solid ${C.border}`,
                background: C.card, color: C.fg, borderRadius: E.radiusSm,
                padding: "6px 10px", fontSize: "13px", fontFamily: "inherit",
                flex: "1 1 320px", minWidth: 0,
            },
            sectionLabel: { fontSize: "12px", color: C.muted, fontWeight: 600, margin: "6px 0 2px" },
            /* 批量操作条：只在有勾选时出现，粘在列表上方。 */
            bulkBar: {
                display: "flex", flexDirection: "column", gap: "8px",
                border: `1px solid ${C.accentLine}`, borderRadius: E.radius,
                padding: "10px 12px", fontSize: "12px",
                background: C.accentSoft,
            },
            muted: { color: C.muted },
            /* 次要文字：12px 是中文在 100% 缩放下仍能读的下限，别再往 11.5 缩。 */
            faint: { color: C.faint, fontSize: "12px" },
            /* 序号列：等宽数字并右对齐，数字位数变化时列宽不抖。 */
            rowIndex: {
                color: C.faint, fontSize: "11px", textAlign: "right",
                fontVariantNumeric: "tabular-nums", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                userSelect: "none",
            },
            /* 表头：看起来是文字，点得动；排序激活时用强调色。 */
            thButton: {
                appearance: "none", border: "none", background: "transparent",
                color: C.faint, fontSize: "11px", padding: 0, textAlign: "left",
                cursor: "pointer", fontFamily: "inherit",
            },
            thButtonOn: { color: C.accent, fontWeight: 600 },
            /* 面板（更新 / 预设 / 备份 / 目录）：一块带边框的展开区域，同一时刻只开一个。 */
            panel: {
                display: "flex", flexDirection: "column", gap: "10px",
                border: `1px solid ${C.border}`, borderRadius: E.radius,
                padding: "12px 14px", background: C.card,
            },
            panelHead: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" },
            panelTitle: { fontSize: "13px", fontWeight: 600, color: C.fg },
            panelRow: {
                display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap",
                borderTop: `1px solid ${C.border}`, paddingTop: "7px", fontSize: "12px",
            },
            panelList: { display: "flex", flexDirection: "column", gap: "2px" },
            toolbar: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" },
            dot: { width: "8px", height: "8px", borderRadius: "999px", display: "inline-block", marginTop: "6px", flex: "0 0 auto" },
        };

        /* --------------------------------------------------------------- 样式表 */

        /**
         * 内联样式做不了 :hover / :focus-visible，而 Fluent 的「层次感」恰恰靠这两件事。
         * 所以注入一小段**全部带 [data-po] 前缀**的样式表：只作用于本插件节点，
         * 不会波及宿主；重复挂载时按 id 去重，只注入一次。
         */
        const STYLE_ID = "plugin-organizer-skin";
        const SKIN_CSS = [
            /* 插件行卡片：默认一级抬升，hover 提亮，选中时左侧一道强调条。 */
            "[data-po] [data-po-row]{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.10));box-shadow:0 1px 2px rgba(0,0,0,.14),0 0 2px rgba(0,0,0,.12);transition:background-color .12s ease,box-shadow .12s ease,border-color .12s ease}",
            "[data-po] [data-po-row]:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16))}",
            "[data-po] [data-po-row][data-selected='true']{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4c8dff) 12%,var(--dsw-alias-bg-layer-1,rgba(127,127,127,.10)));box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary,#4c8dff),0 1px 2px rgba(0,0,0,.14)}",
            "[data-po] [data-po-row][data-selected='true']:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4c8dff) 18%,var(--dsw-alias-bg-layer-1,rgba(127,127,127,.10)))}",
            /* 标签卡：hover 只动描边；按钮统一靠 filter 提亮（主按钮的底色不会被吃掉）。 */
            "[data-po] [data-po-chip]{transition:background-color .12s ease,border-color .12s ease,color .12s ease}",
            "[data-po] [data-po-chip]:hover{border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.42))}",
            "[data-po] button{transition:filter .12s ease,border-color .12s ease,background-color .12s ease}",
            "[data-po] button:hover:not(:disabled){filter:brightness(1.12)}",
            "[data-po] button:disabled{opacity:.45;cursor:not-allowed}",
            /* 键盘焦点必须看得见：两像素强调环。 */
            "[data-po] [data-po-row]:focus-visible,[data-po] [data-po-chip]:focus-visible,[data-po] button:focus-visible,[data-po] input:focus-visible,[data-po] select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4c8dff);outline-offset:1px}",
            "@media (prefers-reduced-motion:reduce){[data-po] *{transition:none!important}}",
            /* 宿主把 `contextMenu.content` 渲染在菜单项**之后**，而「新建并打上」应该在顶部。
               用 :has 找到那个视口容器改成纵向 flex，再给输入框 order:-1 提到最前。
               浏览器不支持 :has 时它仍在底部 —— 与今天一致，属于可接受的降级。 */
            "div:has(> [data-po-creator]){display:flex;flex-direction:column}",
            "[data-po-creator]{order:-1}",
        ].join("");

        /** 幂等注入：同 id 已存在就直接返回。 */
        function ensureSkin() {
            try {
                if (typeof document === "undefined" || document.head === null) return;
                if (document.getElementById(STYLE_ID) !== null) return;
                const node = document.createElement("style");
                node.id = STYLE_ID;
                node.textContent = SKIN_CSS;
                document.head.appendChild(node);
            } catch {
                /* 注入失败不影响功能：只是没有 hover 与焦点环。 */
            }
        }

        /* --------------------------------------------------------------- 端点 */

        /**
         * 桌面端 404 教训（别再手工切字符串了）：
         * 不同部署下 document.baseURI 形态完全不同 —— `/`、`/index.html`、反代子路径、
         * 以及桌面端的 `dsh-app://` 自定义 scheme。单靠一种拼法必然踩坑。
         *
         * `dshmarket/client/client.js:3839` 的 `api(path)` 用的是
         * `new URL(relative, document.baseURI).pathname`，在**同一个桌面端、同一个设置页**
         * 实测可用 —— 这是最可靠的口径，放第一位。其后依次回退到根绝对与相对路径，
         * 遇到 404 就换下一个候选（404 = URL 形态不对，不是真错误）。
         * 所有候选都失败时，把最后试过的 URL 带进错误信息，界面能直接看到，不再盲猜。
         */
        function apiCandidates(path) {
            const rel = path.replace(/^\/+/, "");
            const full = `api/dsh-plugin-organizer/${rel}`;
            const list = [];
            if (typeof document !== "undefined") {
                // 1) 与 dshmarket 同口径（桌面端实测可用）。
                try {
                    // 必须把 query 带上：`/preset?id=`、`/catalog?refresh=1` 这类 GET 靠查询串
                    // 区分动作，只取 pathname 会让服务端当成「没带参数」而返回列表/旧缓存。
                    const resolved = new URL(full, document.baseURI);
                    list.push(`${resolved.pathname}${resolved.search}`);
                } catch {
                    // baseURI 不可解析就跳过。
                }
                // 2) baseURI 的目录前缀（反代挂在子路径时）。
                try {
                    const prefix = new URL(".", document.baseURI).pathname.replace(/\/+$/, "");
                    if (prefix !== "") list.push(`${prefix}/${full}`);
                } catch {
                    // 同上。
                }
            }
            // 3) 根绝对（浏览器/反代挂在根）。
            list.push(`/api/dsh-plugin-organizer${path}`);
            // 4) 相对当前路径（最后兜底）。
            list.push(`./${full}`);
            return [...new Set(list.filter(Boolean))];
        }

        async function request(method, path, body) {
            const init = { method, credentials: "same-origin" };
            if (body !== undefined) {
                init.headers = { "content-type": "application/json" };
                init.body = JSON.stringify(body);
            }
            let last;
            for (const url of apiCandidates(path)) {
                let response;
                try {
                    response = await fetch(url, init);
                } catch (failure) {
                    last = failure;
                    continue;
                }
                const text = await response.text();
                let payload;
                try {
                    payload = text === "" ? {} : JSON.parse(text);
                } catch {
                    payload = {};
                }
                if (response.ok) return payload ?? {};
                last = new Error(payload?.error ?? `HTTP ${response.status}`);
                last.status = response.status;
                last.code = payload?.code;
                last.url = url;
                // 404 换下一个候选；401/403/500 是真的服务错误，停下如实上报。
                if (response.status !== 404) break;
            }
            if (last instanceof Error) {
                const suffix = last.url ? ` (${last.url})` : "";
                if (!last.message.includes(suffix)) last.message = `${last.message}${suffix}`;
            }
            throw last ?? new Error("请求失败");
        }

        const api = {
            getState: () => request("GET", "/state"),
            note: (plugin, note) => request("POST", "/note", { plugin, note }),
            meta: (plugin, patch) => request("POST", "/meta", { plugin, ...patch }),
            pluginTags: (plugin, tags) => request("POST", "/pluginTags", { plugin, tags }),
            tag: (body) => request("POST", "/tag", body),
            toggle: (plugin, enabled, confirm) => request("POST", "/toggle", { plugin, enabled, confirm }),
            bulkTags: (plugins, tags, mode) => request("POST", "/bulkTags", { plugins, tags, mode }),
            bulkToggle: (plugins, enabled, confirm) => request("POST", "/bulkToggle", { plugins, enabled, confirm }),
            /**
             * 新建标签并立刻打给这些插件（一次事务）。
             *
             * 只传 `name` —— id 由服务端从名字派生，用户不必知道 id 是什么。
             */
            createTag: (plugins, name, color) => request("POST", "/createTag", { plugins, name, color }),
            remove: (name) => request("POST", "/remove", { name, confirm: true }),
            catalog: (refresh) => request("GET", refresh === true ? "/catalog?refresh=1" : "/catalog"),
            catalogSource: (action, payload) => request("POST", "/catalogSource", { action, ...payload }),
            presets: () => request("GET", "/preset"),
            presetDiff: (id) => request("GET", `/preset?id=${encodeURIComponent(id)}`),
            preset: (action, payload) => request("POST", "/preset", { action, ...payload }),
            pluginOrder: (order) => request("POST", "/pluginOrder", { order }),
            backup: () => request("GET", "/backup"),
            restore: (backup, confirm) => request("POST", "/restore", { backup, confirm: confirm === true }),
        };

        /* --------------------------------------------------------------- 工具 */

        function messageOf(error) {
            if (error instanceof Error) {
                if (error.code === "profile-unresolved") return { key: "error.profile", raw: error.message };
                return { key: null, raw: error.message };
            }
            return { key: null, raw: String(error) };
        }

        /**
         * 把错误转成**可以直接渲染的字符串**。
         *
         * `messageOf` 返回的是 `{ key, raw }` 两段式，只有 `ErrorBar` 知道怎么渲染它；
         * 直接塞进 `{hint}` / `{note}` 这类 React 子节点会抛
         * 「Objects are not valid as a React child」整页白屏 —— 所以凡是进 child 的位置
         * 一律先过这里。
         */
        function textOf(error, t) {
            const detail = messageOf(error);
            if (detail.key === null) return detail.raw;
            const translated = typeof t === "function" ? t(detail.key) : detail.key;
            return typeof translated === "string" && translated !== "" ? translated : detail.raw;
        }

        /**
         * 停用来源要分清：`patch:<id>` 是用户自己写进覆盖层的（可以一键开回来），
         * `bundle-default` 是 bundle 自己 patch 里就写着 disabled 的（改用户覆盖层也能覆盖它）。
         *
         * 内置 bundle 只在真的被停用时才降级显示 —— 用灰点一律标它们会让人以为「没生效」；
         * 辨识它们靠卡片上的「随 DSH 安装」徽章，不靠状态点。
         */
        function statusOf(plugin) {
            if (plugin.enabled) return { key: "status.enabled", color: C.ok };
            const source = String(plugin.enabledSource ?? "");
            if (plugin.builtin === true) return { key: "status.disabledByBundle", color: C.muted };
            if (source.startsWith("patch:")) return { key: "status.disabledByYou", color: C.danger };
            if (source === "missing-package") return { key: "badge.missing", color: C.danger };
            return { key: "status.disabledByBundle", color: C.muted };
        }

        /**
         * 搜索 + 标签筛选（标签即分类）。`activeTag === "__none"` 表示只看未分类的。
         * 一处实现，两个视图共用 —— 免得「插件页能搜到、设置页搜不到」这类不一致。
         */
        function filterPlugins(plugins, { query, activeTag, tagById }) {
            const q = (query ?? "").trim().toLowerCase();
            return plugins.filter((plugin) => {
                const pluginTags = Array.isArray(plugin.tags) ? plugin.tags : [];
                if (activeTag === "__none") {
                    if (pluginTags.length > 0) return false;
                } else if (activeTag && !pluginTags.includes(activeTag)) {
                    return false;
                }
                if (q === "") return true;
                const parts = [
                    plugin.displayName, plugin.name, plugin.nameAlias, plugin.author,
                    plugin.description, plugin.note, plugin.spec,
                    ...pluginTags.map((id) => `${id} ${tagById[id]?.name ?? ""}`),
                ];
                return parts.filter(Boolean).join(" ").toLowerCase().includes(q);
            });
        }

        /** 每个标签命中多少插件；空键 `""` 统计未分类的（一个插件多标签会各计一次）。 */
        function tagCountsOf(plugins) {
            const counts = {};
            for (const plugin of plugins) {
                const ids = Array.isArray(plugin.tags) ? plugin.tags : [];
                if (ids.length === 0) counts[""] = (counts[""] ?? 0) + 1;
                for (const id of ids) {
                    counts[id] = (counts[id] ?? 0) + 1;
                }
            }
            return counts;
        }

        /** 标签 i18n 缺键时兜底取到的词（只是提示文案，不影响数据）。 */
        const FALLBACK = {
            "tag.saved": "标签已保存",
            error: "出错了",
            "tag.auto": "自动归类",
            "tag.manual": "手工标注",
            "tag.none": "未分类",
        };
        const tt = (t, key) => {
            try {
                const value = t(key);
                if (typeof value === "string" && value !== "" && value !== key) return value;
            } catch {
                // 落到兜底。
            }
            return FALLBACK[key] ?? key;
        };

        /* ------------------------------------------------------------- 右键打标签 */

        /** 视图之间广播「数据变了」；菜单动作在 React 之外执行，写完靠它让所有视图重拉。 */
        const CHANGE_EVENT = "plugin-organizer:changed";

        /** 菜单里标签圆点图标的 key：宿主按 key 找组件，组件再从 `action.icon` 上读颜色。 */
        const MENU_TAG_ICON = "plugin-organizer.tag";

        /**
         * 菜单桥。
         *
         * 菜单贡献注册在 `apply()` 里（拿不到 React 状态），各视图每次渲染把最新清单写进
         * `state`；`open` / `notify` 在 `contextMenus` 服务就绪后填上。这样菜单和视图
         * 用的是同一份数据，不至于「右键改完标签，上面的计数还是旧的」。
         */
        const menuBridge = { state: null, open: null, notify: null };

        function announceChange() {
            try {
                if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
                    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
                }
            } catch {
                // 广播失败不影响写盘，视图下次自己刷新。
            }
        }

        /* <sticky> */

        /*
         * 本地偏好：只存在浏览器 localStorage 里，不进 `state.json`。
         *
         * 理由：这些是「这台机器上这个人看起来顺不顺手」的阅读习惯，不是插件的配置。
         * 写进 state.json 会跟着备份/同步跑，换台机器反而把人绊一下。
         *
         * localStorage 在隐私模式、沙箱 iframe 里都可能直接抛异常，所以读写都包了 try/catch；
         * 存不进去就退回默认值，功能不受影响。
         */
        const STICKY_EVENT = "plugin-organizer:pref";

        function stickyStorage() {
            try {
                if (typeof window === "undefined" || window === null) return null;
                return window.localStorage ?? null;
            } catch {
                return null;
            }
        }

        function readStickyFlag(key, fallback) {
            try {
                const raw = stickyStorage()?.getItem(key);
                if (raw === "1") return true;
                if (raw === "0") return false;
            } catch {
                /* 读不到就用默认值。 */
            }
            return fallback;
        }

        function writeStickyFlag(key, value) {
            try {
                stickyStorage()?.setItem(key, value === true ? "1" : "0");
            } catch {
                /* 存不进去也不报错：下次进来还是默认值。 */
            }
            // 同一页面上可能同时挂着两个视图（侧边栏页签 + 设置页），广播一下让它们保持一致。
            try {
                if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
                    window.dispatchEvent(new CustomEvent(STICKY_EVENT, { detail: { key, value: value === true } }));
                }
            } catch {
                /* 广播失败只影响同屏一致性，不影响本视图。 */
            }
        }

        /** 会记住的布尔开关：初值来自 localStorage，改一次写一次。 */
        function useStickyFlag(key, fallback) {
            const [value, setValue] = React.useState(() => readStickyFlag(key, fallback));
            React.useEffect(() => {
                try {
                    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined;
                    const onPref = (event) => {
                        if (event?.detail?.key !== key) return;
                        setValue(event.detail.value === true);
                    };
                    window.addEventListener(STICKY_EVENT, onPref);
                    return () => window.removeEventListener(STICKY_EVENT, onPref);
                } catch {
                    return undefined;
                }
            }, [key]);
            const set = React.useCallback((next) => {
                const target = typeof next === "function" ? next(value) : next;
                setValue(target);
                writeStickyFlag(key, target === true);
            }, [key, value]);
            return [value, set];
        }

        /* </sticky> */

        /* <pluginmenu> */

        /**
         * 「N 个插件」的量词：中文不分单复数，英文要区分 plugin / plugins。
         *
         * 两种语言共用一套模板，模板里用 `{plugins}` 占位，由 `fillCount` 按 n
         * 换成对应词 —— 否则英文文案只能写成 `{n} plugin(s)` 这种不像人话的形式。
         * 放在这个抽屉里，是为了让测试能原样抽出来跑（抽屉里只放自包含的纯函数）。
         */
        const pluginCount = (t, n) => tt(t, Number(n) === 1 ? "plugins.one" : "plugins.many");

        /** 一次性替换「几个插件」类文案里的 `{n}` 与 `{plugins}`。 */
        const fillCount = (text, t, n) => String(text ?? "")
            .replace("{n}", String(n))
            .replace("{plugins}", pluginCount(t, n));

        /** 按包名取插件：菜单点开时清单可能已经变过，别拿渲染时的旧对象。 */
        function pluginByName(state, name) {
            const plugins = state?.plugins;
            if (!Array.isArray(plugins)) return null;
            return plugins.find((plugin) => plugin.name === name) ?? null;
        }

        /**
         * 菜单里的写操作。
         *
         * 统一走批量端点（`bulkTags` / `bulkToggle`）：一个插件是「长度 1 的批量」，
         * 一条路径、只改写一次、只留一份 .bak。写完立刻广播，界面上的计数与分组跟着走。
         */
        async function menuWrite(work, successText, failureLabel) {
            try {
                const result = await work();
                announceChange();
                const text = typeof successText === "function" ? successText(result) : successText;
                if (typeof menuBridge.notify === "function") menuBridge.notify(text, true);
                return result;
            } catch (failure) {
                announceChange();
                // 挂上 failureLabel 交给菜单自己的失败提示，避免同一条错误报两遍。
                if (failure instanceof Error && failureLabel) failure.failureLabel = failureLabel;
                throw failure;
            }
        }

        /**
         * 右键目标要作用到哪些插件。
         *
         * 右键的插件本身在勾选里时作用到整批勾选，否则只作用到这一行 —— 抽取成函数，
         * 菜单项与「输入新标签」两处共用，免得两处判断口径漂移。
         */
        function menuNames(input) {
            // 两种入参都要吃：菜单贡献的 resolve() 收到的是 target.value（注册表里按 kind 剥过一层），
            // 而 contextMenu.content 槽位收到的是完整 target（{ kind, value }）—— 不剥这一层，
            // 输入框会拿到空名单而永远禁用。
            const target = input?.value !== undefined && typeof input.value === "object" ? input.value : input;
            if (Array.isArray(target?.names) && target.names.length > 0) return target.names;
            return target?.name ? [target.name] : [];
        }

        /**
         * 一个插件（或一批勾选中的插件）的右键菜单。
         *
         * 标签动作是**勾选式**的：注册表里的标签全列出来，已打上的带 ✓，点一下即切换 ——
         * 照 WH3-Mod-Manager 的做法，不必再「先点 ▾ 展开、再进标签选择器」。
         * 右键的插件本身在勾选里时，动作作用到整批勾选（省掉「逐行右键」）。
         */
        function buildPluginMenu(target, t, state = menuBridge.state, write = menuWrite, send = api) {
            const names = menuNames(target);
            const tags = Array.isArray(state?.tags) ? state.tags : [];
            const multi = names.length > 1;
            const taggedIds = (name) => {
                const ids = pluginByName(state, name)?.tags;
                return Array.isArray(ids) ? ids : [];
            };
            const actions = [];

            // 首行固定说明作用范围：右键的插件在勾选里就作用于整批，否则只作用于这一行。
            // 以前只在多选时给一条「已选 N 个」的计数，单选时没有任何提示，容易误以为
            // 「右键一下 = 只改这一行」，结果整批勾选被一起改了。
            actions.push({
                id: "scope",
                label: multi
                    ? fillCount(tt(t, "menu.scopeBatch"), t, names.length)
                    : tt(t, "menu.scopeSingle"),
                disabled: true,
            });

            if (tags.length === 0) {
                actions.push({ id: "tag-none", label: tt(t, "menu.noTags"), disabled: true });
            } else {
                // 标签收进一个子菜单：十几个标签平铺会把启停、卸载挤到屏幕外，
                // 也让「先看完标签才找到开关」变成必然。悬停这一行，右边展开全部标签。
                const tagEntry = (tag) => {
                    // 整批都打了才算「已打上」：这样批量移除才有确定语义。
                    // `names` 为空时 `[].every(...)` 恒真，会误显示成「全部已打上」，所以显式判空。
                    const on = names.length > 0 && names.every((name) => taggedIds(name).includes(tag.id));
                    return {
                        id: `tag-${tag.id}`,
                        label: on ? `✓ ${tag.name}` : tag.name,
                        icon: { key: MENU_TAG_ICON, color: tag.color ?? TAG_DEFAULT_COLOR },
                        run: () => write(
                            () => send.bulkTags(names, [tag.id], on ? "remove" : "add"),
                            () => fillCount(tt(t, "menu.tagged"), t, names.length)
                                .replace("{verb}", on ? tt(t, "menu.removed") : tt(t, "menu.added"))
                                .replace("{tag}", tag.name),
                            tt(t, "menu.failed"),
                        ),
                    };
                };
                const applied = tags.filter((tag) => names.length > 0
                    && names.every((name) => taggedIds(name).includes(tag.id))).length;
                actions.push({
                    id: "tags",
                    // 括号里是「整批都已经打上」的标签数，一眼能看出这支插件分类到什么程度。
                    label: applied > 0 ? `${tt(t, "menu.tags")}（${applied}）` : tt(t, "menu.tags"),
                    children: tags.map(tagEntry),
                });
            }

            const anyTagged = names.some((name) => taggedIds(name).length > 0);
            // 清空标签是批量覆盖写：一次把整批插件的标签抹掉，且没有撤销入口。
            // 以前点一下就发 replace，尤其是多选时手滑一次就抹掉一批分类。
            // 现在收进「清空标签 → 确认清空」两级里，与卸载、删标签一致。
            actions.push({
                id: "tag-clear",
                label: tt(t, "menu.clearTags"),
                separatorBefore: true,
                disabled: !anyTagged,
                danger: true,
                ...(anyTagged ? {
                    children: [{
                        id: "confirm",
                        label: fillCount(tt(t, "menu.clearTagsConfirm"), t, names.length),
                        danger: true,
                        run: () => write(
                            () => send.bulkTags(names, [], "replace"),
                            () => fillCount(tt(t, "menu.tagged"), t, names.length)
                                .replace("{verb}", tt(t, "menu.removed"))
                                .replace("{tag}", tt(t, "tag.none")),
                            tt(t, "menu.failed"),
                        ),
                    }],
                } : {}),
            });

            const plugins = names.map((name) => pluginByName(state, name)).filter(Boolean);
            const everyEnabled = plugins.length > 0 && plugins.every((plugin) => plugin.enabled === true);
            const powerLabel = t(everyEnabled ? "disable" : "enable");
            // 启停同样走两级：以前这里直接 send.bulkToggle(..., true)，confirms 是客户端
            // 自己声明「已确认」的字段 —— 菜单点一下就把整批改了，服务端也无从拒绝。
            const toggleConfirm = multi
                ? fillCount(tt(t, "menu.toggleConfirmMany"), t, names.length).replace("{action}", powerLabel)
                : tt(t, "menu.toggleConfirmOne").replace("{action}", powerLabel).replace("{name}", names[0] ?? "");
            actions.push({
                id: "power",
                label: multi ? `${powerLabel}（${names.length}）` : powerLabel,
                separatorBefore: true,
                danger: everyEnabled,
                disabled: names.length === 0,
                ...(names.length === 0 ? {} : {
                    children: [{
                        id: "confirm",
                        label: toggleConfirm,
                        danger: everyEnabled,
                        run: () => write(
                            () => send.bulkToggle(names, !everyEnabled, true),
                            () => t("done.toggle")
                                .replace("{action}", powerLabel)
                                .replace("{name}", multi ? `${names.length} ${pluginCount(t, names.length)}` : names[0]),
                            tt(t, "menu.failed"),
                        ),
                    }],
                }),
            });

            // 卸载：只在单选一个时给入口（一次删一堆太危险）；不能删的给一条不可点的说明，
            // 而不是把入口藏掉 —— 藏了用户会以为「没有这个功能」。
            if (names.length === 1) {
                const only = plugins[0] ?? null;
                const self = names[0] === "dsh-plugin-organizer" || names[0] === "plugin-organizer";
                if (only === null || only.removable === false || self) {
                    actions.push({
                        id: "remove-blocked",
                        label: tt(t, "menu.removeBlocked"),
                        separatorBefore: true,
                        disabled: true,
                    });
                } else {
                    actions.push({
                        id: "remove",
                        label: tt(t, "menu.remove"),
                        danger: true,
                        separatorBefore: true,
                        // 两级确认：卸载不可撤销，点一下就没了是不行的。
                        children: [{
                            id: "confirm",
                            label: tt(t, "menu.removeConfirm").replace("{name}", names[0]),
                            danger: true,
                            run: () => write(
                                () => send.remove(names[0]),
                                tt(t, "menu.removeDone").replace("{name}", names[0]),
                                tt(t, "menu.failed"),
                            ),
                        }],
                    });
                }
            }

            return actions;
        }

        /**
         * 菜单里「建新标签并打上」的提交逻辑。
         *
         * 从组件里抽出来是为了能测：组件本身依赖 React 与 DOM，逻辑却是纯的 ——
         * 名字空就什么都不做，非空就建标签并打给整批，然后广播 + Toast。
         * 失败时同样广播（可能已经建了标签只是没打上），再把错误抛给调用方显示。
         */
        async function submitNewTag(rawName, names, t, send = api, notify = menuBridge.notify) {
            const name = String(rawName ?? "").trim();
            if (name === "") return { ok: false, reason: "empty" };
            if (!Array.isArray(names) || names.length === 0) return { ok: false, reason: "no-plugin" };
            try {
                const result = await send.createTag(names, name);
                announceChange();
                const count = Number(result?.count ?? names.length) || names.length;
                const text = fillCount(tt(t, result?.created === false ? "menu.newTagReused" : "menu.newTagDone"), t, count)
                    .replace("{tag}", result?.tag?.name ?? name);
                if (typeof notify === "function") notify(text, true);
                return { ok: true, created: result?.created !== false, tag: result?.tag ?? null, count };
            } catch (failure) {
                announceChange();
                if (failure instanceof Error && !failure.failureLabel) failure.failureLabel = tt(t, "menu.failed");
                return { ok: false, reason: "failed", error: failure };
            }
        }

        /**
         * 右键目标是哪个标签。
         *
         * 和 `menuNames` 一样要同时吃两种入参：菜单贡献的 `resolve()` 收到剥离后的
         * `target.value`，而 `contextMenu.content` 槽位收到完整的 `{ kind, value }`。
         */
        function tagRef(input) {
            const target = input?.value !== undefined && typeof input.value === "object" ? input.value : input;
            if (typeof target?.id !== "string" || target.id === "") return null;
            return {
                id: target.id,
                name: typeof target.name === "string" && target.name !== "" ? target.name : target.id,
                color: target.color,
            };
        }

        /**
         * 一个标签（分类）的右键菜单。
         *
         * 改名走菜单顶部的输入框（`contextMenu.content` 的 keyed 槽位），因为菜单项
         * 装不下可编辑控件；改颜色用子菜单（12 色调色板，当前色带 ✓）；删除收在
         * 「删除标签」→「确认删除」两级里，避免误点一下就没了。
         *
         * 标签若已被删掉（菜单开着的时候在别处删了），只回一条不可点的提示，不崩。
         */
        function buildTagMenu(target, t, state = menuBridge.state, write = menuWrite, send = api) {
            const ref = tagRef(target);
            const tags = Array.isArray(state?.tags) ? state.tags : [];
            const tag = ref === null ? null : (tags.find((item) => item.id === ref.id) ?? null);
            if (tag === null) return [{ id: "gone", label: tt(t, "menu.tagMissing"), disabled: true }];

            const palette = Array.isArray(state?.palette) ? state.palette : [];
            const current = String(tag.color ?? TAG_DEFAULT_COLOR).toLowerCase();
            const actions = [{ id: "head", label: `「${tag.name}」`, disabled: true }];

            if (palette.length > 0) {
                actions.push({
                    id: "color",
                    label: tt(t, "menu.tagColor"),
                    icon: { key: MENU_TAG_ICON, color: tag.color ?? TAG_DEFAULT_COLOR },
                    children: palette.map((color) => ({
                        id: `c-${color.id}`,
                        // 色块本身已经说明了颜色，文字用调色板 id 就够，不必再翻译一遍。
                        label: color.hex.toLowerCase() === current ? `✓ ${color.id}` : color.id,
                        icon: { key: MENU_TAG_ICON, color: color.hex },
                        run: () => write(
                            () => send.tag({ action: "color", id: tag.id, color: color.hex }),
                            tt(t, "tag.colorHint"),
                            tt(t, "menu.failed"),
                        ),
                    })),
                });
            }

            // 整组开关：右键分组标题就能一次开关这一组，不必逐个点开关。
            const members = (Array.isArray(state?.plugins) ? state.plugins : [])
                .filter((plugin) => Array.isArray(plugin.tags) && plugin.tags.includes(tag.id));
            if (members.length > 0) {
                const everyEnabled = members.every((plugin) => plugin.enabled === true);
                const label = t(everyEnabled ? "disable" : "enable");
                const memberNames = members.map((plugin) => plugin.name);
                // 组头整组启停同样两级确认：一次改掉一整组，不能点一下就发生。
                actions.push({
                    id: "power",
                    label: `${label}（${memberNames.length}）`,
                    separatorBefore: true,
                    danger: everyEnabled,
                    children: [{
                        id: "confirm",
                        label: fillCount(tt(t, "menu.toggleConfirmMany"), t, memberNames.length).replace("{action}", label),
                        danger: everyEnabled,
                        run: () => write(
                            () => send.bulkToggle(memberNames, !everyEnabled, true),
                            () => t("done.toggle")
                                .replace("{action}", label)
                                .replace("{name}", `${memberNames.length} ${pluginCount(t, memberNames.length)}`),
                            tt(t, "menu.failed"),
                        ),
                    }],
                });
            }

            actions.push({
                id: "delete",
                label: tt(t, "menu.tagDelete"),
                danger: true,
                separatorBefore: true,
                children: [{
                    id: "confirm",
                    label: tt(t, "menu.tagDeleteConfirm").replace("{name}", tag.name),
                    danger: true,
                    run: () => write(
                        () => send.tag({ action: "delete", id: tag.id }),
                        tt(t, "menu.tagDeleted").replace("{name}", tag.name),
                        tt(t, "menu.failed"),
                    ),
                }],
            });

            return actions;
        }

        /* </pluginmenu> */

        /** 宿主注进每个 Slot 的右键手势工厂；服务没就绪时给 null（`buildRowTrigger` 会兜底）。 */
        function menuTriggers(useContextMenu) {
            if (typeof useContextMenu !== "function") return null;
            try {
                const bindings = useContextMenu();
                if (bindings && typeof bindings.getTriggerProps === "function") return bindings.getTriggerProps;
            } catch {
                // 服务异常就走兜底。
            }
            return null;
        }

        /**
         * 右键手势的通用构造。
         *
         * 宿主经 `provideRoot` 把 `useContextMenu()` 注进每个 Slot 作用域，`getTriggerProps` 自带
         * Shift+F10 / 菜单键与焦点处理 —— 有就用它。服务没就绪时退回自己的 `onContextMenu`：
         * 右键是浏览器默认手势，不依赖任何服务也能把菜单打开。
         *
         * 注意 `getTriggerProps` 要的是**完整的 target**（`{ kind, value }`），不是 value 本身 ——
         * 传错了宿主会拿去当 kind 比对，菜单永远匹配不上。
         */
        function buildTrigger(getTriggerProps, kind, value) {
            if (value === null || value === undefined) return {};
            const target = { kind, value };
            if (typeof getTriggerProps === "function") {
                try {
                    const props = getTriggerProps(target);
                    if (props && typeof props.onContextMenu === "function") return props;
                } catch {
                    // 服务异常就走下面的兜底。
                }
            }
            return {
                onContextMenu: (event) => {
                    if (typeof menuBridge.open !== "function") return;
                    event.preventDefault();
                    event.stopPropagation();
                    menuBridge.open(target, { x: event.clientX, y: event.clientY });
                },
            };
        }

        /** 一行的右键手势（target kind `plugin`）。 */
        function buildRowTrigger(getTriggerProps, value) {
            return buildTrigger(getTriggerProps, "plugin", value);
        }

        /** 一个标签的右键手势（target kind `tag`）：卡片、组头徽章、小标签都挂它。 */
        function buildTagTrigger(getTriggerProps, tag) {
            if (tag === null || tag === undefined || typeof tag.id !== "string") return {};
            return buildTrigger(getTriggerProps, "tag", {
                id: tag.id,
                name: typeof tag.name === "string" ? tag.name : tag.id,
                color: tag.color,
            });
        }

        /**
         * 行级键盘导航：↑/↓ 在插件行之间移动焦点。
         *
         * 行的 `tabIndex` 本来来自宿主 `getTriggerProps`（它给 0，为了 Shift+F10）；
         * 宿主还没就绪时我们自己补一个，否则行不可聚焦、键盘用户只能靠 Tab 一路数。
         * `onKeyDown` 先让宿主的处理跑（Shift+F10 开菜单），它没消费掉才轮到我们。
         *
         * 另外给每行盖一个 `data-plugin-row`：一是给这里的查询用，二是让「当前行」
         * 在 DOM 里可被定位（调试、以后的滚动跟随都靠它）。
         */
        function withRowKeys(props, rowKey) {
            const base = props ?? {};
            const previous = base.onKeyDown;
            return {
                ...base,
                "data-plugin-row": typeof rowKey === "string" ? rowKey : "true",
                tabIndex: base.tabIndex === undefined ? 0 : base.tabIndex,
                onKeyDown: (event) => {
                    if (typeof previous === "function") previous(event);
                    if (event.defaultPrevented) return;
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                    if (typeof document === "undefined") return;
                    const rows = Array.from(document.querySelectorAll("[data-plugin-row]"));
                    const at = rows.indexOf(event.currentTarget);
                    if (at < 0) return;
                    const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
                    if (next === undefined || typeof next.focus !== "function") return;
                    event.preventDefault();
                    next.focus();
                },
            };
        }

        /**
         * 右键菜单顶部的「新建标签」输入框。
         *
         * 之前建标签得去标签管理卡片：先想一个 id、再想一个名字、建完再回来打标签 ——
         * 三步。这里一步：**打名字、回车**，id 由服务端从名字派生，标签建好并直接打给
         * 右键的这一行（勾选多行时打给整批）。
         *
         * 走宿主的 `contextMenu.content` 槽位渲染 —— 它在 `<Menu>` 内部，所以框在菜单里，
         * 视觉上是一体的。`Menu` 自身不接管按键，输入框能正常打字（已在打包产物里核对）。
         */
        function MenuTagCreator({ target, dismiss, t }) {
            const [draft, setDraft] = React.useState("");
            const [busy, setBusy] = React.useState(false);
            const [hint, setHint] = React.useState("");
            const names = menuNames(target);
            const disabled = busy || names.length === 0;
            const rootRef = React.useRef(null);

            /*
             * 把输入框提到菜单顶部。
             *
             * 宿主（`View.tsx`）把 `contextMenu.content` 渲染成 `<Menu>` 的 children，
             * 位置固定在菜单项**之后**。样式表里已经用 `:has` 做了同样的重排，这里再补
             * 一次 JS 兜底 —— 万一行间有额外的包裹层、`:has` 找不到父级，也不至于把
             * 一个应该在最上面的输入框丢到最下面。
             */
            React.useEffect(() => {
                try {
                    const node = rootRef.current;
                    const parent = node?.parentElement;
                    if (!node || !parent) return;
                    if (parent.style.display !== "flex") {
                        parent.style.display = "flex";
                        parent.style.flexDirection = "column";
                    }
                    node.style.order = "-1";
                } catch {
                    /* 拿不到 DOM 就保持默认位置，不影响功能。 */
                }
            }, []);

            const commit = React.useCallback(async () => {
                const name = draft.trim();
                if (name === "") {
                    setHint(tt(t, "menu.newTagEmpty"));
                    return;
                }
                setBusy(true);
                const result = await submitNewTag(name, names, t);
                setBusy(false);
                if (result.ok) {
                    setDraft("");
                    setHint("");
                    // 建完就收起菜单：标签已经在列表里以 ✓ 显示了，再留在菜单里没意义。
                    if (typeof dismiss === "function") dismiss();
                    return;
                }
                setHint(result.error ? textOf(result.error, t) : tt(t, "menu.newTagEmpty"));
            }, [draft, names, t, dismiss]);

            return h(
                "div",
                { ref: rootRef, style: S.menuCreator, "data-po-creator": "", onMouseDown: (event) => event.stopPropagation() },
                h("div", { style: S.menuCreatorTitle }, tt(t, "menu.newTagTitle")),
                h(
                    "div",
                    { style: S.chipRow },
                    h("input", {
                        type: "text",
                        value: draft,
                        placeholder: tt(t, "menu.newTagPlaceholder"),
                        "aria-label": tt(t, "menu.newTagPlaceholder"),
                        autoFocus: true,
                        disabled,
                        maxLength: 20,
                        style: { ...S.input, flex: "1 1 auto" },
                        onChange: (event) => {
                            setDraft(event.target.value);
                            if (hint !== "") setHint("");
                        },
                        onKeyDown: (event) => {
                            // 输入法组合中的回车是「选词」，不是提交 —— 中文名必须避开这一步。
                            if (event.key !== "Enter" || event.nativeEvent?.isComposing === true) return;
                            event.preventDefault();
                            event.stopPropagation();
                            void commit();
                        },
                    }),
                    h(
                        "button",
                        { type: "button", style: S.buttonPrimary, disabled: disabled || draft.trim() === "", onClick: () => void commit() },
                        tt(t, "menu.newTagAdd"),
                    ),
                ),
                hint === "" ? null : h("div", { style: S.menuCreatorHint }, hint),
            );
        }

        /**
         * 标签右键菜单顶部的改名输入框（`contextMenu.content` 的 key `tag`）。
         *
         * 名字直接回填当前值：右键一个标签，看到的第一个东西就是它现在的名字，
         * 改完回车即存。颜色和删除在下面的菜单项里（颜色是子菜单、删除要两级确认）。
         */
        function MenuTagRenamer({ target, dismiss, t }) {
            const ref = tagRef(target);
            const current = ref === null ? "" : (Array.isArray(menuBridge.state?.tags) ? menuBridge.state.tags.find((item) => item.id === ref.id) : null)?.name ?? ref.name ?? "";
            const [draft, setDraft] = React.useState(current);
            const [busy, setBusy] = React.useState(false);
            const [hint, setHint] = React.useState("");

            const commit = React.useCallback(async () => {
                const name = draft.trim();
                if (ref === null) {
                    setHint(tt(t, "menu.tagMissing"));
                    return;
                }
                if (name === "") {
                    setHint(tt(t, "menu.newTagEmpty"));
                    return;
                }
                if (name === current) {
                    if (typeof dismiss === "function") dismiss();
                    return;
                }
                setBusy(true);
                try {
                    await api.tag({ action: "rename", id: ref.id, name });
                    announceChange();
                    if (typeof menuBridge.notify === "function") {
                        menuBridge.notify(tt(t, "menu.tagRenamed").replace("{name}", name), true);
                    }
                    if (typeof dismiss === "function") dismiss();
                } catch (failure) {
                    setHint(textOf(failure, t));
                } finally {
                    setBusy(false);
                }
            }, [draft, current, ref, t, dismiss]);

            return h(
                "div",
                { style: S.menuCreator, onMouseDown: (event) => event.stopPropagation() },
                h("div", { style: S.menuCreatorTitle }, tt(t, "menu.tagRenameTitle")),
                h(
                    "div",
                    { style: S.chipRow },
                    h("input", {
                        type: "text",
                        value: draft,
                        placeholder: tt(t, "menu.tagRenamePlaceholder"),
                        "aria-label": tt(t, "menu.tagRenamePlaceholder"),
                        autoFocus: true,
                        disabled: busy,
                        maxLength: 20,
                        style: { ...S.input, flex: "1 1 auto" },
                        onChange: (event) => {
                            setDraft(event.target.value);
                            if (hint !== "") setHint("");
                        },
                        onKeyDown: (event) => {
                            // 输入法组合中的回车是「选词」，不是提交 —— 中文名必须避开这一步。
                            if (event.key !== "Enter" || event.nativeEvent?.isComposing === true) return;
                            event.preventDefault();
                            event.stopPropagation();
                            void commit();
                        },
                    }),
                    h(
                        "button",
                        { type: "button", style: S.buttonPrimary, disabled: busy || draft.trim() === "", onClick: () => void commit() },
                        tt(t, "tag.save"),
                    ),
                ),
                hint === "" ? null : h("div", { style: S.menuCreatorHint }, hint),
            );
        }

        /* --------------------------------------------------------------- 数据 */
        /**
         * 这份 state 只从本机端点来；组件不缓存写入，任何写操作完成后统一 reload，
         * 让界面显示的永远是「磁盘上的事实」。
         */
        function useOrganizer() {
            const [state, setState] = React.useState(null);
            const [error, setError] = React.useState(null);
            const [loading, setLoading] = React.useState(true);
            const [busy, setBusy] = React.useState(false);
            const [notice, setNotice] = React.useState("");
            // 每次拉取都领一个序号：并发时只认最后发出的那一次。
            // 修复前慢的旧响应会覆盖新响应 —— 比如连着点两次刷新，先发出的先返回、
            // 后返回的是旧数据，界面就退回到了旧清单。
            const requestSeq = React.useRef(0);

            const reload = React.useCallback(async () => {
                const seq = ++requestSeq.current;
                setLoading(true);
                try {
                    const next = await api.getState();
                    if (seq !== requestSeq.current) return;
                    setState(next);
                    setError(null);
                } catch (failure) {
                    if (seq !== requestSeq.current) return;
                    setError(messageOf(failure));
                } finally {
                    if (seq === requestSeq.current) setLoading(false);
                }
            }, []);

            React.useEffect(() => {
                let alive = true;
                const seq = ++requestSeq.current;
                setLoading(true);
                api.getState().then(
                    (next) => {
                        if (!alive || seq !== requestSeq.current) return;
                        setState(next);
                        setError(null);
                    },
                    (failure) => {
                        if (!alive || seq !== requestSeq.current) return;
                        setError(messageOf(failure));
                    },
                ).finally(() => {
                    if (alive && seq === requestSeq.current) setLoading(false);
                });
                return () => {
                    alive = false;
                };
            }, []);

            const run = React.useCallback(async (work, success) => {
                setBusy(true);
                setNotice("");
                try {
                    const result = await work();
                    await reload();
                    if (typeof success === "function") setNotice(success(result));
                    else if (typeof success === "string") setNotice(success);
                } catch (failure) {
                    setError(messageOf(failure));
                } finally {
                    setBusy(false);
                }
            }, [reload]);

            /** 把最新清单交给菜单桥：菜单在 React 之外 resolve，只能从这里拿数据。 */
            React.useEffect(() => {
                if (state !== null) menuBridge.state = state;
            }, [state]);

            /** 菜单写完会广播；所有挂着的视图一起重拉，计数与分组跟着变。 */
            React.useEffect(() => {
                const onChange = () => {
                    void reload();
                };
                window.addEventListener(CHANGE_EVENT, onChange);
                return () => window.removeEventListener(CHANGE_EVENT, onChange);
            }, [reload]);

            /**
             * 提示条自己走：以前只有下一次操作才会把它冲掉，做完一件事走开再回来，
             * 那句「已保存」还挂着，让人以为又发生了一次。
             */
            React.useEffect(() => {
                if (notice === "") return undefined;
                /* 8 秒：成功提示往往是一行里唯一的变化（批量操作后列表本身几乎不动），
                   4.5 秒经常刚移开视线就没了。也要够久让屏幕阅读器读完。 */
                const timer = setTimeout(() => setNotice(""), 8000);
                return () => clearTimeout(timer);
            }, [notice]);

            return { state, error, loading, busy, notice, reload, run, setNotice };
        }
        /* --------------------------------------------------------------- 小组件 */

        /**
         * 标签注册表的 id → tag 索引，按数组引用缓存。
         *
         * 每次 state 刷新都会换一个新的 `tags` 数组，所以用 WeakMap 以数组为键：
         * 旧数组连同它的索引一起被回收，不会随着刷新越积越多。插件行是逐张渲染的，
         * 没有缓存时每张卡片都要重建一次 `Object.fromEntries(tags.map(...))`，
         * 28 个插件就是 28 次同样的建表 —— 纯浪费。
         */
        const TAG_INDEX_CACHE = new WeakMap();

        function tagIndex(tags) {
            if (!Array.isArray(tags)) return {};
            const cached = TAG_INDEX_CACHE.get(tags);
            if (cached !== undefined) return cached;
            const index = Object.fromEntries(tags.map((tag) => [tag.id, tag]));
            TAG_INDEX_CACHE.set(tags, index);
            return index;
        }

        function Badge({ children, on }) {
            return h("span", { style: on ? { ...S.badge, ...S.badgeOn } : S.badge }, children);
        }

        /**
         * 「选中」的勾。始终占位：未选中时留一个同宽的空格子，
         * 勾出现/消失不会把后面的字推来推去 —— 一排标签卡点来点去不该跳。
         */
        function Tick({ on }) {
            return h("span", { style: S.tick, "aria-hidden": true }, on ? "✓" : "");
        }

        function ErrorBar({ error, t }) {
            if (error === null) return null;
            /* role=alert：错误只出现在顶部，屏幕阅读器需要主动报一次；视觉用户靠红色边框。 */
            return h("div", { style: S.error, role: "alert" }, error.key === null ? error.raw : t(error.key));
        }

        /**
         * 把文本按查询词切成「命中 / 未命中」片段（纯函数，测试直接跑）。
         *
         * 过滤用的是 `includes`，所以这里也只做大小写不敏感的子串匹配 —— 保证
         * 「画成高亮的那几段」和「判定为命中的那一段」永远是同一个口径，不会出现
         * 明明这行留下了、却看不出哪里命中。
         */
        function splitHighlight(text, query) {
            const value = typeof text === "string" ? text : "";
            const needle = typeof query === "string" ? query.trim() : "";
            if (value === "" || needle === "") return [{ text: value, hit: false }];
            const haystack = value.toLowerCase();
            const target = needle.toLowerCase();
            const parts = [];
            let at = 0;
            while (at < value.length) {
                const found = haystack.indexOf(target, at);
                if (found < 0) {
                    parts.push({ text: value.slice(at), hit: false });
                    break;
                }
                if (found > at) parts.push({ text: value.slice(at, found), hit: false });
                parts.push({ text: value.slice(found, found + target.length), hit: true });
                at = found + target.length;
            }
            return parts;
        }

        /** 搜索命中的文字标出来 —— 别让用户猜这一行为什么被留下。 */
        function Highlight({ text, query }) {
            const parts = splitHighlight(text, query);
            if (parts.every((part) => part.hit === false)) return h(React.Fragment, null, text);
            return h(React.Fragment, null, parts.map((part, index) => (
                part.hit ? h("mark", { key: index, style: S.mark }, part.text) : part.text
            )));
        }

        /**
         * 标签卡片行（＝类别卡片）：一张卡就是一种分类，带颜色点与计数。
         * 「全部」和「未分类」两个固定卡片始终在最前，避免用户把筛没了当成插件丢了。
         * `total` 由调用方给插件总数 —— 一个插件多标签，把各标签计数相加会重复计。
         */
        function TagChips({ tags, tagCounts, total, active, onPick, t, tagTrigger }) {
            const untagged = tagCounts[""] ?? 0;
            // 真正的标签才挂右键手势（「全部」「未分类」不是注册表里的条目）。
            const card = (key, label, count, color, isActive, onPickIt, tag) => h("button", {
                key,
                type: "button",
                onClick: onPickIt,
                "aria-pressed": isActive,
                "data-po-chip": "",
                ...(tag === undefined ? {} : (tagTrigger ? tagTrigger(tag) : {})),
                // 选中态统一走 S.chipOn，不再拿标签色当描边 —— 灰标签选中时那样看不出来。
                style: isActive ? { ...S.tagCard, ...S.chipOn } : S.tagCard,
                title: tag === undefined ? `${label} · ${count}` : `${label} · ${count} — ${t("menu.tagHint")}`,
            },
                // 勾在最前面：选中与否靠它一眼看出，且未选中时也占着位置，卡片不会左右跳。
                h(Tick, { on: isActive }),
                color === null ? null : h("span", { style: { ...S.tagDot, background: color } }),
                label,
                h("span", { style: { ...S.faint, marginLeft: "2px" } }, String(count)));

            return h("div", { style: S.chipRow },
                // 「全部」不是真标签，不给颜色点 —— 只有注册表里的标签才带色点，一眼能分清。
                card("__all", t("filter.all"), total, null, active === "", () => onPick("")),
                tags.map((tag) => card(
                    tag.id, tag.name, tagCounts[tag.id] ?? 0, tag.color,
                    active === tag.id,
                    () => onPick(active === tag.id ? "" : tag.id),
                    tag,
                )),
                untagged === 0 ? null : card("__none", t("filter.untagged"), untagged, null, active === "__none", () => onPick(active === "__none" ? "" : "__none")),
            );
        }

        /** 顶部筛选条：搜索框 + 标签卡片 + 按标签分组开关。 */
        function FilterBar({ tags, tagCounts, total, activeTag, query, groupByTag, onTag, onQuery, onGroupByTag, t, tagTrigger }) {
            return h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                h("div", { style: { ...S.header, alignItems: "center" } },
                    h("input", {
                        value: query,
                        placeholder: t("search.placeholder"),
                        onChange: (event) => onQuery(event.target.value),
                        style: S.searchBox,
                    }),
                    query === "" ? null : h("button", { type: "button", style: S.button, onClick: () => onQuery("") }, t("search.clear")),
                    h("button", {
                        type: "button",
                        style: groupByTag ? { ...S.button, ...S.chipOn } : S.button,
                        "aria-pressed": groupByTag,
                        "data-po-chip": "",
                        onClick: () => onGroupByTag(!groupByTag),
                        title: t("tag.groupBy"),
                    }, h(Tick, { on: groupByTag }), t("tag.groupBy"))),
                h("div", null,
                    h("div", { style: S.sectionLabel }, t("search.category")),
                    h(TagChips, { tags, tagCounts, total, active: activeTag, onPick: onTag, t, tagTrigger })));
        }

        /** 备注：本地草稿，失焦或点保存才写 —— 不做每次键入一次 HTTP。 */
        function NoteField({ plugin, t, onSave, busy }) {
            const [draft, setDraft] = React.useState(plugin.note ?? "");
            const [dirty, setDirty] = React.useState(false);
            /* 保存还没回来时按下的第二次提交（失焦 + 回车连着来）不重复发请求。 */
            const saving = React.useRef(false);
            React.useEffect(() => {
                setDraft(plugin.note ?? "");
                setDirty(false);
            }, [plugin.name, plugin.note]);
            const commit = () => {
                if (!dirty || saving.current === true) return;
                saving.current = true;
                /* 只有真的写成功才把「未保存」收起来：以前是先清标记再发请求，
                   写失败时界面上看起来已经存好了，用户不会再试第二次。 */
                const pending = onSave(plugin.name, draft);
                if (pending !== null && typeof pending === "object" && typeof pending.then === "function") {
                    pending.then(() => { saving.current = false; setDirty(false); },
                        () => { saving.current = false; });
                    return;
                }
                saving.current = false;
                setDirty(false);
            };
            return h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flex: "1 1 260px", minWidth: 0 } },
                h("input", {
                    value: draft,
                    placeholder: t("note.placeholder"),
                    disabled: busy,
                    onChange: (event) => {
                        setDraft(event.target.value);
                        setDirty(true);
                    },
                    onBlur: commit,
                    onKeyDown: (event) => {
                        if (event.key !== "Enter") return;
                        /* 中文/日文输入法选词时按回车是「确认候选」，不是「提交备注」。 */
                        if (event.isComposing === true || event.nativeEvent?.isComposing === true) return;
                        event.preventDefault();
                        commit();
                    },
                    style: { ...S.input, flex: "1 1 auto" },
                }),
                dirty ? h("span", { style: { ...S.faint, color: C.accent, whiteSpace: "nowrap" } }, t("note.unsaved")) : null);
        }

        /** 启停开关：先弹确认条，确认后才发 confirm:true —— 写补丁层必须二次确认。 */
        function ToggleControl({ plugin, t, onToggle, busy }) {
            const [pending, setPending] = React.useState(false);
            const status = statusOf(plugin);
            const nextAction = plugin.enabled ? "disable" : "enable";
            const label = plugin.enabled ? t("disable") : t("enable");
            if (!pending) {
                return h("button", {
                    type: "button",
                    disabled: busy,
                    onClick: () => setPending(true),
                    style: S.button,
                    title: `${status ? t(status.key) : ""} — ${label}`,
                }, label);
            }
            return h("div", { style: { ...S.confirm, flexBasis: "100%" } },
                h("div", { style: { fontWeight: 600 } }, t("confirm.title").replace("{action}", t(nextAction === "disable" ? "disable" : "enable")).replace("{name}", plugin.name)),
                h("div", { style: S.faint }, t("confirm.body")),
                h("div", { style: { display: "flex", gap: "8px" } },
                    h("button", {
                        type: "button",
                        disabled: busy,
                        style: S.buttonPrimary,
                        onClick: () => {
                            setPending(false);
                            onToggle(plugin.name, !plugin.enabled);
                        },
                    }, t("confirm.ok").replace("{action}", t(nextAction === "disable" ? "disable" : "enable"))),
                    h("button", { type: "button", disabled: busy, style: S.button, onClick: () => setPending(false) }, t("confirm.cancel"))));
        }

        /**
         * 只靠右键的「小卡」补键盘入口。
         *
         * 标签小卡与组头徽章本身是 `<span>`：宿主注入了 `contextMenu.getTriggerProps`
         * 时它们能 Shift+F10，宿主没注入（或旧版本）时就只剩鼠标右键 ——
         * 键盘 / 触屏用户完全够不到。这里统一补 `role=button` + Tab 焦点，
         * Enter/Space 在元素中心派发一次 `contextmenu` 事件，走的还是同一条菜单管线。
         */
        function keyboardMenuProps(props, label) {
            const base = props ?? {};
            const previous = base.onKeyDown;
            return {
                ...base,
                role: base.role ?? "button",
                tabIndex: base.tabIndex === undefined ? 0 : base.tabIndex,
                "aria-label": base["aria-label"] ?? label,
                onKeyDown: (event) => {
                    if (typeof previous === "function") previous(event);
                    if (event.defaultPrevented) return;
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    const node = event.currentTarget;
                    if (node === null || node === undefined || typeof node.dispatchEvent !== "function") return;
                    if (typeof MouseEvent !== "function") return;
                    let left = 0;
                    let top = 0;
                    try {
                        const rect = typeof node.getBoundingClientRect === "function" ? node.getBoundingClientRect() : null;
                        left = Number(rect?.left ?? 0) + 8;
                        top = Number(rect?.top ?? 0) + 8;
                    } catch {
                        /* 拿不到位置就按 (8,8) 派发，菜单仍能开。 */
                    }
                    node.dispatchEvent(new MouseEvent("contextmenu", {
                        bubbles: true, cancelable: true, clientX: left, clientY: top,
                    }));
                },
            };
        }

        /** 一个标签的小卡（显示在插件卡上）。右键它也直接开标签菜单。 */
        function TagMini({ tag, trigger }) {
            const color = tag?.color ?? "#8a8a8a";
            const label = tag?.name ?? tag?.id;
            /* 已删标签没有注册表条目、没有菜单可开：不给它伪造一个按了没反应的按钮。 */
            const menu = trigger === null || trigger === undefined ? {} : keyboardMenuProps(trigger, label);
            return h("span", { style: S.tagMini, title: label, ...menu },
                h("span", { style: { ...S.tagDot, background: color } }),
                label);
        }

        /** 多标签选择器：列出注册表全部标签，点选/取消即时写回（整份替换）。 */
        function TagPicker({ plugin, tags, t, busy, onSave }) {
            const selected = Array.isArray(plugin.tags) ? plugin.tags : [];
            const toggle = (id) => {
                const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
                onSave(plugin.name, next);
            };
            if (tags.length === 0) return h("div", { style: S.faint }, t("tag.none"));
            return h("div", { style: S.chipRow }, tags.map((tag) => {
                const on = selected.includes(tag.id);
                return h("button", {
                    key: tag.id,
                    type: "button",
                    disabled: busy,
                    "aria-pressed": on,
                    "data-po-chip": "",
                    onClick: () => toggle(tag.id),
                    style: on ? { ...S.tagCard, ...S.chipOn } : S.tagCard,
                },
                    h(Tick, { on }),
                    h("span", { style: { ...S.tagDot, background: tag.color } }),
                    tag.name);
            }));
        }

        /**
         * 分组组头（照 WH3-Mod-Manager 的 ModListCategoryHeader）：
         * 彩色标签徽章 + `未启用/总数` 计数 + 折叠箭头 + 整组启停。
         * 自成一个组件，是因为「按标签分组」下每个组都要一份，且各自有独立的折叠/确认状态。
         */
        function GroupHeader({ tag, mods, t, busy, collapsed, onCollapse, onToggleAll, trigger }) {
            const total = mods.length;
            const off = mods.filter((plugin) => plugin.enabled !== true).length;
            const color = tag?.color ?? "#8a8a8a";
            const label = tag?.name ?? t("tag.none");
            const everyEnabled = off === 0;
            // 整组启停一次改一整组（可能几十个），点一下立刻写太危险：
            // 先在本组头里展开确认条，确认后才真正发批量请求。
            const [pending, setPending] = React.useState(null);
            const action = t(pending?.enabled === true ? "enable" : "disable");
            return h("div", { style: { ...S.groupHeader, flexWrap: "wrap" } },
                h("button", {
                    type: "button",
                    style: { ...S.linkButton, color: C.muted, padding: "0 2px" },
                    title: collapsed ? t("group.expand") : t("group.collapse"),
                    "aria-expanded": collapsed !== true,
                    onClick: onCollapse,
                }, collapsed ? "▸" : "▾"),
                h("span", {
                    style: { ...S.groupBadge, background: color, cursor: tag === null ? undefined : "context-menu" },
                    title: tag === null ? label : `${label} — ${t("menu.tagHint")}`,
                    ...(tag === null || trigger === null || trigger === undefined ? {} : keyboardMenuProps(trigger, label)),
                }, label),
                h("span", { style: { ...S.faint, opacity: everyEnabled ? 0.65 : 1 } },
                    t("group.count").replace("{off}", String(off)).replace("{total}", String(total))),
                h("span", { style: { flex: "1 1 auto" } }),
                pending === null
                    ? h("button", {
                        type: "button",
                        style: S.button,
                        disabled: busy || total === 0,
                        title: t("group.toggleAll"),
                        onClick: () => setPending({ enabled: !everyEnabled }),
                    }, t(everyEnabled ? "disable" : "enable"))
                    : h("div", { style: S.confirm },
                        h("div", { style: { fontWeight: 600 } },
                            t("bulk.confirmTitle").replace("{action}", action).replace("{n}", String(total))),
                        h("div", { style: S.faint }, t("bulk.confirmBody").replace("{n}", String(total))),
                        h("div", { style: { display: "flex", gap: "8px" } },
                            h("button", {
                                type: "button", style: S.buttonPrimary, disabled: busy,
                                onClick: () => {
                                    const enabled = pending.enabled;
                                    setPending(null);
                                    onToggleAll(mods, enabled);
                                },
                            }, t("bulk.confirmOk").replace("{action}", action)),
                            h("button", { type: "button", style: S.button, onClick: () => setPending(null) }, t("confirm.cancel")))));
        }

        /** 标签调色板：点色块即改色（整份替换 color 字段，其余不动）。 */
        function ColorSwatches({ tag, palette, t, busy, onPick }) {
            const colors = Array.isArray(palette) && palette.length > 0 ? palette : [{ id: "slate", hex: "#8a8a8a" }];
            return h("span", { style: { ...S.chipRow, gap: "4px" }, title: t("tag.colorHint") },
                colors.map((color) => {
                    const on = (tag.color ?? "#8a8a8a").toLowerCase() === color.hex.toLowerCase();
                    return h("button", {
                        key: color.id,
                        type: "button",
                        "aria-label": `${t("tag.color")}: ${color.id}`,
                        title: color.id,
                        disabled: busy,
                        onClick: () => onPick(tag.id, color.hex),
                        style: on
                            ? { ...S.swatch, background: color.hex, ...S.swatchActive }
                            : { ...S.swatch, background: color.hex },
                    });
                }));
        }

        /** 中文名 / 英文名（别称）/ 作者的内联编辑器。 */
        function MetaEditor({ plugin, t, busy, onSave }) {
            const [cn, setCn] = React.useState(plugin.displayName ?? "");
            const [alias, setAlias] = React.useState(plugin.nameAlias ?? "");
            const [author, setAuthor] = React.useState(plugin.author ?? "");
            const save = () => onSave(plugin.name, { displayName: cn, alias, author });
            return h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", padding: "4px 0" } },
                h("input", { value: cn, placeholder: t("meta.cnName"), disabled: busy, onChange: (e) => setCn(e.target.value), style: { ...S.input, flex: "1 1 130px" } }),
                h("input", { value: alias, placeholder: t("meta.alias"), disabled: busy, onChange: (e) => setAlias(e.target.value), style: { ...S.input, flex: "1 1 130px" } }),
                h("input", { value: author, placeholder: t("meta.author"), disabled: busy, onChange: (e) => setAuthor(e.target.value), style: { ...S.input, flex: "1 1 130px" } }),
                h("button", { type: "button", style: S.buttonPrimary, disabled: busy, onClick: save }, t("meta.save")));
        }

        /**
         * 一个插件 = 一行。四列信息（中文名 / 英文名别称 / 作者 / 标签）加开关排在同一行；
         * 点行尾的 ▾ 才展开编辑细节（资料 / 备注 / 说明），默认收起以节省面积。
         * 标签列直接显示已选标签卡片，展开区里点标签卡片即可增删（标签即分类）。
         */
        function PluginCard({ plugin, tags, t, busy, onNote, onToggle, onMeta, onTags, selected, onSelect, selectable, trigger, tagTrigger, query, lang, dragProps, dragSide, dragActive, index }) {
            const status = statusOf(plugin);
            const [expanded, setExpanded] = React.useState(false);
            const shownName = displayNameOf(plugin, lang);
            const shownDescription = descriptionOf(plugin, lang);
            const badges = [];
            if (plugin.hasClient) badges.push(h(Badge, { key: "client", on: true }, t("badge.client")));
            if (plugin.builtin) badges.push(h(Badge, { key: "builtin" }, t("badge.builtin")));
            const childCount = Array.isArray(plugin.children) ? plugin.children.length : 0;
            if (childCount > 0) badges.push(h(Badge, { key: "children" }, t("badge.children").replace("{n}", String(childCount))));
            if (plugin.missing) badges.push(h(Badge, { key: "missing" }, t("badge.missing")));

            const tagById = tagIndex(tags);
            const pluginTags = Array.isArray(plugin.tags) ? plugin.tags : [];
            const ellipsis = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
            const taggedManually = plugin.tagSource === "manual";

            /* 行内只排布局；卡片底色、hover、选中强调条由样式表按 data-po-row 接管
               （内联样式会盖掉 :hover，所以这里绝不能写 background / box-shadow）。 */
            const rowStyle = {
                display: "grid",
                gridTemplateColumns: "28px 16px 10px minmax(96px, 150px) minmax(140px, 1fr) minmax(70px, 110px) minmax(90px, 1fr) 22px auto",
                gap: "8px", alignItems: "center",
                padding: "2px 0",
                opacity: plugin.enabled ? 1 : 0.86,
            };

            const main = h("div", { style: rowStyle },
                /* 序号：手工顺序里的位次，列排序不会改变它。 */
                h("span", { style: S.rowIndex, title: t("col.index") }, index === undefined || index === null ? "" : String(index)),
                selectable
                    ? h("input", {
                        type: "checkbox",
                        checked: selected === true,
                        disabled: busy,
                        onChange: () => onSelect(plugin.name),
                        style: { cursor: "pointer", margin: 0 },
                    })
                    : h("span", null),
                h("span", { style: { ...S.dot, background: status.color, marginTop: 0 }, title: status.key ? t(status.key) : "" }),
                h("span", { style: { fontWeight: 600, fontSize: "12.5px", ...ellipsis }, title: shownName },
                    h(Highlight, { text: shownName, query })),
                h("span", { style: { ...S.name, ...ellipsis }, title: plugin.name },
                    h(Highlight, { text: plugin.name, query }),
                    plugin.nameAlias ? h("span", { style: S.faint }, ` (${plugin.nameAlias})`) : null,
                    plugin.version === undefined ? null : h("span", { style: S.faint }, ` v${plugin.version}`)),
                h("span", { style: { ...S.faint, ...ellipsis }, title: plugin.author || "" }, plugin.author || "—"),
                h("span", { style: { ...S.chipRow, overflow: "hidden" }, title: taggedManually ? t("tag.manual") : (pluginTags.length > 0 ? t("tag.auto") : "") },
                    pluginTags.length === 0
                        ? h("span", { style: S.faint }, t("tag.none"))
                        : pluginTags.map((id) => {
                            const real = tagById[id];
                            return h(TagMini, {
                                key: id,
                                tag: real ?? { id, name: id, color: "#8a8a8a" },
                                // 已删标签只剩个 id（`__orphan` 类），没有注册表条目就没菜单可开。
                                trigger: real === undefined ? null : (tagTrigger ? tagTrigger(real) : null),
                            });
                        })),
                h("button", {
                    type: "button", style: S.linkButton,
                    title: t("meta.edit"),
                    onClick: () => setExpanded(!expanded),
                }, expanded ? "▴" : "▾"),
                h(ToggleControl, { plugin, t, busy, onToggle }));

            const detail = expanded ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", padding: "6px 0 10px 18px" } },
                h("div", null,
                    h("div", { style: S.sectionLabel }, `${t("tag.add")}${taggedManually ? "" : ` · ${t("tag.auto")}`}`),
                    h(TagPicker, { plugin, tags, t, busy, onSave: onTags })),
                h(MetaEditor, { plugin, t, busy, onSave: onMeta }),
                h(NoteField, { plugin, t, busy, onSave: onNote }),
                badges.length > 0 ? h("div", { style: S.chipRow }, badges) : null,
                shownDescription ? h("div", { style: S.faint }, shownDescription) : null,
                h("div", { style: { ...S.faint, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", wordBreak: "break-all" } },
                    plugin.spec ? `${plugin.spec}` : "")) : null;

            /* 整个插件 = 一张卡片。data-po-row 交给样式表管底色 / hover / 选中强调条，
               data-selected 只表达状态，不直接决定长相。

               键盘：行是 `role=listitem`（容器的 `role=list` 在 renderPluginGroups），
               Enter/Space 展开或收起细节 —— 行里全是控件，没法把整行做成按钮，
               但「聚焦这一行、按回车看详情」是可聚焦元素必须给出的动作。
               焦点在行内按钮 / 输入框上时让它们自己处理，不抢。 */
            return h("div", {
                ...(trigger ?? {}),
                ...(dragProps ?? {}),
                "data-po-row": "",
                "data-selected": selected === true ? "true" : "false",
                role: "listitem",
                "aria-expanded": expanded,
                onKeyDown: (event) => {
                    const previous = trigger?.onKeyDown;
                    if (typeof previous === "function") previous(event);
                    if (event.defaultPrevented) return;
                    if (event.key !== "Enter" && event.key !== " ") return;
                    const target = event.target;
                    if (target !== null && target !== undefined && typeof target.closest === "function"
                        && target.closest("input,button,select,textarea,a,label") !== null) {
                        return;
                    }
                    event.preventDefault();
                    if (selectable && typeof onSelect === "function") onSelect(plugin.name);
                    else setExpanded((current) => !current);
                },
                style: { ...S.rowCard, ...dragOutline(dragSide), ...(dragProps === undefined ? null : { cursor: "grab" }), ...(dragActive === true ? { opacity: 0.45 } : null) },
                title: t("menu.hint"),
            }, main, detail);
        }

        /* --------------------------------------------------------------- 设置页分节 */

        /** 共享的写操作回调集合（两个视图都用），依赖 run/t。 */
        function useMutations(run, tags, t) {
            const note = (plugin, text) => run(() => api.note(plugin, text), `${t("note.saved")}：${plugin}`);
            const meta = (plugin, patch) => run(() => api.meta(plugin, patch), t("meta.saved"));
            const pluginTags = (plugin, next) => run(() => api.pluginTags(plugin, next), `${tt(t, "tag.saved")}：${plugin}`);
            const toggle = (plugin, enabled) => run(
                () => api.toggle(plugin, enabled, true),
                () => t("done.toggle")
                    .replace("{action}", enabled ? t("enable") : t("disable"))
                    .replace("{name}", plugin),
            );
            return { note, meta, pluginTags, toggle };
        }

        /** 批量写操作：成功文案要如实说清「几个插件、做了什么」。 */
        function useBulkMutations(run, tags, t, clearSelection) {
            const tagById = tagIndex(tags);
            const bulkTags = (names, tagIds, mode) => run(
                () => api.bulkTags(names, tagIds, mode),
                () => {
                    const label = tagIds.map((id) => tagById[id]?.name ?? id).join("、");
                    const action = mode === "remove" ? t("bulk.removed") : (mode === "replace" ? t("bulk.replaced") : t("bulk.added"));
                    clearSelection();
                    return fillCount(tt(t, "bulk.tagDone"), t, names.length).replace("{action}", action).replace("{tag}", label);
                },
            );
            /**
             * `options.keepSelection === true` 用于「整组启停」：组头操作不该顺手清掉用户
             * 手动勾选的批量选择，否则勾了一批再点组头，勾选就没了。
             */
            const bulkToggle = (names, enabled, options) => run(
                () => api.bulkToggle(names, enabled, true),
                () => {
                    if (options?.keepSelection !== true) clearSelection();
                    return fillCount(tt(t, "bulk.toggleDone"), t, names.length)
                        .replace("{action}", enabled ? t("enable") : t("disable"));
                },
            );
            return { bulkTags, bulkToggle };
        }

        /**
         * 分组视图的折叠与整组启停状态。
         *
         * 折叠状态只活在这次会话里（刷新后回到全展开）—— 它是个阅读辅助，不是用户配置，
         * 没必要为它污染 state.json。整组启停则走批量端点，仍然只备份一次补丁文件。
         */
        function useGroupControls(t, bulkToggle) {
            const [collapsedGroups, setCollapsedGroups] = React.useState({});
            const onCollapseGroup = (key) => setCollapsedGroups((current) => ({
                ...current,
                [key]: !current[key],
            }));
            const onToggleGroup = (mods, enabled) => {
                const names = mods.map((plugin) => plugin.name);
                if (names.length === 0) return;
                bulkToggle(names, enabled, { keepSelection: true });
            };
            return { collapsedGroups, onCollapseGroup, onToggleGroup };
        }

        /* --------------------------------------------------------------- 导出 */

        /* <markdown> 同样被 test/markdown.test.js 按标记原样抽取，改动请保持自包含。 */
        /**
         * 生成备案清单 Markdown（纯前端，不新增端点、零写盘风险）。
         * 按标签分组；同一插件多标签会在多组里各出现一次，未分类单列一组。
         */
        function buildMarkdown(state, tags, t) {
            const plugins = state.plugins ?? [];
            const lines = [];
            const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
            lines.push("# 插件备案清单");
            lines.push("");
            lines.push(`> 由 dsh-plugin-organizer 于 ${stamp} 自动生成。`);
            if (state.profile) {
                lines.push(`> profile：\`${state.profile.dir}\` · 共 ${plugins.length} 个插件`);
            }
            lines.push("");

            const describe = (plugin) => {
                const tagsText = (plugin.tags ?? []).map((id) => tags.find((tag) => tag.id === id)?.name ?? id).join("、");
                const state_ = plugin.builtin
                    ? t("badge.builtin")
                    : (plugin.enabled ? t("status.enabled") : t("status.disabledByYou"));
                const bits = [
                    `- **${plugin.displayName || plugin.name}** \`${plugin.name}\``,
                    plugin.version ? `  v${plugin.version}` : "",
                    plugin.author ? ` · ${plugin.author}` : "",
                    ` — ${state_}`,
                    tagsText ? ` · 标签：${tagsText}` : "",
                ];
                const head = bits.join("");
                const out = [head];
                if (plugin.note) out.push(`  - 备注：${plugin.note}`);
                if (plugin.description) out.push(`  - 说明：${plugin.description}`);
                return out;
            };

            const used = new Set();
            for (const tag of tags) {
                const group = plugins.filter((plugin) => (plugin.tags ?? []).includes(tag.id));
                if (group.length === 0) continue;
                group.forEach((plugin) => used.add(plugin.name));
                lines.push(`## ${tag.name}（${group.length}）`);
                lines.push("");
                for (const plugin of group) lines.push(...describe(plugin));
                lines.push("");
            }
            const untagged = plugins.filter((plugin) => !used.has(plugin.name));
            if (untagged.length > 0) {
                lines.push(`## ${t("tag.none")}（${untagged.length}）`);
                lines.push("");
                for (const plugin of untagged) lines.push(...describe(plugin));
                lines.push("");
            }
            return lines.join("\n");
        }
        /* </markdown> */

        /** 导出面板：一键下载 + 下方 textarea 兜底（桌面端下载被拦时可手工复制）。 */
        function ExportPanel({ state, tags, t }) {
            const [open, setOpen] = React.useState(false);
            const [text, setText] = React.useState("");
            const [copied, setCopied] = React.useState(false);

            const generate = () => {
                const markdown = buildMarkdown(state, tags, t);
                setText(markdown);
                setOpen(true);
                setCopied(false);
            };

            const download = () => {
                const markdown = text === "" ? buildMarkdown(state, tags, t) : text;
                try {
                    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
                    const url = URL.createObjectURL(blob);
                    const stamp = new Date().toISOString().slice(0, 10);
                    const anchor = document.createElement("a");
                    anchor.href = url;
                    anchor.download = `插件备案清单-${stamp}.md`;
                    document.body.appendChild(anchor);
                    anchor.click();
                    document.body.removeChild(anchor);
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch {
                    // 下载被拦不是错误：下方 textarea 里的全文照样能手工复制。
                }
            };

            const copy = () => {
                const markdown = text === "" ? buildMarkdown(state, tags, t) : text;
                setText(markdown);
                setOpen(true);
                try {
                    void navigator.clipboard?.writeText(markdown).then(
                        () => setCopied(true),
                        () => setCopied(false),
                    );
                } catch {
                    setCopied(false);
                }
            };

            return h("div", { style: S.card },
                h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
                    h("button", { type: "button", style: S.linkButton, onClick: () => (open ? setOpen(false) : generate()) }, `${open ? "▾" : "▸"} ${t("export.title")}`),
                    h("span", { style: S.faint }, t("export.hint")),
                    open ? h("button", { type: "button", style: S.button, onClick: download }, t("export.download")) : null,
                    open ? h("button", { type: "button", style: S.button, onClick: copy }, copied ? t("export.copied") : t("export.copy")) : null),
                open
                    ? h("textarea", {
                        value: text === "" ? buildMarkdown(state, tags, t) : text,
                        readOnly: true,
                        rows: 12,
                        style: { ...S.input, width: "100%", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "11.5px", resize: "vertical" },
                    })
                    : null);
        }

        /* --------------------------------------------------------------- 双语与拖拽 */

        /** 目录里中英各存一份，按当前语言取；缺一侧就落回另一个。 */
        function preferredText(plugin, field, lang) {
            const map = plugin === null || plugin === undefined ? null : plugin[field];
            if (map === null || typeof map !== "object") return "";
            const value = lang === "en" ? map.en : map.zh;
            return typeof value === "string" ? value : "";
        }

        /** 显示用名字：用户手改的已经在 nameLocalized 里优先了，这里只看语言。 */
        function displayNameOf(plugin, lang) {
            if (plugin === null || plugin === undefined) return "";
            return preferredText(plugin, "nameLocalized", lang) || plugin.displayName || plugin.name;
        }

        function descriptionOf(plugin, lang) {
            return preferredText(plugin, "descriptionLocalized", lang) || plugin.description || "";
        }

        /* <sorting> */

        /*
         * 排序。
         *
         * 这里有个刻意的分工：
         *   - **序号** 表达「手工顺序里的第几位」，只由拖拽改变；
         *   - **列排序**（点名 / 包名 / 作者）只改变显示行的先后，**不动序号**。
         *
         * 所以按标题排序时，序号会是乱的 —— 这不是 bug：它正好告诉你这一行在你的
         * 手工顺序里排第几，排完序还认得出「我原本把它放在哪」。
         */
        const SORT_KEYS = ["name", "package", "author"];

        const SORT_VALUE = {
            name: (plugin, lang) => displayNameOf(plugin, lang),
            package: (plugin) => plugin.name,
            author: (plugin) => plugin.author || "",
        };

        /** 列排序：不改入参，同值时保持手工顺序（现代引擎的 sort 是稳定的）。 */
        function sortPlugins(list, sortKey, sortDir, lang) {
            const rows = Array.isArray(list) ? list : [];
            if (SORT_KEYS.includes(sortKey) !== true) return rows;
            const pick = SORT_VALUE[sortKey];
            const sign = sortDir === -1 ? -1 : 1;
            const locale = lang === "zh" ? "zh-Hans-CN" : "en";
            return [...rows].sort((left, right) => {
                const a = String(pick(left, lang) ?? "");
                const b = String(pick(right, lang) ?? "");
                const order = a.localeCompare(b, locale, { numeric: true, sensitivity: "base" });
                return order === 0 ? 0 : order * sign;
            });
        }

        /** 序号：按**手工顺序**编号，与当前列排序无关。返回 name → 1..N。 */
        function rankByManual(list) {
            const rows = Array.isArray(list) ? list : [];
            const rank = new Map();
            rows.forEach((plugin, index) => rank.set(plugin.name, index + 1));
            return rank;
        }

        /** 表头点一下的循环：无序 → 升序 → 降序 → 回到手工顺序。 */
        function nextSortState(sortKey, sortDir, clicked) {
            if (sortKey !== clicked) return { sortKey: clicked, sortDir: 1 };
            if (sortDir === 1) return { sortKey: clicked, sortDir: -1 };
            return { sortKey: "", sortDir: 1 };
        }

        /** 把一组成员的新顺序写回整份顺序里它们原来占的槽位，其余插件一格不动。 */
        function spliceMembers(all, members, ordered) {
            const names = Array.isArray(all) ? all : [];
            const picked = new Set(Array.isArray(members) ? members : []);
            const next = Array.isArray(ordered) ? ordered : [];
            let cursor = 0;
            return names.map((name) => (picked.has(name) && cursor < next.length ? next[cursor++] : name));
        }

        /* </sorting> */

        /**
         * 在一份完整顺序里，把被拖动的那一格挪到目标位置 —— 只重排 visible 覆盖到的槽位，
         * 其余插件的位置一动不动（否则拖一下会把没显示的插件顺序也搅乱）。
         */
        function moveWithin(all, picked, from, to) {
            const slots = [];
            all.forEach((name, index) => {
                if (picked.has(name)) slots.push(index);
            });
            const sequence = slots.map((index) => all[index]);
            if (from < 0 || from >= sequence.length || to < 0 || to >= sequence.length) return all;
            const [moved] = sequence.splice(from, 1);
            sequence.splice(to, 0, moved);
            const next = [...all];
            slots.forEach((slot, index) => {
                next[slot] = sequence[index];
            });
            return next;
        }

        /* <dnd> */
        /* 指针拖拽的阈值：移动超过这么多像素才算「在拖」，否则仍当成一次点击。 */
        const POINTER_DRAG_SLOP = 4;
        /* 未分类组在 store 里的 key 是空串，而空串又被平铺视图占着 —— 给它一个专属哨兵，
           免得在分组视图里拖「未分类」的行被当成平铺拖动。 */
        const UNTAGGED_SCOPE = "__untagged__";

        /**
         * 指针拖拽重排。
         *
         * 为什么不用 HTML5 `draggable`：宿主是 Electron，行里还有复选框 / 按钮 / 输入框，
         * 原生拖拽既要求按下即开始（会和点击、文本选择打架），又容易在重渲染时被浏览器取消，
         * 而且落点提示还得自己算。指针事件是纯客户端可控的：按下只记起点，移动超过阈值才算拖，
         * 抬起时用 `elementFromPoint` 反查指针底下那一行的 `data-po-drop`。
         *
         * `scope` 用来隔离容器：平铺传 `""`，分组传组 key —— 一个插件可能本来就属于多个组，
         * 跨组拖动没有明确语义，所以只接受同 scope 的落点。
         */
        /* 每个列表一份拖拽实例 id：同一页面可能同时挂着两份列表，落点必须回到自己这份。 */
        let dragOwnerSeq = 0;

        /* 拖到可视区上下沿多少像素内开始自动滚动，以及每帧最多滚多少。 */
        const DRAG_EDGE_ZONE = 48;
        const DRAG_SCROLL_STEP = 16;
        const DRAG_SCROLL_MAX = 40;

        /** 从被拖的行往上找第一个真正能滚的祖先：DSH 设置页的滚动容器不是 window。 */
        function scrollParentOf(node) {
            let current = node;
            while (current !== null && current !== undefined) {
                if (typeof current.scrollHeight === "number" && typeof current.clientHeight === "number"
                    && current.scrollHeight > current.clientHeight + 8) {
                    return current;
                }
                current = current.parentElement ?? null;
            }
            return null;
        }

        function usePointerReorder(onDrop) {
            const origin = React.useRef(null);
            const drop = React.useRef(onDrop);
            drop.current = onDrop;
            const owner = React.useRef(null);
            if (owner.current === null) {
                dragOwnerSeq += 1;
                owner.current = `po-dnd-${dragOwnerSeq}`;
            }
            const [hint, setHint] = React.useState(null);
            /* 收尾时读的是「此刻」的落点，用 ref 镜像一份，免得在 updater 里做副作用。 */
            const hintRef = React.useRef(null);
            hintRef.current = hint;

            React.useEffect(() => {
                if (typeof window === "undefined") return undefined;

                const frame = typeof window.requestAnimationFrame === "function"
                    ? (work) => window.requestAnimationFrame(work)
                    : (work) => window.setTimeout(work, 16);
                const cancelFrame = typeof window.cancelAnimationFrame === "function"
                    ? (id) => window.cancelAnimationFrame(id)
                    : (id) => window.clearTimeout(id);

                let pending = 0;
                let latest = null;
                let scroller = null;

                const spotFrom = (event) => {
                    if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") return null;
                    const node = document.elementFromPoint(event.clientX, event.clientY);
                    const cell = node !== null && node !== undefined && typeof node.closest === "function"
                        ? node.closest("[data-po-drop]")
                        : null;
                    if (cell === null || cell === undefined) return null;
                    const index = Number(cell.getAttribute("data-po-drop"));
                    if (Number.isInteger(index) !== true) return null;
                    return {
                        scope: cell.getAttribute("data-po-scope") ?? "",
                        owner: cell.getAttribute("data-po-owner") ?? "",
                        index,
                    };
                };

                /**
                 * 指针挨着可视区上下沿时滚一帧，返回这一帧实际滚了多少像素。
                 * 先读后写再读一次：滚到尽头时“实际滚动量”是 0，自动滚动自然停。
                 */
                const scrollWith = (event) => {
                    const container = scroller;
                    const rect = container !== null && typeof container.getBoundingClientRect === "function"
                        ? container.getBoundingClientRect()
                        : null;
                    const viewport = typeof window.innerHeight === "number" ? window.innerHeight : 0;
                    const top = rect === null ? 0 : rect.top;
                    const bottom = rect === null ? viewport : rect.bottom;
                    if (bottom <= top) return 0;
                    let wanted = 0;
                    if (event.clientY > bottom - DRAG_EDGE_ZONE) {
                        wanted = Math.min(DRAG_SCROLL_MAX, DRAG_SCROLL_STEP + (event.clientY - (bottom - DRAG_EDGE_ZONE)));
                    } else if (event.clientY < top + DRAG_EDGE_ZONE) {
                        wanted = -Math.min(DRAG_SCROLL_MAX, DRAG_SCROLL_STEP + ((top + DRAG_EDGE_ZONE) - event.clientY));
                    }
                    if (wanted === 0) return 0;
                    const read = () => (container !== null
                        ? container.scrollTop
                        : (typeof window.scrollY === "number" ? window.scrollY : 0));
                    const before = read();
                    if (container !== null) container.scrollTop = before + wanted;
                    else if (typeof window.scrollBy === "function") window.scrollBy(0, wanted);
                    return read() - before;
                };

                const evaluate = () => {
                    pending = 0;
                    const start = origin.current;
                    const event = latest;
                    if (start === null || start.active !== true || event === null) return;
                    const scrolled = scrollWith(event);
                    const spot = spotFrom(event);
                    const over = spot !== null && spot.scope === start.scope && spot.owner === owner.current
                        ? spot.index
                        : null;
                    setHint((current) => (current !== null && current.from === start.index && current.over === over
                        ? current
                        : { owner: owner.current, scope: start.scope, from: start.index, over }));
                    /* 指针停在边缘不动时 rAF 已经停了；这一帧真的滚了才继续排下一帧，
                       直到滚到尽头（实际滚动量为 0）为止。 */
                    if (scrolled !== 0) pending = frame(evaluate);
                };

                const onMove = (event) => {
                    const start = origin.current;
                    if (start === null) return;
                    if (start.active !== true) {
                        const distance = Math.abs(event.clientX - start.x0) + Math.abs(event.clientY - start.y0);
                        if (distance < POINTER_DRAG_SLOP) return;
                        start.active = true;
                        scroller = scrollParentOf(start.node);
                        try {
                            document.body.style.userSelect = "none";
                        } catch {
                            /* 设不上也不影响拖拽。 */
                        }
                    }
                    latest = { clientX: event.clientX, clientY: event.clientY };
                    /* 一次指针事件不立刻算落点：合并到下一帧。触控板一秒能来上百个
                       pointermove，每次都 elementFromPoint + setState 太浪费。 */
                    if (pending === 0) pending = frame(evaluate);
                };

                const finish = () => {
                    if (pending !== 0) {
                        cancelFrame(pending);
                        pending = 0;
                    }
                    latest = null;
                    scroller = null;
                    const start = origin.current;
                    origin.current = null;
                    try {
                        document.body.style.userSelect = "";
                    } catch {
                        /* 无所谓。 */
                    }
                    /* 落点从「当前」hint 里读，但真正触发重排放在 updater 外面 —— 在
                       setState 的 updater 里跑副作用，StrictMode 会把同一次拖动提交两遍。 */
                    const applied = hintRef.current;
                    setHint(null);
                    if (start !== null && start.active === true && applied !== null
                        && applied.over !== null && applied.over !== start.index) {
                        drop.current(start.index, applied.over, start.scope);
                    }
                };

                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", finish);
                window.addEventListener("pointercancel", finish);
                /* 指针在窗外抬起时收不到 pointerup，会留下一个「一直在拖」的状态和
                   被锁住的文本选择 —— 失焦时补一次收尾。 */
                window.addEventListener("blur", finish);
                return () => {
                    if (pending !== 0) cancelFrame(pending);
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", finish);
                    window.removeEventListener("pointercancel", finish);
                    window.removeEventListener("blur", finish);
                };
            }, []);

            const handlers = (index, scope = "") => ({
                "data-po-drop": String(index),
                "data-po-scope": scope,
                "data-po-owner": owner.current,
                onPointerDown: (event) => {
                    if (event.button !== 0) return;
                    /* 点在控件上（勾选框 / 开关 / 按钮 / 输入框 / 标签）时不抢手势。 */
                    const target = event.target;
                    if (target !== null && target !== undefined && typeof target.closest === "function"
                        && target.closest("input,button,select,textarea,a,label") !== null) {
                        return;
                    }
                    origin.current = { scope, index, x0: event.clientX, y0: event.clientY, active: false, node: event.currentTarget ?? null };
                },
            });

            /* 插入线画在哪一沿：从下往上拖落在目标上沿，从上往下拖落在目标下沿。 */
            const side = (index, scope = "") => {
                if (hint === null || hint.owner !== owner.current || hint.scope !== scope) return "";
                if (hint.over !== index || hint.from === index) return "";
                return hint.from < index ? "bottom" : "top";
            };
            const isDragging = (index, scope = "") => hint !== null && hint.owner === owner.current
                && hint.scope === scope && hint.from === index;
            return { handlers, side, isDragging };
        }
        /* </dnd> */

        /** 拖拽时在落点画一条插入线，用户才知道会落到哪：向下拖画在下沿，向上拖画在上沿。 */
        function dragOutline(side) {
            if (side === "top") return { boxShadow: `inset 0 2px 0 ${C.accent}` };
            if (side === "bottom") return { boxShadow: `inset 0 -2px 0 ${C.accent}` };
            return null;
        }

        /** 浏览器侧导出文件：Blob + 临时链接，用完即撤。 */
        function downloadText(filename, text, type) {
            try {
                const blob = new Blob([text], { type: typeof type === "string" ? type : "text/plain;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch {
                // 下载失败不致命：界面上还有可复制的文本框兜底。
            }
        }

        /* --------------------------------------------------------------- 面板 */

        function Panel({ t, title, hint, onClose, extra, children }) {
            return h("div", { style: S.panel },
                h("div", { style: S.panelHead },
                    h("div", null,
                        h("div", { style: S.panelTitle }, title),
                        hint === undefined || hint === "" ? null : h("div", { style: S.faint }, hint)),
                    h("div", { style: S.toolbar }, extra ?? null,
                        h("button", { type: "button", style: S.linkButton, onClick: onClose }, t("common.close")))),
                children);
        }

        /** 预设快照：保存当前状态，恢复前先给一份差异清单。 */
        function PresetPanel({ t, state, onClose, onChanged }) {
            const [presets, setPresets] = React.useState(state?.presets ?? []);
            const [name, setName] = React.useState("");
            const [editingId, setEditingId] = React.useState("");
            const [draft, setDraft] = React.useState("");
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState("");
            const [pending, setPending] = React.useState(null);
            const [deletingId, setDeletingId] = React.useState("");

            const reload = React.useCallback(async () => {
                const data = await api.presets();
                setPresets(data.presets ?? []);
            }, []);

            const act = async (work) => {
                setBusy(true);
                setNote("");
                try {
                    await work();
                } catch (failure) {
                    setNote(textOf(failure, t));
                } finally {
                    setBusy(false);
                }
            };

            const save = () => {
                const trimmed = name.trim();
                if (trimmed === "") {
                    setNote(t("preset.namePlaceholder"));
                    return;
                }
                void act(async () => {
                    await api.preset("save", { name: trimmed });
                    setName("");
                    await reload();
                    setNote(t("preset.saved").replace("{name}", trimmed));
                    onChanged?.();
                });
            };

            const askRestore = (preset) => {
                void act(async () => {
                    const data = await api.presetDiff(preset.id);
                    setPending({ preset, diff: data.diff });
                });
            };

            const doRestore = () => {
                if (pending === null) return;
                void act(async () => {
                    await api.preset("restore", { id: pending.preset.id, confirm: true });
                    setNote(t("preset.restored").replace("{name}", pending.preset.name));
                    setPending(null);
                    await reload();
                    onChanged?.();
                });
            };

            const diffLine = pending === null
                ? ""
                : t("preset.diffLine")
                    .replace("{on}", String(pending.diff?.toEnable?.length ?? 0))
                    .replace("{off}", String(pending.diff?.toDisable?.length ?? 0))
                    .replace("{tags}", String(pending.diff?.tagChanges?.length ?? 0))
                    .replace("{notes}", String(pending.diff?.noteChanges?.length ?? 0))
                    .replace("{meta}", String(pending.diff?.metaChanges?.length ?? 0));

            const noDiff = pending !== null
                && (pending.diff?.toEnable?.length ?? 0) === 0
                && (pending.diff?.toDisable?.length ?? 0) === 0
                && (pending.diff?.tagChanges?.length ?? 0) === 0
                && (pending.diff?.noteChanges?.length ?? 0) === 0
                && (pending.diff?.metaChanges?.length ?? 0) === 0;

            return h(Panel, { t, title: t("preset.title"), hint: t("preset.hint"), onClose },
                h("div", { style: S.toolbar },
                    h("input", {
                        type: "text", value: name, placeholder: t("preset.namePlaceholder"), maxLength: 20,
                        style: { ...S.input, flex: "1 1 240px" }, disabled: busy,
                        onChange: (event) => setName(event.target.value),
                        onKeyDown: (event) => {
                            if (event.key !== "Enter" || event.nativeEvent?.isComposing === true) return;
                            event.preventDefault();
                            save();
                        },
                    }),
                    h("button", { type: "button", style: S.buttonPrimary, disabled: busy, onClick: save }, t("preset.save"))),
                note === "" ? null : h("div", { style: S.faint }, note),
                pending === null ? null : h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
                    h("div", { style: S.panelTitle }, t("preset.diffTitle").replace("{name}", pending.preset.name)),
                    noDiff ? h("div", { style: S.faint }, t("preset.noDiff")) : h("div", { style: S.faint }, diffLine),
                    h("div", { style: S.toolbar },
                        h("button", { type: "button", style: S.buttonPrimary, disabled: busy || noDiff, onClick: doRestore }, t("preset.confirm")),
                        h("button", { type: "button", style: S.linkButton, onClick: () => setPending(null) }, t("common.close")))),
                presets.length === 0
                    ? h("div", { style: S.faint }, t("preset.empty"))
                    : h("div", { style: S.panelList },
                        presets.map((preset) => h("div", { key: preset.id, style: S.panelRow },
                            editingId === preset.id
                                ? h("input", {
                                    type: "text", value: draft, maxLength: 20, style: { ...S.input, flex: "1 1 180px" },
                                    onChange: (event) => setDraft(event.target.value),
                                })
                                : h("span", { style: { flex: "1 1 180px", minWidth: 0 } },
                                    h("span", null, preset.name),
                                    h("span", { style: S.faint }, `  ${preset.pluginCount ?? 0} ${pluginCount(t, preset.pluginCount ?? 0)} · ${new Date(preset.createdAt).toLocaleString()}`)),
                            editingId === preset.id
                                ? h("button", {
                                    type: "button", style: S.button, disabled: busy,
                                    onClick: () => void act(async () => {
                                        await api.preset("rename", { id: preset.id, name: draft });
                                        setEditingId("");
                                        await reload();
                                        onChanged?.();
                                    }),
                                }, t("preset.rename"))
                                : h("button", {
                                    type: "button", style: S.linkButton,
                                    onClick: () => {
                                        setEditingId(preset.id);
                                        setDraft(preset.name);
                                    },
                                }, t("preset.rename")),
                            h("button", { type: "button", style: S.button, disabled: busy, onClick: () => askRestore(preset) }, t("preset.restore")),
                            // 删除快照不可撤销，且不会给「撤销」入口：先点「删除」进入待确认，
                            // 再点「确认删除「名字」」才真的删。修复前点一下就直接 DELETE，
                            // 手滑就把攒了很久的快照删了。
                            deletingId === preset.id
                                ? h("button", {
                                    type: "button", style: S.button, disabled: busy,
                                    onClick: () => void act(async () => {
                                        await api.preset("delete", { id: preset.id });
                                        setDeletingId("");
                                        await reload();
                                        setNote(t("preset.deleted").replace("{name}", preset.name));
                                        onChanged?.();
                                    }),
                                }, tt(t, "preset.deleteConfirm").replace("{name}", preset.name))
                                : h("button", {
                                    type: "button", style: S.linkButton, disabled: busy,
                                    onClick: () => setDeletingId(preset.id),
                                }, t("preset.delete")),
                            deletingId === preset.id
                                ? h("button", {
                                    type: "button", style: S.linkButton,
                                    onClick: () => setDeletingId(""),
                                }, t("common.close"))
                                : null))));
        }

        /** 备份：导出一份 JSON；导入只增不删，先给计划再确认。 */
        function BackupPanel({ t, onClose, onChanged }) {
            const [plan, setPlan] = React.useState(null);
            const [payload, setPayload] = React.useState(null);
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState("");
            const inputRef = React.useRef(null);

            const act = async (work) => {
                setBusy(true);
                setNote("");
                try {
                    await work();
                } catch (failure) {
                    setNote(textOf(failure, t));
                } finally {
                    setBusy(false);
                }
            };

            const doExport = () => void act(async () => {
                const data = await api.backup();
                const stamp = new Date().toISOString().slice(0, 10);
                downloadText(`dsh-plugin-organizer-${stamp}.json`, JSON.stringify(data.backup, null, 2), "application/json;charset=utf-8");
            });

            const onFile = (event) => {
                const file = event.target?.files?.[0];
                if (file === undefined) return;
                void file.text().then((text) => {
                    let parsed;
                    try {
                        parsed = JSON.parse(text);
                    } catch {
                        setNote(t("backup.bad"));
                        return;
                    }
                    setPayload(parsed);
                    return act(async () => {
                        const data = await api.restore(parsed);
                        setPlan(data.plan ?? null);
                    });
                }, () => setNote(t("backup.bad")));
                event.target.value = "";
            };

            const confirm = () => {
                if (payload === null) return;
                void act(async () => {
                    await api.restore(payload, true);
                    setNote(t("backup.done"));
                    setPlan(null);
                    setPayload(null);
                    onChanged?.();
                });
            };

            const summaryLine = plan === null
                ? ""
                : t("backup.previewLine")
                    .replace("{tags}", String(plan.summary?.tagsAdded ?? 0))
                    .replace("{pluginTags}", String(plan.summary?.pluginTagsChanged ?? 0))
                    .replace("{notes}", String(plan.summary?.notesChanged ?? 0))
                    .replace("{meta}", String(plan.summary?.metaChanged ?? 0))
                    .replace("{presets}", String(plan.summary?.presetsAdded ?? 0))
                    .replace("{sources}", String(plan.summary?.sourcesAdded ?? 0));

            return h(Panel, { t, title: t("backup.title"), hint: t("backup.hint"), onClose },
                h("div", { style: S.toolbar },
                    h("button", { type: "button", style: S.buttonPrimary, disabled: busy, onClick: doExport }, t("backup.export")),
                    h("button", { type: "button", style: S.button, disabled: busy, onClick: () => inputRef.current?.click() }, t("backup.import")),
                    h("input", { ref: inputRef, type: "file", accept: "application/json,.json", style: { display: "none" }, onChange: onFile })),
                note === "" ? null : h("div", { style: S.faint }, note),
                plan === null ? null : h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
                    h("div", { style: S.panelTitle }, t("backup.previewTitle")),
                    h("div", { style: S.faint }, summaryLine),
                    h("div", { style: S.toolbar },
                        h("button", { type: "button", style: S.buttonPrimary, disabled: busy, onClick: confirm }, t("backup.confirm")))));
        }

        /** 双语目录源：内置一份，其余可加本地文件或 https 地址，后加的覆盖先生效。 */
        function CatalogPanel({ t, state, onClose, onChanged }) {
            const [catalog, setCatalog] = React.useState(state?.catalog ?? null);
            const [sourceId, setSourceId] = React.useState("");
            const [target, setTarget] = React.useState("");
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState("");

            const reload = React.useCallback(async (refresh) => {
                const data = await api.catalog(refresh === true);
                setCatalog({ sources: data.sources ?? [], errors: data.errors ?? [], size: data.size ?? 0 });
            }, []);

            const act = async (work) => {
                setBusy(true);
                setNote("");
                try {
                    await work();
                } catch (failure) {
                    setNote(textOf(failure, t));
                } finally {
                    setBusy(false);
                }
            };

            const add = () => void act(async () => {
                const clean = target.trim();
                await api.catalogSource("add", {
                    source: {
                        id: sourceId.trim(),
                        label: sourceId.trim(),
                        kind: /^https?:/i.test(clean) ? "http" : "file",
                        target: clean,
                    },
                });
                setSourceId("");
                setTarget("");
                await reload(true);
                onChanged?.();
            });

            const sources = catalog?.sources ?? [];
            const errors = catalog?.errors ?? [];

            const sourceRow = (source) => {
                const builtin = source.kind === "builtin";
                const label = builtin ? `${source.label} · ${t("catalog.builtin")}` : source.label;
                return h("div", { key: source.id, style: S.panelRow },
                    h("span", { style: { flex: "1 1 220px", minWidth: 0 } },
                        h("span", null, label),
                        h("span", { style: S.faint }, `  ${source.kind} · ${source.target ?? ""}${source.enabled === false ? " · off" : ""}`)),
                    builtin ? null : h("button", {
                        type: "button", style: S.linkButton, disabled: busy,
                        onClick: () => void act(async () => {
                            await api.catalogSource("toggle", { id: source.id, enabled: source.enabled !== true });
                            await reload(true);
                            onChanged?.();
                        }),
                    }, source.enabled === false ? t("enable") : t("disable")),
                    builtin ? null : h("button", {
                        type: "button", style: S.linkButton, disabled: busy,
                        onClick: () => void act(async () => {
                            await api.catalogSource("remove", { id: source.id });
                            await reload(true);
                            onChanged?.();
                        }),
                    }, t("catalog.remove")));
            };

            const errorsLine = errors.length === 0
                ? null
                : h("div", { style: S.faint }, `${t("catalog.error")}: ${errors.map((item) => item.source ?? item.id).join(", ")}`);

            const addLine = h("div", { style: S.toolbar },
                h("input", {
                    type: "text", value: sourceId, placeholder: t("catalog.sourceId"), maxLength: 31,
                    style: { ...S.input, flex: "0 1 190px" }, disabled: busy,
                    onChange: (event) => setSourceId(event.target.value),
                }),
                h("input", {
                    type: "text", value: target, placeholder: t("catalog.sourceTarget"), maxLength: 400,
                    style: { ...S.input, flex: "1 1 260px" }, disabled: busy,
                    onChange: (event) => setTarget(event.target.value),
                }),
                h("button", {
                    type: "button", style: S.buttonPrimary,
                    disabled: busy || sourceId.trim() === "" || target.trim() === "",
                    onClick: add,
                }, t("catalog.add")));

            return h(Panel, { t, title: t("catalog.title"), hint: t("catalog.hint"), onClose },
                h("span", { style: S.faint }, t("catalog.size").replace("{n}", String(catalog?.size ?? 0))),
                h("div", { style: S.panelList }, sources.map(sourceRow)),
                errorsLine,
                addLine,
                note === "" ? null : h("div", { style: S.faint }, note));
        }

        /**
         * 表头：与 PluginCard 的 grid 列对齐，一个插件一行的列式布局。首列是全选框。
         * 左右各留 12px —— 行是卡片了，表头也得缩进同样的距离才不歪。
         */
        function PluginTableHeader({ t, selection, visible, lang, sortKey, sortDir, onSort }) {
            const names = (visible ?? []).map((plugin) => plugin.name);
            const picked = selection === undefined ? 0 : names.filter((name) => selection.has(name)).length;
            const allPicked = names.length > 0 && picked === names.length;

            /* 可点排序的表头：激活时换成强调色并带 ▲ / ▼，再点一下换方向、第三次回到手工顺序。 */
            const sortCell = (key, label) => {
                const active = sortKey === key;
                const arrow = active === true ? (sortDir === -1 ? " ▼" : " ▲") : "";
                return h("button", {
                    type: "button",
                    style: active === true ? { ...S.thButton, ...S.thButtonOn } : S.thButton,
                    title: t("sort.tip"),
                    "aria-label": label,
                    onClick: () => {
                        if (typeof onSort === "function") onSort(key);
                    },
                }, `${label}${arrow}`);
            };

            return h("div", {
                style: {
                    display: "grid",
                    gridTemplateColumns: "28px 16px 10px minmax(96px, 150px) minmax(140px, 1fr) minmax(70px, 110px) minmax(90px, 1fr) 22px auto",
                    gap: "8px", alignItems: "center",
                    padding: "2px 13px 6px", color: C.faint, fontSize: "11px",
                },
            },
                h("button", {
                    type: "button",
                    style: sortKey === "" ? S.thButton : { ...S.thButton, ...S.thButtonOn },
                    title: t("sort.manual"),
                    onClick: () => {
                        if (typeof onSort === "function") onSort("");
                    },
                }, t("col.index")),
                selection === undefined
                    ? h("span", null)
                    : h("input", {
                        type: "checkbox",
                        checked: allPicked,
                        disabled: names.length === 0,
                        title: allPicked ? t("bulk.selectNone") : t("bulk.selectAll"),
                        onChange: () => (allPicked ? selection.clear() : selection.addNames(names)),
                        style: { cursor: "pointer", margin: 0 },
                    }),
                h("span", null),
                sortCell("name", t("col.cnName")),
                sortCell("package", t("col.enName")),
                sortCell("author", t("col.author")),
                h("span", null, t("col.tags")),
                h("span", null),
                h("span", null));
        }

        /**
         * 勾选集合（包名）。用 Set 存、每次改动换新实例，React 才能看到变化。
         * 只保留仍然存在的插件名 —— 刷新后清单变了也不留下幽灵勾选。
         */
        function useSelection(plugins) {
            const [picked, setPicked] = React.useState(() => new Set());
            const live = new Set(plugins.map((plugin) => plugin.name));
            const pruned = React.useMemo(() => {
                const next = new Set();
                for (const name of picked) {
                    if (live.has(name)) next.add(name);
                }
                return next;
            }, [picked, plugins]);
            const toggle = React.useCallback((name) => {
                setPicked((current) => {
                    const next = new Set(current);
                    if (next.has(name)) next.delete(name);
                    else next.add(name);
                    return next;
                });
            }, []);
            const addNames = React.useCallback((names) => {
                setPicked((current) => {
                    const next = new Set(current);
                    for (const name of names) next.add(name);
                    return next;
                });
            }, []);
            const clear = React.useCallback(() => setPicked(new Set()), []);
            return {
                picked: pruned,
                has: (name) => pruned.has(name),
                size: pruned.size,
                toggle,
                addNames,
                clear,
            };
        }

        /**
         * 批量操作条：只在有勾选时出现。
         * 打标签走 add / remove / replace；启停必须先在确认条上看清「改写 N 条、备份 1 份」。
         */
        function BulkBar({ picked, tags, t, busy, onTags, onToggle, onSelectVisible, visibleCount, hiddenCount, onClear }) {
            const [mode, setMode] = React.useState("add");
            const [tagId, setTagId] = React.useState("");
            const [pending, setPending] = React.useState(null);
            const [pendingReplace, setPendingReplace] = React.useState(false);

            const names = [...picked];
            const canTag = tagId !== "" && names.length > 0;
            const runTag = () => {
                if (!canTag) return;
                // 替换 = 覆盖：批量时先让用户看清「这会抹掉原有标签」。
                if (mode === "replace" && names.length > 1) {
                    setPendingReplace(true);
                    return;
                }
                onTags(names, [tagId], mode);
            };
            const confirmReplace = () => {
                setPendingReplace(false);
                if (!canTag) return;
                onTags(names, [tagId], "replace");
            };

            const tagButtons = h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
                h("span", { style: S.faint }, t("bulk.tagMode")),
                h("select", {
                    value: mode,
                    disabled: busy,
                    onChange: (event) => setMode(event.target.value),
                    style: S.select,
                },
                    h("option", { value: "add" }, t("bulk.add")),
                    h("option", { value: "remove" }, t("bulk.remove")),
                    h("option", { value: "replace" }, t("bulk.replace"))),
                h("select", {
                    value: tagId,
                    disabled: busy || tags.length === 0,
                    onChange: (event) => setTagId(event.target.value),
                    style: S.select,
                },
                    h("option", { value: "" }, t("bulk.pickTag")),
                    tags.map((tag) => h("option", { key: tag.id, value: tag.id }, tag.name))),
                h("button", {
                    type: "button", style: S.buttonPrimary,
                    disabled: busy || !canTag,
                    onClick: runTag,
                }, t("bulk.applyTag")));

            const toggleButtons = pending === null
                ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
                    h("span", { style: S.faint }, t("bulk.toggleHint")),
                    h("button", { type: "button", style: S.button, disabled: busy || names.length === 0, onClick: () => setPending(true) }, t("enable")),
                    h("button", { type: "button", style: S.button, disabled: busy || names.length === 0, onClick: () => setPending(false) }, t("disable")))
                : h("div", { style: S.confirm },
                    h("div", { style: { fontWeight: 600 } },
                        t("bulk.confirmTitle")
                            .replace("{action}", t(pending ? "enable" : "disable"))
                            .replace("{n}", String(names.length))),
                    h("div", { style: S.faint }, t("bulk.confirmBody").replace("{n}", String(names.length))),
                    h("div", { style: { display: "flex", gap: "8px" } },
                        h("button", {
                            type: "button", style: S.buttonPrimary, disabled: busy,
                            onClick: () => {
                                const enabled = pending;
                                setPending(null);
                                onToggle(names, enabled);
                            },
                        }, t("bulk.confirmOk").replace("{action}", t(pending ? "enable" : "disable"))),
                        h("button", { type: "button", style: S.button, disabled: busy, onClick: () => setPending(null) }, t("confirm.cancel"))));

            const tagBlock = pendingReplace
                ? h("div", { style: S.confirm },
                    h("div", { style: { fontWeight: 600 } },
                        t("bulk.replaceConfirmTitle")
                            .replace("{tag}", tags.find((tag) => tag.id === tagId)?.name ?? tagId)
                            .replace("{n}", String(names.length))),
                    h("div", { style: S.faint }, t("bulk.replaceConfirmBody").replace("{n}", String(names.length))),
                    h("div", { style: { display: "flex", gap: "8px" } },
                        h("button", { type: "button", style: S.buttonPrimary, disabled: busy, onClick: confirmReplace }, t("bulk.confirmOk").replace("{action}", t("bulk.replace"))),
                        h("button", { type: "button", style: S.button, onClick: () => setPendingReplace(false) }, t("confirm.cancel"))))
                : tagButtons;

            return h("div", { style: S.bulkBar },
                h("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } },
                    // 勾选会跨筛选保留（这是有意的，换筛选不必重勾）。但「看得见 2 行、
                    // 实际作用 5 行」很容易误伤，所以把看不见的那几个明确写出来。
                    h("span", { style: { fontWeight: 600 } },
                        hiddenCount > 0
                            ? t("bulk.pickedHidden")
                                .replace("{n}", String(picked.size))
                                .replace("{hidden}", String(hiddenCount))
                            : t("bulk.picked").replace("{n}", String(picked.size))),
                    visibleCount > 0
                        ? h("button", { type: "button", style: S.button, disabled: busy, onClick: onSelectVisible }, t("bulk.selectVisible").replace("{n}", String(visibleCount)))
                        : null,
                    picked.size > 0
                        ? h("button", { type: "button", style: S.button, disabled: busy, onClick: onClear }, t("bulk.clear"))
                        : null),
                tagBlock,
                toggleButtons);
        }

        /* <grouping> 这段被 test/grouping.test.js 按标记原样抽取后单独跑，改动请保持自包含（不依赖外部作用域）。 */
        /**
         * 按标签把插件分桶。
         *
         * 三条不变量（都有测试守着）：
         *   1. 未分类（`tags` 为空）永远排第一组，key 是空串 —— 它对应 WH3 的保留名 Uncategorized；
         *   2. 其余按 `tags` 数组给的顺序（服务端已按 order 排好），空组不出；
         *   3. 挂着「注册表里已不存在的标签 id」的插件归到 `__orphan` 组，**绝不让插件从列表里消失**。
         * 一个插件有多个标签时会在多个组里各出现一次（这是有意的：分组是视图，不是归属）。
         */
        function bucketByTag(visible, tags) {
            const list = Array.isArray(visible) ? visible : [];
            const registry = Array.isArray(tags) ? tags : [];
            const buckets = [];
            const used = new Set();

            const untagged = list.filter((plugin) => {
                const ids = Array.isArray(plugin.tags) ? plugin.tags : [];
                return ids.length === 0;
            });
            if (untagged.length > 0) {
                untagged.forEach((plugin) => used.add(plugin.name));
                buckets.push({ key: "", tagId: null, mods: untagged });
            }

            for (const tag of registry) {
                const inTag = list.filter((plugin) => (Array.isArray(plugin.tags) ? plugin.tags : []).includes(tag.id));
                if (inTag.length === 0) continue;
                inTag.forEach((plugin) => used.add(plugin.name));
                buckets.push({ key: tag.id, tagId: tag.id, mods: inTag });
            }

            const orphans = list.filter((plugin) => !used.has(plugin.name));
            if (orphans.length > 0) {
                buckets.push({ key: "__orphan", tagId: null, mods: orphans });
            }
            return buckets;
        }
        /* </grouping> */

        /**
         * 按标签分组渲染。
         *
         * 排序照 WH3-Mod-Manager：**「未分类」永远是第一组**（它是保留名，不是普通标签），
         * 其余按注册表 order（服务端已排好序）依次列出 —— 用户怎么排标签，列表就怎么排组。
         *
         * 每个组头带彩色徽章、`停用/总数` 计数、折叠与整组启停；整组启停走批量端点，
         * 因此仍然只备份一次补丁文件，不会「点一次备份十份」。
         */
        function renderPluginGroups(visible, tags, groupByTag, tagById, t, busy, m, keyPrefix, selection, extras) {
            if (visible.length === 0) {
                // 两种「空」要分开说：profile 里本来就没插件，和被搜索/筛选挡住了。
                // 后一种是用户自己造成的，给「没有匹配」他才不会以为插件丢了。
                const total = Number(extras?.total);
                return h("div", { style: S.muted }, t(total === 0 ? "empty.state" : "empty.search"));
            }

            /* 右键手势工厂：宿主没注进来时是 null，卡片会退回自己的 onContextMenu。 */
            const getTriggerProps = extras?.getTriggerProps;
            /* 标签的右键手势（卡片上的小标签、组头徽章都挂它）。 */
            const tagTrigger = extras?.tagTrigger;
            /* 搜索词：卡片里的名字与包名会把命中的字标出来。 */
            const query = typeof extras?.query === "string" ? extras.query : "";
            /* 勾选里含这一行时，右键作用到整批勾选（省掉「逐行右键」）。 */
            const pickedNames = selection ? [...selection.picked] : [];

            /* 当前界面语言：名字与描述都按它取（宿主切语言时整个界面跟着换）。 */
            const lang = typeof extras?.lang === "string" ? extras.lang : "zh";
            /* 列排序：只影响行的先后，序号仍按手工顺序算。 */
            const sortKey = typeof extras?.sortKey === "string" ? extras.sortKey : "";
            const sortDir = extras?.sortDir === -1 ? -1 : 1;
            const onSort = extras?.onSort;
            /* 拖拽重排：只在「手工顺序」下开 —— 已经按某列排序时，拖动没有确定的落点含义。 */
            const drag = extras?.drag;
            const dragEnabled = drag !== undefined && drag !== null && sortKey === "";

            const card = (plugin, index, seq, scope) => {
                const names = selection && selection.has(plugin.name) && pickedNames.length > 1
                    ? pickedNames
                    : [plugin.name];
                return h(PluginCard, {
                    key: `${keyPrefix}-${plugin.name}`,
                    plugin, tags, t, busy, query, lang,
                    index: seq,
                    dragProps: dragEnabled ? drag.handlers(index, scope) : undefined,
                    dragSide: dragEnabled ? drag.side(index, scope) : "",
                    dragActive: dragEnabled && drag.isDragging !== undefined && drag.isDragging(index, scope),
                    onNote: (name, text) => m.note(name, text),
                    onMeta: (name, patch) => m.meta(name, patch),
                    onTags: (name, next) => m.pluginTags(name, next),
                    onToggle: (name, enabled) => m.toggle(name, enabled),
                    selected: selection ? selection.has(plugin.name) : undefined,
                    onSelect: selection ? selection.toggle : undefined,
                    selectable: selection !== undefined,
                    trigger: withRowKeys(buildRowTrigger(getTriggerProps, { name: plugin.name, names }), plugin.name),
                    tagTrigger,
                });
            };

            const head = (rows) => h(PluginTableHeader, { t, selection, visible: rows, lang, sortKey, sortDir, onSort });

            if (!groupByTag) {
                /* 序号来自手工顺序（`visible` 就是手工顺序），与当前是否按列排序无关。 */
                const rank = rankByManual(visible);
                const rows = sortPlugins(visible, sortKey, sortDir, lang);
                return h("div", null,
                    head(rows),
                    h("div", { role: "list" }, rows.map((plugin, index) => card(plugin, index, rank.get(plugin.name), ""))));
            }

            const collapsedGroups = extras?.collapsedGroups ?? {};
            const onCollapse = extras?.onCollapseGroup ?? (() => {});
            const onToggleGroup = extras?.onToggleGroup ?? (() => {});

            const sections = [h(PluginTableHeader, { key: `${keyPrefix}-hdr`, t, selection, visible, lang, sortKey, sortDir, onSort })];

            for (const bucket of bucketByTag(visible, tags)) {
                const tag = bucket.tagId === null ? null : (tagById[bucket.tagId] ?? null);
                const isCollapsed = collapsedGroups[bucket.key] === true;
                /* 分组时序号是「类别内第几位」，同样按手工顺序编，不受列排序影响。 */
                const rank = rankByManual(bucket.mods);
                const rows = sortPlugins(bucket.mods, sortKey, sortDir, lang);
                sections.push(h("div", { key: `taggrp-${bucket.key || "none"}` },
                    h(GroupHeader, {
                        tag, mods: bucket.mods, t, busy,
                        collapsed: isCollapsed,
                        onCollapse: () => onCollapse(bucket.key),
                        onToggleAll: onToggleGroup,
                        trigger: tag === null ? null : (tagTrigger ? tagTrigger(tag) : null),
                    }),
                    isCollapsed ? null : h("div", { role: "list" }, rows.map((plugin, index) => card(plugin, index, rank.get(plugin.name), bucket.key === "" ? UNTAGGED_SCOPE : bucket.key)))));
            }
            return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } }, sections);
        }

        /**
         * 设置页分节与插件页标签共用同一个视图。
         *
         * 以前这里是两份各自演化的副本：状态重复初始化、接线各写一遍，改一处得记着改另一处，
         * 而且插件页签里悄悄少了标签管理与导出。现在只留一份，差异只有标题区，由 `variant`
         * 决定（`section`＝设置页分节，`tab`＝插件页标签）。
         */
        function OrganizerView({ t, useContextMenu, variant }) {
            const { state, error, loading, busy, notice, reload, run } = useOrganizer();
            const [activeTag, setActiveTag] = React.useState("");
            const [query, setQuery] = React.useState("");
            // 默认按标签分组：插件一多，平铺一长条最难找东西；分组后每组自带计数与整组开关。
            // 用户手动关掉（或再打开）后记进 localStorage，刷新、重开 DSH 都按他上次的选择。
            const [groupByTag, setGroupByTag] = useStickyFlag("plugin-organizer:groupByTag", true);

            // 界面语言：先按宿主 <html lang> 猜一次，之后用户可以手动切（只影响本插件）。
            const [lang, setLang] = React.useState(() => {
                try {
                    const declared = typeof document === "undefined" ? "" : String(document.documentElement?.lang ?? "");
                    return declared.toLowerCase().startsWith("zh") ? "zh" : "en";
                } catch {
                    return "zh";
                }
            });
            // 同一时刻只展开一个面板（更新 / 预设 / 备份 / 目录）。
            const [panel, setPanel] = React.useState("");

            const tags = state?.tags ?? [];
            const plugins = state?.plugins ?? [];
            const tagById = tagIndex(tags);
            const tagCounts = tagCountsOf(plugins);
            const visible = filterPlugins(plugins, { query, activeTag, tagById });
            const m = useMutations(run, tags, t);
            const selection = useSelection(plugins);
            const b = useBulkMutations(run, tags, t, selection.clear);
            const g = useGroupControls(t, b.bulkToggle);
            const palette = state?.palette ?? [];
            const getTriggerProps = menuTriggers(useContextMenu);
            const tagTrigger = (tag) => buildTagTrigger(getTriggerProps, tag);

            // 列排序：空字符串就是手工顺序。点一次升序、再点降序、第三次回到手工。
            const [sortKey, setSortKey] = React.useState("");
            const [sortDir, setSortDir] = React.useState(1);
            const onSort = (key) => {
                if (typeof key !== "string" || key === "") {
                    setSortKey("");
                    setSortDir(1);
                    return;
                }
                const next = nextSortState(sortKey, sortDir, key);
                setSortKey(next.sortKey);
                setSortDir(next.sortDir);
            };

            // 拖拽重排：只动被拖的那一格所在的容器（平铺 = 可见集，分组 = 该组成员），
            // 其余插件的位置一动不动 —— 否则拖一下会把没显示的插件顺序也搅乱。
            const drag = usePointerReorder((from, to, scope) => {
                const all = plugins.map((plugin) => plugin.name);
                if (scope === "") {
                    const shown = new Set(visible.map((plugin) => plugin.name));
                    void run(() => api.pluginOrder(moveWithin(all, shown, from, to)), t("drag.saved"));
                    return;
                }
                const key = scope === UNTAGGED_SCOPE ? "" : scope;
                const bucket = bucketByTag(visible, tags).find((item) => item.key === key);
                if (bucket === undefined) return;
                const members = bucket.mods.map((plugin) => plugin.name);
                const ordered = moveWithin(members, new Set(members), from, to);
                void run(() => api.pluginOrder(spliceMembers(all, members, ordered)), t("drag.saved"));
            });

            // 正筛着的标签被删掉时（右键菜单里当场就能删），`activeTag` 会指向一个已不存在的
            // id：所有插件都不再命中，列表变空，而那张卡也已从注册表消失 —— 用户看不出在筛
            // 什么，也没有明显的出口。发现即复位成「全部」。
            React.useEffect(() => {
                if (activeTag === "" || activeTag === "__none") return;
                if (tags.some((tag) => tag.id === activeTag)) return;
                setActiveTag("");
            }, [activeTag, tags]);

            // 勾选跨筛选保留（换筛选不必重勾），但要把看不见的那几个说清楚，
            // 否则会出现「屏幕上只有两行、批量操作却动了五行」。
            const visibleNames = new Set(visible.map((plugin) => plugin.name));
            const hiddenSelected = [...selection.picked].filter((name) => !visibleNames.has(name)).length;

            // 最后修改时间：state.json 里一直有，只是以前从没显示。
            const updatedAt = typeof state?.updatedAt === "string" && state.updatedAt !== ""
                ? new Date(state.updatedAt)
                : null;
            const updatedText = updatedAt === null || Number.isNaN(updatedAt.getTime())
                ? null
                : updatedAt.toLocaleString();

            // 顶部一排入口：更新、预设、备份、目录源，外加语言切换。
            const toolbar = state === null ? null : h("div", { style: S.toolbar },
                h("button", { type: "button", style: S.button, onClick: () => setPanel(panel === "presets" ? "" : "presets") }, t("preset.button")),
                h("button", { type: "button", style: S.button, onClick: () => setPanel(panel === "backup" ? "" : "backup") }, t("backup.button")),
                variant === "section"
                    ? h("button", { type: "button", style: S.button, onClick: () => setPanel(panel === "catalog" ? "" : "catalog") }, t("catalog.title"))
                    : null,
                h("button", { type: "button", style: S.linkButton, onClick: () => setLang(lang === "zh" ? "en" : "zh") }, lang === "zh" ? "EN" : "中文"));

            const panelBlock = panel === ""
                ? null
                : panel === "presets"
                        ? h(PresetPanel, { t, state, onClose: () => setPanel(""), onChanged: () => { void reload(); } })
                        : panel === "backup"
                            ? h(BackupPanel, { t, onClose: () => setPanel(""), onChanged: () => { void reload(); } })
                            : h(CatalogPanel, { t, state, onClose: () => setPanel(""), onChanged: () => { void reload(); } });

            const header = variant === "section"
                ? h("div", { style: S.header },
                    h("div", null,
                        h("h3", { style: S.title }, t("title")),
                        h("p", { style: S.subtitle }, t("subtitle")),
                        state?.profile
                            ? h("p", { style: S.meta }, `${t("profile.dir")}：${state.profile.dir}  ·  ${state.profile.pluginCount} ${pluginCount(t, state.profile.pluginCount)}${updatedText === null ? "" : `  ·  ${t("profile.updated").replace("{time}", updatedText)}`}`)
                            : null),
                    h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
                        query !== "" ? h("span", { style: S.faint }, t("search.resultCount").replace("{n}", String(visible.length))) : null,
                        h("button", { type: "button", style: S.button, disabled: loading || busy, onClick: () => { void reload(); } }, t("refresh"))))
                : h("div", null,
                    h("p", { style: S.subtitle }, t("tab.hint")),
                    h("p", { style: S.meta }, state?.profile
                        ? `${state.profile.dir} · ${state.profile.pluginCount} ${pluginCount(t, state.profile.pluginCount)}${updatedText === null ? "" : ` · ${t("profile.updated").replace("{time}", updatedText)}`}`
                        : ""));

            const body = state === null
                ? null
                : h(React.Fragment, null,
                    h(TagManager, { tags, palette, t, busy, run, tagTrigger }),
                    panelBlock,
                    h(FilterBar, {
                        tags, tagCounts, total: plugins.length,
                        activeTag, query, groupByTag,
                        onTag: setActiveTag, onQuery: setQuery, onGroupByTag: setGroupByTag,
                        t,
                        tagTrigger,
                    }),
                    selection.size === 0 ? null : h(BulkBar, {
                        picked: selection.picked,
                        tags, t, busy,
                        visibleCount: visible.length,
                        hiddenCount: hiddenSelected,
                        onSelectVisible: () => selection.addNames(visible.map((plugin) => plugin.name)),
                        onClear: selection.clear,
                        onTags: (names, tagIds, mode) => b.bulkTags(names, tagIds, mode),
                        onToggle: (names, enabled) => b.bulkToggle(names, enabled),
                    }),
                    renderPluginGroups(visible, tags, groupByTag, tagById, t, busy, m, variant === "section" ? "sec" : "tab", selection, {
                        ...g, getTriggerProps, tagTrigger, query, total: plugins.length, lang, drag, sortKey, sortDir, onSort,
                    }),
                    h(ExportPanel, { state, tags, t }));

            return h("div", { "data-po": "", style: S.wrap },
                header,
                toolbar,
                h(ErrorBar, { error, t }),
                notice === "" ? null : h("div", { style: S.okBar, role: "status", "aria-live": "polite" }, notice),
                loading && state === null ? h("div", { style: S.muted }, t("loading")) : null,
                body);
        }

        /** 设置页分节入口。 */
        function OrganizerSection(props) {
            return h(OrganizerView, { ...props, variant: "section" });
        }

        /**
         * 标签注册表增删改（id 创建后不可变，改 id 会让插件标签失联）。
         *
         * 每行带一排调色板色块，点一下即时改色 —— 照 WH3-Mod-Manager 的 EditCategoriesModal，
         * 颜色改在注册表上、不碰任何插件的标签指派，所以「所有地方一起生效」是真的即时生效。
         */
        function TagManager({ tags, palette, t, busy, run, tagTrigger }) {
            const [open, setOpen] = React.useState(false);
            const [newName, setNewName] = React.useState("");
            const [newColor, setNewColor] = React.useState(TAG_DEFAULT_COLOR);
            const [editing, setEditing] = React.useState(null);
            const [draftName, setDraftName] = React.useState("");
            const [deleting, setDeleting] = React.useState(null);

            // 只填名字：id 由后端用 slugifyTagId 从名字派生。右键菜单那条路早就是这样，
            // 这里以前还要人先想一个英文 id，属于同一个功能两套门槛。
            const create = () => run(
                () => api.tag({ action: "create", name: newName, color: newColor }),
                () => {
                    setNewName("");
                    setNewColor(TAG_DEFAULT_COLOR);
                    return tt(t, "tag.created").replace("{name}", newName);
                },
            );

            const recolor = (id, color) => run(
                () => api.tag({ action: "color", id, color }),
                t("tag.colorSaved"),
            );

            /**
             * 上移/下移一位：把整份顺序发给后端（不是增量），因为注册表最多几十个标签，
             * 整份写更省事也更能容错（后端 reorderTags 会把漏传的标签补在末尾，不丢）。
             */
            const move = (index, delta) => {
                const ids = tags.map((tag) => tag.id);
                const to = index + delta;
                if (to < 0 || to >= ids.length) return;
                const next = ids.slice();
                [next[index], next[to]] = [next[to], next[index]];
                return run(() => api.tag({ action: "reorder", ids: next }), t("tag.reordered"));
            };

            return h("div", { style: S.card },
                h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" } },
                    h("button", { type: "button", style: S.linkButton, onClick: () => setOpen(!open) }, `${open ? "▾" : "▸"} ${t("tag.title")}`),
                    h("span", { style: S.faint }, t("tag.hint"))),
                open ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                    tags.map((tag, index) => h("div", {
                        key: tag.id,
                        // 整行右键也开标签菜单：改色/改名/删除不必去找按钮。
                        ...(tagTrigger ? tagTrigger(tag) : {}),
                        style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" },
                        title: t("menu.tagHint"),
                    },
                        h("span", { style: { ...S.faint, display: "inline-flex", gap: "0" } },
                            h("button", {
                                type: "button", style: S.iconButton, disabled: busy || index === 0,
                                title: t("tag.moveUp"), "aria-label": t("tag.moveUp"),
                                onClick: () => move(index, -1),
                            }, "↑"),
                            h("button", {
                                type: "button", style: S.iconButton, disabled: busy || index === tags.length - 1,
                                title: t("tag.moveDown"), "aria-label": t("tag.moveDown"),
                                onClick: () => move(index, 1),
                            }, "↓")),
                        h("span", { style: { ...S.tagDot, background: tag.color } }),
                        h("span", { style: { ...S.badge, minWidth: "80px" } }, tag.id),
                        editing === tag.id
                            ? h("input", {
                                value: draftName,
                                onChange: (event) => setDraftName(event.target.value),
                                style: { ...S.input, width: "140px" },
                                disabled: busy,
                            })
                            : h("span", { style: { minWidth: "80px" } }, tag.name),
                        h(ColorSwatches, { tag, palette, t, busy, onPick: recolor }),
                        h(React.Fragment, null,
                            editing === tag.id
                                ? h("button", {
                                    type: "button", style: S.button, disabled: busy,
                                    onClick: () => run(() => api.tag({ action: "rename", id: tag.id, name: draftName }), () => {
                                        setEditing(null);
                                        return tt(t, "tag.renamed").replace("{name}", draftName);
                                    }),
                                }, t("tag.save"))
                                : h("button", {
                                    type: "button", style: S.button, disabled: busy,
                                    onClick: () => { setEditing(tag.id); setDraftName(tag.name); },
                                }, t("tag.rename")),
                            deleting === tag.id
                                ? h(React.Fragment, null,
                                    h("span", { style: { ...S.faint, color: C.danger } }, t("tag.deleteConfirm").replace("{name}", tag.name)),
                                    h("button", {
                                        type: "button", style: { ...S.button, borderColor: C.danger, color: C.danger }, disabled: busy,
                                        onClick: () => { setDeleting(null); void run(() => api.tag({ action: "delete", id: tag.id }), tt(t, "tag.deleted").replace("{name}", tag.name)); },
                                    }, t("tag.delete")),
                                    h("button", { type: "button", style: S.button, disabled: busy, onClick: () => setDeleting(null) }, t("confirm.cancel")))
                                : h("button", {
                                    type: "button", style: { ...S.button, color: C.danger }, disabled: busy,
                                    onClick: () => setDeleting(tag.id),
                                }, t("tag.delete"))))),
                    h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", paddingTop: "4px" } },
                        h("input", {
                            value: newName, placeholder: t("tag.namePlaceholder"),
                            onChange: (event) => setNewName(event.target.value),
                            style: { ...S.input, width: "170px" }, disabled: busy,
                        }),
                        h(ColorSwatches, {
                            tag: { id: "new", color: newColor },
                            palette, t, busy,
                            onPick: (_id, color) => setNewColor(color),
                        }),
                        h("button", {
                            type: "button", style: S.buttonPrimary,
                            disabled: busy || newName.trim() === "",
                            onClick: create,
                        }, t("tag.create")))) : null);
        }

        /* --------------------------------------------------------------- 插件页页签 */

        /** 插件页标签入口：与设置页共用同一个视图，避免两份副本各自演化。 */
        function OrganizerTab(props) {
            return h(OrganizerView, { ...props, variant: "tab" });
        }

        /* --------------------------------------------------------------- 注册 */

        function apply(ctx) {
            const warn = (message) => {
                try {
                    ctx.logger?.warn?.(`[plugin-organizer] ${message}`);
                } catch {
                    // logger 都不可用就算了，绝不让日志把插件打挂。
                }
            };

            try {
                if (typeof ctx.effect === "function") {
                    ctx.effect(() => ctx.locale.register(NS, DICT), "plugin-organizer: dictionaries");
                } else {
                    ctx.locale.register(NS, DICT);
                }
            } catch (failure) {
                warn(`字典注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
            }

            // 皮肤样式表：hover / 焦点环这些内联样式做不了的事，注入一次即可（幂等）。
            // 放在注册之前，保证首屏渲染时 [data-po] 已经有规则可用。
            ensureSkin();

            let t;
            try {
                t = ctx.locale.bind(NS);
            } catch {
                t = (key) => DICT.zh[key] ?? key;
            }
            const translate = (key) => {
                try {
                    const value = t(key);
                    if (typeof value === "string" && value !== "") return value;
                } catch {
                    // 落到字典兜底。
                }
                return DICT.zh[key] ?? key;
            };

            /** 每个槽位独立 try/catch：一个位子不合契约，另一个人还能用。 */
            const mount = (slotName, id, order, labelKey, Component) => {
                try {
                    ctx.slots.inject(slotName, () => ctx.slots.register({
                        name: slotName,
                        id,
                        order,
                        label: () => translate(labelKey),
                        locale: NS,
                        inject: () => ({ t: translate }),
                    }, (ownerProps = {}) => h(Component, { ...ownerProps, t: translate })));
                } catch (failure) {
                    warn(`插槽 ${slotName} 注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
                }
            };

            mount("settings.section", "plugin-organizer", 70, "section.label", OrganizerSection);
            /* 设置 → 插件 分节里的页签（只读清单旁边）。 */
            mount("settings.plugins.tab", "plugin-organizer-tab", 70, "tab.label", OrganizerTab);
            /* 侧边栏主导航的「插件」页（已安装 / 发现 旁边）——这才是大家说的「插件页」。
             * dshmarket 与 dsh-windows-mcp 都是注册到这个槽位才在主插件页出现页签的。 */
            mount("plugins.tab", "plugin-organizer-plugins-tab", 70, "tab.label", OrganizerTab);

            /**
             * 右键菜单（宿主自带的 `@deepseek-ai/dsh-client-ui-context-menu`）。
             *
             * 晚绑定：菜单服务可能比本插件晚组合，所以走 `ctx.inject(['contextMenus'], ...)`
             * 而不是一次 `ctx.get`。注册的是**自定义 target 家族 `plugin`**（target 值是不可变
             * JSON 标识），因此插件行右键不会和会话 / 工作区的菜单打架。
             */
            try {
                ctx.inject(["contextMenus"], (menuCtx) => {
                    const service = menuCtx?.contextMenus;
                    if (!service || typeof service.register !== "function") return;

                    menuBridge.open = (target, point) => {
                        try {
                            service.open(target, point);
                        } catch (failure) {
                            warn(`右键菜单打开失败：${failure instanceof Error ? failure.message : String(failure)}`);
                        }
                    };
                    menuBridge.notify = (text, success) => {
                        try {
                            service.notify?.(text, success === true);
                        } catch {
                            // Toast 不可用不影响写操作，界面会靠重拉清单体现结果。
                        }
                    };

                    /**
                     * 标签在菜单里的小圆点图标。
                     *
                     * 只注册**一个** key：标签是运行期才建的，按标签 id 逐个注册 key 根本追不上。
                     * 宿主的图标槽会把 `action.icon` 整个对象透传给组件，所以颜色跟着 icon 走
                     * （`{ key, color }`）。万一某版本不再透传，也只是退回灰点，菜单照样能用。
                     */
                    try {
                        ctx.slots.inject("contextMenu.icon", () => ctx.slots.register(
                            { name: "contextMenu.icon", key: MENU_TAG_ICON },
                            ({ icon } = {}) => h("span", {
                                style: { ...S.tagDot, background: icon?.color ?? TAG_DEFAULT_COLOR, width: "10px", height: "10px" },
                            }),
                        ));
                    } catch (failure) {
                        warn(`菜单图标注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
                    }

                    /**
                     * 菜单顶部的「新建标签」输入框。
                     *
                     * `contextMenu.content` 是宿主开放给外部插件的 keyed 槽位：它的
                     * `entryKey` 是 `target.kind`，所以用 `"plugin"` 与上面的注册对齐。
                     * 渲染进 `<Menu>` 内部（宿主 `View.tsx:56` 把它作为 children 传下去），
                     * 看起来就是菜单的第一块内容。
                     *
                     * 依赖注入：槽位里拿不到 `translate` 以外的上下文，所以 `t` 由
                     * `ctx.slots.register` 的 `inject` 注进去 —— 否则组件里没法取词条。
                     */
                    try {
                        ctx.slots.inject("contextMenu.content", () => ctx.slots.register({
                            name: "contextMenu.content",
                            key: "plugin",
                            inject: () => ({ t: translate }),
                        }, (props = {}) => h(MenuTagCreator, { ...props, t: translate })));
                    } catch (failure) {
                        warn(`菜单输入框注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
                    }

                    try {
                        ctx.effect(() => service.register({
                            id: "plugin-organizer.tags",
                            target: "plugin",
                            order: 60,
                            /**
                             * **同步** resolve：宿主对异步 resolve 只有 1s 预算，超时就按失败处理。
                             * 清单已经在 `menuBridge.state` 里（各视图渲染时同步过来的），够用了。
                             */
                            resolve: (target) => buildPluginMenu(target, translate),
                        }), "plugin-organizer: 右键打标签");
                    } catch (failure) {
                        warn(`右键菜单注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
                    }

                    /**
                     * 标签自身的右键菜单：改名（下面的输入框）、改色（子菜单）、删除（两级确认）。
                     *
                     * 与插件菜单是两个独立的 target 家族（`plugin` / `tag`），互不干扰；
                     * `order` 也给 60，各自只有一份贡献者，排序无所谓。
                     */
                    try {
                        ctx.slots.inject("contextMenu.content", () => ctx.slots.register({
                            name: "contextMenu.content",
                            key: "tag",
                            inject: () => ({ t: translate }),
                        }, (props = {}) => h(MenuTagRenamer, { ...props, t: translate })));
                    } catch (failure) {
                        warn(`标签菜单输入框注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
                    }

                    try {
                        ctx.effect(() => service.register({
                            id: "plugin-organizer.tag-actions",
                            target: "tag",
                            order: 60,
                            resolve: (target) => buildTagMenu(target, translate),
                        }), "plugin-organizer: 右键管标签");
                    } catch (failure) {
                        warn(`标签右键菜单注册失败：${failure instanceof Error ? failure.message : String(failure)}`);
                    }
                });
            } catch (failure) {
                warn(`右键菜单服务注入失败：${failure instanceof Error ? failure.message : String(failure)}`);
            }
        }

        exports.apply = apply;
        /** 必须先就绪的两个客户端服务：slots 与 locale。 */
        exports.inject = ["slots", "locale"];

        return module.exports;
    },
});
