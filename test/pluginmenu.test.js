import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 右键菜单内容的单元测试。
 *
 * `lib/client.js` 是浏览器侧的老式打包（`window.__ModuleLoader__.load`），没法直接 import，
 * 所以按源码里的 `<pluginmenu>` 标记把那几段函数原文抽出来求值 —— 测的是真代码。
 * 改动那段代码时若破坏了「自包含」约定（比如又去读 `menuBridge` 全局），这里会直接报错，
 * 因为抽屉里只放得下纯函数：`pluginByName` / `menuWrite` / `buildPluginMenu`。
 */

const SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

const t = (key) => {
    const dict = {
        'menu.batch': '共 {n} 个',
        'menu.noTags': '还没有标签',
        'menu.clearTags': '清空标签',
        'menu.tagged': '已{verb}标签「{tag}」：{n} 个插件',
        'menu.added': '添加',
        'menu.removed': '移除',
        'menu.failed': '操作没有生效',
        enable: '启用',
        disable: '停用',
        'tag.none': '未分类',
        'done.toggle': '已{action}：{name}（{mode}，备份 {backup}）',
        'tag.saved': '标签已保存',
    };
    return dict[key] ?? key;
};

function loadBuildPluginMenu() {
    const start = SRC.indexOf('/* <pluginmenu>');
    const end = SRC.indexOf('/* </pluginmenu> */');
    assert.ok(start >= 0 && end > start, 'client.js 里必须保留 <pluginmenu> 标记');
    const source = SRC.slice(start, end);
    for (const name of ['pluginByName', 'menuWrite', 'buildPluginMenu']) {
        assert.match(source, new RegExp(`function ${name}\\(`), `<pluginmenu> 段里必须有 ${name}`);
    }
    const prelude = [
        // 抽屉外的东西在这里补桩，函数体本身一个字不改。
        'const MENU_TAG_ICON = "plugin-organizer.tag";',
        'const TAG_DEFAULT_COLOR = "#8a8a8a";',
        'const announcements = [];',
        'const announceChange = () => announcements.push(Date.now());',
        'const notices = [];',
        'const menuBridge = { notify: (text, ok) => notices.push([text, ok]), open: null };',
        'const tt = (translator, key) => translator(key);',
        'const api = { calls: [],',
        '  bulkTags: (...args) => (api.calls.push(["bulkTags", ...args]), Promise.resolve({})),',
        '  bulkToggle: (...args) => (api.calls.push(["bulkToggle", ...args]), Promise.resolve({ mode: "batch", backup: "patch.yml.bak" })) };',
    ].join('\n');
    // eslint-disable-next-line no-new-func
    return new Function(
        `${prelude}\n${source}\nreturn { buildPluginMenu, menuWrite, api, announcements, notices, menuBridge };`,
    )();
}

function loadTriggers() {
    // buildRowTrigger / menuTriggers 在 <pluginmenu> 之外（它们碰 DOM 与全局桥），单独抽取。
    const start = SRC.indexOf('function menuTriggers(');
    const end = SRC.indexOf('/* --------------------------------------------------------------- 数据 */');
    assert.ok(start >= 0 && end > start, 'client.js 里必须保留 menuTriggers / buildRowTrigger');
    const source = SRC.slice(start, end);
    assert.match(source, /function buildRowTrigger\(/, '这段里必须有 buildRowTrigger');
    const prelude = 'const menuBridge = { open: null };\n';
    // eslint-disable-next-line no-new-func
    return new Function(`${prelude}\n${source}\nreturn { buildRowTrigger, menuTriggers };`)();
}

const box = loadBuildPluginMenu();
const { buildPluginMenu } = box;
const { buildRowTrigger, menuTriggers } = loadTriggers();

const TAGS = [
    { id: 'ops', name: '运维', color: '#4caf7d' },
    { id: 'ui', name: '界面', color: '#7c5cff' },
];

const STATE = {
    tags: TAGS,
    plugins: [
        { name: 'a-plugin', enabled: true, tags: ['ops'] },
        { name: 'b-plugin', enabled: false, tags: [] },
    ],
};

const byId = (actions, id) => actions.find((action) => action.id === id);

test('单插件：列出全部标签，已打上的带 ✓，颜色跟着标签走', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    const ops = byId(actions, 'tag-ops');
    const ui = byId(actions, 'tag-ui');
    assert.equal(ops.label, '✓ 运维');
    assert.equal(ui.label, '界面');
    assert.deepEqual(ops.icon, { key: 'plugin-organizer.tag', color: '#4caf7d' });
    // 颜色是注册表上的，不是写死的灰
    assert.deepEqual(ui.icon, { key: 'plugin-organizer.tag', color: '#7c5cff' });
});

test('单插件：未打标签时菜单里没有「共 N 个」这一项', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    assert.equal(byId(actions, 'batch'), undefined);
});

test('多选：首项是禁用的「共 N 个」，且动作作用到整批', async () => {
    box.api.calls.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin', 'b-plugin'] }, t, STATE);
    const batch = byId(actions, 'batch');
    assert.equal(batch.disabled, true);
    assert.equal(batch.label, '共 2 个');

    await byId(actions, 'tag-ui').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin', 'b-plugin'], ['ui'], 'add']]);
});

test('多选：只有整批都打了才算已打上（点一下是移除）', async () => {
    box.api.calls.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin', 'b-plugin'] }, t, STATE);
    // ops 只有 a-plugin 有 → 不算整批打上 → 点它是「添加」
    assert.equal(byId(actions, 'tag-ops').label, '运维');
    await byId(actions, 'tag-ops').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin', 'b-plugin'], ['ops'], 'add']]);
});

