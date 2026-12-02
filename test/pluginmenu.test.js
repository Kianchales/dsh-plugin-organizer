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
        'menu.scopeBatch': '以下操作作用于已选的 {n} 个插件',
        'menu.scopeSingle': '以下操作只作用于这一行',
        'menu.clearTagsConfirm': '确认清空这 {n} 个插件的标签',
        'menu.toggleConfirmOne': '确认{action}「{name}」',
        'menu.toggleConfirmMany': '确认{action}这 {n} 个插件',
        'menu.noTags': '还没有标签',
        'menu.clearTags': '清空标签',
        'menu.tagged': '已{verb}标签「{tag}」：{n} 个插件',
        'menu.added': '添加',
        'menu.removed': '移除',
        'menu.failed': '操作没有生效',
        enable: '启用',
        disable: '停用',
        'tag.none': '未分类',
        'done.toggle': '已{action}「{name}」。原文件已备份，需要时可以还原。',
        'plugins.one': '个插件',
        'plugins.many': '个插件',
        'tag.saved': '标签已保存',
        'menu.newTagDone': '已新建标签「{tag}」并打给 {n} 个插件',
        'menu.newTagReused': '标签「{tag}」已存在，已打给 {n} 个插件',
        'menu.newTagEmpty': '输入标签名后回车',
        'menu.tagMissing': '这个标签已经不在了',
        'menu.tagColor': '改颜色',
        'menu.tagDelete': '删除标签',
        'menu.tagDeleteConfirm': '确认删除「{name}」',
        'menu.tagDeleted': '已删除标签：{name}',
        'tag.colorHint': '点色块即时改色，所有地方一起生效。',
        'menu.remove': '卸载插件',
        'menu.removeConfirm': '确认卸载「{name}」',
        'menu.removeDone': '已卸载「{name}」，重启 DSH 后生效',
        'menu.removeBlocked': '这个插件不能卸载',
        'menu.tags': '标签',
    };
    return dict[key] ?? key;
};

function loadBuildPluginMenu() {
    const start = SRC.indexOf('/* <pluginmenu>');
    const end = SRC.indexOf('/* </pluginmenu> */');
    assert.ok(start >= 0 && end > start, 'client.js 里必须保留 <pluginmenu> 标记');
    const source = SRC.slice(start, end);
    for (const name of ['pluginByName', 'menuWrite', 'buildPluginMenu', 'menuNames', 'submitNewTag', 'tagRef', 'buildTagMenu']) {
        assert.match(source, new RegExp(`function ${name}\\(`), `<pluginmenu> 段里必须有 ${name}`);
    }
    const prelude = [
        // 抽屉外的东西在这里补桩，函数体本身一个字不改。
        'const MENU_TAG_ICON = "plugin-organizer.tag";',
        'const TAG_DEFAULT_COLOR = "#8a8a8a";',
        'const announcements = [];',
        'const announceChange = () => announcements.push(Date.now());',
        'const notices = [];',
        'const menuBridge = { notify: (text, ok) => notices.push([text, ok]), open: null, state: null };',
        'const tt = (translator, key) => translator(key);',
        'const api = { calls: [], createResult: null, createError: null,',
        '  bulkTags: (...args) => (api.calls.push(["bulkTags", ...args]), Promise.resolve({})),',
        '  bulkToggle: (...args) => (api.calls.push(["bulkToggle", ...args]), Promise.resolve({ mode: "batch", backup: "patch.yml.bak" })),',
        '  tag: (...args) => (api.calls.push(["tag", ...args]), Promise.resolve({ ok: true })),',
        '  remove: (...args) => (api.calls.push(["remove", ...args]), Promise.resolve({ ok: true })),',
        '  createTag: (...args) => { api.calls.push(["createTag", ...args]);',
        '    if (api.createError !== null) return Promise.reject(api.createError);',
        '    return Promise.resolve(api.createResult ?? { ok: true, created: true, tag: { id: "x", name: args[1] }, count: args[0].length }); } };',
    ].join('\n');
    // eslint-disable-next-line no-new-func
    return new Function(
        `${prelude}\n${source}\nreturn { buildPluginMenu, buildTagMenu, tagRef, menuWrite, menuNames, submitNewTag, api, announcements, notices, menuBridge };`,
    )();
}

