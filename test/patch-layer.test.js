import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { parsePatchRows, shortName } from '../lib/inventory.js';
import { rewritePatch } from '../lib/patchfile.js';

/**
 * patch 层解析 + 改写的用例：这是整个插件唯一会「改用户别的插件配置」的地方，
 * 一旦缩进判断错了，受害的是 profile/cordis.patch.yml。
 */

const SAMPLE = `# 用户覆盖层
- id: plugin-organizer
  disabled: false
- id: windows-mcp-bridge
  disabled: false
  config:
    disabled: true
- insert:
  - id: some-child
    name: 'dsh-some-child'
`;

test('parsePatchRows：认出顶层条目与缩进键值', () => {
    const rows = parsePatchRows(SAMPLE);
    const organizer = rows.find((row) => row.id === 'plugin-organizer');
    assert.equal(organizer?.disabled, 'false');
});

test('parsePatchRows：同名键保留缩进最浅的，config 块里的 disabled 不污染外层', () => {
    const rows = parsePatchRows(SAMPLE);
    const bridge = rows.find((row) => row.id === 'windows-mcp-bridge');
    // 外层缩进 2 是 disabled: false；config 里缩进 4 的 disabled: true 不该覆盖它。
    assert.equal(bridge?.disabled, 'false');
});

test('parsePatchRows：引号被剥掉，注释与空行被跳过', () => {
    const rows = parsePatchRows(SAMPLE);
    const child = rows.find((row) => row.name === 'dsh-some-child');
    assert.equal(child?.name, 'dsh-some-child');
    assert.equal(rows.some((row) => String(row.__scalar ?? '').startsWith('#')), false);
});

test('shortName：去 scope、去 dsh- 前缀', () => {
    assert.equal(shortName('@deepseek-ai/dsh-web-app'), 'web-app');
    assert.equal(shortName('dsh-plugin-organizer'), 'plugin-organizer');
    assert.equal(shortName('billion-context'), 'billion-context');
    assert.equal(shortName(''), '');
});

test('rewritePatch：只动目标条目，其他行逐字保留', () => {
    const result = rewritePatch(SAMPLE, { plugin: 'dsh-plugin-organizer', rowId: 'plugin-organizer', enabled: false });
    assert.equal(result.mode, 'update');
    assert.match(result.text, /- id: plugin-organizer\n {2}disabled: true/);
    // 另一条目的一字不改。
    assert.match(result.text, /- id: windows-mcp-bridge\n {2}disabled: false/);
    // 注释仍在。
    assert.match(result.text, /^# 用户覆盖层/);
});

test('rewritePatch：条目不存在时 append 一条', () => {
    const result = rewritePatch(SAMPLE, { plugin: 'dsh-brand-new', rowId: 'brand-new-row', enabled: false });
    assert.equal(result.mode, 'append');
    assert.match(result.text, /- id: brand-new-row/);
    assert.match(result.text, /name: 'dsh-brand-new'/);
});

test('rewritePatch：已有 disabled 行是替换而不是重复追加', () => {
    const result = rewritePatch(SAMPLE, { plugin: 'dsh-plugin-organizer', rowId: 'plugin-organizer', enabled: true });
    const count = result.text.split('\n').filter((line) => /^ {2}disabled:/.test(line)).length;
    // SAMPLE 里有两条 disabled（含 config 内缩进 4 的那条不匹配 ^ {2}disabled:）
    assert.equal(count, 2, `disabled 行数不对：${JSON.stringify(result.text)}`);
});

test('rewritePatch：非法包名直接抛，不允许拼接进 patch', () => {
    assert.throws(() => rewritePatch(SAMPLE, { plugin: "../evil", enabled: false }));
    assert.throws(() => rewritePatch(SAMPLE, { plugin: "x'y", enabled: false }));
});

/* ---------------------------------------------------- 临时目录：plan/apply 落盘 */

let tmpRoot;
before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'organizer-test-'));
});
after(async () => {
    if (tmpRoot !== undefined) await fs.rm(tmpRoot, { recursive: true, force: true });
});

async function makeProfile(patchText) {
    const dir = await fs.mkdtemp(path.join(tmpRoot, 'profile-'));
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: ['dsh-x'] } } }), 'utf8');
    await fs.writeFile(path.join(dir, 'cordis.patch.yml'), patchText, 'utf8');
    return dir;
}

test('planToggle/applyToggle：先备份再原子替换，内容可回滚', async () => {
    const { applyToggle, planToggle } = await import('../lib/patchfile.js');
    const dir = await makeProfile('- id: dsh-x\n  disabled: false\n');

    const plan = await planToggle(dir, { plugin: 'dsh-x', rowId: 'dsh-x', enabled: false });
    assert.equal(plan.mode, 'update');

    const result = await applyToggle(plan);
    assert.ok(result.backup !== undefined && result.backup !== null, '必须留备份');

    const after = await fs.readFile(path.join(dir, 'cordis.patch.yml'), 'utf8');
    assert.match(after, /disabled: true/);

    const backupText = await fs.readFile(result.backup, 'utf8');
    assert.match(backupText, /disabled: false/, '备份应是改动前的内容');
});
