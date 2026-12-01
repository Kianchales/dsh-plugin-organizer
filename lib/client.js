/**
 * dsh-plugin-organizer —— 浏览器侧。
 *
 * 一个工厂里注册两个视图，共用同一份「本机 5 条端点」：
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

        /* --------------------------------------------------------------- 语言 */

        const DICT = {
            zh: {
                "section.label": "插件分类管理",
                "tab.label": "分类",
                "title": "插件分类管理",
                "subtitle": "给已安装插件打标签（标签即分类，可多个）、写备注、一键启停（启停写 profile 补丁层，自动备份）",
                "profile.dir": "清单来源",
                "plugins.count": "个插件",
                "refresh": "刷新清单",
                "note.placeholder": "加一句备注，例如「设置页增强，停用后丢失 X」",
                "note.save": "保存备注",
                "note.saved": "备注已保存",
                "note.unsaved": "备注未保存",
                "enable": "启用",
                "disable": "停用",
                "status.enabled": "已启用",
                "status.disabled": "已停用",
                "status.disabledByYou": "由 profile 覆盖层停用",
                "status.disabledByBundle": "由其所属 bundle 停用",
                "badge.client": "有界面",
                "badge.children": "子插件 {n}",
                "badge.missing": "包缺失",
                "badge.builtin": "随 DSH 安装",
                "confirm.title": "确认{action}「{name}」？",
                "confirm.body": "会改写 profile 的 cordis.patch.yml（先备份为 .bak-时间戳），补丁层通常热生效，特殊情况需重启 DSH。",
                "confirm.ok": "确认{action}",
                "confirm.cancel": "取消",
                "done.toggle": "已{action}「{name}」（{mode}），备份：{backup}",
                "filter.all": "全部",
                "filter.untagged": "未分类",
                "col.cnName": "中文名",
                "col.enName": "英文名 / 别称",
                "col.author": "作者",
                "col.tags": "标签（分类）",
                "tag.title": "分类标签",
                "tag.hint": "标签就是分类，一个插件可以有多个；点卡片筛选，可切换成按标签分组列示。",
                "tag.idPlaceholder": "标签 id（小写字母/数字/短横线）",
                "tag.namePlaceholder": "标签显示名，例如「界面增强」",
                "tag.create": "新建标签",
                "tag.rename": "改名",
                "tag.save": "保存",
                "tag.delete": "删除",
                "tag.deleteConfirm": "删除标签「{name}」？会从所有插件上摘掉该标签。",
                "tag.none": "未分类",
                "tag.add": "点击打标签 / 取消",
                "tag.filter": "标签",
                "tag.clear": "全部",
                "tag.groupBy": "按标签分组",
                "tag.auto": "自动归类",
                "tag.manual": "手工标注",
                "meta.edit": "编辑资料",
                "meta.cnName": "中文名",
                "meta.alias": "英文名 / 别称",
                "meta.author": "作者",
                "meta.save": "保存资料",
                "meta.saved": "资料已保存",
                "search.placeholder": "搜索中文名 / 英文名 / 作者 / 标签 / 包名 / 备注…",
                "search.clear": "清除搜索",
                "search.category": "类别",
                "search.resultCount": "{n} 个结果",
                "empty.state": "清单为空：当前 profile 里没有已安装插件。",
                "empty.search": "没有匹配的插件。",
                "loading": "正在读取清单…",
                "error": "出错了",
                "error.profile": "找不到 profile 目录。可在插件配置里指定 profileDir，或设置环境变量 DSH_PROFILE_DIR。",
                "busy": "处理中…",
                "tab.hint": "按标签（分类）浏览已安装插件；点行尾 ▾ 展开可打标签、改资料、写备注；开关启停仍需二次确认。",
                "tab.openSettings": "在设置页里管理标签与备注",
            },
            en: {
                "section.label": "Plugin Organizer",
                "tab.label": "Categories",
                "title": "Plugin Organizer",
                "subtitle": "Tag installed plugins (a tag is a category; several per plugin), keep notes, and toggle them (writes the profile patch layer with a backup).",
                "profile.dir": "Inventory from",
                "plugins.count": "plugins",
                "refresh": "Refresh",
                "note.placeholder": "Add a note, e.g. \"settings UI extras\"",
                "note.save": "Save note",
                "note.saved": "Note saved",
                "note.unsaved": "Note not saved",
                "enable": "enable",
                "disable": "disable",
                "status.enabled": "enabled",
                "status.disabled": "disabled",
                "status.disabledByYou": "disabled by profile override",
                "status.disabledByBundle": "disabled by its bundle",
                "badge.client": "has UI",
                "badge.children": "{n} sub-plugins",
                "badge.missing": "package missing",
                "badge.builtin": "bundled with DSH",
                "confirm.title": "Really {action} \"{name}\"?",
                "confirm.body": "This rewrites the profile cordis.patch.yml (a .bak-<timestamp> backup is written first). Patches usually hot-apply; some need a DSH restart.",
                "confirm.ok": "{action} now",
                "confirm.cancel": "Cancel",
                "done.toggle": "{action}d \"{name}\" ({mode}), backup: {backup}",
                "filter.all": "All",
                "filter.untagged": "Uncategorized",
                "col.cnName": "Chinese name",
                "col.enName": "English name / alias",
                "col.author": "Author",
                "col.tags": "Tags (categories)",
                "tag.title": "Category tags",
                "tag.hint": "A tag is a category; a plugin may have several. Click a card to filter, or group the list by tag.",
                "tag.idPlaceholder": "tag id (lowercase, digits, dashes)",
                "tag.namePlaceholder": "tag label, e.g. UI extras",
                "tag.create": "New tag",
                "tag.rename": "Rename",
                "tag.save": "Save",
                "tag.delete": "Delete",
                "tag.deleteConfirm": "Delete tag \"{name}\"? It will be removed from all plugins.",
                "tag.none": "Uncategorized",
                "tag.add": "Click to add / remove",
                "tag.filter": "Tags",
                "tag.clear": "All",
                "tag.groupBy": "Group by tag",
                "tag.auto": "auto-tagged",
                "tag.manual": "manual",
                "meta.edit": "Edit info",
                "meta.cnName": "Chinese name",
                "meta.alias": "English name / alias",
                "meta.author": "Author",
                "meta.save": "Save info",
                "meta.saved": "Info saved",
                "search.placeholder": "Search CN name / EN name / author / tags / package / note…",
                "search.clear": "Clear search",
                "search.category": "Category",
                "search.resultCount": "{n} results",
                "empty.state": "No installed plugins in the current profile.",
                "empty.search": "No plugins match your search.",
                "loading": "Reading inventory…",
                "error": "Something went wrong",
                "error.profile": "Profile directory not found. Set profileDir in the plugin config or the DSH_PROFILE_DIR env var.",
                "busy": "Working…",
                "tab.hint": "Browse installed plugins by tag (category). Expand a row with ▾ to tag it, edit its info, or add a note; toggling still asks for confirmation.",
                "tab.openSettings": "Manage tags and notes in Settings",
            },
        };

        /* --------------------------------------------------------------- 主题 */

        /**
         * 只用 --dsw-alias-* 令牌并给足兜底色：令牌名若在某版本里变了，界面仍可读。
         * 不注入 <style>、不改 app root —— 全部走内联样式。
         */
        const C = {
            fg: "var(--dsw-alias-fg-primary, #e8e8e8)",
            muted: "var(--dsw-alias-fg-secondary, #9aa0a6)",
            faint: "var(--dsw-alias-fg-tertiary, #777f88)",
            card: "var(--dsw-alias-bg-secondary, rgba(127,127,127,0.07))",
            cardHover: "var(--dsw-alias-bg-tertiary, rgba(127,127,127,0.12))",
            border: "var(--dsw-alias-border-primary, rgba(127,127,127,0.28))",
            accent: "var(--dsw-alias-accent-primary, #4c8dff)",
            danger: "var(--dsw-alias-fg-danger, #ff6b6b)",
            ok: "var(--dsw-alias-fg-success, #4caf7d)",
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
                borderRadius: "6px",
                padding: "3px 10px",
                fontSize: "12px",
                cursor: "pointer",
            },
            buttonPrimary: {
                appearance: "none",
                border: `1px solid ${C.accent}`,
                background: C.accent,
                color: "#fff",
                borderRadius: "6px",
                padding: "3px 10px",
                fontSize: "12px",
                cursor: "pointer",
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
            card: { border: `1px solid ${C.border}`, borderRadius: "10px", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" },
            row: { display: "flex", gap: "10px", alignItems: "flex-start", padding: "8px 0", borderTop: `1px solid ${C.border}` },
            rowFirst: { display: "flex", gap: "10px", alignItems: "flex-start", padding: "8px 0" },
            name: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "12.5px", wordBreak: "break-all" },
            badge: {
                display: "inline-block",
                border: `1px solid ${C.border}`,
                borderRadius: "999px",
                padding: "0 7px",
                fontSize: "11px",
                color: C.muted,
                lineHeight: "17px",
                whiteSpace: "nowrap",
            },
            badgeOn: { borderColor: C.accent, color: C.accent },
            input: {
                appearance: "none",
                border: `1px solid ${C.border}`,
                background: "transparent",
                color: C.fg,
                borderRadius: "6px",
                padding: "3px 8px",
                fontSize: "12px",
                fontFamily: "inherit",
                minWidth: 0,
            },
            select: {
                appearance: "none",
                border: `1px solid ${C.border}`,
                background: "transparent",
                color: C.fg,
                borderRadius: "6px",
                padding: "2px 6px",
                fontSize: "12px",
                fontFamily: "inherit",
            },
            error: { border: `1px solid ${C.danger}`, color: C.danger, borderRadius: "8px", padding: "8px 10px", fontSize: "12px" },
            okBar: { border: `1px solid ${C.border}`, color: C.muted, borderRadius: "8px", padding: "8px 10px", fontSize: "11.5px" },
            confirm: { border: `1px solid ${C.accent}`, borderRadius: "8px", padding: "8px 10px", fontSize: "12px", display: "flex", flexDirection: "column", gap: "8px" },
            chipRow: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" },
            chip: { border: `1px solid ${C.border}`, borderRadius: "999px", padding: "2px 10px", fontSize: "12px", cursor: "pointer", background: "transparent", color: C.fg },
            chipActive: { borderColor: C.accent, color: C.accent },
            /* 标签卡片（比 chip 大一圈，带颜色左边框，可筛选）。 */
            tagCard: {
                display: "inline-flex", alignItems: "center", gap: "6px",
                border: `1px solid ${C.border}`, borderRadius: "8px",
                padding: "5px 10px", fontSize: "12px", cursor: "pointer",
                background: "transparent", color: C.fg,
            },
            tagCardActive: { borderColor: C.accent, background: "rgba(127,127,127,0.12)" },
            tagDot: { width: "8px", height: "8px", borderRadius: "999px", display: "inline-block", flex: "0 0 auto" },
            tagMini: {
                display: "inline-flex", alignItems: "center", gap: "4px",
                border: `1px solid ${C.border}`, borderRadius: "6px",
                padding: "1px 7px", fontSize: "11px", color: C.muted, lineHeight: "17px",
            },
            searchBox: {
                appearance: "none", border: `1px solid ${C.border}`,
                background: "transparent", color: C.fg, borderRadius: "8px",
                padding: "6px 10px", fontSize: "13px", fontFamily: "inherit",
                flex: "1 1 320px", minWidth: 0,
            },
            sectionLabel: { fontSize: "12px", color: C.muted, fontWeight: 600, margin: "6px 0 2px" },
            muted: { color: C.muted },
            faint: { color: C.faint, fontSize: "11.5px" },
            dot: { width: "7px", height: "7px", borderRadius: "999px", display: "inline-block", marginTop: "6px", flex: "0 0 auto" },
        };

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
                    list.push(new URL(full, document.baseURI).pathname);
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
         * 停用来源要分清：`patch:<id>` 是用户自己写进覆盖层的（可以一键开回来），
         * `bundle-default` 是 bundle 自己 patch 里就写着 disabled 的（改用户覆盖层也能覆盖它）。
         */
        function statusOf(plugin) {
            if (plugin.builtin === true) return { key: "badge.builtin", color: C.muted };
            if (plugin.enabled) return { key: "status.enabled", color: C.ok };
            const source = String(plugin.enabledSource ?? "");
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

            const reload = React.useCallback(async () => {
                setLoading(true);
                try {
                    const next = await api.getState();
                    setState(next);
                    setError(null);
                } catch (failure) {
                    setError(messageOf(failure));
                } finally {
                    setLoading(false);
                }
            }, []);

            React.useEffect(() => {
                let alive = true;
                setLoading(true);
                api.getState().then(
                    (next) => {
                        if (!alive) return;
                        setState(next);
                        setError(null);
                    },
                    (failure) => {
                        if (!alive) return;
                        setError(messageOf(failure));
                    },
                ).finally(() => {
                    if (alive) setLoading(false);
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

            return { state, error, loading, busy, notice, reload, run, setNotice };
        }

        /* --------------------------------------------------------------- 小组件 */

        function Badge({ children, on }) {
            return h("span", { style: on ? { ...S.badge, ...S.badgeOn } : S.badge }, children);
        }

        function ErrorBar({ error, t }) {
            if (error === null) return null;
            return h("div", { style: S.error }, error.key === null ? error.raw : t(error.key));
        }

        /**
         * 标签卡片行（＝类别卡片）：一张卡就是一种分类，带颜色点与计数。
         * 「全部」和「未分类」两个固定卡片始终在最前，避免用户把筛没了当成插件丢了。
         * `total` 由调用方给插件总数 —— 一个插件多标签，把各标签计数相加会重复计。
         */
        function TagChips({ tags, tagCounts, total, active, onPick, t }) {
            const untagged = tagCounts[""] ?? 0;
            const card = (key, label, count, color, isActive, onPickIt) => h("button", {
                key,
                type: "button",
                onClick: onPickIt,
                style: isActive ? { ...S.tagCard, ...S.tagCardActive, borderColor: color ?? C.accent } : S.tagCard,
                title: `${label} · ${count}`,
            },
                color === null ? null : h("span", { style: { ...S.tagDot, background: color } }),
                label,
                h("span", { style: { ...S.faint, marginLeft: "2px" } }, String(count)));

            return h("div", { style: S.chipRow },
                card("__all", t("filter.all"), total, "#8a8a8a", active === "", () => onPick("")),
                tags.map((tag) => card(
                    tag.id, tag.name, tagCounts[tag.id] ?? 0, tag.color,
                    active === tag.id,
                    () => onPick(active === tag.id ? "" : tag.id),
                )),
                untagged === 0 ? null : card("__none", t("filter.untagged"), untagged, null, active === "__none", () => onPick(active === "__none" ? "" : "__none")),
            );
        }

        /** 顶部筛选条：搜索框 + 标签卡片 + 按标签分组开关。 */
        function FilterBar({ tags, tagCounts, total, activeTag, query, groupByTag, onTag, onQuery, onGroupByTag, t }) {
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
                        style: groupByTag ? { ...S.button, ...S.chipActive } : S.button,
                        onClick: () => onGroupByTag(!groupByTag),
                        title: t("tag.groupBy"),
                    }, `${groupByTag ? "✓ " : ""}${t("tag.groupBy")}`)),
                h("div", null,
                    h("div", { style: S.sectionLabel }, t("search.category")),
                    h(TagChips, { tags, tagCounts, total, active: activeTag, onPick: onTag, t })));
        }

        /** 备注：本地草稿，失焦或点保存才写 —— 不做每次键入一次 HTTP。 */
        function NoteField({ plugin, t, onSave, busy }) {
            const [draft, setDraft] = React.useState(plugin.note ?? "");
            const [dirty, setDirty] = React.useState(false);
            React.useEffect(() => {
                setDraft(plugin.note ?? "");
                setDirty(false);
            }, [plugin.name, plugin.note]);
            const commit = () => {
                if (!dirty) return;
                onSave(plugin.name, draft);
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
                        if (event.key === "Enter") commit();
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

        /** 一个标签的小卡（显示在插件卡上）。 */
        function TagMini({ tag }) {
            const color = tag?.color ?? "#8a8a8a";
            return h("span", { style: S.tagMini, title: tag?.name ?? tag?.id },
                h("span", { style: { ...S.tagDot, background: color } }),
                tag?.name ?? tag?.id);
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
                    onClick: () => toggle(tag.id),
                    style: on ? { ...S.tagCard, ...S.tagCardActive, borderColor: tag.color } : S.tagCard,
                },
                    h("span", { style: { ...S.tagDot, background: tag.color } }),
                    tag.name,
                    on ? " ✓" : "");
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
        function PluginCard({ plugin, tags, t, busy, onNote, onToggle, onMeta, onTags }) {
            const status = statusOf(plugin);
            const [expanded, setExpanded] = React.useState(false);
            const badges = [];
            if (plugin.hasClient) badges.push(h(Badge, { key: "client", on: true }, t("badge.client")));
            const childCount = Array.isArray(plugin.children) ? plugin.children.length : 0;
            if (childCount > 0) badges.push(h(Badge, { key: "children" }, t("badge.children").replace("{n}", String(childCount))));
            if (plugin.missing) badges.push(h(Badge, { key: "missing" }, t("badge.missing")));

            const tagById = Object.fromEntries(tags.map((tag) => [tag.id, tag]));
            const pluginTags = Array.isArray(plugin.tags) ? plugin.tags : [];
            const ellipsis = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
            const taggedManually = plugin.tagSource === "manual";

            const rowStyle = {
                display: "grid",
                gridTemplateColumns: "10px minmax(96px, 150px) minmax(140px, 1fr) minmax(70px, 110px) minmax(90px, 1fr) 22px auto",
                gap: "8px", alignItems: "center",
                padding: "5px 0",
                opacity: plugin.enabled ? 1 : 0.7,
            };

            const main = h("div", { style: rowStyle },
                h("span", { style: { ...S.dot, background: status.color, marginTop: 0 }, title: status.key ? t(status.key) : "" }),
                h("span", { style: { fontWeight: 600, fontSize: "12.5px", ...ellipsis }, title: plugin.displayName || plugin.name }, plugin.displayName || plugin.name),
                h("span", { style: { ...S.name, ...ellipsis }, title: plugin.name },
                    plugin.name,
                    plugin.nameAlias ? h("span", { style: S.faint }, ` (${plugin.nameAlias})`) : null,
                    plugin.version === undefined ? null : h("span", { style: S.faint }, ` v${plugin.version}`)),
                h("span", { style: { ...S.faint, ...ellipsis }, title: plugin.author || "" }, plugin.author || "—"),
                h("span", { style: { ...S.chipRow, overflow: "hidden" }, title: taggedManually ? t("tag.manual") : (pluginTags.length > 0 ? t("tag.auto") : "") },
                    pluginTags.length === 0
                        ? h("span", { style: S.faint }, t("tag.none"))
                        : pluginTags.map((id) => h(TagMini, { key: id, tag: tagById[id] ?? { id, name: id, color: "#8a8a8a" } }))),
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
                plugin.description ? h("div", { style: S.faint }, plugin.description) : null,
                h("div", { style: { ...S.faint, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", wordBreak: "break-all" } },
                    plugin.spec ? `${plugin.spec}` : "")) : null;

            return h("div", { style: { borderTop: `1px solid ${C.border}` } }, main, detail);
        }

        /* --------------------------------------------------------------- 设置页分节 */

        /** 共享的写操作回调集合（两个视图都用），依赖 run/t。 */
        function useMutations(run, tags, t) {
            const note = (plugin, text) => run(() => api.note(plugin, text), `${t("note.saved")}：${plugin}`);
            const meta = (plugin, patch) => run(() => api.meta(plugin, patch), t("meta.saved"));
            const pluginTags = (plugin, next) => run(() => api.pluginTags(plugin, next), `${tt(t, "tag.saved")}：${plugin}`);
            const toggle = (plugin, enabled) => run(
                () => api.toggle(plugin, enabled, true),
                (result) => t("done.toggle")
                    .replace("{action}", enabled ? t("enable") : t("disable"))
                    .replace("{name}", plugin)
                    .replace("{mode}", result?.mode ?? "?")
                    .replace("{backup}", result?.backup ?? "-"),
            );
            return { note, meta, pluginTags, toggle };
        }

        /** 表头：与 PluginCard 的 grid 列对齐，一个插件一行的列式布局。 */
        function PluginTableHeader({ t }) {
            const cols = [t("col.cnName"), t("col.enName"), t("col.author"), t("col.tags")];
            return h("div", {
                style: {
                    display: "grid",
                    gridTemplateColumns: "10px minmax(96px, 150px) minmax(140px, 1fr) minmax(70px, 110px) minmax(90px, 1fr) 22px auto",
                    gap: "8px", alignItems: "center",
                    padding: "2px 0 6px", color: C.faint, fontSize: "11px",
                },
            },
                h("span", null),
                h("span", null, cols[0]),
                h("span", null, cols[1]),
                h("span", null, cols[2]),
                h("span", null, cols[3]),
                h("span", null),
                h("span", null));
        }

        /** 把筛选后的插件按标签分组列示（一个插件可出现在多个标签组；无标签的单列）。 */
        function renderPluginGroups(visible, tags, groupByTag, tagById, t, busy, m, keyPrefix) {
            if (visible.length === 0) return h("div", { style: S.muted }, t("empty.search"));
            const card = (plugin) => h(PluginCard, {
                key: `${keyPrefix}-${plugin.name}`,
                plugin, tags, t, busy,
                onNote: (name, text) => m.note(name, text),
                onMeta: (name, patch) => m.meta(name, patch),
                onTags: (name, next) => m.pluginTags(name, next),
                onToggle: (name, enabled) => m.toggle(name, enabled),
            });

            if (!groupByTag) {
                return h("div", null, h(PluginTableHeader, { t }), visible.map(card));
            }
            const sections = [h(PluginTableHeader, { key: `${keyPrefix}-hdr`, t })];
            const used = new Set();
            for (const tag of tags) {
                const inTag = visible.filter((p) => (Array.isArray(p.tags) ? p.tags : []).includes(tag.id));
                if (inTag.length === 0) continue;
                inTag.forEach((p) => used.add(p.name));
                sections.push(h("div", { key: `taggrp-${tag.id}` },
                    h("div", { style: S.sectionLabel }, `${tag.name} · ${inTag.length}`),
                    h("div", null, inTag.map(card))));
            }
            const untagged = visible.filter((p) => !used.has(p.name));
            if (untagged.length > 0) {
                sections.push(h("div", { key: "taggrp-none" },
                    h("div", { style: S.sectionLabel }, `${t("tag.none")} · ${untagged.length}`),
                    h("div", null, untagged.map(card))));
            }
            return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } }, sections);
        }

        function OrganizerSection({ t }) {
            const { state, error, loading, busy, notice, reload, run } = useOrganizer();
            const [activeTag, setActiveTag] = React.useState("");
            const [query, setQuery] = React.useState("");
            const [groupByTag, setGroupByTag] = React.useState(false);

            const tags = state?.tags ?? [];
            const plugins = state?.plugins ?? [];
            const tagById = Object.fromEntries(tags.map((tag) => [tag.id, tag]));
            const tagCounts = tagCountsOf(plugins);
            const visible = filterPlugins(plugins, { query, activeTag, tagById });
            const m = useMutations(run, tags, t);

            const header = h("div", { style: S.header },
                h("div", null,
                    h("h3", { style: S.title }, t("title")),
                    h("p", { style: S.subtitle }, t("subtitle")),
                    state?.profile
                        ? h("p", { style: S.meta }, `${t("profile.dir")}：${state.profile.dir}  ·  ${state.profile.pluginCount} ${t("plugins.count")}`)
                        : null),
                h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
                    query !== "" ? h("span", { style: S.faint }, t("search.resultCount").replace("{n}", String(visible.length))) : null,
                    h("button", { type: "button", style: S.button, disabled: loading || busy, onClick: () => { void reload(); } }, t("refresh"))));

            const body = state === null
                ? null
                : h(React.Fragment, null,
                    h(TagManager, { tags, t, busy, run }),
                    h(FilterBar, {
                        tags, tagCounts, total: plugins.length,
                        activeTag, query, groupByTag,
                        onTag: setActiveTag, onQuery: setQuery, onGroupByTag: setGroupByTag,
                        t,
                    }),
                    renderPluginGroups(visible, tags, groupByTag, tagById, t, busy, m, "sec"));

            return h("div", { style: S.wrap },
                header,
                h(ErrorBar, { error, t }),
                notice === "" ? null : h("div", { style: S.okBar }, notice),
                loading && state === null ? h("div", { style: S.muted }, t("loading")) : null,
                body);
        }

        /** 标签注册表增删改（id 创建后不可变，改 id 会让插件标签失联）。 */
        function TagManager({ tags, t, busy, run }) {
            const [open, setOpen] = React.useState(false);
            const [newId, setNewId] = React.useState("");
            const [newName, setNewName] = React.useState("");
            const [editing, setEditing] = React.useState(null);
            const [draftName, setDraftName] = React.useState("");
            const [deleting, setDeleting] = React.useState(null);

            const create = () => run(
                () => api.tag({ action: "create", id: newId, name: newName }),
                () => {
                    setNewId("");
                    setNewName("");
                    return `已新建标签：${newName}`;
                },
            );

            return h("div", { style: S.card },
                h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" } },
                    h("button", { type: "button", style: S.linkButton, onClick: () => setOpen(!open) }, `${open ? "▾" : "▸"} ${t("tag.title")}`),
                    h("span", { style: S.faint }, t("tag.hint"))),
                open ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                    tags.map((tag) => h("div", { key: tag.id, style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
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
                        h(React.Fragment, null,
                            editing === tag.id
                                ? h("button", {
                                    type: "button", style: S.button, disabled: busy,
                                    onClick: () => run(() => api.tag({ action: "rename", id: tag.id, name: draftName }), () => {
                                        setEditing(null);
                                        return `已改名为：${draftName}`;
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
                                        onClick: () => { setDeleting(null); void run(() => api.tag({ action: "delete", id: tag.id }), `已删除标签：${tag.name}`); },
                                    }, t("tag.delete")),
                                    h("button", { type: "button", style: S.button, disabled: busy, onClick: () => setDeleting(null) }, t("confirm.cancel")))
                                : h("button", {
                                    type: "button", style: { ...S.button, color: C.danger }, disabled: busy,
                                    onClick: () => setDeleting(tag.id),
                                }, t("tag.delete"))))),
                    h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", paddingTop: "4px" } },
                        h("input", {
                            value: newId, placeholder: t("tag.idPlaceholder"),
                            onChange: (event) => setNewId(event.target.value),
                            style: { ...S.input, width: "170px" }, disabled: busy,
                        }),
                        h("input", {
                            value: newName, placeholder: t("tag.namePlaceholder"),
                            onChange: (event) => setNewName(event.target.value),
                            style: { ...S.input, width: "170px" }, disabled: busy,
                        }),
                        h("button", {
                            type: "button", style: S.buttonPrimary,
                            disabled: busy || newId.trim() === "" || newName.trim() === "",
                            onClick: create,
                        }, t("tag.create")))) : null);
        }

        /* --------------------------------------------------------------- 插件页页签 */

        function OrganizerTab({ t }) {
            const { state, error, loading, busy, notice, run } = useOrganizer();
            const [activeTag, setActiveTag] = React.useState("");
            const [query, setQuery] = React.useState("");
            const [groupByTag, setGroupByTag] = React.useState(false);

            const tags = state?.tags ?? [];
            const plugins = state?.plugins ?? [];
            const tagById = Object.fromEntries(tags.map((tag) => [tag.id, tag]));
            const tagCounts = tagCountsOf(plugins);
            const visible = filterPlugins(plugins, { query, activeTag, tagById });
            const m = useMutations(run, tags, t);

            return h("div", { style: S.wrap },
                h("p", { style: S.subtitle }, t("tab.hint")),
                h("p", { style: S.meta }, state?.profile ? `${state.profile.dir} · ${state.profile.pluginCount} ${t("plugins.count")}` : ""),
                h(ErrorBar, { error, t }),
                notice === "" ? null : h("div", { style: S.okBar }, notice),
                loading && state === null ? h("div", { style: S.muted }, t("loading")) : null,
                state === null ? null : h(React.Fragment, null,
                    query !== "" ? h("div", { style: S.faint }, t("search.resultCount").replace("{n}", String(visible.length))) : null,
                    h(FilterBar, {
                        tags, tagCounts, total: plugins.length,
                        activeTag, query, groupByTag,
                        onTag: setActiveTag, onQuery: setQuery, onGroupByTag: setGroupByTag,
                        t,
                    }),
                    renderPluginGroups(visible, tags, groupByTag, tagById, t, busy, m, "tab")));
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
        }

        exports.apply = apply;
        /** 必须先就绪的两个客户端服务：slots 与 locale。 */
        exports.inject = ["slots", "locale"];

        return module.exports;
    },
});