function loadTriggers() {
    // buildRowTrigger / menuTriggers 在 <pluginmenu> 之外（它们碰 DOM 与全局桥），单独抽取。
    const start = SRC.indexOf('function menuTriggers(');
    const end = SRC.indexOf('/* --------------------------------------------------------------- 数据 */');
    assert.ok(start >= 0 && end > start, 'client.js 里必须保留 menuTriggers / buildRowTrigger');
    const source = SRC.slice(start, end);
    assert.match(source, /function buildRowTrigger\(/, '这段里必须有 buildRowTrigger');
    assert.match(source, /function buildTagTrigger\(/, '这段里必须有 buildTagTrigger');
    const prelude = 'const menuBridge = { open: null };\n';
    // eslint-disable-next-line no-new-func
    return new Function(`${prelude}\n${source}\nreturn { buildRowTrigger, buildTagTrigger, menuTriggers, menuBridge };`)();
}

const box = loadBuildPluginMenu();
const { buildPluginMenu, buildTagMenu, tagRef, menuNames, submitNewTag } = box;
const triggers = loadTriggers();
const { buildRowTrigger, buildTagTrigger, menuTriggers } = triggers;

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
// 标签现在收在「标签 ▸」子菜单里，取子项要往里走一层。
const tagItem = (actions, id) => (byId(actions, 'tags')?.children ?? []).find((action) => action.id === id);

test('单插件：列出全部标签，已打上的带 ✓，颜色跟着标签走', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    const ops = tagItem(actions, 'tag-ops');
    const ui = tagItem(actions, 'tag-ui');
    assert.equal(ops.label, '✓ 运维');
    assert.equal(ui.label, '界面');
    assert.deepEqual(ops.icon, { key: 'plugin-organizer.tag', color: '#4caf7d' });
    // 颜色是注册表上的，不是写死的灰
    assert.deepEqual(ui.icon, { key: 'plugin-organizer.tag', color: '#7c5cff' });
});

test('单插件：首项说明只作用于这一行，不再假装「已选 N 个」', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    // 修复前单选时没有任何作用范围提示，用户看不出右键只会改这一行。
    assert.equal(byId(actions, 'scope').label, '以下操作只作用于这一行');
    assert.equal(byId(actions, 'batch'), undefined);
});

test('多选：首项是禁用的「作用域 N 个」提示，且动作作用到整批', async () => {
    box.api.calls.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin', 'b-plugin'] }, t, STATE);
    const scope = byId(actions, 'scope');
    assert.equal(scope.disabled, true);
    assert.equal(scope.label, '以下操作作用于已选的 2 个插件');

    await tagItem(actions, 'tag-ui').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin', 'b-plugin'], ['ui'], 'add']]);
});

test('多选：只有整批都打了才算已打上（点一下是移除）', async () => {
    box.api.calls.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin', 'b-plugin'] }, t, STATE);
    // ops 只有 a-plugin 有 → 不算整批打上 → 点它是「添加」
    assert.equal(tagItem(actions, 'tag-ops').label, '运维');
    await tagItem(actions, 'tag-ops').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin', 'b-plugin'], ['ops'], 'add']]);
});

test('单插件移除标签：已打上的点一下是 remove', async () => {
    box.api.calls.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    await tagItem(actions, 'tag-ops').run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin'], ['ops'], 'remove']]);
});

test('注册表为空：给一条禁用的提示项，不抛错', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, { tags: [], plugins: [] });
    const none = byId(actions, 'tag-none');
    assert.equal(none.disabled, true);
    assert.equal(none.label, '还没有标签');
});

test('清空标签：没有任何标签时禁用；有标签时收进两级确认，第二级才走 replace 空数组', async () => {
    box.api.calls.length = 0;
    const withTags = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    const item = byId(withTags, 'tag-clear');
    assert.equal(item.disabled, false);
    assert.equal(item.run, undefined, '父项不该直接抹掉标签');
    assert.equal(item.children[0].label, '确认清空这 1 个插件的标签');
    await item.children[0].run();
    assert.deepEqual(box.api.calls, [['bulkTags', ['a-plugin'], [], 'replace']]);

    const withoutTags = buildPluginMenu({ name: 'b-plugin', names: ['b-plugin'] }, t, STATE);
    assert.equal(byId(withoutTags, 'tag-clear').disabled, true);
    assert.equal(byId(withoutTags, 'tag-clear').children, undefined);
});

