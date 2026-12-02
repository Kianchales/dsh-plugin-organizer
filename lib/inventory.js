/**
 * 从磁盘读「当前 profile 装了哪些插件」——不依赖任何可选宿主服务。
 *
 * 之所以走文件系统而不是 `ctx.pluginInventory`：后者是 web profile 专有的可选服务，
 * 方法名随 DSH 版本变过（dsh-config-manager 的 core/plugin-cli.js 专门写了一份绕开它的
 * 实现，注释写明 pluginMarketplace / pluginInventory 都是 web-only），而「装了哪些插件、
 * 启停状态、子插件归谁」在磁盘上是有确定来源的：
 *
 *   <profile>/package.json          → dsh.profile.bundles（花名册，顺序即加载顺序）
 *   <profile>/node_modules/<pkg>/   → 各包清单（版本 / 说明 / dsh.client / dsh.bundle.patch）
 *   <pkg>/cordis.patch.yml          → 该 bundle 插入了哪些行（子插件 → 父 bundle 的依据）
 *   <profile>/cordis.patch.yml      → 用户覆盖层（disabled: true 即停用）
 */

import fs from 'node:fs/promises';
import path from 'node:path';

/** 去引号：patch 里 `name: 'dsh-x'` 与 `name: dsh-x` 同义。 */
function stripQuotes(value) {
    const text = String(value ?? '').trim();
    if (text.length >= 2) {
        const first = text[0];
        const last = text[text.length - 1];
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) return text.slice(1, -1);
    }
    return text;
}

/**
 * 迷你 patch 解析器：只认 `- key: value` 起始的条目与紧随其后的缩进键值。
 *
 * 同一条目里同名键出现多次时保留**缩进最浅**的那个——这样 `config:` 块内部一个
 * 恰巧叫 disabled 的配置项不会把整行误判成「已停用」。
 *
 * @returns {Array<{indent: number} & Record<string, string>>}
 */
export function parsePatchRows(text) {
    const rows = [];
    let current = null;
    for (const raw of String(text ?? '').split(/\r?\n/)) {
        const line = raw.replace(/\t/g, '  ');
        const trimmed = line.trim();
        if (trimmed === '' || trimmed.startsWith('#')) continue;
        const indent = line.length - line.trimStart().length;
        const dash = line.match(/^\s*-\s+(.*)$/);
        const assign = (target, key, value, keyIndent) => {
            // 一条 patch 条目的「属性」只认与首个键同层的键。`config:` 块里的
            // 同名配置项（最典型的就是 `disabled: true`）缩进更深，不能拿来冒充
            // 「这条插件被停用了」——那会把用户正常的配置项读成停用状态。
            if (target.__base === undefined) target.__base = keyIndent;
            if (keyIndent !== target.__base) return;
            target[key] = value;
        };
        if (dash !== null) {
            const kv = dash[1].match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
            current = kv === null
                ? { indent, __scalar: stripQuotes(dash[1]) }
                : { indent };
            if (kv !== null) assign(current, kv[1], stripQuotes(kv[2]), indent + 2);
            rows.push(current);
            continue;
        }
        const kv = line.match(/^\s*([A-Za-z0-9_.-]+):\s*(.*)$/);
        if (kv === null) continue;
        if (current !== null && indent > current.indent) {
            assign(current, kv[1], stripQuotes(kv[2]), indent);
            continue;
        }
        current = { indent };
        assign(current, kv[1], stripQuotes(kv[2]), indent);
        rows.push(current);
    }
    return rows.map(({ indent, __base, ...rest }) => ({ indent, ...rest }));
}

async function readText(file) {
    try {
        return await fs.readFile(file, 'utf8');
    } catch {
        return undefined;
    }
}

