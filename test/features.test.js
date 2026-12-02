import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BUILTIN_SOURCE_ID,
    mergeCatalogLayers,
    normalizeCatalogDoc,
    normalizeCatalogSource,
    pickLocalized,
    readBuiltinCatalog,
    resetBuiltinCatalogCache,
} from '../lib/catalog.js';
import { buildPresetSnapshot, diffPreset, normalizePresets } from '../lib/preset.js';
import { UpdateHub, compareVersions, pickUpdateTarget } from '../lib/updates.js';

/* ---------------- 双语目录 ---------------- */

test('目录文档：容得下 {plugins} 包装与裸 map 两种写法，并跳过元信息键', () => {
    const wrapped = normalizeCatalogDoc({
        generatedAt: '2026-12-02T00:00:00.000Z',
        plugins: { 'a-plugin': { zh: { name: '甲', description: '第一个' }, en: { name: 'Alpha', description: 'first' } } },
    });
    assert.deepEqual(Object.keys(wrapped), ['a-plugin']);
    assert.equal(wrapped['a-plugin'].zh.name, '甲');

    const bare = normalizeCatalogDoc({ 'b-plugin': { zh: { name: '乙' } } });
    assert.deepEqual(Object.keys(bare), ['b-plugin']);
});

test('目录文档：两侧都空的条目直接丢掉，不留空壳', () => {
    const table = normalizeCatalogDoc({
        'empty-plugin': { zh: { name: '', description: '' }, en: { name: '', description: '' } },
        'ok-plugin': { en: { name: 'Okay' } },
    });
    assert.deepEqual(Object.keys(table), ['ok-plugin']);
});

test('目录合并：后面的层只覆盖它自己写了的语言', () => {
    const builtin = { 'x-plugin': { zh: { name: '内置中文' }, en: { name: 'Builtin EN' } } };
    const community = { 'x-plugin': { en: { name: 'Community EN' } } };
    const merged = mergeCatalogLayers([builtin, community]);
    // 社区源没写中文，内置的中文名必须还在 —— 否则用户一切到中文就看到英文名。
    assert.equal(merged['x-plugin'].zh.name, '内置中文');
    assert.equal(merged['x-plugin'].en.name, 'Community EN');
});

test('取本地化文案：中文优先 zh，zh 空则回落 en；英文反之', () => {
    const entry = { zh: { name: '甲', description: '' }, en: { name: 'Alpha', description: 'first' } };
    assert.equal(pickLocalized(entry, 'zh-CN').name, '甲');
    assert.equal(pickLocalized(entry, 'en').name, 'Alpha');

    const zhOnlyEnglish = { zh: { name: '', description: '' }, en: { name: 'Only EN', description: '' } };
    assert.equal(pickLocalized(zhOnlyEnglish, 'zh').name, 'Only EN');
    assert.equal(pickLocalized(null, 'zh'), undefined);
});

test('目录源：拒绝内置 id 与非法目标，接受 https 与本地文件', () => {
    assert.equal(normalizeCatalogSource({ id: BUILTIN_SOURCE_ID, kind: 'file', target: 'x.json' }), undefined);
    assert.equal(normalizeCatalogSource({ id: 'Bad Id', kind: 'file', target: 'x.json' }), undefined);
    assert.equal(normalizeCatalogSource({ id: 'no-target', kind: 'file', target: '' }), undefined);
    // 声称 http 却不是 http(s) 协议的一律拒绝 —— 否则能借目录源读本地文件。
    assert.equal(normalizeCatalogSource({ id: 'sneaky', kind: 'http', target: 'file:///etc/passwd' }), undefined);
    assert.equal(normalizeCatalogSource({ id: 'nope', kind: 'ftp', target: 'ftp://x/y.json' }), undefined);

    const local = normalizeCatalogSource({ id: 'my-catalog', kind: 'file', target: 'D:/catalog.json' });
    assert.equal(local.id, 'my-catalog');
    assert.equal(local.label, 'my-catalog');

    const remote = normalizeCatalogSource({ id: 'remote', kind: 'http', target: 'https://example.com/c.json' });
    assert.equal(remote.kind, 'http');
});