test('启停项：两级确认；全启用时是「停用」且标 danger，否则是「启用」', async () => {
    box.api.calls.length = 0;
    const allOn = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    const powerOn = byId(allOn, 'power');
    assert.equal(powerOn.label, '停用');
    assert.equal(powerOn.danger, true);
    assert.equal(powerOn.run, undefined, '修复前点了就直接 bulkToggle(confirm=true)');
    assert.equal(powerOn.children[0].label, '确认停用「a-plugin」');
    await powerOn.children[0].run();
    assert.deepEqual(box.api.calls, [['bulkToggle', ['a-plugin'], false, true]]);

    box.api.calls.length = 0;
    const someOff = buildPluginMenu({ name: 'b-plugin', names: ['b-plugin'] }, t, STATE);
    const powerOff = byId(someOff, 'power');
    assert.equal(powerOff.label, '启用');
    assert.notEqual(powerOff.danger, true, '「启用」不是危险动作，不该标红');
    await powerOff.children[0].run();
    assert.deepEqual(box.api.calls, [['bulkToggle', ['b-plugin'], true, true]]);
});

test('启停项：多选时确认文案带上数量，避免「以为只改一行」', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin', 'b-plugin'] }, t, STATE);
    const item = byId(actions, 'power');
    assert.equal(item.label, '启用（2）');
    assert.equal(item.children[0].label, '确认启用这 2 个插件');
    assert.equal(item.children.length, 1);
});

test('一项都查不到插件时不崩：标签项照出，启停项退化成「启用」', () => {
    const actions = buildPluginMenu({ name: 'ghost', names: ['ghost'] }, t, STATE);
    assert.equal(tagItem(actions, 'tag-ops').label, '运维');
    assert.equal(byId(actions, 'power').label, '启用');
});

test('写成功会广播变更并弹提示；写失败带 failureLabel 且同样广播', async () => {
    box.announcements.length = 0;
    box.notices.length = 0;
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    await tagItem(actions, 'tag-ui').run();
    assert.equal(box.announcements.length, 1, '成功后必须广播，界面才会重拉');
    assert.deepEqual(box.notices, [['已添加标签「界面」：1 个插件', true]]);

    // 换一个会抛错的发送端（写操作仍走真正的 menuWrite），验证失败路径
    const failingSend = {
        bulkTags: () => Promise.reject(new Error('boom')),
        bulkToggle: () => Promise.reject(new Error('boom')),
    };
    const failing = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE, box.menuWrite, failingSend);
    box.announcements.length = 0;
    const error = await tagItem(failing, 'tag-ui').run().then(() => null, (failure) => failure);
    assert.ok(error instanceof Error);
    assert.equal(error.failureLabel, '操作没有生效');
    assert.equal(box.announcements.length, 1, '失败也要广播，界面要重拉回真实状态');
});

