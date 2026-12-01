import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * 这一组不跑组件，只做源码约束：
 *
 * 「选中」这个状态在界面里有三处（顶部标签卡、展开区的标签选择器、
 * 「按标签分组」开关）。历史上有过三种画法 —— 一处只改字色、一处拿
 * 标签自己的颜色当描边、一处只加淡底 —— 结果同一个「已选中」三种长相，
 * 灰标签（slate）被选中时描边和默认描边几乎分不出来。
 *
 * 所以这里钉死：三处必须共用同一个样式对象，并且都带勾。
 * 以后加新的可选中的 chip，也请走这一套。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8');

/** 取某个函数的源码体，用大括号配对找结尾（避免手写行号，改代码不会失效）。 */
function bodyOf(name) {
    const head = source.indexOf(`function ${name}(`);
    assert.ok(head >= 0, `lib/client.js 里必须有 ${name}`);
    // 先跨过参数表：形参本身可能带 { ... } 解构，不能直接找第一个 '{'。
    let i = source.indexOf('(', head);
    let parens = 0;
    for (; i < source.length; i += 1) {
        if (source[i] === '(') parens += 1;
        else if (source[i] === ')') {
            parens -= 1;
            if (parens === 0) break;
        }
    }
    const start = source.indexOf('{', i);
    let depth = 0;
    for (let j = start; j < source.length; j += 1) {
        if (source[j] === '{') depth += 1;
        else if (source[j] === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(start, j + 1);
        }
    }
    throw new Error(`${name} 的大括号没有闭合`);
}

test('三处可选中控件共用同一个选中样式对象', () => {
    for (const name of ['TagChips', 'TagPicker', 'FilterBar']) {
        assert.match(bodyOf(name), /S\.chipOn/, `${name} 的选中态必须用 S.chipOn`);
    }
});

test('旧的三种选中画法已清掉，不留回退隐患', () => {
    for (const dead of ['S.tagCardActive', 'S.chipActive']) {
        assert.equal(source.includes(dead), false, `${dead} 已被 S.chipOn 取代，不该再出现`);
    }
    assert.equal(source.includes('tagCardActive:'), false, 'tagCardActive 样式定义应已删除');
    assert.equal(source.includes('chipActive:'), false, 'chipActive 样式定义应已删除');
});

test('选中态自带勾，且勾的占位宽度固定（点来点去不会抖）', () => {
    const tick = bodyOf('Tick');
    assert.match(tick, /✓/, 'Tick 要渲染勾');
    assert.match(tick, /"aria-hidden": true/, '勾只是视觉提示，别让读屏念出来');

    const style = source.match(/tick: \{[^}]*\}/);
    assert.ok(style, 'S.tick 必须存在');
    assert.match(style[0], /width: "11px"/, '勾要有固定宽度，未选中时也占着位置');
});

test('带勾的三个地方都用 Tick，而不是手拼的 "✓ " 字符串', () => {
    for (const name of ['TagChips', 'TagPicker', 'FilterBar']) {
        const body = bodyOf(name);
        assert.match(body, /h\(Tick,/, `${name} 要用 Tick 组件`);
        assert.equal(body.includes('"✓'), false, `${name} 不该再手拼勾字符`);
        assert.equal(body.includes('✓ '), false, `${name} 不该再手拼勾字符`);
    }
});

test('「全部」与「未分类」不是标签，不挂颜色点；真标签才带色点', () => {
    const chips = bodyOf('TagChips');
    // 「全部」那一行必须传 null（＝不画点），而不是一个假装成标签的灰色。
    assert.match(chips, /card\("__all", t\("filter\.all"\), total, null,/, '「全部」不该有颜色点');
    assert.match(chips, /color === null \? null :/, '卡片按 color 是否为 null 决定画不画点');
});

test('勾排在颜色点之前 —— 三处的勾在同一列，眼睛不用换位置找', () => {
    for (const name of ['TagChips', 'TagPicker']) {
        const body = bodyOf(name);
        const tickAt = body.indexOf('h(Tick,');
        const dotAt = body.indexOf('S.tagDot');
        assert.ok(tickAt >= 0 && dotAt >= 0, `${name} 应该同时有勾与色点`);
        assert.ok(tickAt < dotAt, `${name} 里勾必须排在色点前面`);
    }
});
