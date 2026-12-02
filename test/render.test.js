/**
 * 客户端渲染级的回归测试。
 *
 * 这些代码直接跑在浏览器里，没法 import —— 所以沿用 `test/grouping.test.js` 那套做法：
 * 按函数头做括号配对把源码原文抽出来，用 `new Function` 预置桩求值后再断言。
 * 好处是**测的就是浏览器真正执行的那一份**，不是重写一遍逻辑。
 *
 * 覆盖这一轮新增的三块纯显示逻辑：搜索高亮、行键盘导航、两个页签共用一个视图。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8');

/**
 * 从 `function NAME(` 开始做括号配对，切出整个函数定义。
 *
 * 先跨过形参表再找函数体的 `{` —— 形参里也可能有解构花括号，直接找第一个 `{` 会切错。
 */
function functionSource(name) {
    const marker = `function ${name}(`;
    const start = SOURCE.indexOf(marker);
    assert.ok(start >= 0, `源码里应有 ${name}`);
    const head = SOURCE.indexOf(') {', start);
    assert.ok(head >= 0, `${name} 的形参表应有收尾`);
    let depth = 0;
    let quote = '';
    for (let i = head + 2; i < SOURCE.length; i += 1) {
        const ch = SOURCE[i];
        if (quote !== '') {
            if (ch === '\\') i += 1;
            else if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '{') depth += 1;
        else if (ch === '}') {
            depth -= 1;
            if (depth === 0) return SOURCE.slice(start, i + 1);
        }
    }
    throw new Error(`${name} 的括号没有配对`);
}

/** 极简 h：只保留类型、props 与子节点，够断言用。 */
function makeH() {
    return (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) });
}

/** 把渲染出来的树拼成纯文本。 */
function textOf(node) {
    if (node === null || node === undefined || node === false) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    return node.children.map(textOf).join('');
}

/** 把树里所有 `<mark>` 的文字收集出来。 */
function marksOf(node, found = []) {
    if (node === null || node === undefined || typeof node !== 'object') return found;
    if (Array.isArray(node)) {
        for (const child of node) marksOf(child, found);
        return found;
    }
    if (node.type === 'mark') found.push(textOf(node));
    for (const child of node.children) marksOf(child, found);
    return found;
}

/** 抽出高亮相关的两个函数并求值。 */
function loadHighlight() {
    const body = [
        functionSource('splitHighlight'),
        functionSource('Highlight'),
        'return { splitHighlight, Highlight };',
    ].join('\n');
    const factory = new Function('h', 'React', 'S', body);
    return factory(makeH(), { Fragment: Symbol('Fragment') }, { mark: { background: 'rgba(0,0,0,0.3)' } });
}

/** 抽出键盘导航函数并求值（`document` 走全局，测试里临时替换）。 */
function loadRowKeys() {
    const body = [functionSource('withRowKeys'), 'return { withRowKeys };'].join('\n');
    const factory = new Function(body);
    return factory();
}

test('splitHighlight：大小写不敏感地切出命中段', () => {
    const { splitHighlight } = loadHighlight();
    assert.deepEqual(splitHighlight('Build Tools', 'tool'), [
        { text: 'Build ', hit: false },
        { text: 'Tool', hit: true },
        { text: 's', hit: false },
    ]);
});

test('splitHighlight：命中在开头或结尾时不留空段', () => {
    const { splitHighlight } = loadHighlight();
    assert.deepEqual(splitHighlight('abc', 'ab'), [
        { text: 'ab', hit: true },
        { text: 'c', hit: false },
    ]);
    assert.deepEqual(splitHighlight('abc', 'bc'), [
        { text: 'a', hit: false },
        { text: 'bc', hit: true },
    ]);
});

test('splitHighlight：多次命中全部标出', () => {
    const { splitHighlight } = loadHighlight();
    assert.deepEqual(splitHighlight('aaaa', 'aa'), [
        { text: 'aa', hit: true },
        { text: 'aa', hit: true },
    ]);
});

test('splitHighlight：没有命中 / 空查询 / 非字符串都回一整段原文', () => {
    const { splitHighlight } = loadHighlight();
    assert.deepEqual(splitHighlight('Build Tools', 'zzz'), [{ text: 'Build Tools', hit: false }]);
    assert.deepEqual(splitHighlight('Build Tools', '   '), [{ text: 'Build Tools', hit: false }]);
    assert.deepEqual(splitHighlight(undefined, 'a'), [{ text: '', hit: false }]);
});

test('splitHighlight：查询里的正则元字符按字面处理，不当模式', () => {
    const { splitHighlight } = loadHighlight();
    // 若误用正则，'a.b' 会命中 'axb'；按字面只应命中真正写着 a.b 的那一段。
    assert.deepEqual(splitHighlight('axb a.b', 'a.b'), [
        { text: 'axb ', hit: false },
        { text: 'a.b', hit: true },
    ]);
});

test('Highlight：命中才产生 <mark>，没命中原样输出', () => {
    const { Highlight } = loadHighlight();
    const hit = Highlight({ text: 'Build Tools', query: 'tool' });
    assert.deepEqual(marksOf(hit), ['Tool'], '只该标出命中那一段，且保留原文大小写');

    const missed = Highlight({ text: 'Build Tools', query: 'zzz' });
    assert.deepEqual(marksOf(missed), []);
    assert.equal(textOf(missed), 'Build Tools');
});