test('空 target 不抛错（宿主可能给个空值）', () => {
    const actions = buildPluginMenu({}, t, STATE);
    // 空 target 没有插件可判定，标签一律显示为「未打上」，而不是 `[].every` 恒真的「全部已打上」
    assert.equal(tagItem(actions, 'tag-ops').label, '运维');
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

/* ------------------------------------------- 菜单里的「新建标签并打上」 */

test('menuNames：优先整批勾选，退回单行，空目标给空数组', () => {
    assert.deepEqual(menuNames({ name: 'a', names: ['a', 'b'] }), ['a', 'b']);
    assert.deepEqual(menuNames({ name: 'a', names: [] }), ['a'], '空 names 要退回这一行');
    assert.deepEqual(menuNames({ name: 'a' }), ['a']);
    assert.deepEqual(menuNames({}), []);
    assert.deepEqual(menuNames(undefined), []);
});

test('menuNames：也吃完整 target —— contextMenu.content 槽位传的是 { kind, value }', () => {
    // 这一条是冒烟测试抓出来的真 bug：注册表给 resolve() 的是 target.value，
    // 但槽位收到的是完整 target，不剥一层就会让输入框永远禁用。
    assert.deepEqual(menuNames({ kind: 'plugin', value: { name: 'a', names: ['a', 'b'] } }), ['a', 'b']);
    assert.deepEqual(menuNames({ kind: 'plugin', value: { name: 'a' } }), ['a']);
    assert.deepEqual(menuNames({ kind: 'plugin', value: {} }), []);
    assert.deepEqual(menuNames({ kind: 'plugin', value: null }), []);
});

test('submitNewTag：建标签并打给整批，成功后广播 + Toast', async () => {
    box.api.calls.length = 0;
    box.notices.length = 0;
    box.announcements.length = 0;
    box.api.createResult = { ok: true, created: true, tag: { id: 'new-1', name: '  测试 ' }, count: 2 };

    const result = await submitNewTag('  测试 ', ['a-plugin', 'b-plugin'], t);

    assert.equal(result.ok, true);
    assert.equal(result.created, true);
    // 名字要 trim 后再发，别把用户敲的空格存进注册表
    assert.deepEqual(box.api.calls, [['createTag', ['a-plugin', 'b-plugin'], '测试']]);
    assert.equal(box.announcements.length, 1, '写完要广播，界面才会重拉');
    assert.deepEqual(box.notices, [['已新建标签「  测试 」并打给 2 个插件', true]]);
});

test('submitNewTag：同名标签已存在时用「已存在」的文案，不谎报新建', async () => {
    box.notices.length = 0;
    box.api.createResult = { ok: true, created: false, tag: { id: 'ops', name: '运维' }, count: 1 };

    const result = await submitNewTag('运维', ['a-plugin'], t);

    assert.equal(result.ok, true);
    assert.equal(result.created, false);
    assert.deepEqual(box.notices, [['标签「运维」已存在，已打给 1 个插件', true]]);
});

test('submitNewTag：空名字不发请求（不靠服务端挡）', async () => {
    box.api.calls.length = 0;
    const result = await submitNewTag('   ', ['a-plugin'], t);
    assert.deepEqual(result, { ok: false, reason: 'empty' });
    assert.deepEqual(box.api.calls, []);
});

test('submitNewTag：没有可打的插件时不发请求', async () => {
    box.api.calls.length = 0;
    const result = await submitNewTag('测试', [], t);
    assert.deepEqual(result, { ok: false, reason: 'no-plugin' });
    assert.deepEqual(box.api.calls, []);
});

test('submitNewTag：失败也广播（可能建了标签没打上），错误带上 failureLabel', async () => {
    box.api.calls.length = 0;
    box.announcements.length = 0;
    box.api.createError = Object.assign(new Error('标签名不能为空'), { code: 'bad-tag-name' });

    const result = await submitNewTag('x', ['a-plugin'], t);

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'failed');
    assert.equal(result.error.failureLabel, '操作没有生效');
    assert.equal(box.announcements.length, 1, '失败后界面也得重拉，可能已经建了标签');
    box.api.createError = null;
});

/* ------------------------------------------- 标签自身的右键菜单 */

const TAG_STATE = {
    tags: [
        { id: 'ops', name: '运维', color: '#4caf7d', order: 10 },
        { id: 'ui', name: '界面', color: '#7c5cff', order: 20 },
    ],
    palette: [
        { id: 'slate', hex: '#8a8a8a' },
        { id: 'red', hex: '#e5484d' },
        { id: 'emerald', hex: '#4caf7d' },
    ],
};

test('tagRef：两种入参形状都吃（resolve 收 value，content 槽位收完整 target）', () => {
    assert.deepEqual(tagRef({ id: 'ops', name: '运维' }), { id: 'ops', name: '运维', color: undefined });
    assert.deepEqual(
        tagRef({ kind: 'tag', value: { id: 'ops', name: '运维', color: '#4caf7d' } }),
        { id: 'ops', name: '运维', color: '#4caf7d' },
    );
    assert.equal(tagRef({ id: '' }), null, '空 id 不算目标');
    assert.equal(tagRef({}), null);
    assert.equal(tagRef(undefined), null);
});

test('标签菜单：首项是不可点的名字标题，然后是改色与删除', () => {
    const actions = buildTagMenu({ id: 'ops', name: '运维', color: '#4caf7d' }, t, TAG_STATE);
    assert.equal(actions[0].id, 'head');
    assert.equal(actions[0].label, '「运维」', '标题要带书名号，让用户确认改的是哪个标签');
    assert.equal(actions[0].disabled, true, '标题项不可点');

    const color = actions.find((action) => action.id === 'color');
    assert.ok(color, '必须有改颜色项');
    assert.equal(color.label, '改颜色');
    assert.ok(Array.isArray(color.children) && color.children.length === 3, '子菜单列出整份调色板');
});

test('标签菜单：调色板子项标出当前色（✓），点一下发 color 动作', async () => {
    const actions = buildTagMenu({ id: 'ops', name: '运维', color: '#4caf7d' }, t, TAG_STATE);
    const color = actions.find((action) => action.id === 'color');

    const emerald = color.children.find((child) => child.id === 'c-emerald');
    const red = color.children.find((child) => child.id === 'c-red');
    assert.equal(emerald.label, '✓ emerald', '当前色要带 ✓');
    assert.equal(red.label, 'red', '非当前色不带 ✓');
    assert.equal(emerald.icon.color, '#4caf7d', '子项图标要用该颜色，菜单里才看得出色块');

    box.api.calls.length = 0;
    await emerald.run();
    assert.deepEqual(box.api.calls, [['tag', { action: 'color', id: 'ops', color: '#4caf7d' }]]);
});

test('标签菜单：颜色大小写不影响 ✓ 的判定', () => {
    const state = { tags: [{ id: 'ops', name: '运维', color: '#4CAF7D' }], palette: TAG_STATE.palette };
    const actions = buildTagMenu({ id: 'ops', name: '运维', color: '#4CAF7D' }, t, state);
    const emerald = actions.find((action) => action.id === 'color').children.find((child) => child.id === 'c-emerald');
    assert.equal(emerald.label, '✓ emerald');
});

test('标签菜单：删除收在两级子菜单里，第二级才真删', async () => {
    const actions = buildTagMenu({ id: 'ops', name: '运维', color: '#4caf7d' }, t, TAG_STATE);
    const del = actions.find((action) => action.id === 'delete');
    assert.ok(del, '必须有删除项');
    assert.equal(del.danger, true, '删除是危险操作');
    assert.equal(del.run, undefined, '父项本身不能点，必须走子菜单确认');
    assert.equal(del.children.length, 1);

    const confirm = del.children[0];
    assert.equal(confirm.id, 'confirm');
    assert.equal(confirm.label, '确认删除「运维」', '确认项要把名字念出来，防止删错');
    assert.equal(confirm.danger, true);

    box.api.calls.length = 0;
    await confirm.run();
    assert.deepEqual(box.api.calls, [['tag', { action: 'delete', id: 'ops' }]]);
});

test('标签菜单：标签已被删掉时只回一条不可点的提示，不崩', () => {
    const actions = buildTagMenu({ id: 'ghost', name: '幽灵' }, t, TAG_STATE);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].id, 'gone');
    assert.equal(actions[0].disabled, true);
    assert.equal(actions[0].label, '这个标签已经不在了');
});

