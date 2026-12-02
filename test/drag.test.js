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
function makeReact({ doubleUpdater = false } = {}) {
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
                // StrictMode 会故意把 updater 再跑一遍：updater 里若有副作用就会重复执行，
                // 这里正是用来抓「把落点提交塞进 setState updater」这种回归的。
                const resolve = () => (typeof next === 'function' ? next(current) : next);
                const resolved = doubleUpdater ? (resolve(), resolve()) : resolve();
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

/**
 * 搭一个只认识 addEventListener / elementFromPoint / rAF 的 window + document。
 *
 * `requestAnimationFrame` 默认**同步执行**：落点合并到 rAF 是宿主侧的实现细节，
 * 测试要能同步断言「这一帧算出了哪个落点」。需要检查「两帧合并成一次计算」时
 * 传 `manualFrames: true`，自己调 `env.flushFrames()` 放行。
 */
function makeEnv({ manualFrames = false } = {}) {
    const listeners = new Map();
    const frames = [];
    const window = {
        innerHeight: 600,
        scrollY: 0,
        addEventListener(type, handler) {
            const bucket = listeners.get(type) ?? [];
            bucket.push(handler);
            listeners.set(type, bucket);
        },
        removeEventListener(type, handler) {
            const bucket = listeners.get(type) ?? [];
            listeners.set(type, bucket.filter((item) => item !== handler));
        },
        requestAnimationFrame(work) {
            if (manualFrames) {
                frames.push(work);
                return frames.length;
            }
            work();
            return 0;
        },
        cancelAnimationFrame(id) {
            if (typeof id === 'number' && id > 0) frames[id - 1] = null;
        },
        scrollBy(dx, dy) {
            env.scrolled.push({ dx: Number(dx) || 0, dy: Number(dy) || 0 });
        },
    };
    const document = {
        body: { style: {} },
        elementFromPoint: () => null,
    };
    const env = { window, document, listeners, scrolled: [], flushFrames: () => {} };
    /** 模块体只求值一次，document/window 是转发代理；派发前先把指针拨回自己这份实例。 */
    env.fire = (type, event) => {
        activeEnv = env;
        for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
    };
    /** 手动模式下放行已排队的帧；帧里再排的帧也一并跑（有上限，避免死循环）。 */
    env.flushFrames = () => {
        let guard = 0;
        while (frames.length > 0 && guard < 10) {
            const work = frames.shift();
            if (typeof work === 'function') work();
            guard += 1;
        }
    };
    return env;
}

/** 一个「格子」：只实现 closest 与 getAttribute。 */
function cell(scope, index, owner) {
    const node = {
        getAttribute(name) {
            if (name === 'data-po-scope') return scope;
            if (name === 'data-po-drop') return String(index);
            if (name === 'data-po-owner') return owner;
            return null;
        },
        closest(selector) {
            return selector === '[data-po-drop]' ? node : null;
        },
    };
    return node;
}

/**
 * 真实的 client.js 只在页面加载时求值一次，模块级 `let dragOwnerSeq = 0` 也因此只初始化一遍；
 * 只有「同一份模块 + 多个组件实例」时 owner id 才会递增。测试里若每个用例都 new Function 一次，
 * seq 每次从 0 起，两份列表就会拿到同一个 po-dnd-1 —— 那不是被测代码的错。
 *
 * 所以这里让模块体只求值一次，React / document / window 用转发代理，指向「当前正在渲染的实例」；
 * 渲染前与派发事件前都会把 activeHooks / activeEnv 拨到对应实例。
 */
let activeHooks = null;
let activeEnv = null;

const delegatingReact = {
    useState: (...args) => activeHooks.React.useState(...args),
    useRef: (...args) => activeHooks.React.useRef(...args),
    useEffect: (...args) => activeHooks.React.useEffect(...args),
};

const delegatingDocument = {
    get body() {
        return activeEnv.document.body;
    },
    get elementFromPoint() {
        return activeEnv.document.elementFromPoint;
    },
};

const delegatingWindow = {
    addEventListener: (...args) => activeEnv.window.addEventListener(...args),
    removeEventListener: (...args) => activeEnv.window.removeEventListener(...args),
    // 拖拽会自动滚动 / 合并到 rAF：这些也要拨到当前实例，否则会落到「没实现 rAF 的 window」上。
    requestAnimationFrame: (...args) => activeEnv.window.requestAnimationFrame(...args),
    cancelAnimationFrame: (...args) => activeEnv.window.cancelAnimationFrame(...args),
    scrollBy: (...args) => activeEnv.window.scrollBy(...args),
    get innerHeight() {
        return activeEnv.window.innerHeight;
    },
    get scrollY() {
        return activeEnv.window.scrollY;
    },
};

let moduleCache = null;
function reorderModule() {
    if (moduleCache === null) {
        const make = new Function('React', 'document', 'window', `${sourceOf()}\nreturn usePointerReorder;`);
        moduleCache = make(delegatingReact, delegatingDocument, delegatingWindow);
    }
    return moduleCache;
}

function build({ env = makeEnv(), doubleUpdater = false } = {}) {
    const hooks = makeReact({ doubleUpdater });
    const usePointerReorder = reorderModule();

    const dropped = [];
    let rendered;
    const render = () => {
        activeHooks = hooks;
        activeEnv = env;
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

const ROW_HEIGHT = 40;

/**
 * 按指针坐标命中的行：每行 40px 高，y 落在第 i 行区间就返回第 i 格。
 *
 * 修复前这里的 mock 一律写成 `() => cell(...)`，完全无视 clientX/clientY —— 于是
 * 代码用错坐标（event.pageY）、复用上一次的坐标、或者根本忘了把坐标传进来，测试都照样绿。
 * 现在只有坐标真的落在目标行上才给落点，坐标传丢就没有插入线。
 */
function rowAt(scope, owner, count = 8) {
    return (x, y) => {
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 800) return null;
        const index = Math.floor(y / ROW_HEIGHT);
        return index >= 0 && index < count ? cell(scope, index, owner) : null;
    };
}

/** 第 index 行的中心点 y。 */
const rowY = (index) => index * ROW_HEIGHT + ROW_HEIGHT / 2;

test('拖拽：按下 → 移动够距离 → 抬起，会回调 onDrop', () => {
    const box = build();
    const row = box.current().handlers(2, '');
    const owner = row['data-po-owner'];
    assert.equal(row['data-po-drop'], '2', '每行要带自己的落点序号');
    assert.equal(row['data-po-scope'], '', '平铺视图的 scope 是空串');
    assert.ok(typeof owner === 'string' && owner !== '', '每份列表要有自己的拖拽实例 id');

    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = rowAt('', owner);
    box.env.fire('pointermove', { clientX: 40, clientY: rowY(5) });
    box.settle();
    // 从第 2 行往下拖到第 5 行：插入线画在目标下沿，表示「插到 5 之后」。
    assert.equal(box.current().side(5, ''), 'bottom', '向下拖时应当给出插入提示');
    assert.equal(box.current().isDragging(2, ''), true, '起点行要能标记成「正在被拖」');

    box.env.fire('pointerup', {});
    assert.deepEqual(box.dropped, [{ from: 2, to: 5, scope: '' }]);
    box.settle();
    assert.equal(box.current().side(5, ''), '', '抬起后提示要清掉');
});

test('拖拽：移动距离不到阈值时不算拖，抬起也不落盘；越过阈值才算', () => {
    const box = build();
    const row = box.current().handlers(1, '');
    const owner = row['data-po-owner'];
    box.env.document.elementFromPoint = rowAt('', owner);
    row.onPointerDown({ button: 0, clientX: 0, clientY: rowY(1), target: plainTarget });
    box.env.fire('pointermove', { clientX: 2, clientY: rowY(1) + 1 });
    box.settle();
    assert.equal(box.current().side(4, ''), '', '没超过阈值不该进入拖拽态');
    assert.equal(box.current().isDragging(1, ''), false, '阈值内的移动不能把行标成拖拽中');
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0, '没真正拖动就不该重排');

    // 同一起点、同一落点，只是这次挪过阈值（40px）：必须进入拖拽并按坐标算出落点。
    // 修复前这条用例只测了「不到阈值」，把阈值判成永远不触发也能过。
    row.onPointerDown({ button: 0, clientX: 0, clientY: rowY(1), target: plainTarget });
    box.env.fire('pointermove', { clientX: 0, clientY: rowY(2) });
    box.settle();
    assert.equal(box.current().isDragging(1, ''), true, '越过阈值就该进入拖拽态');
    assert.equal(box.current().side(2, ''), 'bottom', '向下越过一行应当画在下沿');
    box.env.fire('pointerup', {});
    assert.deepEqual(box.dropped, [{ from: 1, to: 2, scope: '' }]);
});

test('拖拽：点在控件（勾选框 / 按钮 / 输入框）上不抢手势', () => {
    const box = build();
    const row = box.current().handlers(0, '');
    const owner = row['data-po-owner'];
    const control = { closest: (selector) => (selector === 'input,button,select,textarea,a,label' ? {} : null) };
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: control });
    box.env.document.elementFromPoint = rowAt('', owner);
    box.env.fire('pointermove', { clientX: 50, clientY: rowY(3) });
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0, '点控件不该触发重排');
});

