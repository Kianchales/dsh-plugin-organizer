import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { applyToggle, planToggleBatch } from '../lib/patchfile.js';

/**
 * 批量启停的关键契约：**N 个插件只写一次文件、只留一份备份**。
 * 这条用例存在的理由很实际 —— 逐个落盘会写 10 次、留 10 份备份，
 * 中途失败还会留下「一半插件已改」的中间态。
 */

let tmpRoot;
before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'organizer-bulk-'));
});
after(async () => {
    if (tmpRoot !== undefined) await fs.rm(tmpRoot, { recursive: true, force: true });
});

const PATCH = `- id: plugin-a
  name: 'dsh-a'
  disabled: false
- id: plugin-b
  name: 'dsh-b'
  disabled: false
- id: plugin-c
  name: 'dsh-c'
  disabled: false
`;

test('planToggleBatch：三个插件折叠进同一份文本', async () => {
    const dir = await fs.mkdtemp(path.join(tmpRoot, 'p-'));
    await fs.writeFile(path.join(dir, 'cordis.patch.yml'), PATCH, 'utf8');

    const plan = await planToggleBatch(dir, [
        { plugin: 'dsh-a', rowId: 'plugin-a', enabled: false },
        { plugin: 'dsh-b', rowId: 'plugin-b', enabled: false },
        { plugin: 'dsh-c', rowId: 'plugin-c', enabled: false },
    ]);

    assert.equal(plan.count, 3);
    assert.equal(plan.errors, 0);
    // disabled 被插到该条目已有子行之后，所以断言按「同一块内出现」而不是紧邻。
    for (const id of ['plugin-a', 'plugin-b', 'plugin-c']) {
        const block = plan.nextText.split(/\n(?=- )/).find((chunk) => chunk.includes(`- id: ${id}`));
        assert.ok(block !== undefined, `${id} 的块没了`);
        assert.match(block, /^ {2}disabled: true$/m, `${id} 没被改：${JSON.stringify(block)}`);
    }
});

test('planToggleBatch + applyToggle：只留一份备份', async () => {
    const dir = await fs.mkdtemp(path.join(tmpRoot, 'p-'));
    await fs.writeFile(path.join(dir, 'cordis.patch.yml'), PATCH, 'utf8');

    const plan = await planToggleBatch(dir, [
        { plugin: 'dsh-a', rowId: 'plugin-a', enabled: false },
        { plugin: 'dsh-b', rowId: 'plugin-b', enabled: false },
    ]);
    const result = await applyToggle(plan);

    const files = await fs.readdir(dir);
    const backups = files.filter((file) => file.includes('.bak-'));
    assert.equal(backups.length, 1, `备份数应为 1，实际 ${backups.join(', ')}`);
    assert.equal(result.mode, 'batch');

    const after = await fs.readFile(path.join(dir, 'cordis.patch.yml'), 'utf8');
    assert.equal((after.match(/disabled: true/g) ?? []).length, 2);
    assert.equal((after.match(/disabled: false/g) ?? []).length, 1, 'dsh-c 不该被动');
});

test('planToggleBatch：混入非法包名时记为该条失败，其余照常', async () => {
    const dir = await fs.mkdtemp(path.join(tmpRoot, 'p-'));
    await fs.writeFile(path.join(dir, 'cordis.patch.yml'), PATCH, 'utf8');

    const plan = await planToggleBatch(dir, [
        { plugin: 'dsh-a', rowId: 'plugin-a', enabled: false },
        { plugin: '../evil', enabled: false },
    ]);

    assert.equal(plan.count, 2);
    assert.equal(plan.errors, 1);
    const bad = plan.items.find((item) => item.mode === 'error');
    assert.ok(bad !== undefined && bad.plugin === '../evil');
    // 合法那条仍然被算进新文本。
    const blockA = plan.nextText.split(/\n(?=- )/).find((chunk) => chunk.includes('- id: plugin-a'));
    assert.match(blockA, /^ {2}disabled: true$/m);
});

test('planToggleBatch：无现成条目时追加并给出 warning', async () => {
    const dir = await fs.mkdtemp(path.join(tmpRoot, 'p-'));
    await fs.writeFile(path.join(dir, 'cordis.patch.yml'), PATCH, 'utf8');

    const plan = await planToggleBatch(dir, [
        { plugin: 'dsh-brand-new', rowId: 'brand-new', enabled: false },
    ]);
    assert.equal(plan.appended, 1);
    assert.ok(typeof plan.warning === 'string' && plan.warning.length > 0);
    assert.match(plan.nextText, /- id: brand-new/);
});

test('planToggleBatch：patch 文件不存在时也能算出计划（exists=false）', async () => {
    const dir = await fs.mkdtemp(path.join(tmpRoot, 'p-'));
    const plan = await planToggleBatch(dir, [{ plugin: 'dsh-a', rowId: 'plugin-a', enabled: true }]);
    assert.equal(plan.exists, false);
    assert.equal(plan.mode, undefined, '批量计划本身没有单一 mode');
    assert.equal(plan.batch, true);
});
