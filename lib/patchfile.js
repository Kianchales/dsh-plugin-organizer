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
 *   4. 包名先过白名单正则，再单引号包裹 —— 不给自己留 YAML 注入面。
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

function readField(block, pattern) {
    for (const line of block) {
        const match = line.match(pattern);
        if (match !== null) return match[1].replace(/^['"]|['"]$/g, '').trim();
    }
    return undefined;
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
        let insertAt = 1;
        while (insertAt < kept.length && /^ {2}[A-Za-z0-9_.-]+:\s*/.test(kept[insertAt])) insertAt += 1;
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
    const appended = `${body === '' ? '' : `${body}\n`}- id: ${id}\n  name: ${quote(plugin)}\n  disabled: ${wanted}\n`;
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
    return { file: plan.file, backup: backup ?? null, mode: plan.mode };
}