test('单插件移除标签：已打上的点一下是 remove', async () => {
    box.api.calls.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    await byId(actions, 'tag-ops').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin'], ['ops'], 'remove']]);
});

test('注册表为空：给一条禁用的提示项，不抛错', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, { tags: [], plugins: [] });
    const none = byId(actions, 'tag-none');
    assert.equal(none.disabled, true);
    assert.equal(none.label, '还没有标签');
});

test('清空标签：没有任何标签时禁用，有标签时走 replace 空数组', async () => {
    box.api.calls.length = 0;
    const withTags = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    assert.equal(byId(withTags, 'tag-clear').disabled, false);
    await byId(withTags, 'tag-clear').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin'], [], 'replace']]);

    const withoutTags = buildPluginMenu({ name: 'b-plugin', names: ['b-plugin'] }, t, STATE);
    assert.equal(byId(withoutTags, 'tag-clear').disabled, true);
});

test('启停项：全启用时是「停用」且标 danger，否则是「启用」', async () => {
    box.api.calls.length = 0;
    const allOn = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    const powerOn = byId(allOn, 'power');
    assert.equal(powerOn.label, '停用');
    assert.equal(powerOn.danger, true);
    await powerOn.run();
    assert.deepEqual(box.api.calls, [['bulkToggle', ['a-plugin'], false, true]]);

    box.api.calls.length = 0;
    const someOff = buildPluginMenu({ name: 'b-plugin', names: ['b-plugin'] }, t, STATE);
    const powerOff = byId(someOff, 'power');
    assert.equal(powerOff.label, '启用');
    assert.notEqual(powerOff.danger, true, '「启用」不是危险动作，不该标红');
    await powerOff.run();
    assert.deepEqual(box.api.calls, [['bulkToggle', ['b-plugin'], true, true]]);
});

test('一项都查不到插件时不崩：标签项照出，启停项退化成「启用」', () => {
    const actions = buildPluginMenu({ name: 'ghost', names: ['ghost'] }, t, STATE);
    assert.equal(byId(actions, 'tag-ops').label, '运维');
    assert.equal(byId(actions, 'power').label, '启用');
});

test('写成功会广播变更并弹提示；写失败带 failureLabel 且同样广播', async () => {
    box.announcements.length = 0;
    box.notices.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    await byId(actions, 'tag-ui').run();
    assert.equal(box.announcements.length, 1, '成功后必须广播，界面才会重拉');
    assert.deepEqual(box.notices, [['已添加标签「界面」：1 个插件', true]]);

    // 换一个会抛错的发送端（写操作仍走真正的 menuWrite），验证失败路径
    const failingSend = {
        bulkTags: () => Promise.reject(new Error('boom')),
        bulkToggle: () => Promise.reject(new Error('boom')),
    };
    const failing = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE, box.menuWrite, failingSend);
    box.announcements.length = 0;
    const error = await byId(failing, 'tag-ui').run().then(() => null, (failure) => failure);
    assert.ok(error instanceof Error);
    assert.equal(error.failureLabel, '操作没有生效');
    assert.equal(box.announcements.length, 1, '失败也要广播，界面要重拉回真实状态');
});

test('空 target 不抛错（宿主可能给个空值）', () => {
    const actions = buildPluginMenu({}, t, STATE);
    // 空 target 没有插件可判定，标签一律显示为「未打上」，而不是 `[].every` 恒真的「全部已打上」
    assert.equal(byId(actions, 'tag-ops').label, '运维');
    assert.equal(byId(actions, 'tag-clear').disabled, true);
});

test('buildRowTrigger 交给宿主的是完整 target（{kind, value}），不是裸 value', () => {
    const seen = [];
    const getTriggerProps = (target) => {
        seen.push(target);
        return { onContextMenu: () => {}, tabIndex: 0 };
    };
    const props = buildRowTrigger(getTriggerProps, { name: 'a-plugin', names: ['a-plugin'] });
    assert.equal(typeof props.onContextMenu, 'function');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].kind, 'plugin', '传裸 value 会让宿主按 kind 比对永远匹配不上');
    assert.deepEqual(seen[0].value, { name: 'a-plugin', names: ['a-plugin'] });
});

test('buildRowTrigger 在宿主服务不可用时退回自己的 onContextMenu', () => {
    const props = buildRowTrigger(null, { name: 'a-plugin', names: ['a-plugin'] });
    assert.equal(typeof props.onContextMenu, 'function');
    assert.equal(props.tabIndex, undefined, '兜底不该凭空加焦点位');
});

test('buildRowTrigger 对 null / undefined 目标返回空绑定', () => {
    assert.deepEqual(buildRowTrigger(() => ({ onContextMenu: () => {} }), null), {});
    assert.deepEqual(buildRowTrigger(() => ({ onContextMenu: () => {} }), undefined), {});
});

test('menuTriggers：没服务返回 null，抛错的也返回 null，正常时返回工厂本身', () => {
    assert.equal(menuTriggers(undefined), null);
    assert.equal(menuTriggers(() => {
        throw new Error('boom');
    }), null);
    assert.equal(menuTriggers(() => ({})), null, '缺 getTriggerProps 时不该返回坏东西');
    const factory = () => ({ onContextMenu: () => {} });
    assert.equal(menuTriggers(() => ({ getTriggerProps: factory })), factory);
});