async function readJson(file) {
    const text = await readText(file);
    if (text === undefined) return undefined;
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

/** 短名：`@scope/pkg` → `pkg`，再去掉 `dsh-` 前缀，用于宽松匹配 patch 行 id。 */
export function shortName(name) {
    const text = String(name ?? '');
    const slash = text.lastIndexOf('/');
    return (slash >= 0 ? text.slice(slash + 1) : text).replace(/^dsh-/, '');
}

/** 从包的 locale 目录读中文显示名（A 方案里的「中文名+说明」不需要 AI，包自己带）。 */
async function readDisplayName(dir, fallback) {
    for (const file of ['locale/zh.json', 'locale/zh-CN.json', 'locale/en.json']) {
        const json = await readJson(path.join(dir, file));
        const title = json?.meta?.title;
        if (typeof title === 'string' && title.trim() !== '') return title.trim();
    }
    return fallback;
}

/**
 * 内置 bundle（`@deepseek-ai/*`）不在 profile/node_modules 里，而是随 DSH 安装目录走：
 * `process.env.DSH_INSTALL_DIR` 通常指向 `<...>/node_modules/@deepseek-ai/dsh`，
 * 其父目录就是所有内置包的 scope 目录。
 *
 * 注意 asar：DSH 桌面版把内置包打进 `app.asar`，普通外部 node 进程读不到这些路径，
 * 但宿主进程（Electron 打了 asar 补丁的 fs）能读到。因此这里**任何读取失败都必须静默回退**，
 * 不能因为「asar 在某环境下不可读」就让整个清单报错或报红。
 */
function builtinScopeDirs() {
    const dirs = [];
    const installDir = process.env.DSH_INSTALL_DIR;
    if (typeof installDir === 'string' && installDir.trim() !== '') {
        dirs.push(path.dirname(path.resolve(installDir.trim())));
    }
    return dirs;
}

/** 读内置包的中文名与说明；读不到返回空对象（调用方保持原兜底行为）。 */
async function readBuiltinMeta(name) {
    const slash = name.indexOf('/');
    if (!name.startsWith('@') || slash < 0) return {};
    // `name` 是带 scope 的全名（`@deepseek-ai/dsh-web-app`），而 scope 目录本身
    // 已经是 `.../node_modules/@deepseek-ai` —— 直接用全名拼会多出一层，变成
    // `.../@deepseek-ai/@deepseek-ai/dsh-web-app`，永远读不到。这里只取斜杠后的包名。
    const folder = name.slice(slash + 1);
    for (const scopeDir of builtinScopeDirs()) {
        const dir = path.join(scopeDir, folder);
        for (const file of ['locale/zh.json', 'locale/zh-CN.json', 'locale/en.json']) {
            const json = await readJson(path.join(dir, file));
            const title = json?.meta?.title;
            const description = json?.meta?.description;
            if (typeof title === 'string' && title.trim() !== '') {
                return {
                    displayName: title.trim(),
                    description: typeof description === 'string' ? description.trim().slice(0, 400) : '',
                };
            }
        }
    }
    return {};
}

/** 作者：优先 package.json 的 author（支持对象 {name} / 字符串），再退到 publisher。 */
function authorOf(pkg) {
    const author = pkg?.author;
    if (typeof author === 'string' && author.trim() !== '') return author.trim().slice(0, 120);
    if (author !== null && typeof author === 'object' && typeof author.name === 'string' && author.name.trim() !== '') {
        return author.name.trim().slice(0, 120);
    }
    const publisher = pkg?.publisher;
    if (typeof publisher === 'string' && publisher.trim() !== '') return publisher.trim().slice(0, 120);
    if (publisher !== null && typeof publisher === 'object' && typeof publisher.name === 'string' && publisher.name.trim() !== '') {
        return publisher.name.trim().slice(0, 120);
    }
    return '';
}

/** profile 覆盖层：只取顶层条目（`insert:` 嵌套里的不算用户覆盖）。 */
async function readOverrides(profileDir) {
    const text = await readText(path.join(profileDir, 'cordis.patch.yml'));
    if (text === undefined) return [];
    const rows = parsePatchRows(text);
    const baseIndent = rows.length > 0 ? Math.min(...rows.map((row) => row.indent)) : 0;
    return rows
        .filter((row) => row.indent === baseIndent && (row.id !== undefined || row.name !== undefined))
        .map((row) => ({ id: row.id, name: row.name, disabled: row.disabled === 'true' }));
}

/** 该覆盖条目是否在说这个包。三级宽松：name 直等 → id 直等 → 短名相等。 */
function overrideFor(overrides, name) {
    const short = shortName(name);
    for (const row of overrides) {
        if (row.name === name) return row;
    }
    for (const row of overrides) {
        if (row.id === name || row.name === short) return row;
    }
    for (const row of overrides) {
        if (row.id === short) return row;
    }
    return undefined;
}

/**
 * 读整份清单。
 * @param {string} profileDir
 * @returns {Promise<{profile: {dir: string, name: string, dirSource: string}, plugins: any[], overrides: any[]}>}
 */
export async function readProfileInventory(profileDir, dirSource = 'config') {
    const profileJson = (await readJson(path.join(profileDir, 'package.json'))) ?? {};
    const bundles = Array.isArray(profileJson?.dsh?.profile?.bundles) ? profileJson.dsh.profile.bundles : [];
    const dependencies = profileJson?.dependencies !== null && typeof profileJson?.dependencies === 'object'
        ? profileJson.dependencies
        : {};
    const overrides = await readOverrides(profileDir);

    const plugins = [];
    for (const [order, name] of bundles.entries()) {
        if (typeof name !== 'string') continue;
        const dir = path.join(profileDir, 'node_modules', name);
        const pkg = await readJson(path.join(dir, 'package.json'));
        if (pkg === undefined) {
            // @deepseek-ai/* 是 DSH 自带的 bundle：它们不在 profile/node_modules 里，
            // 这不是「包缺失」，界面上不该报红。只有第三方包找不到才算异常。
            const builtin = name.startsWith('@deepseek-ai/');
            const builtinOverride = overrideFor(overrides, name);
            // 尽量从 DSH 安装目录的 locale 里补出中文名与说明（读不到就保持短名兜底）。
            const builtinMeta = builtin ? await readBuiltinMeta(name) : {};
            plugins.push({
                name, order, children: [], dir,
                version: dependencies[name] ?? null, spec: dependencies[name] ?? null,
                description: builtinMeta.description ?? '',
                displayName: builtinMeta.displayName ?? shortName(name),
                nameAlias: shortName(name), author: builtin ? 'DSH 内置' : '',
                hasClient: false, clientInject: [], rowId: null,
                builtin,
                missing: !builtin,
                enabled: builtinOverride !== undefined ? builtinOverride.disabled !== true : true,
                enabledSource: builtin ? 'builtin' : 'missing-package',
            });
            continue;
        }

        // 子插件归父：bundle 自己的 patch 里插了哪些行；name 与父同名的就是「父行自身」。
        const children = [];
        let selfDisabled = false;
        let selfId;
        const patchRel = pkg?.dsh?.bundle?.patch;
        if (typeof patchRel === 'string' && patchRel !== '') {
            const patchText = await readText(path.join(dir, patchRel));
            if (patchText !== undefined) {
                const rows = parsePatchRows(patchText);
                const insertRows = rows.filter((row) => row.id === undefined && row.insert !== undefined);
                const floor = insertRows.length > 0 ? Math.min(...insertRows.map((row) => row.indent)) : 0;
                for (const row of rows) {
                    if (row.id === undefined || row.insert !== undefined) continue;
                    if (row.indent <= floor) continue;
                    if (row.name === undefined) continue;
                    if (row.name === name) {
                        selfDisabled = row.disabled === 'true';
                        selfId = row.id;
                        continue;
                    }
                    children.push({ id: row.id, name: row.name, disabled: row.disabled === 'true' });
                }
            }
        }

        const override = overrideFor(overrides, name);
        const enabled = override !== undefined ? override.disabled !== true : selfDisabled !== true;
        plugins.push({
            name,
            order,
            version: typeof pkg.version === 'string' ? pkg.version : (dependencies[name] ?? null),
            spec: dependencies[name] ?? null,
            description: typeof pkg.description === 'string' ? pkg.description.slice(0, 400) : '',
            displayName: await readDisplayName(dir, shortName(name)),
            nameAlias: shortName(name),
            author: authorOf(pkg),
            hasClient: pkg?.dsh?.client !== undefined,
            clientInject: Array.isArray(pkg?.dsh?.client?.inject) ? pkg.dsh.client.inject : [],
            enabled,
            enabledSource: override !== undefined ? `patch:${override.id ?? override.name}` : 'bundle-default',
            children,
            rowId: selfId ?? null,
            missing: false,
            builtin: false,
            dir,
        });
    }

    return {
        profile: { dir: profileDir, name: path.basename(profileDir), dirSource, pluginCount: plugins.length },
        plugins,
        overrides,
    };
}
