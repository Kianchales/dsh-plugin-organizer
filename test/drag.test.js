import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 拖拽重排是纯客户端逻辑，且在真实浏览器里很难自动测 —— 但它恰恰是最容易「看起来实现好了
 * 其实没反应」的地方（上一版用 HTML5 draggable 就是这样翻车的）。
 *
 * 这里用一套最小 hooks 运行时把 `usePointerReorder` 原样跑起来，再手工派发 pointer 事件，
 * 验证「按下 → 移动够距离 → 抬起」这条路真的会回调 onDrop、且各种边界（点控件、没动、
 * 跨 scope）都不会误触发。测的是浏览器真正会执行的那份代码。
 */

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLIENT = path.join(ROOT, 'lib', 'client.js');

function sourceOf() {
    const text = readFileSync(CLIENT, 'utf8');
    const start = text.indexOf('/* <dnd> */');
    const end = text.indexOf('/* </dnd> */');
    assert.ok(start >= 0 && end > start, 'lib/client.js 里一定要有 <dnd> 标记');
    return text.slice(start, end);
}

/** 最小 React：ref / state / effect 各一格，effect 按 deps 浅比较。 */
function makeReact() {
    const cells = [];
    let cursor = 0;
    let dirty = false;
    const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
        && left.length === right.length && left.every((value, index) => Object.is(value, right[index]));

    const React = {
        useRef(value) {
            const slot = cursor++;
            if (cells[slot] === undefined) cells[slot] = { value: { current: value } };
            return cells[slot].value;
        },
        useState(value) {
            const slot = cursor++;
            if (cells[slot] === undefined) cells[slot] = { value };
            const set = (next) => {
                const current = cells[slot].value;
                const resolved = typeof next === 'function' ? next(current) : next;
                if (Object.is(resolved, current)) return;
                cells[slot].value = resolved;
                dirty = true;
            };
            return [cells[slot].value, set];
        },
        useEffect(run, deps) {
            const slot = cursor++;
            const previous = cells[slot];
            const declared = deps === undefined ? null : [...deps];
            if (previous === undefined) {
                cells[slot] = { deps: declared, cleanup: run() };
                return;
            }
            if (declared === null || previous.deps === null || sameDeps(previous.deps, declared) !== true) {
                if (typeof previous.cleanup === 'function') previous.cleanup();
                previous.deps = declared;
                previous.cleanup = run();
            }
        },
    };
    return {
        React,
        begin() {
            cursor = 0;
            dirty = false;
        },
        isDirty: () => dirty,
    };
}

/** 搭一个只认识 addEventListener / elementFromPoint 的 window + document。 */
function makeEnv() {
    const listeners = new Map();
    const window = {
        addEventListener(type, handler) {
            const bucket = listeners.get(type) ?? [];
            bucket.push(handler);
            listeners.set(type, bucket);
        },
        removeEventListener(type, handler) {
            const bucket = listeners.get(type) ?? [];
            listeners.set(type, bucket.filter((item) => item !== handler));
        },
    };
    const document = {
        body: { style: {} },
        elementFromPoint: () => null,
    };
    const fire = (type, event) => {
        for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
    };
    return { window, document, fire, listeners };
}

/** 一个「格子」：只实现 closest 与 getAttribute。 */
function cell(scope, index) {
    const node = {
        getAttribute(name) {
            if (name === 'data-po-scope') return scope;
            if (name === 'data-po-drop') return String(index);
            return null;
        },
        closest(selector) {
            return selector === '[data-po-drop]' ? node : null;
        },
    };
    return node;
}

function build() {
    const hooks = makeReact();
    const env = makeEnv();
    const factory = new Function('React', 'document', 'window', `${sourceOf()}\nreturn usePointerReorder;`);
    const usePointerReorder = factory(hooks.React, env.document, env.window);

    const dropped = [];
    let rendered;
    const render = () => {
        hooks.begin();
        rendered = usePointerReorder((from, to, scope) => dropped.push({ from, to, scope }));
        return rendered;
    };
    const settle = () => {
        let guard = 0;
        while (hooks.isDirty() && guard < 10) {
            render();
            guard += 1;
        }
        return rendered;
    };

    render();
    return { render, settle, dropped, env, current: () => rendered };
}

