/**
 * 双语目录（中文名 / 英文名 + 一句话说明）与**社区目录源**。
 *
 * 为什么要有这一层：本机 22 个插件里只有 11 个自带 `locale/zh.json`，`@deepseek-ai/*`
 * 的 locale 打在 asar 里读不到，还有几个第三方插件干脆没有 locale 目录 —— 于是界面上
 * 一半是中文名、一半是 `dsh-sessions-manager` 这种包名。目录文件把「这个插件叫什么、
 * 干什么用的」补全，并且**两种语言都有**，切语言时跟着变。
 *
 * 分层优先级（后面的覆盖前面的）：
 *   内置目录（仓库自带 locale/catalog.json） < 社区源（按用户配置的顺序） < 用户手改(state.meta)
 * 用户手改不进这里，由 buildState 最后覆盖 —— 目录只是「默认值」。
 *
 * 目录文档格式（宽松接受）：
 *   { "generatedAt": "...", "plugins": { "<包名>": { "zh": {name, description}, "en": {...} } } }
 * 老式写法（直接给包名到双语文本的 map）也认。
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 社区源最多拉多大：再大就不是目录了，是有人在拿它当文件服务器。 */
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
/** 拉一次目录给的耐心：8 秒。超时就当这个源失效，不影响其它源。 */
const FETCH_TIMEOUT_MS = 8000;
/** 名字/描述的长度上限：目录是给一行文字用的，不是给文章用的。 */
const MAX_NAME = 60;
const MAX_DESCRIPTION = 400;

/** 内置目录：跟着插件一起发布，永远可用，离线也能显示中文名。 */
export const BUILTIN_SOURCE_ID = 'builtin';

const CATALOG_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'locale', 'catalog.json');

/**
 * 目录源能读的本机根目录：DSH_HOME。
 *
 * 为什么收窄：这是唯一「读用户给的文件」的入口，不设边界就等于给了个任意读。
 * 限定在 DSH_HOME 下（用户自己的目录源放这里也顺手），UNC 与设备路径直接拒绝。
 */
function allowedFileRoot() {
    const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME.trim() : path.join(os.homedir(), '.dsh');
    return path.resolve(home);
}

/** 本机 × 私网 × 环回 × 链路本地 —— 这些地址的目录源一律拒绝（SSRF 防护）。 */
function isPrivateHost(hostname) {
    const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '');
    if (host === '' || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
    if (host.includes(':')) {
        // IPv6：环回、ULA(fc00::/7)、链路本地(fe80::/10)、映射 IPv4。
        return host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host) || host.startsWith('::ffff:');
    }
    const parts = host.split('.').map((part) => Number.parseInt(part, 10));
    if (parts.length !== 4 || parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) return false;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
}

/**
 * 目录源白名单化。现在只支持两种：
 *   file —— 本机绝对路径（给「自己维护一份目录」的人用）
 *   http —— http(s) 地址（社区共享目录）
 * 不允许其它协议：这是唯一会从网络取数据进来的地方，只放行最普通的那种。
 */
export function normalizeCatalogSource(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(id) || id === BUILTIN_SOURCE_ID) return undefined;
    const kind = typeof raw.kind === 'string' ? raw.kind.trim().toLowerCase() : '';
    const target = typeof raw.target === 'string' ? raw.target.trim() : '';
    if (target === '') return undefined;
    if (kind === 'http') {
        let parsed;
        try {
            parsed = new URL(target);
        } catch {
            return undefined;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
        // 私网 / 环回地址不收：目录源是「从社区拉一份数据」，不是「让本机去敲内网服务」。
        if (isPrivateHost(parsed.hostname)) return undefined;
    } else if (kind !== 'file') {
        return undefined;
    }
    return {
        id,
        kind,
        label: typeof raw.label === 'string' ? raw.label.trim().slice(0, MAX_NAME) : id,
        target,
        enabled: raw.enabled !== false,
    };
}

/** 一条目录项：两种语言各自可缺，但至少要有一个语言的名字，否则这条没意义。 */
export function normalizeCatalogEntry(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const pick = (value) => {
        if (value === null) return undefined;
        if (typeof value === 'string') {
            const text = value.trim();
            return text === '' ? undefined : { name: '', description: text.slice(0, MAX_DESCRIPTION) };
        }
        if (typeof value !== 'object' || Array.isArray(value)) return undefined;
        const name = typeof value.name === 'string' ? value.name.trim().slice(0, MAX_NAME) : '';
        const description = typeof value.description === 'string'
            ? value.description.trim().slice(0, MAX_DESCRIPTION)
            : '';
        if (name === '' && description === '') return undefined;
        return { name, description };
    };
    const zh = pick(raw.zh ?? raw['zh-CN'] ?? raw['zh_cn']);
    const en = pick(raw.en);
    if (zh === undefined && en === undefined) return undefined;
    return { zh, en };
}