test('拖拽：跨 scope（另一个分组）不落点', () => {
    const box = build();
    const row = box.current().handlers(1, 'group-a');
    const owner = row['data-po-owner'];
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = rowAt('group-b', owner);
    box.env.fire('pointermove', { clientX: 40, clientY: rowY(0) });
    box.settle();
    assert.equal(box.current().side(0, 'group-b'), '', '不同分组的行不该亮插入提示');
    assert.equal(box.current().isDragging(1, 'group-a'), true, '起点仍在拖拽态，只是没有落点');
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0);
});

test('拖拽：落回自己身上不产生重排', () => {
    const box = build();
    const row = box.current().handlers(3, '');
    const owner = row['data-po-owner'];
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = rowAt('', owner);
    box.env.fire('pointermove', { clientX: 40, clientY: rowY(3) });
    box.settle();
    assert.equal(box.current().side(3, ''), '', '落回自己身上不亮提示');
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
    assert.equal(box.current().side(2, ''), '', '没有落点就画不出插入线');
    box.env.fire('pointerup', {});
    assert.equal(box.dropped.length, 0);
});

test('拖拽：落点用的是本次指针事件坐标（mock 不再无视坐标）', () => {
    // 修复前 elementFromPoint 的 mock 恒返回同一格，代码用 event.pageY、复用上一次的
    // 坐标、或者干脆不传坐标，整条落点链路都发现不了。现在 mock 记录收到的坐标，
    // 并要求落点随坐标变化。
    const box = build();
    const row = box.current().handlers(2, '');
    const owner = row['data-po-owner'];
    const seen = [];
    box.env.document.elementFromPoint = (x, y) => {
        seen.push([x, y]);
        return rowAt('', owner)(x, y);
    };
    row.onPointerDown({ button: 0, clientX: 5, clientY: rowY(2), target: plainTarget });
    box.env.fire('pointermove', { clientX: 12, clientY: rowY(4) });
    box.settle();
    assert.deepEqual(seen.at(-1), [12, rowY(4)], 'elementFromPoint 必须收到本次事件的 clientX/clientY');
    assert.equal(box.current().side(4, ''), 'bottom');

    // 坐标落在行外（事件没带坐标、或代码把 pageY/undefined 传进来）就画不出插入线。
    box.env.fire('pointermove', { clientX: 12, clientY: 9999 });
    box.settle();
    assert.equal(box.current().side(4, ''), '', '指针不在任何行上时不该留落点');
    assert.equal(box.current().isDragging(2, ''), true, '仍在拖拽态，只是悬空');
    box.env.fire('pointerup', {});
    assert.deepEqual(box.dropped, []);
});