const plainTarget = { closest: () => null };

test('拖拽：按下 → 移动够距离 → 抬起，会回调 onDrop', () => {
    const box = build();
    const row = box.current().handlers(2, '');
    assert.equal(row['data-po-drop'], '2', '每行要带自己的落点序号');
    assert.equal(row['data-po-scope'], '', '平铺视图的 scope 是空串');

    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = () => cell('', 5);
    box.env.fire('pointermove', { clientX: 40, clientY: 40 });
    box.settle();
    assert.equal(box.current().isOver(5, ''), true, '悬停到第 5 行时应当给出插入提示');
    assert.equal(box.current().isDragging(2, ''), true, '起点行要能标记成「正在被拖」');

    box.env.fire('pointerup', {});
    assert.deepEqual(box.dropped, [{ from: 2, to: 5, scope: '' }]);
    box.settle();
    assert.equal(box.current().isOver(5, ''), false, '抬起后提示要清掉');
});

test('拖拽：移动距离不到阈值时不算拖，抬起也不落盘', () => {
    const box = build();
    const row = box.current().handlers(1, '');
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = () => cell('', 4);
    box.env.fire('pointermove', { clientX: 2, clientY: 1 });
    box.settle();
    assert.equal(box.current().isOver(4, ''), false, '没超过阈值不该进入拖拽态');
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0, '没真正拖动就不该重排');
});

test('拖拽：点在控件（勾选框 / 按钮 / 输入框）上不抢手势', () => {
    const box = build();
    const row = box.current().handlers(0, '');
    const control = { closest: (selector) => (selector === 'input,button,select,textarea,a,label' ? {} : null) };
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: control });
    box.env.document.elementFromPoint = () => cell('', 3);
    box.env.fire('pointermove', { clientX: 50, clientY: 50 });
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0, '点控件不该触发重排');
});

test('拖拽：跨 scope（另一个分组）不落点', () => {
    const box = build();
    const row = box.current().handlers(1, 'group-a');
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = () => cell('group-b', 0);
    box.env.fire('pointermove', { clientX: 40, clientY: 40 });
    box.settle();
    assert.equal(box.current().isOver(0, 'group-b'), false, '不同分组的行不该亮插入提示');
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0);
});

test('拖拽：落回自己身上不产生重排', () => {
    const box = build();
    const row = box.current().handlers(3, '');
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = () => cell('', 3);
    box.env.fire('pointermove', { clientX: 40, clientY: 40 });
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0);
});

test('拖拽：指针底下不是行（悬空）时没有落点', () => {
    const box = build();
    const row = box.current().handlers(2, '');
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = () => null;
    box.env.fire('pointermove', { clientX: 40, clientY: 40 });
    box.settle();
    assert.equal(box.current().isDragging(2, ''), true);
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0);
});

test('拖拽：卸载时把 window 上的监听摘干净', () => {
    const env = makeEnv();
    const cleanups = [];
    const fake = {
        useRef: (value) => ({ current: value }),
        useState: (value) => [value, () => {}],
        useEffect: (run) => {
            cleanups.push(run());
        },
    };
    const factory = new Function('React', 'document', 'window', `${sourceOf()}\nreturn usePointerReorder;`);
    factory(fake, env.document, env.window)(() => {});

    const attached = [...env.listeners.values()].reduce((total, bucket) => total + bucket.length, 0);
    assert.equal(attached, 4, '该挂 pointermove / pointerup / pointercancel / blur 四条');
    assert.equal(cleanups.length, 1);
    assert.equal(typeof cleanups[0], 'function');

    cleanups[0]();
    const left = [...env.listeners.values()].reduce((total, bucket) => total + bucket.length, 0);
    assert.equal(left, 0, 'cleanup 之后不该遗留监听');
});

test('拖拽：源码用指针事件而不是 HTML5 draggable', () => {
    const text = sourceOf();
    assert.ok(text.includes('onPointerDown'), '要用 onPointerDown');
    assert.ok(text.includes('elementFromPoint'), '落点要用 elementFromPoint 反查');
    assert.equal(text.includes('onDragStart'), false, '不该再依赖 HTML5 draggable');
    assert.ok(text.includes('pointerup'), '抬起要监听 pointerup');
});
