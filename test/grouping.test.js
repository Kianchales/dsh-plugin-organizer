import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 分组逻辑的单元测试。
 *
 * `lib/client.js` 是浏览器侧的老式打包（`window.__ModuleLoader__.load`），没法直接 import，
 * 所以这里按源码里的 `<grouping>` 标记把那段函数原文抽出来求值 —— 测的是真代码，
 * 不是复制品。改动那段代码时若破坏了「自包含」约定，这里会直接报错。
 */

const SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

function loadBucketByTag() {
    const start = SRC.indexOf('/* <grouping>');
    const end = SRC.indexOf('/* </grouping> */');
    assert.ok(start >= 0 && end > start, 'client.js 里必须保留 <grouping> 标记');
    const source = SRC.slice(start, end);
    assert.match(source, /function bucketByTag\(/, '<grouping> 段里必须有 bucketByTag');
    // eslint-disable-next-line no-new-func
    return new Function(`${source}\nreturn bucketByTag;`)();
}

const bucketByTag = loadBucketByTag();

const TAGS = [
    { id: 'mcp', name: 'MCP' },
    { id: 'ops', name: '运维' },
    { id: 'ui', name: '界面' },
];

const ids = (buckets) => buckets.map((bucket) => bucket.key);
const names = (bucket) => bucket.mods.map((plugin) => plugin.name);

test('未分类永远是第一组，key 为空串', () => {
    const buckets = bucketByTag([
        { name: 'has-tag', tags: ['ops'] },
        { name: 'no-tag', tags: [] },
    ], TAGS);
    assert.equal(buckets[0].key, '', '未分类必须在最前');
    assert.deepEqual(names(buckets[0]), ['no-tag']);
});

test('其余按注册表顺序，空组不出', () => {
    const buckets = bucketByTag([
        { name: 'a', tags: ['ui'] },
        { name: 'b', tags: ['mcp'] },
    ], TAGS);
    assert.deepEqual(ids(buckets), ['mcp', 'ui'], '空组 ops 不该出现，顺序跟注册表走');
});

test('多标签插件在每个组里各出现一次（分组是视图不是归属）', () => {
    const buckets = bucketByTag([
        { name: 'multi', tags: ['mcp', 'ops'] },
    ], TAGS);
    assert.deepEqual(ids(buckets), ['mcp', 'ops']);
    for (const bucket of buckets) assert.deepEqual(names(bucket), ['multi']);
});

test('挂着已删除标签的插件进 __orphan 组，绝不让插件消失', () => {
    const buckets = bucketByTag([
        { name: 'ghost', tags: ['tag-was-deleted'] },
    ], TAGS);
    assert.deepEqual(ids(buckets), ['__orphan']);
    assert.deepEqual(names(buckets[0]), ['ghost']);
});

test('每个插件都至少出现在一个组里（不漏人是本函数的核心承诺）', () => {
    const plugins = [
        { name: 'p1', tags: [] },
        { name: 'p2', tags: ['ops'] },
        { name: 'p3', tags: ['mcp', 'ui'] },
        { name: 'p4', tags: ['gone'] },
        { name: 'p5' }, // tags 字段都没有，当作未分类
    ];
    const buckets = bucketByTag(plugins, TAGS);
    const seen = new Set(buckets.flatMap((bucket) => names(bucket)));
    for (const plugin of plugins) assert.ok(seen.has(plugin.name), `${plugin.name} 从分组结果里消失了`);
});

test('空输入与非法输入都返回空数组，不抛错', () => {
    assert.deepEqual(bucketByTag([], TAGS), []);
    assert.deepEqual(bucketByTag(null, TAGS), []);
    assert.deepEqual(bucketByTag(undefined, undefined), []);
    // 有插件但注册表为空：全部落到未分类或 orphan，仍然不漏。
    const buckets = bucketByTag([{ name: 'x', tags: ['nope'] }], []);
    assert.deepEqual(ids(buckets), ['__orphan']);
});
