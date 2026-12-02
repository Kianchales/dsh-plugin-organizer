/**
 * dsh-plugin-organizer —— 宿主侧。
 *
 * 一个 bundle 同时承载 A（设置页「插件管家」分节）与 B（插件页分组页签）：
 *   · 宿主：扫描 profile 清单（inventory.js）、存标签/备注（store.js）、
 *     启停走补丁层的「预览 → 确认」两步（patchfile.js）；
 *   · 浏览器：lib/client.js 往三个插槽各注册一个视图，共用同 16 条本机端点。
 *
 * 纪律：
 *   · 可选服务用 `ctx.inject(['name'], cb)` 挂子插件等它就绪：webServer 在
 *     desktop profile 里比本插件（bundle 第 11 位）晚组合，一次性 ctx.get 会
 *     拿到 undefined → 路由全丢 → 界面 404（真机教训，2026-12-01）；
 *   · 变更操作（启停）默认只返回计划，必须显式 `confirm: true` 才落盘；
 *   · 端点只放行回环来源（见 http.js），写盘前备份。
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { endpoint, readJsonBody, writeJson, RouteError } from './http.js';
import {
    OrganizerStore, normalizeNote, normalizeTags, normalizeMeta, normalizeTagId, normalizeTagColor,
    normalizeTagEntry, autoTagsFor, reorderTags, slugifyTagId, TAG_COLORS,
} from './store.js';
import {
    BUILTIN_SOURCE_ID, normalizeCatalogSource, pickLocalized, resolveCatalog,
} from './catalog.js';
import { buildPresetSnapshot, diffPreset, normalizePresetName, normalizePresets } from './preset.js';
import { readProfileInventory } from './inventory.js';
import { applyToggle, patchFileOf, planToggle, planToggleBatch } from './patchfile.js';

/** patch 行 id 必须与本常量逐字一致（cordis.patch.yml 里 `- id: plugin-organizer`）。 */
export const name = 'plugin-organizer';

/** 数据存在 DSH_HOME/plugin-organizer/state.json —— 与 profile 解耦，换 profile 也还在。 */
const API = '/api/dsh-plugin-organizer';
const DATA_DIR_NAME = 'plugin-organizer';

function dshHome() {
    const fromEnv = process.env.DSH_HOME;
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim();
    return path.join(os.homedir(), '.dsh');
}

/**
 * 工具返回值必须是能无损 JSON 化的纯值：宿主会校验「序列化再解析是否等价」，
 * 只要有一处 undefined，字段就被 JSON.stringify 悄悄丢掉 → 校验失败。一律先洗一遍。
 */
function jsonSafe(value) {
    return JSON.parse(JSON.stringify(value ?? null));
}

async function isProfileDir(candidate) {
    try {
        const text = await fs.readFile(path.join(candidate, 'package.json'), 'utf8');
        const json = JSON.parse(text);
        return json?.dsh?.profile !== undefined;
    } catch {
        return false;
    }
}

/**
 * 定位当前 profile 目录。顺序：显式配置 → 环境变量 → DSH_HOME/profiles/<名> → 扫描。
 * 返回 dirSource 是为了在界面上如实说明「这份清单是从哪里读的」，而不是让人猜。
 */
async function resolveProfileDir(config) {
    const candidates = [];
    if (typeof config?.profileDir === 'string' && config.profileDir.trim() !== '') {
        candidates.push([config.profileDir.trim(), 'config.profileDir']);
    }
    if (typeof process.env.DSH_PROFILE_DIR === 'string' && process.env.DSH_PROFILE_DIR.trim() !== '') {
        candidates.push([process.env.DSH_PROFILE_DIR.trim(), 'env:DSH_PROFILE_DIR']);
    }
    const home = dshHome();
    const profileName = typeof process.env.DSH_PROFILE === 'string' && process.env.DSH_PROFILE.trim() !== ''
        ? process.env.DSH_PROFILE.trim()
        : 'desktop';
    candidates.push([path.join(home, 'profiles', profileName), `default:${profileName}`]);

    for (const [dir, source] of candidates) {
        if (await isProfileDir(dir)) return { dir, source };
    }
    // 兜底：扫描 profiles/* 找第一个真 profile（用户把 profile 改名了也不至于全空）。
    const profilesRoot = path.join(home, 'profiles');
    try {
        const entries = await fs.readdir(profilesRoot, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const dir = path.join(profilesRoot, entry.name);
            if (await isProfileDir(dir)) return { dir, source: `scan:${entry.name}` };
        }
    } catch {
        // 目录不存在：交给上层报「找不到 profile」。
    }
    return { dir: undefined, source: 'unresolved' };
}

/**
 * 标签归属（唯一分类维度）：用户手工标的标签优先；没有则按规则给**初始标签**，
 * 但只做显示用（tagSource='auto'），不写回磁盘 —— 用户改过一次就再也不会被规则覆盖。
 *
 * 0.2.0 起 autoTagsFor 返回数组（可能多个、可能为空），所以「手工清空」必须能存住：
 * stored 是空数组时代表用户明确选择了「未分类」，不再回落到自动标签（见 pluginTags 路由）。
 */
function tagsOf(plugin, stored, knownIds) {
    if (Array.isArray(stored)) {
        const kept = stored.filter((id) => knownIds.has(id));
        // 非空 → 手工标签；空数组 → 用户显式清空，尊重它。
        return { tags: kept, source: kept.length > 0 ? 'manual' : 'manual-empty' };
    }
    const auto = autoTagsFor(plugin).filter((id) => knownIds.has(id));
    if (auto.length > 0) return { tags: auto, source: 'auto' };
    return { tags: [], source: 'none' };
}

/**
 * 备份导入时合并一个插件的标签：**只增不删**。
 *
 * 备份是旧快照，拿它整份覆盖会把「导入之后才打的标签」抹掉；备份里那个插件是空数组
 * 时更不能照抄 —— 那等于清空。所以空列表直接返回现值，非空则按顺序求并集。
 */
export function mergeRestoredTags(current, incoming) {
    const have = normalizeTags(current);
    const add = normalizeTags(incoming);
    if (add.length === 0) return have;
    return [...new Set([...have, ...add])];
}

