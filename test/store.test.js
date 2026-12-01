import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { OrganizerStore } from '../lib/store.js';

/**
 * 数据层用例：state.json 是本插件唯一的持久化，坏了就是用户标签全丢。
 * 重点锁三件事：默认值、串行写入不互相截断、坏文件不静默消失。
 */

let tmpRoot;
before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'organizer-store-'));
});
after(async () => {
    if (tmpRoot !== undefined) await fs.rm(tmpRoot, { recursive: true, force: true });
});

const freshDir = () => fs.mkdtemp(path.join(tmpRoot, 'state-'));

test('首次 load 返回默认值，且不写盘', async () => {
    const dir = await freshDir();
    const store = new OrganizerStore(dir);
    const state = await store.load();
    assert.equal(state.version, 3);
    assert.ok(state.tags.length >= 6, '应带上默认标签注册表');
    assert.equal(state.updatedAt, null);
    // 只读不写：目录甚至还没建。
    await assert.rejects(fs.stat(path.join(dir, 'state.json')));
});

test('update 落盘后能被新实例读回', async () => {
    const dir = await freshDir();
    const store = new OrganizerStore(dir);
    await store.update((state) => {
        state.notes['dsh-x'] = '备注';
        state.pluginTags['dsh-x'] = ['ops'];
        return state;
    });

    const reloaded = new OrganizerStore(dir);
    const state = await reloaded.load();
    assert.equal(state.notes['dsh-x'], '备注');
    assert.deepEqual(state.pluginTags['dsh-x'], ['ops']);
    assert.equal(typeof state.updatedAt, 'string');
});

test('空数组标签能存住（显式「未分类」不会被吞）', async () => {
    const dir = await freshDir();
    const store = new OrganizerStore(dir);
    await store.update((state) => {
        state.pluginTags['dsh-y'] = [];
        return state;
    });
    const reloaded = await new OrganizerStore(dir).load();
    assert.deepEqual(reloaded.pluginTags['dsh-y'], []);
});

test('并发 update 串行执行，不互相截断', async () => {
    const dir = await freshDir();
    const store = new OrganizerStore(dir);
    await Promise.all([
        store.update((state) => { state.notes.a = 'A'; return state; }),
        store.update((state) => { state.notes.b = 'B'; return state; }),
        store.update((state) => { state.notes.c = 'C'; return state; }),
    ]);
    const reloaded = await new OrganizerStore(dir).load();
    assert.deepEqual(reloaded.notes, { a: 'A', b: 'B', c: 'C' }, '并发写丢了其中一条');
});

test('坏 JSON 被改名留证，不静默丢弃', async () => {
    const dir = await freshDir();
    await fs.writeFile(path.join(dir, 'state.json'), '{ 这不是 JSON', 'utf8');
    const state = await new OrganizerStore(dir).load();
    assert.equal(state.version, 3, '应回落到默认值');
    const files = await fs.readdir(dir);
    assert.ok(files.some((file) => file.includes('.broken-')), `没留下坏文件证据：${files.join(', ')}`);
});

test('mutator 抛错时队列不卡死，后续写入仍能成功', async () => {
    const dir = await freshDir();
    const store = new OrganizerStore(dir);
    await assert.rejects(store.update(() => { throw new Error('boom'); }));
    await store.update((state) => { state.notes.ok = '1'; return state; });
    const reloaded = await new OrganizerStore(dir).load();
    assert.equal(reloaded.notes.ok, '1');
});
