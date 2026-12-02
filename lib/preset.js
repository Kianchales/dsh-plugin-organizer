/**
 * 预设快照：把「现在这套配置」整份存下来，需要时一键恢复。
 *
 * 存什么：每个插件的**启停状态**、标签、备注、显示元数据（中文名/别名/作者）。
 * 不存什么：标签注册表本身（改注册表会牵动所有快照，快照只记「哪个插件挂了哪些标签 id」；
 * 恢复时缺失的标签会被跳过并在结果里报出来 —— 宁可少打一个标签，也不悄悄改用户的标签表）。
 *
 * 为什么不做「整份替换」而是「按差异执行」：
 *   恢复时只对**真的有差别**的插件动手。这样一次恢复通常只改几个插件，
 *   补丁文件只被写一遍，用户也能在界面上先看清「会改哪几个」再确认。
 */

import { randomBytes } from 'node:crypto';

const MAX_PRESET_NAME = 40;
const MAX_PRESETS = 30;

/** 预设名：去掉控制字符、压掉多余空白，长度封顶。 */
export function normalizePresetName(value) {
    if (typeof value !== 'string') return '';
    return value
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_PRESET_NAME);
}

/** 快照 id：短、可读、不猜（`p-` + 6 字节 hex）。 */
export function newPresetId() {
    return `p-${randomBytes(6).toString('hex')}`;
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * 从当前状态造一份快照。
 * `plugins` 是清单（含 enabled），`state` 是 store 里的标签/备注/元数据。
 */
export function buildPresetSnapshot({ name, plugins, state, now = new Date() }) {
    const cleanName = normalizePresetName(name);
    const enabled = {};
    const tags = {};
    for (const plugin of plugins) {
        enabled[plugin.name] = plugin.enabled === true;
        // 只存**手工**标签：自动标签是算出来的，存下来会让快照在规则变化后变味。
        if (plugin.tagSource === 'manual' || plugin.tagSource === 'manual-empty') {
            tags[plugin.name] = [...plugin.tags];
        }
    }
    const notes = {};
    for (const [packageName, note] of Object.entries(state.notes ?? {})) {
        if (typeof note === 'string' && note !== '') notes[packageName] = note;
    }
    const meta = {};
    for (const [packageName, patch] of Object.entries(state.meta ?? {})) {
        if (isPlainObject(patch) && Object.keys(patch).length > 0) meta[packageName] = { ...patch };
    }
    return {
        id: newPresetId(),
        name: cleanName === '' ? '未命名快照' : cleanName,
        createdAt: now.toISOString(),
        pluginCount: plugins.length,
        data: { enabled, tags, notes, meta },
    };
}

/** 磁盘上读回来的预设：形状不对就丢，宁可少一个预设也不要坏数据进界面。 */
export function normalizePreset(raw) {
    if (!isPlainObject(raw)) return undefined;
    const id = typeof raw.id === 'string' && /^[a-z0-9-]{3,40}$/.test(raw.id) ? raw.id : newPresetId();
    const name = normalizePresetName(raw.name);
    const data = isPlainObject(raw.data) ? raw.data : {};
    const enabled = {};
    if (isPlainObject(data.enabled)) {
        for (const [packageName, value] of Object.entries(data.enabled)) {
            if (typeof value === 'boolean') enabled[packageName] = value;
        }
    }
    const tags = {};
    if (isPlainObject(data.tags)) {
        for (const [packageName, list] of Object.entries(data.tags)) {
            if (Array.isArray(list)) tags[packageName] = list.filter((id) => typeof id === 'string');
        }
    }
    const notes = {};
    if (isPlainObject(data.notes)) {
        for (const [packageName, note] of Object.entries(data.notes)) {
            if (typeof note === 'string' && note !== '') notes[packageName] = note.slice(0, 500);
        }
    }
    const meta = {};
    if (isPlainObject(data.meta)) {
        for (const [packageName, patch] of Object.entries(data.meta)) {
            if (isPlainObject(patch)) meta[packageName] = { ...patch };
        }
    }
    return {
        id,
        name: name === '' ? '未命名快照' : name,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
        pluginCount: Number.isFinite(raw.pluginCount) ? raw.pluginCount : null,
        data: { enabled, tags, notes, meta },
    };
}

/** 预设列表：越新的越靠前，最多留 MAX_PRESETS 份。 */
export function normalizePresets(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of value) {
        const preset = normalizePreset(raw);
        if (preset === undefined || seen.has(preset.id)) continue;
        seen.add(preset.id);
        out.push(preset);
    }
    out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return out.slice(0, MAX_PRESETS);
}

const sameList = (a, b) => {
    const left = Array.isArray(a) ? [...a].sort() : [];
    const right = Array.isArray(b) ? [...b].sort() : [];
    return left.length === right.length && left.every((value, index) => value === right[index]);
};

/**
 * 算出「从当前的自己，恢复到这份快照」需要做什么。
 *
 * 返回的每一项都带够界面显示的信息：插件现在的状态、快照里的状态、以及为什么会被跳过。
 * `missing` 单独列出来 —— 快照里记着、本机已经卸掉的插件不该让恢复整体失败。
 */
export function diffPreset({ preset, plugins, state }) {
    const toEnable = [];
    const toDisable = [];
    const tagChanges = [];
    const noteChanges = [];
    const metaChanges = [];
    const missing = [];
    const knownTags = new Set((state.tags ?? []).map((tag) => tag.id));
    const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]));

    for (const [packageName, wantEnabled] of Object.entries(preset.data.enabled ?? {})) {
        const plugin = byName.get(packageName);
        if (plugin === undefined) {
            missing.push(packageName);
            continue;
        }
        const now = plugin.enabled === true;
        if (wantEnabled === true && now !== true) toEnable.push(packageName);
        else if (wantEnabled === false && now !== false) toDisable.push(packageName);
    }

    for (const [packageName, wanted] of Object.entries(preset.data.tags ?? {})) {
        const plugin = byName.get(packageName);
        if (plugin === undefined) continue;
        const current = plugin.tagSource === 'manual' || plugin.tagSource === 'manual-empty'
            ? [...plugin.tags]
            : [];
        if (sameList(current, wanted)) continue;
        const usable = wanted.filter((id) => knownTags.has(id));
        tagChanges.push({
            plugin: packageName,
            from: current,
            to: usable,
            dropped: wanted.filter((id) => !knownTags.has(id)),
        });
    }

    for (const [packageName, wanted] of Object.entries(preset.data.notes ?? {})) {
        const plugin = byName.get(packageName);
        if (plugin === undefined) continue;
        const current = state.notes?.[packageName] ?? '';
        if (current !== wanted) noteChanges.push({ plugin: packageName, from: current, to: wanted });
    }

    for (const [packageName, wanted] of Object.entries(preset.data.meta ?? {})) {
        const plugin = byName.get(packageName);
        if (plugin === undefined) continue;
        const current = state.meta?.[packageName] ?? {};
        const keys = new Set([...Object.keys(current), ...Object.keys(wanted)]);
        let changed = false;
        for (const key of keys) {
            if ((current[key] ?? '') !== (wanted[key] ?? '')) {
                changed = true;
                break;
            }
        }
        if (changed) metaChanges.push({ plugin: packageName, from: current, to: wanted });
    }

    return {
        toEnable,
        toDisable,
        tagChanges,
        noteChanges,
        metaChanges,
        missing,
        total: toEnable.length + toDisable.length + tagChanges.length + noteChanges.length + metaChanges.length,
    };
}