test('标签菜单：注册表为空 / 调色板为空时也不崩', () => {
    const empty = buildTagMenu({ id: 'x' }, t, { tags: [], palette: [] });
    assert.equal(empty[0].id, 'gone');

    const noPalette = buildTagMenu({ id: 'ops' }, t, { tags: TAG_STATE.tags, palette: [] });
    assert.equal(noPalette.some((action) => action.id === 'color'), false, '没有调色板就不出改色项');
    assert.ok(noPalette.some((action) => action.id === 'delete'), '删除仍然可用');
});

test('buildTagTrigger：目标带 kind=tag 与 id/name/color', () => {
    let captured = null;
    const props = buildTagTrigger((target) => {
        captured = target;
        return { onContextMenu: () => {} };
    }, { id: 'ops', name: '运维', color: '#4caf7d' });

    assert.equal(typeof props.onContextMenu, 'function');
    assert.deepEqual(captured, { kind: 'tag', value: { id: 'ops', name: '运维', color: '#4caf7d' } });
});

test('buildTagTrigger：没有 id 的标签不挂手势（不该凭 id 猜一个不存在的标签）', () => {
    assert.deepEqual(buildTagTrigger(() => ({ onContextMenu: () => {} }), null), {});
    assert.deepEqual(buildTagTrigger(() => ({ onContextMenu: () => {} }), {}), {});
});

