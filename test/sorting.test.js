import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 排序与序号的回归约束。
 *
 * 这一块最容易在后续改动里被悄悄改坏，所以把三条语义钉死：
 *   1. **序号 = 手工顺序里的位次**，按列排序不会改变它；
 *   2. 按列排序是**只读视图**：不改入参、同值保持原顺序（稳定）；
 *   3. 分组拖拽只重排**该组成员占的槽位**，组外插件一格不动。
 */

const SOURCE = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

/** 按 `<sorting>` 抽屉抽源码求值 —— 测的是浏览器真正跑的那一份。 */
function loadSorting() {
    const start = SOURCE.indexOf('/* <sorting> */');
    const end = SOURCE.indexOf('/* </sorting> */');
    assert.ok(start > 0 && end > start, '找不到 <sorting> 抽屉');
    const body = SOURCE.slice(start, end);
    const factory = new Function(
        'displayNameOf',
        `${body}
         return { SORT_KEYS, sortPlugins, rankByManual, nextSortState, spliceMembers };`,
    );
    return factory((plugin, lang) => {
        const localized = plugin.nameLocalized ?? {};
        return localized[lang] || plugin.displayName || plugin.name;
    });
}

const rows = [
    { name: 'dsh-context', displayName: '上下文', author: 'DSH 内置' },
    { name: 'dsh-cost-meter', displayName: '费用计量', author: 'Community' },
    { name: 'dshmarket', displayName: '插件市场', author: 'DSH Market' },
    { name: 'cc-safety-net', displayName: '安全网', author: 'Community' },
];

test('顺序号：按传入顺序编 1..N，与显示无关', () => {
    const { rankByManual } = loadSorting();
    const rank = rankByManual(rows);
    assert.equal(rank.get('dsh-context'), 1);
    assert.equal(rank.get('dshmarket'), 3);
    assert.equal(rank.get('cc-safety-net'), 4);
    assert.equal(rank.size, 4);
    assert.equal(rankByManual([]).size, 0);
});

test('列排序：升序 / 降序，中文按拼音', () => {
    const { sortPlugins } = loadSorting();
    const asc = sortPlugins(rows, 'name', 1, 'zh').map((row) => row.name);
    const desc = sortPlugins(rows, 'name', -1, 'zh').map((row) => row.name);
    assert.deepEqual(desc, [...asc].reverse());
    assert.ok(asc.length === 4 && new Set(asc).size === 4);
});

test('列排序：包名与作者各按自己的字段', () => {
    const { sortPlugins } = loadSorting();
    const byPackage = sortPlugins(rows, 'package', 1, 'en').map((row) => row.name);
    assert.deepEqual(byPackage, ['cc-safety-net', 'dsh-context', 'dsh-cost-meter', 'dshmarket']);
    const byAuthor = sortPlugins(rows, 'author', 1, 'en').map((row) => [row.name, row.author]);
    // 修复前这里只断言「排序前后的作者多重集相等」（两边各自 sort 再比）：
    // 作者列根本没排序、或者顺序整体乱掉，这条都能通过。现在钉死精确顺序，
    // 同值（两个 Community）必须保持传入顺序，中文作者排在拉丁作者之后。
    assert.deepEqual(byAuthor, [
        ['dsh-cost-meter', 'Community'],
        ['cc-safety-net', 'Community'],
        ['dshmarket', 'DSH Market'],
        ['dsh-context', 'DSH 内置'],
    ]);
    const desc = sortPlugins(rows, 'author', -1, 'en').map((row) => row.name);
    assert.deepEqual(desc, ['dsh-context', 'dshmarket', 'dsh-cost-meter', 'cc-safety-net'], '降序也要稳定');
});

test('列排序：不改入参，且同值时保持手工顺序（稳定）', () => {
    const { sortPlugins } = loadSorting();
    const snapshot = rows.map((row) => row.name);
    const sorted = sortPlugins(rows, 'author', 1, 'en');
    assert.deepEqual(rows.map((row) => row.name), snapshot, '入参不能被改');
    assert.notEqual(sorted, rows, '应返回新数组');

    const same = [
        { name: 'a', displayName: '同名', author: '' },
        { name: 'b', displayName: '同名', author: '' },
        { name: 'c', displayName: '同名', author: '' },
    ];
    assert.deepEqual(sortPlugins(same, 'name', 1, 'zh').map((row) => row.name), ['a', 'b', 'c']);
});

test('列排序：认不出的键原样返回（等于手工顺序）', () => {
    const { sortPlugins } = loadSorting();
    assert.deepEqual(sortPlugins(rows, '', 1, 'zh'), rows);
    assert.deepEqual(sortPlugins(rows, 'nope', -1, 'zh'), rows);
    assert.deepEqual(sortPlugins(null, 'name', 1, 'zh'), []);
});

test('表头点击循环：升序 → 降序 → 回到手工顺序', () => {
    const { nextSortState } = loadSorting();
    assert.deepEqual(nextSortState('', 1, 'name'), { sortKey: 'name', sortDir: 1 });
    assert.deepEqual(nextSortState('name', 1, 'name'), { sortKey: 'name', sortDir: -1 });
    assert.deepEqual(nextSortState('name', -1, 'name'), { sortKey: '', sortDir: 1 });
    assert.deepEqual(nextSortState('name', 1, 'author'), { sortKey: 'author', sortDir: 1 });
});

test('分组拖拽：只重排该组占的槽位，组外一格不动', () => {
    const { spliceMembers } = loadSorting();
    const all = ['a', 'x', 'b', 'y', 'c'];
    const members = ['a', 'b', 'c'];
    const next = spliceMembers(all, members, ['c', 'a', 'b']);
    assert.deepEqual(next, ['c', 'x', 'a', 'y', 'b']);
    assert.deepEqual(spliceMembers(all, members, members), all, '顺序没变时应是原样');
});

test('序号列与排序接线（源码约束）', () => {
    assert.ok(
        SOURCE.includes('const rank = rankByManual(visible);') &&
        SOURCE.includes('const rank = rankByManual(bucket.mods);'),
        '平铺与分组两种视图都要按手工顺序算序号',
    );
    assert.ok(
        SOURCE.includes('sortPlugins(visible, sortKey, sortDir, lang)') &&
        SOURCE.includes('sortPlugins(bucket.mods, sortKey, sortDir, lang)'),
        '两种视图都要用同一个 sortPlugins',
    );
    assert.ok(
        SOURCE.includes('const dragEnabled = drag !== undefined && drag !== null && sortKey === "";'),
        '按列排序时不应再允许拖拽（落点没有确定含义）',
    );
    assert.ok(
        SOURCE.includes('index: seq,'),
        'PluginCard 必须收到序号',
    );
});

test('序号列在表格最前面（表头与行同一种列宽）', () => {
    const grid = '28px 16px 10px minmax(96px, 150px)';
    const found = SOURCE.split('gridTemplateColumns: "').filter((chunk) => chunk.startsWith(grid));
    assert.equal(found.length, 2, `表头与行必须都是同一套列宽且以序号列开头，实际 ${found.length} 处`);
});
