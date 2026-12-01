import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TAG_COLORS, DEFAULT_TAGS, normalizeTagColor, normalizeTagEntry } from '../lib/store.js';

/**
 * 颜色只影响显示，但它是用户输入（界面调色板、agent 工具、POST /tag 都能传），
 * 所以按白名单收口：认调色板里的 id 名或调色板里的 hex，其余一律回落到默认灰。
 * 这些用例锁的就是「不能借颜色字段把任意字符串写进 state.json」。
 */

const DEFAULT = '#8a8a8a';

test('TAG_COLORS：调色板结构自洽（id/hex 唯一且合法）', () => {
    assert.ok(Array.isArray(TAG_COLORS) && TAG_COLORS.length > 0);

    const ids = TAG_COLORS.map((c) => c.id);
    const hexes = TAG_COLORS.map((c) => c.hex);

    assert.equal(new Set(ids).size, ids.length, 'id 不能重复');
    assert.equal(new Set(hexes).size, hexes.length, 'hex 不能重复，否则选色无法区分');
    for (const color of TAG_COLORS) {
        assert.match(color.id, /^[a-z]+$/, `${color.id} 应是纯小写字母`);
        assert.match(color.hex, /^#[0-9a-f]{6}$/, `${color.id} 的 hex 应是小写六位`);
    }
    assert.ok(ids.includes('slate'), '兜底色 slate 必须在调色板里');
    assert.equal(TAG_COLORS.find((c) => c.id === 'slate').hex, DEFAULT);
});

test('normalizeTagColor：认调色板 id 名，大小写与空白都容忍', () => {
    assert.equal(normalizeTagColor('blue'), '#4c8dff');
    assert.equal(normalizeTagColor('  Blue  '), '#4c8dff');
    assert.equal(normalizeTagColor('RED'), '#e5484d');
});

test('normalizeTagColor：认调色板内的 hex，大小写不敏感', () => {
    assert.equal(normalizeTagColor('#4c8dff'), '#4c8dff');
    assert.equal(normalizeTagColor('#4C8DFF'), '#4c8dff', '大写 hex 应被规整成小写');
    assert.equal(normalizeTagColor('#E5484D'), '#e5484d');
});

test('normalizeTagColor：白名单之外的一切都回落默认灰', () => {
    assert.equal(normalizeTagColor('#123456'), DEFAULT, '合法 hex 但不在调色板里 → 不认');
    assert.equal(normalizeTagColor('chartreuse'), DEFAULT);
    assert.equal(normalizeTagColor('rgb(1,2,3)'), DEFAULT);
    assert.equal(normalizeTagColor('red; background: url(x)'), DEFAULT, '注入尝试必须被吞掉');
    assert.equal(normalizeTagColor(''), DEFAULT);
    assert.equal(normalizeTagColor(null), DEFAULT);
    assert.equal(normalizeTagColor(undefined), DEFAULT);
    assert.equal(normalizeTagColor(42), DEFAULT);
    assert.equal(normalizeTagColor({ hex: '#4c8dff' }), DEFAULT, '对象不该被当颜色');
});

test('normalizeTagEntry：颜色缺失或非法都补成默认灰，其余字段照常规整', () => {
    const entry = normalizeTagEntry({ id: 'ops', name: '运维' });
    assert.equal(entry.id, 'ops');
    assert.equal(entry.name, '运维');
    assert.equal(entry.color, DEFAULT, '没给颜色要给兜底，不能留 undefined 让界面自己猜');

    const recolored = normalizeTagEntry({ id: 'ops', name: '运维', color: 'teal' });
    assert.equal(recolored.color, '#2f9e9e');

    const bad = normalizeTagEntry({ id: 'ops', name: '运维', color: 'nope' });
    assert.equal(bad.color, DEFAULT);
});

test('DEFAULT_TAGS 的颜色必须都在调色板内（否则重启后颜色全被降级成灰）', () => {
    const palette = new Set(TAG_COLORS.map((color) => color.hex));
    for (const tag of DEFAULT_TAGS) {
        assert.ok(palette.has(tag.color), `默认标签 ${tag.id} 的颜色 ${tag.color} 不在 TAG_COLORS 白名单里`);
        // 走一遍真实的读盘路径：规整之后颜色必须原样保留，不能变成兜底灰。
        assert.equal(normalizeTagColor(tag.color), tag.color);
        assert.equal(normalizeTagEntry({ id: tag.id, name: tag.name, color: tag.color }).color, tag.color);
    }
    assert.equal(new Set(DEFAULT_TAGS.map((tag) => tag.id)).size, DEFAULT_TAGS.length, 'tag id 不能重复');
});

test('旧版本的默认色被迁移到调色板，而不是刷成灰（升级不丢颜色）', () => {
    // 0.2.0 及更早版本的 state.json 里可能是这几个值。
    assert.equal(normalizeTagColor('#3a6ea5'), '#4c8dff', '旧 mcp 蓝 → blue');
    assert.equal(normalizeTagColor('#b4483f'), '#e5484d', '旧 market 砖红 → red');
    assert.equal(normalizeTagColor('#4a8f3c'), '#4caf7d', '旧 ops 绿 → emerald');
    // 迁移结果必须自身合法，否则读一次降一级、越读越灰。
    for (const legacy of ['#3a6ea5', '#b4483f', '#4a8f3c']) {
        const once = normalizeTagColor(legacy);
        assert.equal(normalizeTagColor(once), once, `迁移结果 ${once} 必须是不动点`);
    }
    // 任意不在白名单里的颜色仍然回落灰，不能被迁移表放过。
    assert.equal(normalizeTagColor('#123456'), DEFAULT);
});

