import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * P3 打磨项的回归。
 *
 * 客户端代码直接跑在浏览器里，没法 import —— 沿用 `test/render.test.js` 的做法：
 * 按函数头做括号配对抽出源码原文，用 `new Function` 预置桩求值后断言。
 * 拖拽行为（rAF 合并、自动滚动）在 `test/drag.test.js` 里用指针事件回放覆盖，
 * 这里只锁「源码里确实还有那几块」。
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.join(here, '..', 'lib', 'client.js'), 'utf8');

/**
 * 从 `function NAME(` 或 `async function NAME(` 开始做括号配对，切出整个函数定义。
 * 先跨过形参表再找函数体的 `{` —— 形参里也可能有解构花括号，直接找第一个 `{` 会切错。
 */
function functionSource(name) {
    const asyncMarker = `async function ${name}(`;
    const marker = SOURCE.includes(asyncMarker) ? asyncMarker : `function ${name}(`;
    const start = SOURCE.indexOf(marker);
    assert.ok(start >= 0, `源码里应有 ${name}`);
    const head = SOURCE.indexOf(') {', start + marker.length - 1);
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

function loadTagIndex() {
    const cache = 'const TAG_INDEX_CACHE = new WeakMap();';
    assert.ok(SOURCE.includes(cache), 'tagIndex 的缓存必须是模块级 WeakMap，不能每次渲染重建');
    const body = [cache, functionSource('tagIndex'), 'return tagIndex;'].join('\n');
    return new Function(body)();
}

function loadKeyboardMenuProps() {
    const body = [functionSource('keyboardMenuProps'), 'return keyboardMenuProps;'].join('\n');
    return new Function(body)();
}

test('tagIndex：同一份标签数组复用索引，不每次渲染重建对象', () => {
    const tagIndex = loadTagIndex();
    const tags = [{ id: 'mcp', name: 'MCP' }, { id: 'dev', name: '开发' }];
    const first = tagIndex(tags);
    assert.deepEqual(Object.keys(first), ['mcp', 'dev']);
    assert.equal(first.mcp, tags[0]);
    assert.equal(tagIndex(tags), first, '同一数组必须返回同一个索引对象（WeakMap 命中）');

    const other = tagIndex([{ id: 'mcp', name: '另一个 MCP' }]);
    assert.notEqual(other, first, '不同数组不能共用索引');
    assert.deepEqual(tagIndex([]), {});
    assert.deepEqual(tagIndex(undefined), {}, '标签还没加载完时给空索引，不能抛');
});

test('keyboardMenuProps：标签小卡 / 组头徽章也能用 Enter、Space 打开菜单', () => {
    const keyboardMenuProps = loadKeyboardMenuProps();
    const dispatched = [];
    class FakeMouseEvent {
        constructor(type, init) {
            this.type = type;
            Object.assign(this, init);
        }
    }
    const previousGlobal = globalThis.MouseEvent;
    globalThis.MouseEvent = FakeMouseEvent;
    try {
        const node = {
            dispatchEvent: (event) => dispatched.push(event),
            getBoundingClientRect: () => ({ left: 10, top: 20 }),
        };
        const props = keyboardMenuProps({ onContextMenu: () => 'host' }, '标签 MCP');
        assert.equal(props.role, 'button', '没有宿主语义时自己补 button');
        assert.equal(props.tabIndex, 0, '必须能聚焦');
        assert.equal(props['aria-label'], '标签 MCP', '读屏要能念出这是什么');
        assert.equal(props.onContextMenu(), 'host', '宿主原有的 onContextMenu 不能丢');

        const enter = { key: 'Enter', currentTarget: node, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        props.onKeyDown(enter);
        assert.equal(enter.defaultPrevented, true, 'Enter 要被消费，避免页面滚动 / 表单提交');
        assert.equal(dispatched.length, 1);
        assert.equal(dispatched[0].type, 'contextmenu');
        assert.equal(dispatched[0].clientX, 18, '菜单要开在元素附近，而不是 (0,0)');
        assert.equal(dispatched[0].clientY, 28);

        props.onKeyDown({ key: ' ', currentTarget: node, defaultPrevented: false, preventDefault() {} });
        assert.equal(dispatched.length, 2, 'Space 也要能开菜单');

        props.onKeyDown({ key: 'a', currentTarget: node, defaultPrevented: false, preventDefault() {} });
        assert.equal(dispatched.length, 2, '别的键不抢');

        // 宿主先处理且消费掉时，不再重复派发。
        const consumed = { key: 'Enter', currentTarget: node, defaultPrevented: false, preventDefault() {} };
        keyboardMenuProps({ onKeyDown: (event) => { event.defaultPrevented = true; } }, 'x').onKeyDown(consumed);
        assert.equal(dispatched.length, 2, '宿主 onKeyDown 先跑，消费掉就不再开菜单');

        // 没有 MouseEvent 的环境（服务端渲染 / 老宿主）不能抛。
        delete globalThis.MouseEvent;
        keyboardMenuProps({}, 'x').onKeyDown({ key: 'Enter', currentTarget: node, defaultPrevented: false, preventDefault() {} });
    } finally {
        globalThis.MouseEvent = previousGlobal;
    }
});

test('对比度：次要文字与停用态不再糊成一团', () => {
    // 修复前 C.faint 只有 74% 透明度、字号 11.5px，停用行整行 opacity: 0.72、
    // 组计数 0.45 —— 深色主题下几乎读不出来。
    assert.ok(SOURCE.includes('faint: "color-mix(in srgb, var(--dsw-alias-label-secondary, #8f8b87) 88%'), '次要文字至少 88%');
    assert.ok(SOURCE.includes('faint: { color: C.faint, fontSize: "12px" }'), '字号不小于 12px');
    assert.ok(SOURCE.includes('opacity: plugin.enabled ? 1 : 0.86'), '停用行压暗但不能压到看不清');
    assert.ok(SOURCE.includes('opacity: everyEnabled ? 0.65 : 1'), '组计数同理');
});

test('反馈：成功提示停留更久，并被读屏播报', () => {
    // 修复前成功提示 4.5 秒消失，而它往往是一行里唯一的变化；失败才走顶部，
    // 用户很容易错过「其实保存成功了」。
    assert.ok(SOURCE.includes('setTimeout(() => setNotice(""), 8000)'), '成功提示 8 秒');
    assert.ok(SOURCE.includes('role: "status"'), '成功提示是 live region');
    assert.ok(SOURCE.includes('"aria-live": "polite"'), '读屏用 polite 播报，别打断用户');
    assert.ok(SOURCE.includes('style: S.error, role: "alert"'), '错误提示用 alert 抢注意力');
});

test('列表语义：容器 role=list、行 role=listitem，行可聚焦且有展开状态', () => {
    assert.equal(SOURCE.split('role: "list"').length - 1, 2, '平铺与分组两个容器都要 role=list');
    assert.ok(SOURCE.includes('role: "listitem"'), '插件行要说明自己是列表项');
    assert.ok(SOURCE.includes('"aria-expanded": expanded'), '行要暴露展开状态');
});

test('标签小卡与组头徽章：宿主没给菜单触发器时仍可用键盘打开菜单', () => {
    // 修复前这两处是裸 span：宿主没注入 getRequestProps 时只能右键 —— 键盘用户完全没有入口。
    const mini = SOURCE.slice(SOURCE.indexOf('function TagMini'), SOURCE.indexOf('function GroupHeader'));
    assert.ok(mini.includes('keyboardMenuProps(trigger, label)'), 'TagMini 要包一层键盘 props');
    assert.ok(mini.includes('trigger === null || trigger === undefined ? {} :'), '没有触发器时不能伪造可聚焦按钮');

    const header = SOURCE.slice(SOURCE.indexOf('function GroupHeader'), SOURCE.indexOf('function usePointerReorder'));
    assert.ok(header.includes('keyboardMenuProps(trigger, label)'), '组头徽章要走同一套键盘 props');
});

test('插件行：Enter/Space 展开详情，焦点在控件上时不抢', () => {
    const row = SOURCE.slice(SOURCE.indexOf('role: "listitem"'), SOURCE.indexOf('function useMutations'));
    assert.ok(row.includes('event.key !== "Enter" && event.key !== " "'), '只处理 Enter/Space');
    assert.ok(row.includes('input,button,select,textarea,a,label'), '行内控件自己处理键盘');
    assert.ok(row.includes('onSelect(plugin.name)'), '选择模式下回车切换勾选');
    assert.ok(row.includes('setExpanded((current) => !current)'), '普通模式回车展开');
});

test('拖拽源码：rAF 合并 + 边缘自动滚动 + 清理帧', () => {
    const dnd = SOURCE.slice(SOURCE.indexOf('/* <dnd> */'), SOURCE.indexOf('/* </dnd> */'));
    assert.ok(dnd.includes('const DRAG_EDGE_ZONE = 48'), '要有边缘感应距离');
    assert.ok(dnd.includes('function scrollParentOf('), '要找到真正的滚动容器（不是 window）');
    assert.ok(dnd.includes('requestAnimationFrame'), '指针移动要合并到帧');
    assert.ok(dnd.includes('let pending = 0'), '同一帧只能排一次计算');
    assert.ok(dnd.includes('latest = { clientX: event.clientX, clientY: event.clientY }'), '只记最新坐标');
    assert.ok(dnd.includes('window.scrollBy(0, wanted)') || dnd.includes('scrollTop = before + wanted'), '要真的滚动');
    assert.ok(dnd.includes('cancelFrame(pending)'), '收尾 / 卸载时要取消排队的帧');
});

test('性能：三处标签索引都走 tagIndex，不再每张卡片重建对象', () => {
    const uses = SOURCE.split('const tagById = tagIndex(tags);').length - 1;
    assert.equal(uses, 3, 'PluginCard、useBulkMutations、OrganizerView 三处都要用缓存');
    // 代码里只剩 tagIndex 内部那一次 —— 它就是「建一次索引」的地方（注释里还有一处描述）。
    assert.equal(SOURCE.split('const index = Object.fromEntries(tags.map').length - 1, 1, '索引只该在 tagIndex 里建一次');
});