test('内置目录：真的读得到，且中英双语都齐', async () => {
    resetBuiltinCatalogCache();
    const table = await readBuiltinCatalog();
    assert.ok(Object.keys(table).length >= 50, `内置目录条目太少：${Object.keys(table).length}`);

    for (const name of ['dsh-plugin-organizer', 'dshmarket', 'dsh-market-pro', '@deepseek-ai/dsh-base']) {
        const entry = table[name];
        assert.ok(entry !== undefined, `内置目录缺 ${name}`);
        assert.ok(entry.zh.name !== '', `${name} 缺中文名`);
        assert.ok(entry.en.name !== '', `${name} 缺英文名`);
        assert.ok(entry.zh.description !== '', `${name} 缺中文说明`);
        assert.ok(entry.en.description !== '', `${name} 缺英文说明`);
    }
    resetBuiltinCatalogCache();
});

/* ---------------- 预设快照 ---------------- */

const plugin = (name, enabled, tags, tagSource) => ({ name, enabled, tags, tagSource });

test('快照：只存手工标签（自动标签是算出来的，存下来会随规则漂移）', () => {
    const snapshot = buildPresetSnapshot({
        name: '  夜间模式  ',
        plugins: [
            plugin('a-plugin', true, ['ops'], 'manual'),
            plugin('b-plugin', false, ['ui'], 'auto'),
            plugin('c-plugin', true, [], 'manual-empty'),
        ],
        state: { notes: { 'a-plugin': '别停', 'b-plugin': '' }, meta: { 'a-plugin': { displayName: '甲' }, 'b-plugin': {} } },
        now: new Date('2026-12-02T00:00:00.000Z'),
    });

    assert.equal(snapshot.name, '夜间模式');
    assert.equal(snapshot.data.enabled['a-plugin'], true);
    assert.equal(snapshot.data.enabled['b-plugin'], false);
    assert.deepEqual(snapshot.data.tags['a-plugin'], ['ops']);
    // 自动标签不进快照；手工清空（manual-empty）要进，否则恢复后「清空过」这件事丢了。
    assert.equal(snapshot.data.tags['b-plugin'], undefined);
    assert.deepEqual(snapshot.data.tags['c-plugin'], []);
    assert.deepEqual(snapshot.data.notes, { 'a-plugin': '别停' });
    assert.deepEqual(snapshot.data.meta, { 'a-plugin': { displayName: '甲' } });
    assert.equal(snapshot.createdAt, '2026-12-02T00:00:00.000Z');
});

test('快照：名字留空给个能看的默认名', () => {
    const snapshot = buildPresetSnapshot({ name: '   ', plugins: [], state: {} });
    assert.ok(snapshot.name !== '');
    assert.ok(snapshot.name.length <= 20);
});

test('差异：算出该开该关的、缺装的，以及标签与备注变化', () => {
    const preset = {
        id: 'preset-1',
        name: 'x',
        data: {
            enabled: { 'a-plugin': false, 'b-plugin': true, 'gone-plugin': true },
            tags: { 'a-plugin': ['ui'] },
            notes: { 'a-plugin': '新备注' },
            meta: {},
        },
    };
    const plugins = [plugin('a-plugin', true, ['ops'], 'manual'), plugin('b-plugin', true, [], 'manual-empty')];
    const state = { tags: [{ id: 'ui' }], notes: { 'a-plugin': '旧备注' }, meta: {} };

    const diff = diffPreset({ preset, plugins, state });
    assert.deepEqual(diff.toEnable, []);
    assert.deepEqual(diff.toDisable, ['a-plugin']);
    assert.deepEqual(diff.missing, ['gone-plugin']);
    assert.equal(diff.noteChanges.length, 1);
    assert.equal(diff.noteChanges[0].from, '旧备注');
    assert.equal(diff.noteChanges[0].to, '新备注');
    assert.equal(diff.tagChanges.length, 1);
    assert.ok(diff.total >= 3);
});

