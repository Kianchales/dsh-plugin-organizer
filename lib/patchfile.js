/**
 * 启停 = 往 profile 的 `cordis.patch.yml` 写一条覆盖（`disabled: true|false`）。
 *
 * 这是 DSH 自己的机制：patch 层按 id 覆盖行，覆盖后热生效（不需要改插件代码）。本模块
 * 只做「最小、可预览、可回滚」的文本改写，不解析整份 YAML —— 因为写回时必须保住用户
 * 手写的注释与排版，用 YAML 库 dump 一遍就等于把注解全丢了。
 *
 * 安全边界：
 *   1. 只匹配**顶层**条目（缩进 0 的 `- id:`），嵌套 insert 不动；
 *   2. 只增删该条目自己的 `disabled:` 直接子行（缩进 2），其余行逐字保留；
 *   3. 写盘前先备份到 `<file>.bak-<时间戳>`，再写同目录临时文件 rename（原子替换）；
 *   4. 包名先过白名单正则，再单引号包裹 —— 不给自己留 YAML 注入面；
 *   5. 批量改多个插件时折叠成**一次备份 + 一次写入**（见 planToggleBatch）。
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export function patchFileOf(profileDir) {
    return path.join(profileDir, 'cordis.patch.yml');
}

const SAFE_PACKAGE = /^(@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/;

export function assertSafePackageName(name) {
    if (typeof name !== 'string' || !SAFE_PACKAGE.test(name)) {
        throw new Error(`非法包名：${String(name).slice(0, 80)}`);
    }
    return name;
}

function quote(value) {
    return `'${String(value).replace(/'/g, "''")}'`;
}

/** 顶层条目切块：[{start, end}]，end 为下一条起点（不含）。 */
function topLevelBlocks(lines) {
    const starts = [];
    for (let index = 0; index < lines.length; index += 1) {
        if (/^-\s/.test(lines[index])) starts.push(index);
    }
    return starts.map((start, index) => ({ start, end: index + 1 < starts.length ? starts[index + 1] : lines.length }));
}

/**
 * 剥掉 YAML 行内注释。引号内的 `#` 不是注释，所以要按引号状态扫。
 *
 * 为什么必须剥：`- id: dsh-context  # 说明` 这种手写注释会让匹配失败，于是走 append
 * 分支追加出**第二条**同 id 条目，两行 disabled 还相反 —— 等于把用户的补丁层写乱。
 */