test('拖拽：插入线按方向分上沿 / 下沿', () => {
    // 修复前只记「悬停在哪一行」，插入线永远画上沿：向上拖和向下拖长得一模一样，
    // 用户看不出会插到目标之前还是之后（client.js 旧版直接复用悬停样式）。
    const down = build();
    const downRow = down.current().handlers(1, '');
    downRow.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    down.env.document.elementFromPoint = rowAt('', downRow['data-po-owner']);
    down.env.fire('pointermove', { clientX: 40, clientY: rowY(3) });
    down.settle();
    assert.equal(down.current().side(3, ''), 'bottom', '向下拖应当画在目标下沿');

    const up = build();
    const upRow = up.current().handlers(4, '');
    upRow.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    up.env.document.elementFromPoint = rowAt('', upRow['data-po-owner']);
    // 方向由「起点行 vs 目标行」决定，指针本身的 y 仍在正常范围内（修复前这里用 -40，
    // 靠的是 mock 完全无视坐标才通过）。
    up.env.fire('pointermove', { clientX: 40, clientY: rowY(1) });
    up.settle();
    assert.equal(up.current().side(1, ''), 'top', '向上拖应当画在目标上沿');
});

test('拖拽：两份列表互不认对方的行（owner 隔离）', () => {
    // 修复前落点只比 scope：平铺视图与「未分类」分组都用空串 scope，
    // 于是把一份列表里的行当成另一份的落点，顺序会写到错的地方。
    const env = makeEnv();
    const first = build({ env });
    const second = build({ env });
    const ownerFirst = first.current().handlers(0, '')['data-po-owner'];
    const ownerSecond = second.current().handlers(1, '')['data-po-owner'];
    assert.notEqual(ownerFirst, ownerSecond, '两份列表的实例 id 必须不同');

    const row = second.current().handlers(1, '');
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    env.document.elementFromPoint = rowAt('', ownerFirst);
    env.fire('pointermove', { clientX: 40, clientY: rowY(2) });
    first.settle();
    second.settle();
    assert.equal(second.current().side(2, ''), '', '另一份列表的行不能当自己的落点');
    env.fire('pointerup', {});
    assert.equal(second.dropped.length, 0);
    assert.equal(first.dropped.length, 0, '没在拖的那份列表不该被顺手触发');

    // 换成自己列表的行，仍然可以正常落点。
    const ownerAgain = second.current().handlers(1, '')['data-po-owner'];
    const rowAgain = second.current().handlers(1, '');
    rowAgain.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    env.document.elementFromPoint = rowAt('', ownerAgain);
    env.fire('pointermove', { clientX: 40, clientY: rowY(4) });
    second.settle();
    assert.equal(second.current().side(4, ''), 'bottom');
});