export function apply(ctx, config = {}) {
    const log = ctx?.logger ?? console;
    const warn = (message) => {
        if (typeof log?.warn === 'function') log.warn(`[plugin-organizer] ${message}`);
    };

    const store = new OrganizerStore(path.join(dshHome(), DATA_DIR_NAME));

    /**
     * profile 清单缓存。
     *
     * 每次 /state 都重扫 profile 目录与 28 个 bundle 的清单/本地化文件是 H2 级别的浪费，
     * 但也不能用固定 TTL —— 用户刚在补丁层启停插件、刚装完插件，界面必须立刻反映。
     * 所以用「签名」判断新鲜度：目录 + 来源 + package.json 与 cordis.patch.yml 的
     * size/mtime 都没变才复用；任一变化（启停会改 patch、安装会改 package.json）即重读。
     */
    let inventoryCache = null;
    const fileSignature = async (file) => {
        try {
            const stat = await fs.stat(file);
            return `${stat.size}:${stat.mtimeMs}`;
        } catch {
            return '-';
        }
    };

    /** 每次请求都重解析 profile 目录：用户切换 profile / 改配置后不用重启插件。 */
    const inventory = async () => {
        const resolved = await resolveProfileDir(config);
        if (resolved.dir === undefined) {
            throw new RouteError(
                `找不到 DSH profile 目录（已尝试 DSH_HOME=${dshHome()}）。请在插件配置里显式指定 profileDir。`,
                503,
                'profile-unresolved',
            );
        }
        const dir = resolved.dir;
        const signature = [
            dir,
            resolved.source ?? '',
            await fileSignature(path.join(dir, 'package.json')),
            await fileSignature(path.join(dir, 'cordis.patch.yml')),
        ].join('|');
        if (inventoryCache !== null && inventoryCache.signature === signature) return inventoryCache.data;
        const data = await readProfileInventory(dir, resolved.source);
        inventoryCache = { signature, data };
        return data;
    };

    /**
     * 目录缓存：社区源可能要联网，不能每刷一次界面就拉一遍。
     * 60 秒过期；改源 / 恢复预设这类动作会把它清掉，立刻重读。
     */
    let catalogCache = null;
    let catalogCacheAt = 0;
    const CATALOG_TTL_MS = 60_000;

    const catalogNow = async (force = false) => {
        const fresh = catalogCache !== null && Date.now() - catalogCacheAt < CATALOG_TTL_MS;
        if (fresh === true && force !== true) return catalogCache;
        const state = await store.load();
        catalogCache = await resolveCatalog(state.catalogSources ?? []);
        catalogCacheAt = Date.now();
        return catalogCache;
    };

    /**
     * 宿主的插件管理服务（`pluginManager`）。
     *
     * 它由 `dsh-plugin-manager` 提供，本插件不依赖它也能跑大半功能，所以一律按
     * 「可能没有」处理：拿不到就是 null，调用方各自降级（卸载入口直接标成不可用）。
     * 每次现取、不缓存引用 —— 服务的注册时机比本插件晚。
     */
    const manager = () => {
        try {
            const service = typeof ctx.get === 'function' ? ctx.get('pluginManager') : undefined;
            return service ?? null;
        } catch {
            return null;
        }
    };

    /**
     * 插件包清单缓存（只为判断「能不能卸载」）。
     *
     * `listBundles()` 一次能拿全，但没必要每刷一次界面就调；10 秒够用，
     * 卸载成功后立刻置空，避免刚删完还显示能删。
     */
    let bundleCache = null;
    let bundleCacheAt = 0;
    const BUNDLE_TTL_MS = 10_000;

    const bundlesNow = async (force = false) => {
        const service = manager();
        if (service === null || typeof service.listBundles !== 'function') return null;
        const fresh = bundleCache !== null && Date.now() - bundleCacheAt < BUNDLE_TTL_MS;
        if (fresh === true && force !== true) return bundleCache;
        try {
            const list = await service.listBundles();
            bundleCache = new Map((Array.isArray(list) ? list : []).map((item) => [item.name, item]));
            bundleCacheAt = Date.now();
            return bundleCache;
        } catch (failure) {
            warn(`读插件包清单失败：${failure instanceof Error ? failure.message : String(failure)}`);
            return null;
        }
    };

    const buildState = async () => {
        const [data, state, catalog, bundles] = await Promise.all([
            inventory(),
            store.load(),
            catalogNow(),
            bundlesNow(),
        ]);
        const knownIds = new Set(state.tags.map((tag) => tag.id));
        const plugins = data.plugins.map((plugin) => {
            const meta = state.meta[plugin.name] ?? {};
            const entry = tagsOf(plugin, state.pluginTags[plugin.name], knownIds);
            const catalogEntry = catalog.plugins[plugin.name];
            const bundle = bundles?.get(plugin.name) ?? null;
            const zh = pickLocalized(catalogEntry, 'zh');
            const en = pickLocalized(catalogEntry, 'en');
            const fallback = plugin.displayName;
            return {
                ...plugin,
                // 名字优先级：用户手改 > 目录 > 清单里读到的。目录中英各存一份，
                // 界面按当前语言挑，切语言时名字跟着变（这就是「双语目录」的落点）。
                displayName: meta.displayName || zh?.name || fallback,
                nameLocalized: {
                    zh: meta.displayName || zh?.name || fallback,
                    en: meta.displayName || en?.name || plugin.nameAlias || fallback,
                },
                descriptionLocalized: {
                    zh: zh?.description || plugin.description || '',
                    en: en?.description || plugin.description || '',
                },
                nameAlias: meta.alias || plugin.nameAlias,
                author: meta.author || plugin.author,
                tags: entry.tags,
                tagSource: entry.source,
                note: state.notes[plugin.name] ?? '',
                patchFile: patchFileOf(data.profile.dir),
                // 能不能卸载。拿不到插件包清单时乐观放行 —— 真正的拒绝写在 /remove 里，
                // 界面不该因为一时读不到宿主服务就把入口藏掉。
                removable: bundle === null ? true : bundle.removable === true,
                removeBlocked: bundle?.readOnlyReason ?? null,
            };
        });
        // 用户拖出来的顺序优先；没排过的按清单原顺序接在后面（稳定，不会跳来跳去）。
        const rank = new Map((state.pluginOrder ?? []).map((packageName, index) => [packageName, index]));
        plugins.sort((a, b) => {
            const left = rank.has(a.name) ? rank.get(a.name) : Number.MAX_SAFE_INTEGER;
            const right = rank.has(b.name) ? rank.get(b.name) : Number.MAX_SAFE_INTEGER;
            if (left !== right) return left - right;
            return (Number(a.order) || 0) - (Number(b.order) || 0);
        });
        // 计数按「含自动初始标签」的实际显示口径算，界面上的数字才对得上列表。
        const counts = {};
        for (const plugin of plugins) {
            for (const id of plugin.tags) counts[id] = (counts[id] ?? 0) + 1;
            if (plugin.tags.length === 0) counts[''] = (counts[''] ?? 0) + 1;
        }
        return {
            profile: { ...data.profile, patchFile: patchFileOf(data.profile.dir) },
            // 注册表按 order 升序发出：界面直接照抄顺序渲染，不必各视图自己再排一次。
            tags: [...state.tags].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)),
            palette: TAG_COLORS,
            plugins,
            updatedAt: state.updatedAt,
            counts,
            apiBase: API,
            // 预设只发摘要：快照里那几份大 map 走 /preset 的 diff 单独取，别塞进每次刷新。
            presets: (state.presets ?? []).map((preset) => ({
                id: preset.id,
                name: preset.name,
                createdAt: preset.createdAt,
                pluginCount: preset.pluginCount,
            })),
            catalog: {
                sources: catalog.sources,
                errors: catalog.errors,
                size: Object.keys(catalog.plugins).length,
            },
        };
    };

    const findByPackage = async (packageName) => {
        if (typeof packageName !== 'string' || packageName.trim() === '') {
            throw new RouteError('缺少 plugin 参数', 400, 'missing-plugin');
        }
        const data = await inventory();
        const plugin = data.plugins.find((item) => item.name === packageName.trim());
        if (plugin === undefined) {
            throw new RouteError(`当前 profile 里没有插件：${packageName}`, 404, 'plugin-not-found');
        }
        return { data, plugin };
    };

    /**
     * 批量操作的入参校验：整批要么全通过要么全拒（不做半套）。
     * 上限 100 —— 再多就不该在界面上点，应该用 agent 工具分批。
     */
    const BULK_LIMIT = 100;
    const resolveMany = async (names) => {
        if (!Array.isArray(names) || names.length === 0) {
            throw new RouteError('缺少 plugins 数组', 400, 'missing-plugins');
        }
        const unique = [...new Set(names.filter((name) => typeof name === 'string').map((name) => name.trim()))]
            .filter((name) => name !== '');
        if (unique.length === 0) throw new RouteError('plugins 里没有合法的包名', 400, 'missing-plugins');
        if (unique.length > BULK_LIMIT) {
            throw new RouteError(`一次最多 ${BULK_LIMIT} 个插件（收到 ${unique.length} 个）`, 400, 'too-many-plugins');
        }
        const data = await inventory();
        const byName = new Map(data.plugins.map((plugin) => [plugin.name, plugin]));
        const unknown = unique.filter((name) => !byName.has(name));
        if (unknown.length > 0) {
            throw new RouteError(`当前 profile 里没有这些插件：${unknown.join(', ')}`, 404, 'plugin-not-found');
        }
        return { data, plugins: unique.map((name) => byName.get(name)) };
    };

    /* ------------------------------------------------------------------ 导入计划 */

    /**
     * 把「一份备份」翻译成「要对当前状态做哪些改动」。
     *
     * 原则：**导出是快照，导入是合并**。备份里没有的条目一律不动 —— 用户现在手打的
     * 标签、备注不该因为导入一份旧备份就消失。同一个键两边都有值时以备份为准（用户
     * 明确点了「导入」，预览里也已经列出来要改什么）。
     */
    const buildRestorePlan = async (backup) => {
        const state = await store.load();
        const summary = {
            tagsAdded: 0,
            tagsSkipped: 0,
            pluginTagsChanged: 0,
            notesChanged: 0,
            metaChanged: 0,
            presetsAdded: 0,
            sourcesAdded: 0,
            orderApplied: false,
        };
        const incomingTags = (Array.isArray(backup.tags) ? backup.tags : [])
            .map(normalizeTagEntry)
            .filter((tag) => tag !== undefined);
        const existingTagIds = new Set((state.tags ?? []).map((tag) => tag.id));
        for (const tag of incomingTags) {
            if (existingTagIds.has(tag.id)) summary.tagsSkipped += 1;
            else summary.tagsAdded += 1;
        }

        const pluginTags = {};
        if (backup.pluginTags !== null && typeof backup.pluginTags === 'object' && !Array.isArray(backup.pluginTags)) {
            for (const [packageName, list] of Object.entries(backup.pluginTags)) {
                const tags = normalizeTags(list);
                const current = normalizeTags(state.pluginTags?.[packageName]);
                // 「只增不删」：备份是旧快照，拿它整份覆盖会把导入之后才打的标签抹掉。
                // 空数组更危险（等于清空），所以空的一律跳过（见 mergeRestoredTags）。
                const merged = mergeRestoredTags(current, tags);
                if (JSON.stringify(current) === JSON.stringify(merged)) continue;
                pluginTags[packageName] = merged;
                summary.pluginTagsChanged += 1;
            }
        }

        const notes = {};
        if (backup.notes !== null && typeof backup.notes === 'object' && !Array.isArray(backup.notes)) {
            for (const [packageName, note] of Object.entries(backup.notes)) {
                const clean = normalizeNote(note);
                if (clean === '') continue;
                if ((state.notes?.[packageName] ?? '') === clean) continue;
                notes[packageName] = clean;
                summary.notesChanged += 1;
            }
        }

        const meta = {};
        if (backup.meta !== null && typeof backup.meta === 'object' && !Array.isArray(backup.meta)) {
            for (const [packageName, patch] of Object.entries(backup.meta)) {
                const clean = normalizeMeta(patch);
                if (Object.keys(clean).length === 0) continue;
                if (JSON.stringify(state.meta?.[packageName] ?? {}) === JSON.stringify(clean)) continue;
                meta[packageName] = clean;
                summary.metaChanged += 1;
            }
        }

        const knownPresetIds = new Set((state.presets ?? []).map((preset) => preset.id));
        const presets = normalizePresets(backup.presets ?? []).filter((preset) => {
            if (knownPresetIds.has(preset.id)) return false;
            knownPresetIds.add(preset.id);
            summary.presetsAdded += 1;
            return true;
        });

        const knownSourceIds = new Set((state.catalogSources ?? []).map((source) => source.id));
        const sources = (Array.isArray(backup.catalogSources) ? backup.catalogSources : [])
            .map(normalizeCatalogSource)
            .filter((source) => {
                if (source === undefined || knownSourceIds.has(source.id)) return false;
                knownSourceIds.add(source.id);
                summary.sourcesAdded += 1;
                return true;
            });

        const order = Array.isArray(backup.pluginOrder)
            ? [...new Set(backup.pluginOrder.filter((name) => typeof name === 'string' && name.trim() !== '').map((name) => name.trim()))]
            : [];
        if (order.length > 0) summary.orderApplied = true;

        return {
            summary,
            preview: {
                tags: incomingTags.filter((tag) => !existingTagIds.has(tag.id)).map((tag) => ({ id: tag.id, name: tag.name })),
                pluginTags,
                notes,
                meta,
                presets: presets.map((preset) => ({ id: preset.id, name: preset.name, createdAt: preset.createdAt })),
                sources: sources.map((source) => ({ id: source.id, label: source.label, kind: source.kind })),
                order,
            },
            apply(target) {
                for (const tag of incomingTags) {
                    if (!target.tags.some((item) => item.id === tag.id)) target.tags.push(tag);
                }
                target.pluginTags = { ...(target.pluginTags ?? {}), ...pluginTags };
                target.notes = { ...(target.notes ?? {}), ...notes };
                target.meta = { ...(target.meta ?? {}), ...meta };
                target.presets = normalizePresets([...presets, ...(target.presets ?? [])]);
                target.catalogSources = [...(target.catalogSources ?? []), ...sources];
                if (order.length > 0) target.pluginOrder = order;
            },
        };
    };

    /* ------------------------------------------------------------------ 路由 */

    const routes = [
        endpoint({ path: `${API}/state`, methods: ['GET'] }, async (_req, res) => {
            writeJson(res, 200, await buildState());
        }),

        endpoint({ path: `${API}/note`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const { plugin } = await findByPackage(body.plugin);
            const note = normalizeNote(body.note);
            const next = await store.update((state) => {
                if (note === '') delete state.notes[plugin.name];
                else state.notes[plugin.name] = note;
                return state;
            });
            writeJson(res, 200, { ok: true, plugin: plugin.name, note, notes: next.notes });
        }),

        // 编辑插件的中文名 / 别名 / 作者（只存用户覆盖值，不改包本身）。
        endpoint({ path: `${API}/meta`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const { plugin } = await findByPackage(body.plugin);
            const patch = normalizeMeta(body);
            const next = await store.update((state) => {
                const current = { ...(state.meta[plugin.name] ?? {}) };
                for (const key of Object.keys(patch)) {
                    if (patch[key] === '') delete current[key];
                    else current[key] = patch[key];
                }
                if (Object.keys(current).length === 0) delete state.meta[plugin.name];
                else state.meta[plugin.name] = current;
                return state;
            });
            writeJson(res, 200, { ok: true, plugin: plugin.name, meta: next.meta[plugin.name] ?? {} });
        }),

        // 设置某个插件的多标签（整份替换）。空数组 = 显式「未分类」，要存住。
        endpoint({ path: `${API}/pluginTags`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            // tags 必须是数组：修复前非数组会被 normalizeTags 悄悄当成空数组，
            // 等于把插件的标签整份清空 —— 客户端传错一次就丢数据，必须直接 400。
            if (!Array.isArray(body.tags)) {
                throw new RouteError('tags 必须是数组（空数组表示未分类）', 400, 'bad-tags');
            }
            const { plugin } = await findByPackage(body.plugin);
            const tags = normalizeTags(body.tags);
            const known = new Set((await store.load()).tags.map((tag) => tag.id));
            const missing = tags.filter((id) => !known.has(id));
            if (missing.length > 0) {
                throw new RouteError(`没有这些标签：${missing.join(', ')}`, 404, 'tag-not-found');
            }
            const next = await store.update((state) => {
                // 0.2.0：空数组不再 delete。删掉等于「没手工标过」，会自动标签又回来，
                // 用户就永远清不掉自动归类；存空数组才是明确的「我就要它未分类」。
                state.pluginTags[plugin.name] = tags;
                return state;
            });
            writeJson(res, 200, { ok: true, plugin: plugin.name, tags, tagRegistry: next.tags });
        }),

        // 标签注册表增删改：id 创建后不可变（改 id 会让已有插件标签失联）。
        endpoint({ path: `${API}/tag`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const action = body.action;
            const ACTIONS = ['create', 'rename', 'delete', 'color', 'reorder'];
            if (!ACTIONS.includes(action)) {
                throw new RouteError(`未知 action：${String(action)}（可用：${ACTIONS.join(' / ')}）`, 400, 'bad-action');
            }
            const next = await store.update((state) => {
                if (action === 'create') {
                    const tagName = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : '';
                    if (tagName === '') throw new RouteError('标签名不能为空', 400, 'bad-tag-name');
                    // id 可以省略：界面只让用户想名字，id 由名字派生（中文名压不出字母数字时
                    // 用 `tag` 兜底、撞名自动 `-2`）。仍允许显式传 id，给脚本/测试留口子。
                    const asked = body.id === undefined || body.id === null || body.id === '';
                    const tagId = asked
                        ? slugifyTagId(tagName, new Set(state.tags.map((tag) => tag.id)))
                        : normalizeTagId(body.id);
                    if (tagId === undefined) {
                        throw asked
                            ? new RouteError('标签 id 用完了', 409, 'tag-id-exhausted')
                            : new RouteError('标签 id 非法', 400, 'bad-tag-id');
                    }
                    if (state.tags.some((tag) => tag.id === tagId)) {
                        throw new RouteError(`标签已存在：${tagId}`, 409, 'tag-exists');
                    }
                    const maxOrder = state.tags.reduce((acc, tag) => Math.max(acc, Number(tag.order) || 0), 0);
                    state.tags.push({
                        id: tagId,
                        name: tagName,
                        color: normalizeTagColor(body.color),
                        order: maxOrder + 10,
                    });
                    return state;
                }
                if (action === 'reorder') {
                    // 整份顺序一次写完：body.ids 是全量有序 id 列表，缺的按原相对顺序补在后面。
                    const ids = Array.isArray(body.ids) ? body.ids : [];
                    if (ids.filter((id) => normalizeTagId(id) !== undefined).length === 0) {
                        throw new RouteError('ids 不能为空', 400, 'bad-ids');
                    }
                    state.tags = reorderTags(state.tags, ids);
                    return state;
                }
                const tagId = normalizeTagId(body.id);
                const target = state.tags.find((tag) => tag.id === tagId);
                if (target === undefined) throw new RouteError(`没有这个标签：${String(body.id)}`, 404, 'tag-not-found');
                if (action === 'rename') {
                    const tagName = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : '';
                    if (tagName === '') throw new RouteError('标签名不能为空', 400, 'bad-tag-name');
                    target.name = tagName;
                    return state;
                }
                if (action === 'color') {
                    target.color = normalizeTagColor(body.color);
                    return state;
                }
                if (action === 'delete') {
                    state.tags = state.tags.filter((tag) => tag.id !== target.id);
                    // 从所有插件上摘掉这个标签。摘空了也保留空数组（＝显式未分类），
                    // 否则删完标签会立刻掉回自动归类，用户会觉得「删不干净」。
                    for (const key of Object.keys(state.pluginTags)) {
                        state.pluginTags[key] = state.pluginTags[key].filter((id) => id !== target.id);
                    }
                    return state;
                }
                throw new RouteError(`未知 action：${String(action)}`, 400, 'bad-action');
            });
            writeJson(res, 200, { ok: true, tags: next.tags, pluginTags: next.pluginTags });
        }),

        // 启停：不带 confirm 只返回计划（改哪一行、动作是 update 还是 append）。
        endpoint({ path: `${API}/toggle`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const { data, plugin } = await findByPackage(body.plugin);
            // enabled 必须是真布尔：修复前 `body.enabled !== false` 把 undefined、字符串、
            // 拼错的字段名统统当成 true —— 一次错拼的请求就能把插件启用/停用反着改。
            if (typeof body.enabled !== 'boolean') {
                throw new RouteError('enabled 必须是 true 或 false', 400, 'bad-enabled');
            }
            const enabled = body.enabled;
            const plan = await planToggle(data.profile.dir, {
                plugin: plugin.name,
                rowId: plugin.rowId,
                enabled,
            });
            if (body.confirm !== true) {
                const { nextText, ...rest } = plan;
                writeJson(res, 200, { ok: true, applied: false, plan: rest, preview: nextText.split('\n').slice(-14).join('\n') });
                return;
            }
            const result = await applyToggle(plan);
            writeJson(res, 200, {
                ok: true,
                applied: true,
                plugin: plugin.name,
                enabled,
                mode: result.mode,
                file: result.file,
                backup: result.backup,
                note: '补丁层改动按 DSH 机制热生效；若界面未变，重启 DSH 后以补丁为准。',
            });
        }),
        /**
         * 一步到位：**新建标签 + 立刻打给指定插件**。
         *
         * 右键菜单里输入一个名字回车就走这条 —— 用户不该为了「给这个插件打个新标签」
         * 先跑标签管理卡片想一个 id、建完再回来打标签。id 由服务端从名字派生
         * （`slugifyTagId`），客户端只管给 `name`。整件事在**一次事务**里完成：
         * 要么标签建好且打好，要么什么都不变。
         */
        endpoint({ path: `${API}/createTag`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const tagName = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : '';
            if (tagName === '') throw new RouteError('标签名不能为空', 400, 'bad-tag-name');
            const { plugins } = await resolveMany(body.plugins);
            let created = false;
            const next = await store.update((state) => {
                // 同名标签直接复用：用户想「给这个插件打上叫 X 的标签」，已经有 X 了就打上，
                // 报「已存在」再让他点一次是多余的一步。
                const existing = state.tags.find((tag) => tag.name === tagName);
                let tag = existing;
                if (tag === undefined) {
                    created = true;
                    const tagId = slugifyTagId(tagName, new Set(state.tags.map((item) => item.id)));
                    if (tagId === undefined) throw new RouteError('标签 id 用完了', 409, 'tag-id-exhausted');
                    const maxOrder = state.tags.reduce((acc, item) => Math.max(acc, Number(item.order) || 0), 0);
                    tag = {
                        id: tagId,
                        name: tagName,
                        color: normalizeTagColor(body.color),
                        order: maxOrder + 10,
                    };
                    state.tags.push(tag);
                }
                for (const plugin of plugins) {
                    const current = Array.isArray(state.pluginTags[plugin.name]) ? state.pluginTags[plugin.name] : [];
                    state.pluginTags[plugin.name] = normalizeTags([...new Set([...current, tag.id])]);
                }
                return state;
            });
            const tag = next.tags.find((item) => item.name === tagName);
            writeJson(res, 200, {
                ok: true,
                created,
                tag,
                plugins: plugins.map((plugin) => ({
                    plugin: plugin.name,
                    tags: next.pluginTags[plugin.name] ?? [],
                })),
                count: plugins.length,
                tagRegistry: next.tags,
            });
        }),

        // 批量打标签：add / remove / replace 三种模式，一次事务改多个插件。
        endpoint({ path: `${API}/bulkTags`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const { plugins } = await resolveMany(body.plugins);
            // replace 模式下非数组会被当成空数组，等于一次清空整批插件的标签；直接 400。
            if (!Array.isArray(body.tags)) {
                throw new RouteError('tags 必须是数组（replace 模式用空数组表示清空）', 400, 'bad-tags');
            }
            const tags = normalizeTags(body.tags);
            const mode = body.mode === undefined ? 'add' : body.mode;
            const MODES = ['add', 'remove', 'replace'];
            if (!MODES.includes(mode)) {
                throw new RouteError(`未知 mode：${String(mode)}（可用：${MODES.join(' / ')}）`, 400, 'bad-mode');
            }
            if (mode !== 'replace' && tags.length === 0) {
                throw new RouteError('add / remove 模式下 tags 不能为空', 400, 'empty-tags');
            }
            const knownIds = new Set((await store.load()).tags.map((tag) => tag.id));
            const missingTags = tags.filter((id) => !knownIds.has(id));
            if (missingTags.length > 0) {
                throw new RouteError(`没有这些标签：${missingTags.join(', ')}`, 404, 'tag-not-found');
            }

            const next = await store.update((state) => {
                for (const plugin of plugins) {
                    const current = Array.isArray(state.pluginTags[plugin.name]) ? state.pluginTags[plugin.name] : [];
                    let merged;
                    if (mode === 'replace') merged = [...tags];
                    else if (mode === 'add') merged = [...new Set([...current, ...tags])];
                    else merged = current.filter((id) => !tags.includes(id));
                    // 空数组 = 显式未分类，必须存住（同 pluginTags 路由）。
                    state.pluginTags[plugin.name] = normalizeTags(merged);
                }
                return state;
            });
            writeJson(res, 200, {
                ok: true,
                mode,
                plugins: plugins.map((plugin) => ({
                    plugin: plugin.name,
                    tags: next.pluginTags[plugin.name] ?? [],
                })),
                count: plugins.length,
                tagRegistry: next.tags,
            });
        }),

        // 批量启停：不带 confirm 只回计划汇总（含每条动作），confirm:true 才落盘。
        endpoint({ path: `${API}/bulkToggle`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const { data, plugins } = await resolveMany(body.plugins);
            // 同 /toggle：批量启停的 enabled 也必须是真布尔，否则缺省会被当成「启用」。
            if (typeof body.enabled !== 'boolean') {
                throw new RouteError('enabled 必须是 true 或 false', 400, 'bad-enabled');
            }
            const enabled = body.enabled;
            const plan = await planToggleBatch(
                data.profile.dir,
                plugins.map((plugin) => ({ plugin: plugin.name, rowId: plugin.rowId, enabled })),
            );
            if (body.confirm !== true) {
                const { nextText, ...rest } = plan;
                writeJson(res, 200, {
                    ok: true,
                    applied: false,
                    plan: rest,
                    preview: nextText.split('\n').slice(-20).join('\n'),
                });
                return;
            }
            // 整批折叠成一次备份 + 一次写入。
            const result = await applyToggle(plan);
            writeJson(res, 200, {
                ok: true,
                applied: true,
                count: plugins.length,
                enabled,
                mode: result.mode,
                file: result.file,
                backup: result.backup,
                items: plan.items,
                errors: plan.errors,
                note: '整批只写了一次文件、只留一份备份。补丁层改动按 DSH 机制热生效；若界面未变，重启 DSH 后以补丁为准。',
            });
        }),

        // ---------------------------------------------------------------- 0.10.0 新增

        // 目录源：列出内置目录 + 用户配置的社区源，以及每个源的成败。
        endpoint({ path: `${API}/catalog`, methods: ['GET'] }, async (req, res) => {
            const url = new URL(req.url, 'http://127.0.0.1');
            const force = url.searchParams.get('refresh') === '1';
            const catalog = await catalogNow(force);
            writeJson(res, 200, {
                ok: true,
                sources: catalog.sources,
                errors: catalog.errors,
                size: Object.keys(catalog.plugins).length,
            });
        }),

        endpoint({ path: `${API}/catalogSource`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const action = typeof body.action === 'string' ? body.action : 'add';
            if (!['add', 'remove', 'toggle'].includes(action)) {
                throw new RouteError(`未知 action：${action}（可用：add / remove / toggle）`, 400, 'bad-action');
            }
            const source = action === 'add' ? normalizeCatalogSource(body.source) : undefined;
            if (action === 'add' && source === undefined) {
                throw new RouteError('目录源非法：需要 id（小写字母数字短横线）、kind（file 或 http）、target', 400, 'bad-source');
            }
            const id = action === 'add' ? source.id : String(body.id ?? '').trim().toLowerCase();
            const next = await store.update((state) => {
                const list = [...(state.catalogSources ?? [])];
                if (action === 'add') {
                    const index = list.findIndex((item) => item.id === id);
                    if (index >= 0) list[index] = source;
                    else list.push(source);
                } else {
                    const index = list.findIndex((item) => item.id === id);
                    if (index < 0) throw new RouteError(`没有这个目录源：${id}`, 404, 'source-not-found');
                    if (action === 'remove') list.splice(index, 1);
                    else list[index] = { ...list[index], enabled: body.enabled !== false };
                }
                state.catalogSources = list;
                return state;
            });
            catalogCache = null;
            writeJson(res, 200, { ok: true, sources: next.catalogSources });
        }),

        /*
         * 预设快照：GET 列摘要 / 带 id 出差异；POST 执行 save / rename / delete / restore。
         *
         * 必须合成一条路由：宿主 webServer 按「路径」登记，同一路径注册第二次会抛错，
         * 而抛错发生在 routes.map(...) 里 → 之后的路由（/pluginOrder、/backup、/restore、
         * /remove）全部静默注册不上，界面上表现为 401 / 404 与「拖了没反应」。
         * 所以这里按方法分流，而不是写两条 endpoint。
         */
        endpoint({ path: `${API}/preset`, methods: ['GET', 'POST'] }, async (req, res) => {
            if (req.method === 'GET') {
            const url = new URL(req.url, 'http://127.0.0.1');
            const state = await store.load();
            const id = url.searchParams.get('id');
            if (id === null) {
                writeJson(res, 200, {
                    ok: true,
                    presets: (state.presets ?? []).map((preset) => ({
                        id: preset.id,
                        name: preset.name,
                        createdAt: preset.createdAt,
                        pluginCount: preset.pluginCount,
                    })),
                });
                return;
            }
            const preset = (state.presets ?? []).find((item) => item.id === id);
            if (preset === undefined) throw new RouteError(`没有这个预设：${id}`, 404, 'preset-not-found');
            const data = await inventory();
            const knownIds = new Set(state.tags.map((tag) => tag.id));
            const plugins = data.plugins.map((plugin) => ({
                ...plugin,
                displayName: state.meta[plugin.name]?.displayName || plugin.displayName,
                ...(() => {
                    const entry = tagsOf(plugin, state.pluginTags[plugin.name], knownIds);
                    return { tags: entry.tags, tagSource: entry.source };
                })(),
            }));
            writeJson(res, 200, { ok: true, preset: { id: preset.id, name: preset.name, createdAt: preset.createdAt }, diff: diffPreset({ preset, plugins, state }) });
                return;
            }

            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const action = typeof body.action === 'string' ? body.action : 'save';
            const ACTIONS = ['save', 'rename', 'delete', 'restore'];
            if (!ACTIONS.includes(action)) {
                throw new RouteError(`未知 action：${action}（可用：${ACTIONS.join(' / ')}）`, 400, 'bad-action');
            }

            if (action === 'save') {
                /* 空 body 以前会建出一份没有名字的快照（列表里一行空白，恢复时更不知道是什么）。
                   名字和 rename 走同一条规范化，空名直接 400。 */
                const name = normalizePresetName(body.name);
                if (name === '') throw new RouteError('预设名不能为空', 400, 'bad-preset-name');
                const state = await store.load();
                const data = await inventory();
                const knownIds = new Set(state.tags.map((tag) => tag.id));
                const plugins = data.plugins.map((plugin) => {
                    const entry = tagsOf(plugin, state.pluginTags[plugin.name], knownIds);
                    return { ...plugin, tags: entry.tags, tagSource: entry.source };
                });
                const preset = buildPresetSnapshot({ name, plugins, state });
                const next = await store.update((current) => {
                    current.presets = normalizePresets([preset, ...(current.presets ?? [])]);
                    return current;
                });
                writeJson(res, 200, { ok: true, preset: { id: preset.id, name: preset.name, createdAt: preset.createdAt, pluginCount: preset.pluginCount }, presets: next.presets.map((item) => ({ id: item.id, name: item.name, createdAt: item.createdAt, pluginCount: item.pluginCount })) });
                return;
            }

            const id = typeof body.id === 'string' ? body.id : '';
            const state = await store.load();
            const preset = (state.presets ?? []).find((item) => item.id === id);
            if (preset === undefined) throw new RouteError(`没有这个预设：${id}`, 404, 'preset-not-found');

            if (action === 'rename') {
                const name = normalizePresetName(body.name);
                if (name === '') throw new RouteError('预设名不能为空', 400, 'bad-preset-name');
                const next = await store.update((current) => {
                    current.presets = (current.presets ?? []).map((item) => (item.id === id ? { ...item, name } : item));
                    return current;
                });
                writeJson(res, 200, { ok: true, presets: next.presets.map((item) => ({ id: item.id, name: item.name, createdAt: item.createdAt, pluginCount: item.pluginCount })) });
                return;
            }

            if (action === 'delete') {
                const next = await store.update((current) => {
                    current.presets = (current.presets ?? []).filter((item) => item.id !== id);
                    return current;
                });
                writeJson(res, 200, { ok: true, presets: next.presets.map((item) => ({ id: item.id, name: item.name, createdAt: item.createdAt, pluginCount: item.pluginCount })) });
                return;
            }

            /* restore：按差异执行 —— 只动真有差别的插件，补丁层只写一遍。 */
            const data = await inventory();
            const knownIds = new Set(state.tags.map((tag) => tag.id));
            const byName = new Map(data.plugins.map((plugin) => [plugin.name, plugin]));
            const plugins = data.plugins.map((plugin) => {
                const entry = tagsOf(plugin, state.pluginTags[plugin.name], knownIds);
                return { ...plugin, tags: entry.tags, tagSource: entry.source };
            });
            const diff = diffPreset({ preset, plugins, state });
            if (body.confirm !== true) {
                writeJson(res, 200, { ok: true, applied: false, diff });
                return;
            }
            let toggle = null;
            const toggles = [
                ...diff.toEnable.map((name) => ({ plugin: name, enabled: true })),
                ...diff.toDisable.map((name) => ({ plugin: name, enabled: false })),
            ].filter((item) => byName.has(item.plugin));
            // 恢复是两阶段写：先改补丁层（启停），再改 state.json（标签/备注/元数据）。
            // 第二步失败必须把补丁层退回原样 —— 修复前这里没有回滚，会留下「插件已经
            // 启停、标签还是旧的」的中间态，而且用户重试一次也不会自动纠正。
            let patchFile = null;
            let patchBefore = null;
            try {
                if (toggles.length > 0) {
                    const plan = await planToggleBatch(
                        data.profile.dir,
                        toggles.map((item) => ({ plugin: item.plugin, rowId: byName.get(item.plugin).rowId, enabled: item.enabled })),
                    );
                    patchFile = plan.file;
                    patchBefore = plan.exists ? await fs.readFile(plan.file, 'utf8') : null;
                    const result = await applyToggle(plan);
                    toggle = { count: toggles.length, mode: result.mode, file: result.file, backup: result.backup, errors: plan.errors };
                }
                await store.update((current) => {
                    for (const change of diff.tagChanges) current.pluginTags[change.plugin] = change.to;
                    for (const change of diff.noteChanges) {
                        if (change.to === '') delete current.notes[change.plugin];
                        else current.notes[change.plugin] = change.to;
                    }
                    for (const change of diff.metaChanges) {
                        if (Object.keys(change.to).length === 0) delete current.meta[change.plugin];
                        else current.meta[change.plugin] = { ...change.to };
                    }
                    return current;
                });
            } catch (failure) {
                if (patchFile !== null) {
                    if (patchBefore === null) await fs.unlink(patchFile).catch(() => {});
                    else await fs.writeFile(patchFile, patchBefore, 'utf8');
                }
                throw failure;
            }
            writeJson(res, 200, {
                ok: true,
                applied: true,
                toggle,
                tags: diff.tagChanges.length,
                notes: diff.noteChanges.length,
                meta: diff.metaChanges.length,
                missing: diff.missing,
            });
        }),

        // 插件自定义顺序（拖拽排序落盘）。
        endpoint({ path: `${API}/pluginOrder`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            if (!Array.isArray(body.order)) throw new RouteError('缺少 order 数组', 400, 'bad-order');
            const order = [...new Set(body.order.filter((name) => typeof name === 'string' && name.trim() !== '').map((name) => name.trim()))];
            const next = await store.update((state) => {
                state.pluginOrder = order;
                return state;
            });
            writeJson(res, 200, { ok: true, order: next.pluginOrder });
        }),

        // 备份：导出本插件自己那份配置（标签、备注、元数据、预设、目录源、顺序）。
        endpoint({ path: `${API}/backup`, methods: ['GET'] }, async (_req, res) => {
            const state = await store.load();
            writeJson(res, 200, {
                ok: true,
                backup: {
                    format: 'dsh-plugin-organizer/backup',
                    version: 1,
                    exportedAt: new Date().toISOString(),
                    tags: state.tags,
                    pluginTags: state.pluginTags,
                    notes: state.notes,
                    meta: state.meta,
                    presets: state.presets ?? [],
                    catalogSources: state.catalogSources ?? [],
                    pluginOrder: state.pluginOrder ?? [],
                },
            });
        }),

        // 导入：先预览（永不删除已有条目），confirm 才落盘。
        endpoint({ path: `${API}/restore`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const backup = body.backup;
            if (backup === null || typeof backup !== 'object' || Array.isArray(backup)) {
                throw new RouteError('缺少 backup 对象', 400, 'bad-backup');
            }
            const plan = await buildRestorePlan(backup);
            if (body.confirm !== true) {
                writeJson(res, 200, { ok: true, applied: false, plan });
                return;
            }
            const next = await store.update((state) => {
                plan.apply(state);
                return state;
            });
            writeJson(res, 200, {
                ok: true,
                applied: true,
                summary: plan.summary,
                tags: next.tags.length,
                presets: (next.presets ?? []).length,
            });
        }),
        // 卸载：走宿主的 pluginManager.removeBundle，只做单个、必须显式确认。
        endpoint({ path: `${API}/remove`, methods: ['POST'] }, async (req, res) => {
            const body = await readJsonBody(req);
            if (body === undefined) throw new RouteError('请求体不是合法 JSON', 400, 'bad-json');
            const name = typeof body.name === 'string' ? body.name.trim() : '';
            if (name === '') throw new RouteError('缺少 name 参数', 400, 'missing-plugin');
            // 卸载自己会把正在跑的路由一起端掉，看起来就像「点了没反应」，直接拒绝。
            if (name === 'plugin-organizer' || name === 'dsh-plugin-organizer') {
                throw new RouteError('不能卸载本插件', 400, 'self-remove');
            }
            if (body.confirm !== true) throw new RouteError('卸载需要确认', 400, 'confirm-required');
            const { plugin } = await findByPackage(name);
            if (plugin.builtin === true) {
                throw new RouteError(`随 DSH 安装的内置插件不能卸载：${name}`, 400, 'builtin-remove');
            }
            const service = manager();
            if (service === null || typeof service.removeBundle !== 'function') {
                throw new RouteError('宿主没有提供插件管理服务，无法卸载', 503, 'manager-unavailable');
            }
            // 先问一次「能不能删」，能给出比宿主原始报错更好读的理由。
            const bundles = await bundlesNow(true);
            const bundle = bundles?.get(name) ?? null;
            if (bundle !== null && bundle.removable !== true) {
                throw new RouteError(
                    bundle.readOnlyReason ?? `这个插件不能卸载：${name}`,
                    400,
                    'not-removable',
                );
            }
            let result;
            try {
                result = await service.removeBundle(name);
            } catch (failure) {
                throw new RouteError(
                    `卸载失败：${failure instanceof Error ? failure.message : String(failure)}`,
                    500,
                    'remove-failed',
                );
            }
            // 清单和目录都变了，缓存先清掉，下一次 /state 拿到的才是真的。
            bundleCache = null;
            catalogCache = null;
            writeJson(res, 200, { ok: true, name, result: jsonSafe(result ?? null) });
        }),
    ];

    /*
     * webServer 可能比本插件晚就绪（bundle 顺序 ≠ 服务组合顺序）。实测在
     * desktop profile 里本插件排第 11 位、webServer 尚未组合，一次性
     * ctx.get('webServer') 拿到 undefined → 全部路由没注册 → 界面 404。
     * 改用 ctx.inject 挂一个依赖 webServer 的子插件：服务就绪后才跑回调，
     * 而主插件照常启动（这正是 dshmarket/lib/index.js:286 的写法）。
     */
    ctx.inject(['webServer'], (webCtx) => {
        const server = webCtx.webServer;
        if (server === null || typeof server !== 'object' || typeof server.register !== 'function') {
            warn('webServer 服务形态异常：路由未注册');
            return;
        }
        /* 一条路由注册失败不该拖累其它路由 —— 之前 /preset 重复登记就是这么静默吃掉后面四条路由的。 */
        const disposers = routes.map((route) => {
            try {
                return server.register(route);
            } catch (failure) {
                warn(`路由注册失败 ${route.path}：${failure instanceof Error ? failure.message : String(failure)}`);
                return undefined;
            }
        });
        webCtx.effect(() => () => {
            for (const dispose of disposers) {
                if (typeof dispose === 'function') dispose();
            }
        }, 'plugin-organizer: /api routes');
    });

    /* ------------------------------------------------- 可选的 Agent 工具（同一条实现） */

    /* tools 服务同样可能晚于本插件就绪，用 inject 等它（缺席则子插件永不启动，无副作用）。 */
    ctx.inject(['tools'], (toolCtx) => {
        const tools = toolCtx.tools;
        if (tools === null || tools === undefined || typeof tools.register !== 'function') {
            warn('tools 服务形态异常：plugin_organizer 工具未注册');
            return;
        }
        void (async () => {
        let defineTool;
        try {
            ({ defineTool } = await import('@deepseek-ai/dsh-tools'));
        } catch (error) {
            warn(`无法载入 @deepseek-ai/dsh-tools（${error instanceof Error ? error.message : String(error)}），工具未注册`);
            return;
        }

        const tool = defineTool({
            name: 'plugin_organizer',
            description: '管理 DSH 已安装插件的分类（标签即分类）：列出标签与插件、设置多标签、编辑中文名/别名/作者、写备注、启停插件（启停默认只返回计划，需 confirm:true 才写补丁层）。',
            parameters: {
                action: {
                    type: 'string',
                    enum: ['state', 'pluginTags', 'tag', 'note', 'meta', 'toggle'],
                    description: 'state=读清单/标签；pluginTags=设某插件的多标签；tag=标签注册表增删改（含改色与排序）；note=写备注；meta=改中文名/别名/作者；toggle=启停。',
                },
                plugin: { type: 'string', description: '包名，例如 dsh-config-manager' },
                note: { type: 'string', description: 'note 用：备注正文（最长 500 字）' },
                displayName: { type: 'string', description: 'meta 用：中文显示名，空串清除覆盖' },
                alias: { type: 'string', description: 'meta 用：英文别名/插件别称，空串清除覆盖' },
                author: { type: 'string', description: 'meta 用：作者，空串清除覆盖' },
                tags: { type: 'array', items: { type: 'string' }, description: 'pluginTags 用：标签 id 数组（整份替换，空数组清空）' },
                tagAction: { type: 'string', enum: ['create', 'rename', 'delete', 'color', 'reorder'], description: 'tag 用：动作' },
                tagId: { type: 'string', description: 'tag 用：标签 id' },
                tagName: { type: 'string', description: 'tag 用：标签显示名' },
                tagColor: { type: 'string', description: 'tag 用：调色板 id（slate/blue/sky/teal/emerald/lime/amber/orange/red/rose/fuchsia/purple）或任意 #rrggbb（自动映射到调色板里最接近的颜色）' },
                tagOrder: { type: 'array', items: { type: 'string' }, description: 'reorder 用：全量有序标签 id 列表（缺的按原顺序补末尾）' },
                enabled: { type: 'boolean', description: 'toggle 用：true 启用 / false 停用' },
                confirm: { type: 'boolean', description: 'toggle 用：true 才真正写盘' },
            },
            isConcurrencySafe: () => false,
            output: {
                schema: { type: 'json', description: '操作结果（与界面调用返回同一份数据）' },
                render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
            },
            async execute(args) {
                if (args.action === 'state') return jsonSafe(await buildState());
                if (args.action === 'note') {
                    const { plugin } = await findByPackage(args.plugin);
                    const note = normalizeNote(args.note);
                    await store.update((state) => {
                        if (note === '') delete state.notes[plugin.name];
                        else state.notes[plugin.name] = note;
                        return state;
                    });
                    return jsonSafe({ ok: true, plugin: plugin.name, note });
                }
                if (args.action === 'meta') {
                    const { plugin } = await findByPackage(args.plugin);
                    const patch = normalizeMeta(args);
                    const next = await store.update((state) => {
                        const current = { ...(state.meta[plugin.name] ?? {}) };
                        for (const key of Object.keys(patch)) {
                            if (patch[key] === '') delete current[key];
                            else current[key] = patch[key];
                        }
                        if (Object.keys(current).length === 0) delete state.meta[plugin.name];
                        else state.meta[plugin.name] = current;
                        return state;
                    });
                    return jsonSafe({ ok: true, plugin: plugin.name, meta: next.meta[plugin.name] ?? {} });
                }
                if (args.action === 'pluginTags') {
                    if (!Array.isArray(args.tags)) throw new Error('tags 必须是数组（空数组表示未分类）');
                    const { plugin } = await findByPackage(args.plugin);
                    const tags = normalizeTags(args.tags);
                    const known = new Set((await store.load()).tags.map((tag) => tag.id));
                    const missing = tags.filter((id) => !known.has(id));
                    if (missing.length > 0) throw new Error(`没有这些标签：${missing.join(', ')}`);
                    const next = await store.update((state) => {
                        state.pluginTags[plugin.name] = tags;
                        return state;
                    });
                    return jsonSafe({ ok: true, plugin: plugin.name, tags, tagRegistry: next.tags });
                }
                if (args.action === 'tag') {
                    const action = args.tagAction;
                    if (!['create', 'rename', 'delete', 'color', 'reorder'].includes(action)) {
                        throw new Error('tagAction 必须是 create/rename/delete/color/reorder');
                    }
                    const next = await store.update((state) => {
                        if (action === 'create') {
                            const tagId = normalizeTagId(args.tagId);
                            const tagName = typeof args.tagName === 'string' ? args.tagName.trim().slice(0, 20) : '';
                            if (tagId === undefined) throw new Error('标签 id 非法');
                            if (tagName === '') throw new Error('标签名不能为空');
                            if (state.tags.some((tag) => tag.id === tagId)) throw new Error(`标签已存在：${tagId}`);
                            const maxOrder = state.tags.reduce((acc, tag) => Math.max(acc, Number(tag.order) || 0), 0);
                            state.tags.push({ id: tagId, name: tagName, color: normalizeTagColor(args.tagColor), order: maxOrder + 10 });
                            return state;
                        }
                        if (action === 'reorder') {
                            const ids = Array.isArray(args.tagOrder) ? args.tagOrder : [];
                            if (ids.filter((id) => normalizeTagId(id) !== undefined).length === 0) {
                                throw new Error('tagOrder 必须是非空的标签 id 数组');
                            }
                            state.tags = reorderTags(state.tags, ids);
                            return state;
                        }
                        const tagId = normalizeTagId(args.tagId);
                        const target = state.tags.find((tag) => tag.id === tagId);
                        if (target === undefined) throw new Error(`没有这个标签：${String(args.tagId)}`);
                        if (action === 'rename') {
                            const tagName = typeof args.tagName === 'string' ? args.tagName.trim().slice(0, 20) : '';
                            if (tagName === '') throw new Error('标签名不能为空');
                            target.name = tagName;
                            return state;
                        }
                        if (action === 'color') {
                            target.color = normalizeTagColor(args.tagColor);
                            return state;
                        }
                        state.tags = state.tags.filter((tag) => tag.id !== target.id);
                        for (const key of Object.keys(state.pluginTags)) {
                            state.pluginTags[key] = state.pluginTags[key].filter((id) => id !== target.id);
                        }
                        return state;
                    });
                    return jsonSafe({ ok: true, tags: next.tags, pluginTags: next.pluginTags });
                }
                if (args.action === 'toggle') {
                    if (typeof args.enabled !== 'boolean') throw new Error('enabled 必须是 true 或 false');
                    const { data, plugin } = await findByPackage(args.plugin);
                    if (args.confirm !== true) {
                        const plan = await planToggle(data.profile.dir, {
                            plugin: plugin.name,
                            rowId: plugin.rowId,
                            enabled: args.enabled,
                        });
                        const { nextText, ...rest } = plan;
                        return jsonSafe({ ok: true, applied: false, plan: rest });
                    }
                    const plan = await planToggle(data.profile.dir, {
                        plugin: plugin.name,
                        rowId: plugin.rowId,
                        enabled: args.enabled,
                    });
                    const result = await applyToggle(plan);
                    return jsonSafe({ ok: true, applied: true, ...result });
                }
                throw new Error(`未知 action：${String(args.action)}`);
            },
        });

        let dispose;
        try {
            dispose = tools.register(tool);
        } catch (error) {
            warn(`plugin_organizer 工具注册失败：${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        if (typeof toolCtx.effect === 'function') {
            toolCtx.effect(() => () => {
                if (typeof dispose === 'function') dispose();
            }, 'plugin-organizer: agent tool');
        }
        })();
    });

    warn(`已就绪：API ${API}，数据目录 ${path.join(dshHome(), DATA_DIR_NAME)}`);
}
