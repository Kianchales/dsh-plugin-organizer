/**
 * 标签（＝类别）与显示元数据（中文名 / 别名 / 作者）的持久化。
 *
 * 设计取舍：**只保留一套分类维度**。早期版本把「分组（单选）」和「标签（多选）」并存，
 * 界面上两套东西语义重叠、用户要记两次 —— 现在合并成「标签」：一个插件可挂多个标签，
 * 标签既是筛选维度也是分组列示维度。存储里不再有 groups / assign。
 *
 * 为什么不用宿主的 settings 或 storage 服务：这两个都是**可选**服务，声明进 inject 会把
 * 它们变成硬依赖（缺一个插件就起不来），而本插件的数据完全属于自己。因此只用一个本机
 * JSON 文件，写在 DSH_HOME 下的独立目录里，读写都是「整份替换 + 原子 rename」。
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 默认标签（＝默认类别）。
 *
 * `rule` 只用于**首次自动归类**：插件没有手工标签时，按顺序取第一条命中的规则作为起点，
 * 免得第一次打开是一片空白。规则本身不落盘（正则序列化回来会变味），只活在代码里；
 * 用户手工改过标签后，规则对该插件不再生效。
 */
export const DEFAULT_TAGS = [
    { id: 'mcp', name: 'MCP', color: '#3a6ea5', order: 10, rule: /(mcp|windows-mcp)/ },
    { id: 'market', name: '市场', color: '#b4483f', order: 20, rule: /(market|store)/ },
    { id: 'ui', name: '界面', color: '#7c5cff', order: 30, rule: /(sidebar|layout|theme|icon|panel|workspace|mobile|ui)/ },
    { id: 'session', name: '会话', color: '#2f9e9e', order: 40, rule: /(session|context|chat|conversation|history|memory)/ },
    { id: 'ops', name: '运维', color: '#4a8f3c', order: 50, rule: /(config|manager|organizer|safety|backup|sync|cost)/ },
    { id: 'tool', name: '工具', color: '#c9821f', order: 60, rule: /(tool|search|skill|connect|integration)/ },
];

/** v2（分组+标签并存）→ v3（只有标签）。 */
const STATE_VERSION = 3;

/** 规则不能进文件：只保留可序列化字段。 */
function serializableTags(tags) {
    return tags.map((tag, index) => ({
        id: tag.id,
        name: tag.name,
        color: tag.color,
        order: Number.isFinite(tag.order) ? tag.order : (index + 1) * 10,
    }));
}

/**
 * 把早期版本的「分组」并进「标签」：旧 groups 里的自定义分组变成标签，
 * 旧 assign 里的指派变成该插件的唯一标签。'other'（未分类）是兜底组，直接丢掉。
 */
function migrateFromV2(parsed) {
    const defaultIds = new Set(DEFAULT_TAGS.map((tag) => tag.id));
    const oldGroups = Array.isArray(parsed.groups) ? parsed.groups : [];
    const oldAssign = parsed.assign !== null && typeof parsed.assign === 'object' ? parsed.assign : {};
    const rename = { tools: 'tool', other: '' };

    const tags = serializableTags(DEFAULT_TAGS);
    for (const group of oldGroups) {
        const id = normalizeTagId(rename[group?.id] ?? group?.id);
        if (id === undefined || id === '' || defaultIds.has(id)) continue;
        if (tags.some((tag) => tag.id === id)) continue;
        const name = typeof group?.name === 'string' ? group.name.trim().slice(0, 20) : '';
        if (name === '') continue;
        tags.push({
            id,
            name,
            color: typeof group?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(group.color) ? group.color : '#8a8a8a',
            order: Number.isFinite(group?.order) ? group.order : (tags.length + 1) * 10,
        });
    }

    const pluginTags = {};
    for (const [plugin, groupId] of Object.entries(oldAssign)) {
        const id = normalizeTagId(rename[groupId] ?? groupId);
        if (id === undefined || id === '' || !tags.some((tag) => tag.id === id)) continue;
        pluginTags[plugin] = [id];
    }
    return { tags, pluginTags };
}

export class OrganizerStore {
    /** @param {string} dir 数据目录（DSH_HOME/plugin-organizer） */
    constructor(dir) {
        this.dir = dir;
        this.file = path.join(dir, 'state.json');
        this.state = null;
        this.pending = Promise.resolve();
    }