test('差异：状态一致时 total 为 0（界面据此禁用确认按钮）', () => {
    const preset = { id: 'p', name: 'x', data: { enabled: { 'a-plugin': true }, tags: { 'a-plugin': ['ops'] }, notes: {}, meta: {} } };
    const plugins = [plugin('a-plugin', true, ['ops'], 'manual')];
    const diff = diffPreset({ preset, plugins, state: { tags: [{ id: 'ops' }], notes: {}, meta: {} } });
    assert.equal(diff.total, 0);
    assert.deepEqual(diff.missing, []);
});

test('快照列表：去重、按创建时间倒序、脏数据丢弃', () => {
    const list = normalizePresets([
        { id: 'preset-a', name: 'A', createdAt: '2026-01-01T00:00:00.000Z', data: {} },
        { id: 'preset-b', name: 'B', createdAt: '2026-03-01T00:00:00.000Z', data: {} },
        { id: 'preset-a', name: 'A 重复', createdAt: '2026-02-01T00:00:00.000Z', data: {} },
        null,
        'nonsense',
    ]);
    assert.deepEqual(list.map((item) => item.name), ['B', 'A']);
});

/* ---------------- 更新检查 ---------------- */

test('版本比较：数字位按数值、正式版高于预发布、容忍 v 前缀', () => {
    assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
    assert.ok(compareVersions('1.0.0-rc.1', '1.0.0') < 0);
    assert.ok(compareVersions('v2.0.0', '1.99.99') > 0);
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
});

test('挑版本：优先正式版里最高的那个，不把预发布当默认升级目标', () => {
    const list = {
        status: 'listed',
        installed: '1.0.0',
        versions: [
            { version: '1.0.0', prerelease: false },
            { version: '1.2.0', prerelease: false },
            { version: '2.0.0-rc.1', prerelease: true },
        ],
    };
    const target = pickUpdateTarget(list, '1.0.0');
    assert.equal(target.ok, true);
    assert.equal(target.update, true);
    assert.equal(target.latest, '1.2.0');
});

test('挑版本：已是最新就明确说不用升，服务端拒绝就透传原因', () => {
    const upToDate = pickUpdateTarget({ status: 'listed', versions: [{ version: '1.2.0' }] }, '1.2.0');
    assert.deepEqual(upToDate, { ok: true, update: false, installed: '1.2.0', latest: '1.2.0' });

    const refused = pickUpdateTarget({ status: 'refused', problem: 'network', reason: '连不上 registry' }, '1.0.0');
    assert.equal(refused.ok, false);
    assert.equal(refused.problem, 'network');
    assert.equal(refused.reason, '连不上 registry');

    assert.equal(pickUpdateTarget({ status: 'listed', versions: [] }, '1.0.0').problem, 'not-found');
});

test('更新中心：宿主没给 pluginManager 时整块不可用，且不抛错', () => {
    const hub = new UpdateHub({ getManager: () => undefined });
    assert.equal(hub.available(), false);
    assert.equal(hub.status(), null);
    assert.equal(hub.cancel(), false);
    const started = hub.startCheck(['a-plugin']);
    assert.equal(started.ok, false);
    assert.equal(started.code, 'unavailable');
});

test('更新中心：同一时刻只跑一个任务，第二次直接回 busy', () => {
    const hub = new UpdateHub({ getManager: () => ({ listBundles: async () => [], listVersions: async () => ({ status: 'listed', versions: [] }) }) });
    assert.equal(hub.available(), true);
    const first = hub.startCheck(['a-plugin']);
    assert.equal(first.ok, true);
    assert.equal(first.job.running, true);

    const second = hub.startCheck(['a-plugin']);
    assert.equal(second.ok, false);
    assert.equal(second.code, 'busy');
    hub.cancel();
});
