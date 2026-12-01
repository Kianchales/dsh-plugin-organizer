import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reorderTags } from '../lib/store.js';

/**
 * 重排是「用户拖拽标签顺序」的落盘路径。
 * 它的危险点不是排序错，而是**丢标签** —— 界面传来过期快照时，
 * 某个标签可能不在 ids 里，一旦被丢掉，插件身上挂的该标签就变成孤儿。
 * 所以用例的重点是「宽松不丢」。
 */

const REGISTRY = [
    { id: 'mcp', name: 'MCP', color: '#4c8dff', order: 10 },
    { id: 'market', name: '市场', color: '#e5484d', order: 20 },
    { id: 'ui', name: '界面', color: '#7c5cff', order: 30 },
];

test('reorderTags：按 ids 顺序重排并重算 order', () => {
    const next = reorderTags(REGISTRY, ['ui', 'mcp', 'market']);
    assert.deepEqual(next.map((tag) => tag.id), ['ui', 'mcp', 'market']);
    assert.deepEqual(next.map((tag) => tag.order), [10, 20, 30]);
});

test('reorderTags：ids 里缺的标签补在末尾，绝不丢', () => {
    const next = reorderTags(REGISTRY, ['market']);
    assert.deepEqual(next.map((tag) => tag.id), ['market', 'mcp', 'ui'], '其余按原相对顺序补在后面');
    assert.equal(next.length, REGISTRY.length);
});

test('reorderTags：多余的/不存在的/非法 id 被忽略而不是报错', () => {
    const next = reorderTags(REGISTRY, ['ui', 'no-such-tag', 'BAD ID', 123, 'mcp']);
    assert.deepEqual(next.map((tag) => tag.id), ['ui', 'mcp', 'market']);
});

test('reorderTags：重复 id 只认第一次出现', () => {
    const next = reorderTags(REGISTRY, ['market', 'market', 'ui']);
    assert.deepEqual(next.map((tag) => tag.id), ['market', 'ui', 'mcp']);
});

test('reorderTags：空/非法入参时原样返回（顺序与 order 都不变）', () => {
    for (const bad of [[], null, undefined, 'nope', [null, 42]]) {
        const next = reorderTags(REGISTRY, bad);
        assert.deepEqual(next.map((tag) => tag.id), ['mcp', 'market', 'ui']);
        assert.deepEqual(next.map((tag) => tag.order), [10, 20, 30]);
    }
    assert.deepEqual(reorderTags(null, ['ui']), [], '注册表本身非法时返回空数组而不是抛错');
});

test('reorderTags：不改入参（纯函数）', () => {
    const snapshot = JSON.parse(JSON.stringify(REGISTRY));
    reorderTags(REGISTRY, ['ui', 'market', 'mcp']);
    assert.deepEqual(REGISTRY, snapshot, '入参必须原样不动');
});
