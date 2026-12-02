import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { rewritePatch } from '../lib/patchfile.js';

/**
 * P0 回归：三条会「写坏配置 / 让功能不可用 / 整页白屏」的缺陷。
 *
 * 这三个用例都是先按修复前的行为写的 —— 它们在旧代码上会失败：
 *   1. `disabled` 被插进 `config:` 与它的子键之间（YAML 直接不合法）；
 *   2. 客户端把查询串丢掉，`/preset?id=` 退化成列表请求；
 *   3. `messageOf()` 的对象被塞进 React 子节点。
 */

const root = fileURLToPath(new URL('../', import.meta.url));
const clientSource = readFileSync(path.join(root, 'lib', 'client.js'), 'utf8');

/** 从源码里按函数头 + 大括号配对抽出一个函数声明。 */
function extractFunction(source, name) {
    const marker = `function ${name}(`;
    const start = source.indexOf(marker);
    assert.notEqual(start, -1, `源码里找不到 ${name}`);
    const open = source.indexOf('{', start);
    let depth = 0;
    for (let index = open; index < source.length; index += 1) {
        const char = source[index];
        if (char === '{') depth += 1;
        else if (char === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error(`${name} 的大括号不平衡`);
}

test('P0-1 插入 disabled 不能跨过 config 的子块', () => {
    const text = ['- id: dsh-context', '  name: dsh-context', '  config:', '    insightsEntry: show', ''].join('\n');
    const result = rewritePatch(text, { plugin: 'dsh-context', rowId: 'dsh-context', enabled: false });
    assert.equal(result.mode, 'update');
    const lines = result.text.split('\n');
    const configAt = lines.indexOf('  config:');
    assert.notEqual(configAt, -1);
    // config 的下一行必须还是它的子键，不能变成 disabled。
    assert.match(lines[configAt + 1], /^ {4}\S/, `config 的子块被插断了：${JSON.stringify(lines.slice(configAt, configAt + 3))}`);
    // disabled 作为直接子键，缩进恰为 2，且排在 config 这一块之后。
    const disabledAt = lines.indexOf('  disabled: true');
    assert.notEqual(disabledAt, -1);
    assert.ok(disabledAt > configAt + 1, 'disabled 应该排在 config 子块之后');
    // 再开回去也要落在同一位置，不能越插越深。
    const back = rewritePatch(result.text, { plugin: 'dsh-context', rowId: 'dsh-context', enabled: true });
    assert.equal(back.text.split('  disabled:').length - 1, 1, '只能有一条 disabled 子行');
    assert.ok(back.text.indexOf('  disabled: false') > back.text.indexOf('    insightsEntry: show'));
});

test('P0-1 带列表子块的条目也不被插断', () => {
    const text = ['- id: foo', '  name: foo', '  tags:', '    - a', '    - b', ''].join('\n');
    const result = rewritePatch(text, { plugin: 'foo', enabled: false });
    const lines = result.text.split('\n');
    const tagsAt = lines.indexOf('  tags:');
    assert.match(lines[tagsAt + 1], /^ {4}- a/);
    assert.ok(lines.indexOf('  disabled: true') > tagsAt + 2);
});

test('P1-6 行内注释不能让匹配失败、进而追加重复条目', () => {
    const text = ['- id: dsh-context  # 手写备注', '  name: "dsh-context"  # 同上', '  config:', '    insightsEntry: show', ''].join('\n');
    const result = rewritePatch(text, { plugin: 'dsh-context', enabled: false });
    assert.equal(result.mode, 'update', '带行内注释时应该匹配到已有条目，而不是追加');
    assert.equal((result.text.match(/^- id:/gm) ?? []).length, 1);
    assert.equal(result.matchedId, 'dsh-context');
});

test('P1-6 追加时的 id 不能直接拼进 YAML', () => {
    const result = rewritePatch('', { plugin: 'some-plugin', rowId: 'x: y', enabled: true });
    assert.equal(result.mode, 'append');
    assert.match(result.text, /^- id: 'x: y'$/m, `非法 id 应当被引号包住：${result.text}`);
});

test('P0-2 apiCandidates 必须保留查询串', () => {
    const factory = new Function('document', `${extractFunction(clientSource, 'apiCandidates')}\nreturn apiCandidates;`);
    const apiCandidates = factory({ baseURI: 'http://127.0.0.1:8241/' });

    const preset = apiCandidates('/preset?id=preset-abc');
    assert.equal(preset[0], '/api/dsh-plugin-organizer/preset?id=preset-abc');

    const catalog = apiCandidates('/catalog?refresh=1');
    assert.ok(catalog.every((candidate) => candidate.includes('refresh=1')), `所有候选都要带查询串：${JSON.stringify(catalog)}`);

    // 不带查询串时，后面几个候选不应凭空多出一个 `?`。
    const plain = apiCandidates('/state');
    assert.ok(plain.every((candidate) => !candidate.includes('?')), JSON.stringify(plain));
});

test('P0-3 textOf 必须返回字符串，而不是 { key, raw }', () => {
    const factory = new Function(`${extractFunction(clientSource, 'messageOf')}\n${extractFunction(clientSource, 'textOf')}\nreturn { messageOf, textOf };`);
    const { messageOf, textOf } = factory();

    assert.equal(typeof messageOf(new Error('boom')), 'object');

    const plain = new Error('boom');
    assert.equal(typeof textOf(plain, (key) => key), 'string');
    assert.equal(textOf(plain, (key) => key), 'boom');

    const profile = new Error('profile 找不到');
    profile.code = 'profile-unresolved';
    assert.equal(textOf(profile, (key) => (key === 'error.profile' ? '找不到 profile' : key)), '找不到 profile');

    assert.equal(textOf('直接传字符串', (key) => key), '直接传字符串');
    assert.equal(typeof textOf({ weird: true }, (key) => key), 'string');
});

test('P0-3 进 React 子节点的位置不许再直接传 messageOf', () => {
    assert.equal((clientSource.match(/(setHint|setNote)\(messageOf\(/g) ?? []).length, 0);
    assert.ok(clientSource.includes('function textOf('));
});
