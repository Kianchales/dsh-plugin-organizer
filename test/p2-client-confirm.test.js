import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * P2 客户端确认类回归：
 *   · 组头「整组启停」必须先确认（修复前点一下立刻 bulkToggle）；
 *   · 预设快照删除必须先确认（修复前点一下立刻 DELETE）；
 *   · 批量「替换标签」在作用于多个插件时必须先确认（修复前直接覆盖）；
 *   · /state 拉取要按请求序号丢弃过期响应（修复前慢的旧响应会盖掉新响应）。
 *
 * GroupHeader 是唯一能低成本挂载的组件（只依赖 useState），其余用源码断言守住
 * 「父项不直接执行」这条不变量。
 */

const SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

/** 从源码里按大括号配对抽出 `function name(...) { ... }`，带引号感知。 */
function extractFunction(source, name) {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `client.js 里必须有 function ${name}`);
    const open = source.indexOf('{', source.indexOf(')', start));
    let depth = 0;
    let quote = '';
    for (let i = open; i < source.length; i += 1) {
        const ch = source[i];
        if (quote !== '') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '{') depth += 1;
        else if (ch === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(start, i + 1);
        }
    }
    throw new Error(`function ${name} 的大括号不配对`);
}

const t = (key) => {
    const dict = {
        'group.count': '未启用 {off}/{total}',
        'group.expand': '展开',
        'group.collapse': '收起',
        'group.toggleAll': '整组启停',
        'tag.none': '未分类',
        'menu.tagHint': '右键管理这个标签',
        'bulk.confirmTitle': '确认{action}这 {n} 个插件？',
        'bulk.confirmBody': '这 {n} 个插件会一次改完，只备份一份原文件。',
        'bulk.confirmOk': '确认{action}',
        'confirm.cancel': '取消',
        enable: '启用',
        disable: '停用',
    };
    return dict[key] ?? key;
};

function mountGroupHeader(onToggleAll) {
    const source = extractFunction(SRC, 'GroupHeader');
    const hooks = [];
    let slot = 0;
    let tree = null;
    const React = {
        useState(initial) {
            const index = slot;
            slot += 1;
            if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
            return [hooks[index], (value) => {
                hooks[index] = value;
                draw();
            }];
        },
    };
    const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() });
    const S = {
        groupHeader: {}, groupBadge: {}, linkButton: {}, faint: {}, button: {},
        buttonPrimary: {}, confirm: {},
    };
    const C = { muted: '#8a8a8a' };
    // eslint-disable-next-line no-new-func
    const GroupHeader = new Function('React', 'h', 'S', 'C', 't', `${source}\nreturn GroupHeader;`)(React, h, S, C, t);
    const mods = [{ name: 'a-plugin', enabled: true }, { name: 'b-plugin', enabled: true }];
    const props = {
        tag: { id: 'ops', name: '运维', color: '#4caf7d' },
        mods,
        t,
        busy: false,
        collapsed: false,
        onCollapse: () => {},
        onToggleAll,
        trigger: null,
    };
    function draw() {
        slot = 0;
        tree = GroupHeader(props);
    }
    draw();
    return {
        get tree() { return tree; },
        mods,
    };
}

function texts(node, out = []) {
    if (typeof node === 'string') { out.push(node); return out; }
    if (node === null || node === undefined) return out;
    for (const child of node.children ?? []) texts(child, out);
    return out;
}

function findButton(node, label) {
    if (node === null || node === undefined || typeof node === 'string') return null;
    if (node.type === 'button' && texts(node).join('') === label) return node;
    for (const child of node.children ?? []) {
        const hit = findButton(child, label);
        if (hit !== null) return hit;
    }
    return null;
}

const flatText = (node) => texts(node).join(' ');

test('组头整组启停：点第一下只展开确认条，不调用 onToggleAll', () => {
    const calls = [];
    const view = mountGroupHeader((mods, enabled) => calls.push([mods.length, enabled]));
    // 修复前这个按钮直接 onToggleAll(mods, true)，点一下整组就被改了。
    const starter = findButton(view.tree, '停用');
    assert.ok(starter, '应有一个「停用」按钮');
    starter.props.onClick();
    assert.deepEqual(calls, [], '确认之前不能发写请求');
    assert.match(flatText(view.tree), /确认停用这 2 个插件/);
    assert.ok(findButton(view.tree, '取消'), '确认条要能取消');
});

test('组头整组启停：确认后才发一次批量启停，且动作方向正确', () => {
    const calls = [];
    const view = mountGroupHeader((mods, enabled) => calls.push([mods.length, enabled]));
    findButton(view.tree, '停用').props.onClick();
    findButton(view.tree, '确认停用').props.onClick();
    assert.deepEqual(calls, [[2, false]]);
    // 确认条收起，按钮回到常态
    assert.ok(findButton(view.tree, '停用'));
    assert.equal(findButton(view.tree, '确认停用'), null);
});

test('组头整组启停：点「取消」什么都不发生', () => {
    const calls = [];
    const view = mountGroupHeader((mods, enabled) => calls.push([mods.length, enabled]));
    findButton(view.tree, '停用').props.onClick();
    findButton(view.tree, '取消').props.onClick();
    assert.deepEqual(calls, []);
    assert.equal(findButton(view.tree, '确认停用'), null);
});

test('预设删除：删除按钮先进入待确认，真正的 DELETE 在确认分支之后', () => {
    // 修复前点一下「删除」就直接 api.preset("delete")，快照没有撤销入口。
    const guard = SRC.indexOf('deletingId === preset.id');
    const remove = SRC.indexOf('api.preset("delete"');
    assert.ok(guard >= 0, '缺少删除确认状态');
    assert.ok(remove > guard, 'DELETE 调用必须落在确认分支里');
    assert.match(SRC, /setDeletingId\(preset\.id\)/, '第一次点击只设置待确认 id');
    assert.match(SRC, /"preset\.deleteConfirm"/, '确认文案要单独有词条');
    assert.match(SRC, /tt\(t, "preset\.deleteConfirm"\)/, '确认按钮要念出快照名字');
});

test('批量替换标签：多于一个插件时先弹确认，确认后才 replace', () => {
    // 修复前 replace 直接 onTags，一次覆盖掉整批插件原有标签。
    assert.match(SRC, /if \(mode === "replace" && names\.length > 1\)/);
    assert.match(SRC, /setPendingReplace\(true\)/);
    assert.match(SRC, /confirmReplace/);
    assert.match(SRC, /"bulk\.replaceConfirmBody"/);
});

test('/state 拉取按序号丢弃过期响应', () => {
    // 修复前两个并发 getState 谁后返回谁生效，慢的旧响应会覆盖新数据。
    assert.match(SRC, /const requestSeq = React\.useRef\(0\)/);
    assert.match(SRC, /const seq = \+\+requestSeq\.current;/);
    assert.match(SRC, /if \(seq !== requestSeq\.current\) return;/);
    assert.match(SRC, /if \(alive && seq === requestSeq\.current\)/);
});