test('拖拽：落点提交不在 setState updater 里（StrictMode 不会双提交）', () => {
    // 修复前 onDrop 写在 setState 的 updater 里：React StrictMode 会把 updater
    // 故意跑两遍，于是一次拖动发出两次重排请求（后一次还会把前一次结果覆盖）。
    const box = build({ doubleUpdater: true });
    const row = box.current().handlers(1, '');
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.document.elementFromPoint = rowAt('', row['data-po-owner']);
    box.env.fire('pointermove', { clientX: 40, clientY: rowY(3) });
    box.settle();
    box.env.fire('pointerup', {});
    assert.deepEqual(box.dropped, [{ from: 1, to: 3, scope: '' }]);
});

test('拖拽：连续的 pointermove 合并到一帧，只算一次落点', () => {
    // 修复前每个 pointermove 都直接 elementFromPoint + setState：触控板一秒能来上百次，
    // 每次都要读布局、算落点、触发重渲染。合并到 rAF 后一帧只算最后一次坐标。
    const box = build({ env: makeEnv({ manualFrames: true }) });
    const row = box.current().handlers(0, '');
    const owner = row['data-po-owner'];
    const seen = [];
    box.env.document.elementFromPoint = (x, y) => {
        seen.push([x, y]);
        return rowAt('', owner)(x, y);
    };
    row.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    box.env.fire('pointermove', { clientX: 30, clientY: rowY(1) });
    box.env.fire('pointermove', { clientX: 30, clientY: rowY(2) });
    assert.deepEqual(seen, [], '还没 flush 时不该算落点');
    box.env.flushFrames();
    assert.deepEqual(seen, [[30, rowY(2)]], '两帧合并后只按最新坐标算一次');
    box.settle();
    assert.equal(box.current().side(2, ''), 'bottom');
    box.env.fire('pointerup', {});
    assert.deepEqual(box.dropped, [{ from: 0, to: 2, scope: '' }]);
});

test('拖拽：指针停在可视区上下沿会自动滚动', () => {
    // 修复前拖到列表底部就停住了：想继续往下必须松手、滚轮、再重新拖。
    const down = build();
    const downRow = down.current().handlers(0, '');
    down.env.document.elementFromPoint = rowAt('', downRow['data-po-owner'], 30);
    downRow.onPointerDown({ button: 0, clientX: 0, clientY: 0, target: plainTarget });
    down.env.fire('pointermove', { clientX: 40, clientY: 599 });
    assert.ok(down.env.scrolled.length > 0, '拖到底部边沿要自动滚动');
    assert.ok(down.env.scrolled.at(-1).dy > 0, '向下拖要往下滚');
    down.env.fire('pointerup', {});

    const up = build();
    const upRow = up.current().handlers(0, '');
    up.env.document.elementFromPoint = rowAt('', upRow['data-po-owner'], 30);
    upRow.onPointerDown({ button: 0, clientX: 0, clientY: 300, target: plainTarget });
    up.env.fire('pointermove', { clientX: 40, clientY: -20 });
    assert.ok(up.env.scrolled.length > 0, '拖到顶部边沿也要自动滚动');
    assert.ok(up.env.scrolled.at(-1).dy < 0, '向上拖要往上滚');
    up.env.fire('pointerup', {});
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

test('拖拽：分组视图的「未分类」用 __untagged__ 哨兵，不和平铺视图串线', () => {
    const full = readFileSync(fileURLToPath(new URL('../lib/client.js', import.meta.url)), 'utf8');
    assert.ok(sourceOf().includes('const UNTAGGED_SCOPE = "__untagged__"'), '哨兵常量要定义在 dnd 段里');
    // 修复前两份列表都把空串当 scope：在「未分类」分组里拖一行，落点会和
    // 平铺视图的行互相认领，重排写到错的列表里。渲染时换哨兵、落盘前换回空 key。
    assert.ok(full.includes('bucket.key === "" ? UNTAGGED_SCOPE : bucket.key'), '未分类分组要用哨兵当 scope');
    assert.ok(full.includes('const key = scope === UNTAGGED_SCOPE ? "" : scope;'), '落盘前要换回空 key');
    assert.ok(full.includes('"data-po-owner": owner.current'), '每行要带列表实例 id');
    assert.ok(full.includes('spot.owner === owner.current'), '落点要校验列表实例 id');
});