function stripInlineComment(raw) {
    const text = String(raw ?? '').trim();
    if (text === '') return '';
    const quote = text[0];
    if (quote === "'" || quote === '"') {
        let index = 1;
        for (; index < text.length; index += 1) {
            if (quote === '"' && text[index] === '\\') {
                index += 1;
                continue;
            }
            if (text[index] !== quote) continue;
            if (quote === "'" && text[index + 1] === "'") {
                index += 1;
                continue;
            }
            break;
        }
        return text.slice(0, index + 1);
    }
    const cut = text.search(/\s#/);
    return cut === -1 ? text : text.slice(0, cut).trim();
}

function readField(block, pattern) {
    for (const line of block) {
        const match = line.match(pattern);
        if (match !== null) return stripInlineComment(match[1]).replace(/^['"]|['"]$/g, '').trim();
    }
    return undefined;
}

/** 生成的 `- id:` 值要能安全嵌进 YAML：简单标识符原样写，其余加引号。 */
const SAFE_ID = /^[A-Za-z0-9_@./-]+$/;

function idText(id) {
    return SAFE_ID.test(id) ? id : quote(id);
}

/**
 * 计算改写结果（纯函数，不碰磁盘）：返回新文本与本次动作，供「预览 → 确认」两步走。
 * @param {string} text 现有 patch 文本
 * @param {{plugin: string, rowId?: string, enabled: boolean}} input
 */
export function rewritePatch(text, input) {
    const plugin = assertSafePackageName(input.plugin);
    const short = plugin.replace(/^@[^/]+\//, '').replace(/^dsh-/, '');
    const wanted = input.enabled ? 'false' : 'true';
    const lines = String(text ?? '').split('\n');
    const blocks = topLevelBlocks(lines);

    for (const { start, end } of blocks) {
        const block = lines.slice(start, end);
        const id = readField(block, /^-\s+id:\s*(.+)$/) ?? readField(block, /^\s+id:\s*(.+)$/);
        const name = readField(block, /^\s+name:\s*(.+)$/) ?? readField(block, /^-\s+name:\s*(.+)$/);
        const candidates = [name, id].filter((value) => typeof value === 'string');
        const hit = candidates.includes(plugin)
            || candidates.includes(short)
            || (input.rowId !== undefined && id === input.rowId);
        if (!hit) continue;

        // 该条目自身的直接子行：去掉旧的 disabled，插到 id/name 之后。
        const kept = block.filter((line) => !/^ {2}disabled:\s*/.test(line));
        // 插在「全部直接子键」之后。直接子键的缩进恰好是 2；`  config:` 这类映射键后面
        // 跟着缩进 4 的子块，把 `  disabled:` 插在它前面等于把子块挂空 —— YAML 直接不合法，
        // 整份 patch 层可能加载失败。所以先找最后一条缩进为 2 的行，再越过它名下更深缩进
        // 的整棵子树，插在子树的末尾。
        let lastChild = -1;
        for (let index = 1; index < kept.length; index += 1) {
            if (/^ {2}\S/.test(kept[index])) lastChild = index;
        }
        let insertAt = lastChild === -1 ? 1 : lastChild + 1;
        while (insertAt < kept.length && /^ {3,}\S/.test(kept[insertAt])) insertAt += 1;
        kept.splice(insertAt, 0, `  disabled: ${wanted}`);
        const nextLines = [...lines.slice(0, start), ...kept, ...lines.slice(end)];
        return {
            text: nextLines.join('\n'),
            mode: 'update',
            matchedId: id,
            matchedName: name,
            line: `${kept[0].trim()} / disabled: ${wanted}`,
        };
    }

    // 没有对应覆盖条目：追加一条。id 优先用 bundle 自己 patch 里的行 id，否则用短名。
    const id = input.rowId ?? short;
    const body = lines.join('\n').replace(/\s*$/, '');
    const appended = `${body === '' ? '' : `${body}\n`}- id: ${idText(id)}\n  name: ${quote(plugin)}\n  disabled: ${wanted}\n`;
    return {
        text: appended,
        mode: 'append',
        matchedId: undefined,
        matchedName: undefined,
        line: `- id: ${id} / name: ${plugin} / disabled: ${wanted}`,
    };
}

/** 预览：读现状 → 算改写 → 给出目标文件、动作与前后行数（不写盘）。 */
export async function planToggle(profileDir, input) {
    const file = patchFileOf(profileDir);
    let text = '';
    let exists = true;
    try {
        text = await fs.readFile(file, 'utf8');
    } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        exists = false;
    }
    const result = rewritePatch(text, input);
    return {
        file,
        exists,
        profileDir,
        plugin: input.plugin,
        enabled: input.enabled,
        mode: result.mode,
        matchedId: result.matchedId ?? null,
        matchedName: result.matchedName ?? null,
        summary: result.line,
        beforeLines: text === '' ? 0 : text.split('\n').length,
        afterLines: result.text.split('\n').length,
        warning: result.mode === 'append'
            ? '该插件在 profile 补丁层没有现成条目，本次会新增一行；新增行是否被加载需要重启后确认。'
            : null,
        nextText: result.text,
    };
}

/**
 * 批量启停：把 N 次改写**折叠到同一份文本**上，最后只备份一次、写一次。
 *
 * 为什么必须折叠：逐个调用 planToggle + applyToggle 会写 N 次文件、留 N 份备份，
 * 中途失败还会留下「一半插件已改」的中间态 —— 对用户的补丁层来说是灾难。
 * rewritePatch 是纯函数（text → text），所以链式折叠天然安全。
 *
 * @param {string} profileDir
 * @param {Array<{plugin: string, rowId?: string, enabled: boolean}>} inputs
 */
export async function planToggleBatch(profileDir, inputs) {
    const file = patchFileOf(profileDir);
    let text = '';
    let exists = true;
    try {
        text = await fs.readFile(file, 'utf8');
    } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        exists = false;
    }
    const beforeLines = text === '' ? 0 : text.split('\n').length;
    let working = text;
    const items = [];
    for (const input of inputs) {
        // 单个失败不应让整批静默通过：调用方拿到 items 里带 error 的那条自己决定。
        try {
            const result = rewritePatch(working, input);
            working = result.text;
            items.push({
                plugin: input.plugin,
                enabled: input.enabled,
                mode: result.mode,
                matchedId: result.matchedId ?? null,
                matchedName: result.matchedName ?? null,
                summary: result.line,
            });
        } catch (error) {
            items.push({
                plugin: input.plugin,
                enabled: input.enabled,
                mode: 'error',
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
    const failed = items.filter((item) => item.mode === 'error');
    const appended = items.filter((item) => item.mode === 'append');
    return {
        file,
        exists,
        profileDir,
        batch: true,
        count: items.length,
        items,
        errors: failed.length,
        appended: appended.length,
        beforeLines,
        afterLines: working.split('\n').length,
        // 整批只备份一份。有失败项时仍允许落盘其余项，由调用方决定是否 confirm。
        warning: appended.length > 0
            ? `${appended.length} 个插件在补丁层没有现成条目，会新增行；新增行是否被加载需重启后确认。`
            : null,
        summary: `${items.length} 项：更新 ${items.length - appended.length - failed.length} / 新增 ${appended.length} / 失败 ${failed.length}`,
        nextText: working,
    };
}

/** 落地：备份 → 临时文件 → rename。返回备份路径，方便一键回退。 */
export async function applyToggle(plan) {
    await fs.mkdir(path.dirname(plan.file), { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let backup;
    if (plan.exists) {
        backup = `${plan.file}.bak-${stamp}`;
        await fs.copyFile(plan.file, backup);
    }
    const tmp = `${plan.file}.${randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, plan.nextText, 'utf8');
    await fs.rename(tmp, plan.file);
    // 批量计划没有单一 mode（每条各自 update/append），统一报 'batch'。
    const mode = plan.batch === true ? 'batch' : plan.mode;
    return { file: plan.file, backup: backup ?? null, mode };
}