test('buildTagTrigger：宿主没给工厂时退回自己的 onContextMenu，并带 kind=tag', () => {
    const opened = [];
    // 注意：buildTagTrigger 和 menuBridge 在同一个求值作用域里，要改的是那份。
    triggers.menuBridge.open = (target, point) => opened.push([target, point]);
    const props = buildTagTrigger(null, { id: 'ui', name: '界面', color: '#7c5cff' });
    const event = { clientX: 12, clientY: 34, preventDefault() {}, stopPropagation() {} };
    props.onContextMenu(event);
    assert.deepEqual(opened, [[{ kind: 'tag', value: { id: 'ui', name: '界面', color: '#7c5cff' } }, { x: 12, y: 34 }]]);
    triggers.menuBridge.open = null;
});

test('卸载项：单个可卸载的插件给两级确认，第二级才真调 remove', async () => {
    const state = { tags: TAGS, plugins: [{ name: 'a-plugin', enabled: true, tags: [], removable: true }] };
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, state);
    const item = byId(actions, 'remove');
    assert.ok(item, '应出现卸载项');
    assert.equal(item.danger, true);
    assert.equal(item.run, undefined, '父项不该直接执行');
    assert.equal(item.children.length, 1);
    await item.children[0].run();
    assert.deepEqual(box.api.calls.at(-1), ['remove', 'a-plugin']);
});

test('卸载项：标了不可卸载、或点的是本插件自己，只给一条禁用的说明', () => {
    for (const plugin of [
        { name: 'a-plugin', enabled: true, tags: [], removable: false },
        { name: 'dsh-plugin-organizer', enabled: true, tags: [], removable: true },
    ]) {
        const actions = buildPluginMenu({ name: plugin.name, names: [plugin.name] }, t, { tags: TAGS, plugins: [plugin] });
        const item = byId(actions, 'remove-blocked');
        assert.ok(item, `${plugin.name} 应显示不可卸载`);
        assert.equal(item.disabled, true);
        assert.equal(byId(actions, 'remove'), undefined);
    }
});

test('卸载项：一次选多个时不给卸载入口（一次删一堆太危险）', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin', 'b-plugin'] }, t, STATE);
    assert.equal(byId(actions, 'remove'), undefined);
    assert.equal(byId(actions, 'remove-blocked'), undefined);
});

test('标签菜单：分组标题上带整组开关，两级确认后一次作用于该组全部插件', async () => {
    const state = {
        tags: TAGS,
        palette: [],
        plugins: [
            { name: 'a-plugin', enabled: true, tags: ['ops'] },
            { name: 'b-plugin', enabled: true, tags: ['ops'] },
            { name: 'c-plugin', enabled: false, tags: [] },
        ],
    };
    const actions = buildTagMenu({ id: 'ops', name: '运维', color: '#4caf7d' }, t, state);
    const item = byId(actions, 'power');
    assert.ok(item, '应出现整组开关');
    assert.equal(item.label, '停用（2）');
    assert.equal(item.run, undefined, '整组启停不能点一下就发生');
    assert.equal(item.children[0].label, '确认停用这 2 个插件');
    await item.children[0].run();
    assert.deepEqual(box.api.calls.at(-1), ['bulkToggle', ['a-plugin', 'b-plugin'], false, true]);
});

test('标签收成一行：顶层只有「标签 ▸」一项，全部标签放在它的子菜单里', () => {
    const actions = buildPluginMenu({ name: 'a-plugin', names: ['a-plugin'] }, t, STATE);
    // 顶层不该再逐个平铺标签 —— 十几个标签会把启停、卸载挤出屏幕。
    assert.equal(byId(actions, 'tag-ops'), undefined);
    assert.equal(byId(actions, 'tag-ui'), undefined);
    const row = byId(actions, 'tags');
    assert.ok(row, '应有「标签」这一行');
    assert.equal(row.children.length, TAGS.length);
    assert.equal(row.label, '标签（1）', '括号里是整批都已打上的标签数');
    assert.deepEqual(row.children.map((item) => item.id), ['tag-ops', 'tag-ui']);
});

test('没有已打上的标签时，行标题不带括号', () => {
    const actions = buildPluginMenu({ name: 'b-plugin', names: ['b-plugin'] }, t, STATE);
    assert.equal(byId(actions, 'tags').label, '标签');
});
