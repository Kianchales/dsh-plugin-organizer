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

import { normalizeCatalogSource } from './catalog.js';
import { normalizePresets } from './preset.js';

/**
 * 跨进程写互斥。
 *
 * 同一个 DSH_HOME 可能被两个宿主进程同时用（桌面版 + 另一个 profile 窗口），
 * 只靠进程内的 `pending` 队列挡不住「A 读 → B 读 → A 写 → B 写」这种互相覆盖。
 * 用 `state.json.lock` 的 O_EXCL 创建做文件锁：拿到锁才允许「读 → 改 → 写」。
 * 持有者崩溃留下的死锁按 mtime 超过 10 秒视为陈旧，自动清掉。
 */
const LOCK_TIMEOUT_MS = 4000;
const LOCK_STALE_MS = 10_000;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function acquireLock(lockFile) {
    const started = Date.now();
    for (;;) {
        try {
            const handle = await fs.open(lockFile, 'wx');
            await handle.writeFile(`${process.pid}\n`, 'utf8');
            await handle.close();
            return;
        } catch (error) {
            if (error?.code !== 'EEXIST') throw error;
            try {
                const stat = await fs.stat(lockFile);
                if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
                    await fs.unlink(lockFile).catch(() => {});
                    continue;
                }
            } catch {
                // 锁刚好在上一次 stat 前被释放，直接重试。
            }
            if (Date.now() - started > LOCK_TIMEOUT_MS) {
                throw new Error('插件数据正被另一个进程写入（state.json.lock），请稍后重试');
            }
            await sleep(25);
        }
    }
}

async function releaseLock(lockFile) {
    await fs.unlink(lockFile).catch(() => {});
}

/**
 * 默认标签（＝默认类别）。
 *
 * `keywords` 只用于**首次自动归类**：插件没有手工标签时按打分给初始标签，
 * 免得第一次打开是一片空白。关键词不落盘（只活在代码里）；用户手工改过标签后，
 * 自动规则对该插件不再生效。
 *
 * 为什么从「正则 + 首条命中」改成「关键词 + 打分」（0.2.0）：
 *   旧规则取第一条命中的标签且只出一个，`mcp` 又排在最前，于是描述里只要出现
 *   「MCP」二字，`dsh-config-manager`、`dsh-market-pro` 就被强行归进 MCP 组。
 *   打分制把「名字命中」与「描述命中」区分开，并允许一个插件同时落多个标签。
 */
/**
 * 初始标签注册表。
 *
 * `color` 必须取自 `TAG_COLORS` 白名单，否则 `normalizeTagEntry` 从磁盘读回时会把它
 * 降级成默认灰 —— 即「首次运行有颜色、重启后全变灰」。`test/tag-color.test.js` 锁着这条不变量。
 */
export const DEFAULT_TAGS = [
    { id: 'mcp', name: 'MCP', color: '#4c8dff', order: 10, keywords: ['mcp'] },
    { id: 'market', name: '市场', color: '#e5484d', order: 20, keywords: ['market', 'plugin store', '插件市场', '市场'] },
    { id: 'ui', name: '界面', color: '#7c5cff', order: 30, keywords: ['sidebar', 'layout', 'theme', 'icon', 'panel', 'workspace', 'mobile', 'desktop', 'frontend', '界面', '侧边栏', '主题'] },
    { id: 'session', name: '会话', color: '#2f9e9e', order: 40, keywords: ['session', 'context', 'chat', 'conversation', 'history', 'memory', 'transcript', '会话', '上下文', '记忆'] },
    { id: 'ops', name: '运维', color: '#4caf7d', order: 50, keywords: ['config', 'manager', 'organizer', 'safety', 'backup', 'sync', 'cost', 'meter', 'monitor', 'diagnos', '运维', '配置', '管理'] },
    { id: 'tool', name: '工具', color: '#c9821f', order: 60, keywords: ['tool', 'search', 'skill', 'connect', 'integration', 'bridge', 'agent', '工具', '搜索', '技能'] },
];

