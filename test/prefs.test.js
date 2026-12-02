import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 本地偏好的回归约束。
 *
 * 这些开关（目前是「按标签分组」）只存在浏览器 localStorage 里，不进 `state.json`。
 * 这里守三件事：
 *   1. 读得回来、写得进去；
 *   2. **任何一步抛异常都不能把界面带崩** —— 隐私模式、沙箱 iframe 里 localStorage 会直接抛；
 *   3. 同页两个视图（侧边栏页签 + 设置页）要能同步，靠的是广播 `plugin-organizer:pref`。
 */

const SOURCE = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

/**
 * 把 `<sticky>` 抽屉里的源码抽出来求值。
 *
 * `lib/client.js` 是 `window.__ModuleLoader__.load(...)` 的老式打包，没法直接 import，
 * 所以按标记切片 —— 测的是浏览器真正会执行的那一份，而不是复制出来的一份。
 */
function loadSticky() {
    const start = SOURCE.indexOf('/* <sticky> */');
    const end = SOURCE.indexOf('/* </sticky> */');
    assert.ok(start > 0 && end > start, '找不到 <sticky> 抽屉');
    const body = SOURCE.slice(start, end);
    const factory = new Function(
        'React',
        `let __window = null;
         ${body}
         return {
             get window() { return __window; },
             setWindow(value) { __window = value; },
             STICKY_EVENT,
             readStickyFlag,
             writeStickyFlag,
         };`,
    );
    // `stickyStorage()` 读的是全局 `window`，这里用 defineProperty 让它可以被替换。
    const box = factory({ useState: () => [false, () => {}] });
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        get: () => box.window,
        set: (value) => box.setWindow(value),
    });
    return box;
}

/** 一个够用的 localStorage 替身；`throwOn` 用来模拟隐私模式。 */
function fakeWindow(options = {}) {
    const store = new Map(Object.entries(options.seed ?? {}));
    const events = [];
    return {
        events,
        store,
        localStorage: {
            getItem(key) {
                if (options.throwOn === 'get') throw new Error('blocked');
                return store.has(key) ? store.get(key) : null;
            },
            setItem(key, value) {
                if (options.throwOn === 'set') throw new Error('blocked');
                store.set(key, String(value));
            },
        },
        dispatchEvent(event) {
            events.push(event);
            return true;
        },
        addEventListener() {},
        removeEventListener() {},
    };
}

test('读：存过 true / false 就返回对应的布尔值', () => {
    const box = loadSticky();
    box.setWindow(fakeWindow({ seed: { on: '1', off: '0' } }));
    assert.equal(box.readStickyFlag('on', false), true);
    assert.equal(box.readStickyFlag('off', true), false);
});

test('读：没存过就返回调用方给的默认值', () => {
    const box = loadSticky();
    box.setWindow(fakeWindow());
    assert.equal(box.readStickyFlag('missing', true), true);
    assert.equal(box.readStickyFlag('missing', false), false);
});

test('读：localStorage 抛异常时安静地退回默认值', () => {
    const box = loadSticky();
    box.setWindow(fakeWindow({ throwOn: 'get' }));
    assert.equal(box.readStickyFlag('any', true), true);
});

test('读：完全没有 window（服务端渲染 / 桩环境）也不崩', () => {
    const box = loadSticky();
    box.setWindow(undefined);
    assert.equal(box.readStickyFlag('any', true), true);
});

test('写：true / false 存成 "1" / "0"', () => {
    const box = loadSticky();
    const win = fakeWindow();
    box.setWindow(win);
    box.writeStickyFlag('pref', true);
    box.writeStickyFlag('pref', false);
    assert.deepEqual(win.store.get('pref'), '0');
    box.writeStickyFlag('pref', true);
    assert.deepEqual(win.store.get('pref'), '1');
});

test('写：广播偏好变化，让同屏的另一个视图跟着改', () => {
    const box = loadSticky();
    const win = fakeWindow();
    box.setWindow(win);
    box.writeStickyFlag('groupByTag', false);
    const pref = win.events.filter((event) => event.type === box.STICKY_EVENT);
    assert.equal(pref.length, 1, '应广播一次');
    assert.deepEqual(pref[0].detail, { key: 'groupByTag', value: false });
});

test('写：localStorage 抛异常时不向外抛，但广播照旧', () => {
    const box = loadSticky();
    const win = fakeWindow({ throwOn: 'set' });
    box.setWindow(win);
    assert.doesNotThrow(() => box.writeStickyFlag('pref', true));
    assert.equal(win.events.filter((event) => event.type === box.STICKY_EVENT).length, 1);
});

test('「按标签分组」用 sticky 开关，默认开启', () => {
    assert.ok(
        SOURCE.includes('useStickyFlag("plugin-organizer:groupByTag", true)'),
        '「按标签分组」应通过 useStickyFlag 持久化，且默认 true',
    );
    assert.ok(
        !SOURCE.includes('const [groupByTag, setGroupByTag] = React.useState('),
        '不应再直接用 useState —— 那样关掉后刷新就忘了',
    );
});
