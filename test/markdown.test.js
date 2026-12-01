import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 备案清单导出（`buildMarkdown`）的单元测试。
 *
 * 和 grouping.test.js 一样：按源码里的 `<markdown>` 标记把函数原文抽出来跑，
 * 测的是浏览器里真正会执行的那份代码。
 */

const SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

function loadBuildMarkdown() {
    const start = SRC.indexOf('/* <markdown>');
    const end = SRC.indexOf('/* </markdown> */');
    assert.ok(start >= 0 && end > start, 'client.js 里必须保留 <markdown> 标记');
    const source = SRC.slice(start, end);
    assert.match(source, /function buildMarkdown\(/, '<markdown> 段里必须有 buildMarkdown');
    // eslint-disable-next-line no-new-func
    return new Function(`${source}\nreturn buildMarkdown;`)();
}

const buildMarkdown = loadBuildMarkdown();

/** 与真实字典同形的极简 t()：只覆盖这几个 key。 */
const t = (key) => ({
    'badge.builtin': '随 DSH 安装',
    'status.enabled': '已启用',
    'status.disabledByYou': '已停用',
    'tag.none': '未分类',
}[key] ?? key);

const TAGS = [
    { id: 'ops', name: '运维' },
    { id: 'ui', name: '界面' },
];

test('按标签分组输出，组标题带计数', () => {
    const md = buildMarkdown({
        profile: { dir: 'C:\\p', pluginCount: 2 },
        plugins: [
            { name: 'a', displayName: '甲', tags: ['ops'], enabled: true },
            { name: 'b', displayName: '乙', tags: ['ops'], enabled: true },
            { name: 'c', displayName: '丙', tags: ['ui'], enabled: true },
        ],
    }, TAGS, t);

    assert.match(md, /^# 插件备案清单$/m);
    assert.match(md, /^## 运维（2）$/m);
    assert.match(md, /^## 界面（1）$/m);
    assert.match(md, /`a`/, '必须带上包名，备案清单靠它定位');
});

test('未分类单独成组，且计数正确', () => {
    const md = buildMarkdown({
        profile: { dir: 'C:\\p' },
        plugins: [{ name: 'lonely', displayName: '孤儿', tags: [], enabled: true }],
    }, TAGS, t);
    assert.match(md, /^## 未分类（1）$/m);
    assert.doesNotMatch(md, /^## 运维/m, '空组不该出现');
});

test('多标签插件在每个组里各出现一次（是清单不是归属）', () => {
    const md = buildMarkdown({
        profile: { dir: 'C:\\p' },
        plugins: [{ name: 'multi', displayName: '多面手', tags: ['ops', 'ui'], enabled: true }],
    }, TAGS, t);
    assert.equal(md.match(/`multi`/g).length, 2, '两个组各出现一次');
});

test('内置插件标「随 DSH 安装」，普通插件标启用状态', () => {
    const md = buildMarkdown({
        profile: { dir: 'C:\\p' },
        plugins: [
            { name: 'built-in', displayName: '内置', tags: ['ops'], builtin: true },
            { name: 'third', displayName: '第三方', tags: ['ops'], enabled: false },
        ],
    }, TAGS, t);
    assert.match(md, /内置.*随 DSH 安装/);
    assert.match(md, /第三方.*已停用/);
});

test('备注与说明作为子项附在插件下（都在时两行都在）', () => {
    const md = buildMarkdown({
        profile: { dir: 'C:\\p' },
        plugins: [{
            name: 'x', displayName: '某插件', tags: [], enabled: true,
            note: '别停它', description: '干活的',
        }],
    }, TAGS, t);
    assert.match(md, /^ {2}- 备注：别停它$/m);
    assert.match(md, /^ {2}- 说明：干活的$/m);
});

test('没有 displayName 时回退用包名；没有 version/author 时不出现空位', () => {
    const md = buildMarkdown({
        profile: { dir: 'C:\\p' },
        plugins: [{ name: 'raw-name', tags: [], enabled: true }],
    }, TAGS, t);
    assert.match(md, /\*\*raw-name\*\* `raw-name`/);
    assert.doesNotMatch(md, /·\s*—/, '没有作者时不该留一个孤零零的间隔点');
});

test('空清单也能生成（只有标题与说明，不崩）', () => {
    const md = buildMarkdown({ profile: { dir: 'C:\\p' }, plugins: [] }, TAGS, t);
    assert.match(md, /^# 插件备案清单$/m);
    assert.doesNotMatch(md, /^## /m, '没有插件时不该有任何分组标题');
});

test('profile 缺失时不写 profile 行', () => {
    const md = buildMarkdown({ plugins: [{ name: 'a', tags: [], enabled: true }] }, TAGS, t);
    assert.doesNotMatch(md, /profile：/);
});