/** 打分权重：名字/显示名里命中一次当 3 分，描述里命中一次当 1 分。 */
/**
 * 标签调色板：颜色只是显示层，所以固定成一份白名单，而不是让用户随便填 hex。
 * 取自 WH3-Mod-Manager 的 categoryColors（14 色），并按深/浅主题各给一档饱和度 ——
 * 浅主题下用 600 档，深主题下用 300 档，纯用 CSS 变量做不到，就各存一份。
 */
export const TAG_COLORS = [
    { id: 'slate', hex: '#8a8a8a' },
    { id: 'blue', hex: '#4c8dff' },
    { id: 'sky', hex: '#38bdf8' },
    { id: 'teal', hex: '#2f9e9e' },
    { id: 'emerald', hex: '#4caf7d' },
    { id: 'lime', hex: '#84cc16' },
    { id: 'amber', hex: '#c9821f' },
    { id: 'orange', hex: '#f97316' },
    { id: 'red', hex: '#e5484d' },
    { id: 'rose', hex: '#f43f5e' },
    { id: 'fuchsia', hex: '#d946ef' },
    { id: 'purple', hex: '#7c5cff' },
];

const NAMED_COLORS = new Set(TAG_COLORS.map((color) => color.id));
const HEX_COLORS = new Set(TAG_COLORS.map((color) => color.hex.toLowerCase()));

/**
 * 0.2.0 及更早版本的 `DEFAULT_TAGS` 用过几个不在调色板里的自定义色。
 * 这些颜色可能已经写进用户的 state.json，白名单校验会把它们判成非法而刷成灰，
 * 表现为「升级后标签颜色全丢了」。所以任何合法的 #rrggbb 都先映射到调色板里
 * 最接近的颜色，再走白名单 —— 既不会静默变灰，也不会把任意 hex 写进 state.json。
 */
const LEGACY_COLORS = new Map([
    ['#3a6ea5', '#4c8dff'], // 旧 mcp 蓝 → blue
    ['#b4483f', '#e5484d'], // 旧 market 砖红 → red
    ['#4a8f3c', '#4caf7d'], // 旧 ops 绿 → emerald
]);

/** 把 #rgb / #rrggbb 规整成小写 #rrggbb；不是合法 hex 返回空串。 */
function normalizedHex(value) {
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
    if (match === null) return '';
    const digits = match[1];
    if (digits.length === 6) return `#${digits}`;
    return `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`;
}

const rgbOf = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/**
 * 调色板里离给定 hex 最近的颜色。
 *
 * 用加权欧氏距离（人眼对绿最敏感、蓝最钝）而不是逐通道取整：用户填的
 * `#4a8f3c` 与 emerald 差得不多，逐通道比会被 lime 抢走。
 */
function nearestPaletteColor(hex) {
    const [red, green, blue] = rgbOf(hex);
    let best = TAG_COLORS[0].hex;
    let bestScore = Infinity;
    for (const color of TAG_COLORS) {
        const [cr, cg, cb] = rgbOf(color.hex);
        const dr = red - cr;
        const dg = green - cg;
        const db = blue - cb;
        const score = 2 * dr * dr + 4 * dg * dg + db * db;
        if (score < bestScore) {
            bestScore = score;
            best = color.hex;
        }
    }
    return best;
}

/** 调色板 id 名、调色板内 hex、任意合法 #rrggbb（映射到最近色）都收；其余落回灰。 */
export function normalizeTagColor(value) {
    if (typeof value !== 'string') return '#8a8a8a';
    const lowered = value.trim().toLowerCase();
    if (NAMED_COLORS.has(lowered)) return TAG_COLORS.find((color) => color.id === lowered).hex;
    const hex = normalizedHex(lowered);
    if (hex === '') return '#8a8a8a';
    if (HEX_COLORS.has(hex)) return hex;
    // 旧版本的默认色：按历史映射落到确切调色板色，其余自定义色落到最近色。
    if (LEGACY_COLORS.has(hex)) return LEGACY_COLORS.get(hex);
    return nearestPaletteColor(hex);
}