test('withRowKeys：补上 data-plugin-row 与默认 tabIndex，且不覆盖已有值', () => {
    const { withRowKeys } = loadRowKeys();
    const plain = withRowKeys({ style: { color: 'red' } }, 'dsh-context');
    assert.equal(plain['data-plugin-row'], 'dsh-context');
    assert.equal(plain.tabIndex, 0, '行要能用 Tab 走到');
    assert.deepEqual(plain.style, { color: 'red' }, '其余 props 原样保留');
    assert.equal(typeof plain.onKeyDown, 'function');

    const kept = withRowKeys({ tabIndex: -1 }, 'x');
    assert.equal(kept.tabIndex, -1, '别人显式给的 tabIndex 不该被覆盖');
});

test('withRowKeys：宿主先前处理过就不再抢键（defaultPrevented 短路）', () => {
    const { withRowKeys } = loadRowKeys();
    const calls = [];
    const props = withRowKeys({ onKeyDown: (event) => { calls.push(event.key); if (event.key === 'ArrowDown') event.defaultPrevented = true; } }, 'a');
    globalThis.document = { querySelectorAll: () => [] };
    try {
        const event = { key: 'ArrowDown', currentTarget: {}, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        props.onKeyDown(event);
        assert.deepEqual(calls, ['ArrowDown'], '宿主原来的 onKeyDown 必须仍然被调用');
        assert.equal(event.defaultPrevented, true);
    } finally {
        delete globalThis.document;
    }
});

test('withRowKeys：上下方向键在行之间移动焦点', () => {
    const { withRowKeys } = loadRowKeys();
    const focused = [];
    const rowA = { focus: () => focused.push('a') };
    const rowB = { focus: () => focused.push('b') };
    const rowC = { focus: () => focused.push('c') };
    globalThis.document = { querySelectorAll: () => [rowA, rowB, rowC] };
    const props = withRowKeys({}, 'b');
    try {
        const down = { key: 'ArrowDown', currentTarget: rowB, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        props.onKeyDown(down);
        assert.deepEqual(focused, ['c'], '向下一行');
        assert.equal(down.defaultPrevented, true, '焦点动了就别再让页面滚动');

        const up = { key: 'ArrowUp', currentTarget: rowB, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        props.onKeyDown(up);
        assert.deepEqual(focused, ['c', 'a'], '向上一行');
    } finally {
        delete globalThis.document;
    }
});

test('withRowKeys：到头了 / 不是方向键 / 当前行不在列表里都不动作', () => {
    const { withRowKeys } = loadRowKeys();
    const focused = [];
    const rowA = { focus: () => focused.push('a') };
    globalThis.document = { querySelectorAll: () => [rowA] };
    try {
        const beyond = { key: 'ArrowUp', currentTarget: rowA, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        withRowKeys({}, 'a').onKeyDown(beyond);
        assert.deepEqual(focused, [], '第一行再往上没有目标');
        assert.equal(beyond.defaultPrevented, false);

        const other = { key: 'ArrowDown', currentTarget: {}, defaultPrevented: false, preventDefault() {} };
        withRowKeys({}, 'a').onKeyDown(other);
        assert.deepEqual(focused, [], '当前行不在列表里就不猜位置');

        const typed = { key: 'a', currentTarget: rowA, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        withRowKeys({}, 'a').onKeyDown(typed);
        assert.deepEqual(focused, [], '普通按键不管');
        assert.equal(typed.defaultPrevented, false);
    } finally {
        delete globalThis.document;
    }
});

test('两个页签共用一个视图：OrganizerTab 只是薄包装，不再有第二份副本', () => {
    const tab = functionSource('OrganizerTab');
    assert.match(tab, /OrganizerView/, '页签入口该渲染公共视图');
    assert.match(tab, /variant: "tab"/, '并声明自己是页签形态');
    assert.equal((SOURCE.match(/function OrganizerTab\(/g) ?? []).length, 1, '只能有一处定义');

    // 公共视图必须按 variant 分流标题区，否则两个入口又会长回一样或各长一半。
    const view = functionSource('OrganizerView');
    assert.match(view, /variant === "section"/);
    assert.match(view, /TagManager/, '页签也要有标签管理');
    assert.match(view, /ExportPanel/, '页签也要有备案清单导出');
});

test('空列表与搜不到区分文案：插件个数为 0 时不说「没搜到」', () => {
    const groups = functionSource('renderPluginGroups');
    assert.match(groups, /t\(total === 0 \? "empty\.state" : "empty\.search"\)/);
});

test('筛选中的标签被删掉后自动复位，不留空列表死胡同', () => {
    const view = functionSource('OrganizerView');
    assert.match(view, /setActiveTag\(""\)/, '标签消失后要退回「全部」');
    assert.match(view, /tags\.some\(\(tag\) => tag\.id === activeTag\)/, '判断依据是注册表里还在不在');
});

test('勾选跨筛选保留时，把看不见的已选说清楚', () => {
    const view = functionSource('OrganizerView');
    assert.match(view, /hiddenSelected/);
    assert.match(view, /hiddenCount: hiddenSelected/, '要传给批量条');
    assert.equal((SOURCE.match(/"bulk\.pickedHidden"/g) ?? []).length, 3, 'zh/en 各一处定义、批量条一处使用');
});