    async load() {
        if (this.state !== null) return this.state;
        let raw = null;
        try {
            raw = await fs.readFile(this.file, 'utf8');
        } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
        }
        const defaults = {
            version: STATE_VERSION,
            tags: serializableTags(DEFAULT_TAGS),
            notes: {},
            pluginTags: {},
            meta: {},
            updatedAt: null,
        };
        if (raw === null) {
            this.state = defaults;
            return this.state;
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch {
            // 坏文件不静默丢：改名留证，然后回到默认值（用户还能手工救回来）。
            await fs.rename(this.file, `${this.file}.broken-${Date.now()}`).catch(() => {});
            this.state = defaults;
            return this.state;
        }
        const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

        // 旧结构（有 groups / assign）先迁移，再按新结构读。
        const migrated = parsed.version !== STATE_VERSION || isObject(parsed.assign) ? migrateFromV2(parsed) : null;

        this.state = {
            version: STATE_VERSION,
            tags: migrated !== null
                ? migrated.tags
                : Array.isArray(parsed.tags) && parsed.tags.length > 0
                    ? parsed.tags.map(normalizeTagEntry).filter((tag) => tag !== undefined)
                    : defaults.tags,
            notes: isObject(parsed.notes) ? parsed.notes : {},
            pluginTags: migrated !== null
                ? { ...migrated.pluginTags, ...(isObject(parsed.pluginTags) ? parsed.pluginTags : {}) }
                : isObject(parsed.pluginTags) ? parsed.pluginTags : {},
            meta: isObject(parsed.meta) ? parsed.meta : {},
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
        };
        return this.state;
    }

    /** 串行化写入：并发的两个写操作不会互相截断（先排队，再读最新状态落盘）。 */
    async update(mutator) {
        const run = async () => {
            const state = await this.load();
            const next = await mutator(structuredClone(state));
            if (next === undefined) return state;
            next.version = STATE_VERSION;
            next.updatedAt = new Date().toISOString();
            await fs.mkdir(this.dir, { recursive: true });
            const tmp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`;
            await fs.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
            await fs.rename(tmp, this.file);
            this.state = next;
            return next;
        };
        const chained = this.pending.then(run, run);
        // 失败也要让队列继续走：把 rejection 吞掉交给调用方，队列本身保持 resolved。
        this.pending = chained.then(() => undefined, () => undefined);
        return chained;
    }
}

/** 标签 id 白名单化：只允许小写字母数字与短横线，避免成为路径/选择器注入面。 */
export function normalizeTagId(value) {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(trimmed)) return undefined;
    return trimmed;
}

/** 备注：纯文本，压掉控制字符，长度设上限（前端 textarea 与工具共用）。 */
export function normalizeNote(value) {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'string') return '';
    const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
    return cleaned.slice(0, 500);
}

/** 多标签：数组去重 + id 白名单，上限 30 个，防滥用。 */
export function normalizeTags(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
        const id = normalizeTagId(item);
        if (id !== undefined && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    }
    return out.slice(0, 30);
}

/** 单个标签条目（注册表）：id/name 必填，color 合法才收，否则给灰。 */
function normalizeTagEntry(value) {
    if (value === null || typeof value !== 'object') return undefined;
    const id = normalizeTagId(value.id);
    if (id === undefined) return undefined;
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, 20) : '';
    if (name === '') return undefined;
    return {
        id,
        name,
        color: typeof value.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.color) ? value.color : '#8a8a8a',
        order: Number.isFinite(value.order) ? value.order : 99,
    };
}

/** 可显示元数据：中文名 / 别名 / 作者，全是可选纯文本。 */
export function normalizeMeta(value) {
    if (value === null || typeof value !== 'object') return {};
    const out = {};
    const limits = { displayName: 60, alias: 60, author: 120 };
    for (const key of Object.keys(limits)) {
        const raw = value[key];
        if (typeof raw === 'string') {
            out[key] = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, limits[key]);
        }
    }
    return out;
}

/** 自动归类：插件没有手工标签时，按 DEFAULT_TAGS 的规则顺序取第一条命中，作为初始标签。 */
export function autoTagsFor(plugin) {
    const haystack = `${plugin?.name ?? ''} ${plugin?.displayName ?? ''} ${plugin?.description ?? ''}`.toLowerCase();
    for (const tag of DEFAULT_TAGS) {
        if (tag.rule instanceof RegExp && tag.rule.test(haystack)) return tag.id;
    }
    return '';
}