const NAME_WEIGHT = 3;
const DESC_WEIGHT = 1;
/** 低于该分不给标签：只在描述里提一句的不算归类，避免又把整张表刷满。 */
const AUTO_TAG_MIN_SCORE = 3;
/** 一个插件最多自动给 2 个标签：再多就等于没分类。 */
const AUTO_TAG_LIMIT = 2;

/**
 * 关键词匹配：短词（≤3 字符，如 mcp / ui）要求落在词边界上，
 * 否则 `build`、`quick` 这类词里的 `ui` 会造成大面积误判；
 * 长词允许子串命中，这样 `modsearch` 也能被 `search` 认出来。
 */
function keywordHits(text, keyword) {
    if (keyword.length <= 3) {
        const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text);
    }
    return text.includes(keyword);
}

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
            color: normalizeTagColor(group?.color),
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
            presets: [],
            catalogSources: [],
            pluginOrder: [],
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

        // 迁移只认 v1 / v2，且必须有旧结构（groups / assign）作证据。
        //
        // 旧逻辑是「version !== 3 就迁移」，这会把「未来的 v4」当成 v2 重写一遍 ——
        // 而 migrateFromV2 只认 groupings/assign，会把自定义标签注册表整个换成默认值。
        // 现在：版本号能解析成 1/2 → 迁移；解析不出且确实有旧结构 → 迁移；其余一律按
        // 新结构逐字段读（未知的更高版本也照读，字段缺失才补默认）。
        const parsedVersion = Number(parsed.version);
        const legacyShape = isObject(parsed.assign) || Array.isArray(parsed.groups);
        const needsMigration = parsedVersion === 1 || parsedVersion === 2
            || (!Number.isFinite(parsedVersion) && legacyShape);
        const migrated = needsMigration ? migrateFromV2(parsed) : null;

        this.state = {
            version: STATE_VERSION,
            tags: migrated !== null
                ? migrated.tags
                : Array.isArray(parsed.tags)
                    // 空数组是「用户把标签删光了」的显式状态，不能回落到默认标签集合，
                    // 否则重启一次默认标签就复活。
                    ? parsed.tags.map(normalizeTagEntry).filter((tag) => tag !== undefined)
                    : defaults.tags,
            notes: isObject(parsed.notes) ? parsed.notes : {},
            pluginTags: migrated !== null
                ? { ...migrated.pluginTags, ...(isObject(parsed.pluginTags) ? parsed.pluginTags : {}) }
                : isObject(parsed.pluginTags) ? parsed.pluginTags : {},
            meta: isObject(parsed.meta) ? parsed.meta : {},
            // 预设快照 / 社区目录源 / 插件自定义顺序：都是 0.10.0 新增的，
            // 旧文件里没有就取空数组（不迁移、不猜测，见到什么读什么）。
            presets: normalizePresets(parsed.presets),
            catalogSources: Array.isArray(parsed.catalogSources)
                ? parsed.catalogSources.map(normalizeCatalogSource).filter((source) => source !== undefined)
                : [],
            pluginOrder: Array.isArray(parsed.pluginOrder)
                ? parsed.pluginOrder.filter((name) => typeof name === 'string')
                : [],
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
        };
        return this.state;
    }

    /** 串行化写入：并发的两个写操作不会互相截断（先排队，再读最新状态落盘）。 */
    async update(mutator) {
        const run = async () => {
            await fs.mkdir(this.dir, { recursive: true });
            const lockFile = `${this.file}.lock`;
            await acquireLock(lockFile);
            try {
                // 拿到跨进程锁之后重新读盘：另一个进程可能刚写过，
                // 直接拿内存里的旧状态做基底会把它刚写的东西整份覆盖掉。
                this.state = null;
                const state = await this.load();
                const next = await mutator(structuredClone(state));
                if (next === undefined) return state;
                next.version = STATE_VERSION;
                next.updatedAt = new Date().toISOString();
                const tmp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`;
                await fs.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
                await fs.rename(tmp, this.file);
                this.state = next;
                return next;
            } finally {
                await releaseLock(lockFile);
            }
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

/**
 * 由显示名派生一个合法 id。
 *
 * 右键菜单里只让用户输入**名字**（「输入一个新标签，回车即建并打上」），id 得自己造：
 * 先把名字里的非字母数字压成短横线，压不出东西来（纯中文 / 全符号）就用 `tag` 兜底，
 * 撞了就依次试 `-2`、`-3`…… 这样用户永远不用关心 id 是什么。
 *
 * `taken` 是已占用的 id 集合；建不出可用 id 时返回 undefined（调用方给 400），
 * 而不是硬塞一个非法值进注册表 —— 注册表里的 id 会被界面拿去当 React key。
 */
export function slugifyTagId(name, taken = new Set()) {
    const base = String(name ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 31)
        .replace(/-+$/g, '');
    const seed = base === '' ? 'tag' : base;
    if (normalizeTagId(seed) !== undefined && !taken.has(seed)) return seed;
    for (let n = 2; n < 1000; n += 1) {
        const suffix = `-${n}`;
        const head = seed.slice(0, 31 - suffix.length).replace(/-+$/g, '');
        const candidate = `${head}${suffix}`;
        if (normalizeTagId(candidate) !== undefined && !taken.has(candidate)) return candidate;
    }
    return undefined;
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
export function normalizeTagEntry(value) {
    if (value === null || typeof value !== 'object') return undefined;
    const id = normalizeTagId(value.id);
    if (id === undefined) return undefined;
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, 20) : '';
    if (name === '') return undefined;
    return {
        id,
        name,
        color: normalizeTagColor(value.color),
        order: Number.isFinite(value.order) ? value.order : 99,
    };
}

/**
 * 按给定的有序 id 列表重排标签注册表（`POST /tag` 的 `reorder` 用它）。
 *
 * 语义刻意写成「宽松」而不是「严格」：
 * - `ids` 里非法或没注册的 id 直接忽略（界面可能拿到过期快照）；
 * - 没出现在 `ids` 里的标签按原相对顺序补在末尾，**绝不丢标签**。
 * 重排后 order 重算成 10/20/30…，留出插空余量。返回新数组，不改入参。
 */
export function reorderTags(tags, ids) {
    const list = Array.isArray(tags) ? tags : [];
    const wanted = Array.isArray(ids) ? ids.map(normalizeTagId).filter((id) => id !== undefined) : [];
    const known = new Map(list.map((tag) => [tag.id, tag]));
    const ordered = [];
    for (const id of wanted) {
        const tag = known.get(id);
        if (tag !== undefined && !ordered.includes(tag)) ordered.push(tag);
    }
    for (const tag of list) if (!ordered.includes(tag)) ordered.push(tag);
    return ordered.map((tag, index) => ({ ...tag, order: (index + 1) * 10 }));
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

/**
 * 自动归类（0.2.0）：按关键词打分，返回**标签数组**（可能为空，可能是多个）。
 *
 * - 名字 / 显示名命中权重 3，描述命中权重 1；
 * - 总分低于 AUTO_TAG_MIN_SCORE 不给标签 —— 宁可不分类，也不硬塞；
 * - 最多返回 AUTO_TAG_LIMIT 个，按分数降序、同分按注册顺序稳定排序。
 *
 * 返回空数组是合法结果：界面会把它显示成「未分类」，用户可以手工标。
 */
export function autoTagsFor(plugin) {
    const nameText = `${plugin?.name ?? ''} ${plugin?.displayName ?? ''} ${plugin?.nameAlias ?? ''}`.toLowerCase();
    const descText = `${plugin?.description ?? ''}`.toLowerCase();
    if (nameText.trim() === '' && descText.trim() === '') return [];

    const scored = [];
    for (let index = 0; index < DEFAULT_TAGS.length; index += 1) {
        const tag = DEFAULT_TAGS[index];
        let score = 0;
        for (const keyword of tag.keywords) {
            const needle = keyword.toLowerCase();
            if (keywordHits(nameText, needle)) score += NAME_WEIGHT;
            if (keywordHits(descText, needle)) score += DESC_WEIGHT;
        }
        if (score >= AUTO_TAG_MIN_SCORE) scored.push({ id: tag.id, score, index });
    }
    scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
    return scored.slice(0, AUTO_TAG_LIMIT).map((entry) => entry.id);
}