/** 目录文档 → `{ [包名]: entry }`。宽松：`{plugins:{...}}` 与裸 map 都收。 */
export function normalizeCatalogDoc(doc) {
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return {};
    const table = doc.plugins !== null && typeof doc.plugins === 'object' && !Array.isArray(doc.plugins)
        ? doc.plugins
        : doc;
    const out = {};
    for (const [name, raw] of Object.entries(table)) {
        if (name === 'generatedAt' || name === 'version' || name === 'meta') continue;
        const entry = normalizeCatalogEntry(raw);
        if (entry !== undefined) out[name] = entry;
    }
    return out;
}

/**
 * 按顺序合并多层目录：后面的层只覆盖**它自己写了的**语言分支。
 * 这样社区源只补英文、不写中文时，内置目录的中文名还在。
 */
export function mergeCatalogLayers(layers) {
    const out = {};
    for (const layer of layers) {
        if (layer === null || typeof layer !== 'object') continue;
        for (const [name, entry] of Object.entries(layer)) {
            const merged = out[name] ?? {};
            if (entry.zh !== undefined) merged.zh = entry.zh;
            if (entry.en !== undefined) merged.en = entry.en;
            out[name] = merged;
        }
    }
    return out;
}

/** 按语言取一条目录项；该语言缺名字时退到另一种语言，总比只显示包名好。 */
export function pickLocalized(entry, lang) {
    if (entry === null || typeof entry !== 'object') return undefined;
    const wantZh = typeof lang === 'string' && lang.toLowerCase().startsWith('zh');
    const order = wantZh ? [entry.zh, entry.en] : [entry.en, entry.zh];
    for (const candidate of order) {
        if (candidate !== undefined && (candidate.name !== '' || candidate.description !== '')) return candidate;
    }
    return undefined;
}

let builtinCache = null;

/** 读仓库自带的目录文件；读不到就是空目录（首次运行 / 打包丢了文件都不该让界面崩）。 */
export async function readBuiltinCatalog() {
    if (builtinCache !== null) return builtinCache;
    try {
        const text = await fs.readFile(CATALOG_FILE, 'utf8');
        builtinCache = normalizeCatalogDoc(JSON.parse(text));
    } catch {
        builtinCache = {};
    }
    return builtinCache;
}

/** 测试用：忘掉缓存（改了目录文件之后要重读）。 */
export function resetBuiltinCatalogCache() {
    builtinCache = null;
}

async function loadFileSource(source) {
    const target = path.resolve(source.target);
    const root = allowedFileRoot();
    if (!target.startsWith(`${root}${path.sep}`)) throw new Error(`目录文件必须放在 ${root} 下`);
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw new Error('目录文件不是普通文件');
    if (stat.size > MAX_SOURCE_BYTES) throw new Error('目录文件超过 2 MB');
    const text = await fs.readFile(target, 'utf8');
    return normalizeCatalogDoc(JSON.parse(text));
}

async function loadHttpSource(source) {
    // 重定向不让 fetch 自动跟：网关/短链可能把公网地址转到内网，跟过去等于绕开黑名单。
    const response = await fetch(source.target, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: 'application/json' },
        redirect: 'manual',
    });
    if (response.status >= 300 && response.status < 400) throw new Error(`目录源发生了重定向（${response.status}），请直接填写最终地址`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // 流式累计长度：先 text() 再判长度等于让超大响应整份进内存。
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error('目录源没有响应体');
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_SOURCE_BYTES) {
            await reader.cancel();
            throw new Error('目录响应超过 2 MB');
        }
        chunks.push(value);
    }
    const text = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
    return normalizeCatalogDoc(JSON.parse(text));
}

/**
 * 汇总所有启用的源。
 *
 * 任何一个源失败都**不让整体失败**：把错误按源记下来交给界面显示（「这个源挂了」比
 * 「目录加载失败」有用得多），其余源照常用。
 */
export async function resolveCatalog(sources = []) {
    const builtin = await readBuiltinCatalog();
    const layers = [builtin];
    const errors = [];
    const order = [];
    for (const raw of Array.isArray(sources) ? sources : []) {
        const source = normalizeCatalogSource(raw);
        if (source === undefined || source.enabled !== true) continue;
        order.push(source);
    }
    // 并行拉取：各个源互不依赖，串行会让「3 个坏源各超时 8 秒」变成 24 秒白屏。
    // 结果按原顺序回填，合并层的优先级（后读覆盖先读）不变。
    const settled = await Promise.all(order.map(async (source) => {
        try {
            const layer = source.kind === 'file' ? await loadFileSource(source) : await loadHttpSource(source);
            return { layer };
        } catch (error) {
            return { error: { id: source.id, label: source.label, message: String(error?.message ?? error) } };
        }
    }));
    for (const item of settled) {
        if (item.layer !== undefined) layers.push(item.layer);
        else errors.push(item.error);
    }
    return {
        plugins: mergeCatalogLayers(layers),
        errors,
        sources: [{
            id: BUILTIN_SOURCE_ID,
            kind: 'builtin',
            label: '内置目录',
            enabled: true,
            size: Object.keys(builtin).length,
        }, ...order.map((source) => ({ ...source, size: null }))],
    };
}
