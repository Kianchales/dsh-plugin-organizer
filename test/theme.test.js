import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 主题的回归约束。
 *
 * 这里守的不是「长什么样」，而是「颜色从哪来」：
 *   1. 只允许用 DSH 官方令牌 —— 自造的名字（`--dsw-alias-fg-primary` 之类）不会跟主题变，
 *      只会悄悄用兜底色蒙混过关；
 *   2. 样式表必须全部挂在 `[data-po]` 下面 —— 否则会漏进宿主界面；
 *   3. 行卡片的底色与阴影必须留给样式表 —— 一旦写成内联，`:hover` 就永远盖不过它。
 */

const SOURCE = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

/** 去掉注释后的代码：注释里会举反例（「不再自造 --dsw-alias-fg-primary 这种名字」），不该算违规。 */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

/** DSH 官方主题令牌（cordis inspect 的 client/Theme listTokens 结果）。 */
const OFFICIAL = new Set([
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-overlay',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-brand-primary',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-state-idle-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-primary',
    '--dsw-specific-sidebar-fill',
]);

const themeStart = SOURCE.indexOf('const C = {');
const themeEnd = SOURCE.indexOf('function ensureSkin()');
const THEME = SOURCE.slice(themeStart, themeEnd);

test('主题只用 DSH 官方令牌，不自造 --dsw-alias-* 名字', () => {
    const used = new Set([...THEME.matchAll(/var\((--dsw-[a-z0-9-]+)/g)].map((hit) => hit[1]));
    assert.ok(used.size >= 8, `令牌用得比预期少：${[...used].join(', ')}`);
    const unknown = [...used].filter((name) => !OFFICIAL.has(name));
    assert.deepEqual(unknown, [], `用了官方清单之外的令牌：${unknown.join(', ')}`);
});

test('旧的自造令牌名不再出现（切主题要跟着变）', () => {
    const legacy = [
        '--dsw-alias-fg-primary',
        '--dsw-alias-fg-secondary',
        '--dsw-alias-fg-tertiary',
        '--dsw-alias-fg-danger',
        '--dsw-alias-fg-success',
        '--dsw-alias-bg-secondary',
        '--dsw-alias-bg-tertiary',
        '--dsw-alias-border-primary',
        '--dsw-alias-accent-primary',
    ];
    const remaining = legacy.filter((name) => CODE.includes(name));
    assert.deepEqual(remaining, [], `还有旧令牌没换：${remaining.join(', ')}`);
});

test('每个令牌都带兜底色：令牌缺失时不会黑底黑字', () => {
    const bare = [...THEME.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map((hit) => hit[1]);
    assert.deepEqual(bare, [], `这些令牌没有兜底值：${bare.join(', ')}`);
});

test('皮肤样式表的每条规则都挂在 [data-po] 作用域下', () => {
    const cssStart = SOURCE.indexOf('const SKIN_CSS = [');
    const cssEnd = SOURCE.indexOf('].join("");', cssStart);
    assert.ok(cssStart > 0 && cssEnd > cssStart, '找不到 SKIN_CSS');
    const rules = [...SOURCE.slice(cssStart, cssEnd).matchAll(/"([^"]+)",/g)].map((hit) => hit[1]);
    assert.ok(rules.length >= 8, `规则比预期少：${rules.length}`);
    // 两类允许：挂在 [data-po] 下的；以及只认我们自己 data-po-* 属性的规则
    // （菜单输入框要提到宿主菜单顶部，那段 DOM 不在 [data-po] 里，只能靠属性选择器认领）。
    const leaky = rules.filter((rule) => !rule.startsWith('[data-po]')
        && !rule.startsWith('@media')
        && !/data-po-[a-z]+/.test(rule));
    assert.deepEqual(leaky, [], `有规则没限定作用域：${leaky.join(' | ')}`);
});

test('样式表只注入一次，且注册前就注入（首屏就有 hover 规则）', () => {
    assert.equal(SOURCE.split('document.getElementById(STYLE_ID) !== null').length - 1, 1, '幂等守卫只应出现一次');
    assert.equal(SOURCE.split('ensureSkin();').length - 1, 1, 'ensureSkin 应当只被调用一次');
    const callAt = SOURCE.indexOf('ensureSkin();');
    const mountAt = SOURCE.indexOf('const mount = (slotName');
    assert.ok(callAt > 0 && mountAt > callAt, 'ensureSkin 必须在注册槽位之前调用');
});

test('行卡片的底色与阴影留给样式表，内联样式不许写', () => {
    const rowStart = SOURCE.indexOf('const rowStyle = {');
    const rowEnd = SOURCE.indexOf('};', rowStart);
    const rowStyle = SOURCE.slice(rowStart, rowEnd);
    assert.ok(rowStyle.includes('gridTemplateColumns'), 'rowStyle 至少还是网格布局');
    assert.ok(!rowStyle.includes('background'), 'rowStyle 不能写 background —— 内联会盖掉 :hover');
    assert.ok(!rowStyle.includes('boxShadow'), 'rowStyle 不能写 boxShadow —— 选中强调条要靠样式表');
});

test('插件行必须带上 data-po-row 与 data-selected，样式表才有东西可挂', () => {
    assert.ok(SOURCE.includes('"data-po-row": ""'), '缺少 data-po-row');
    assert.ok(SOURCE.includes('"data-selected": selected === true ? "true" : "false"'), '缺少 data-selected');
    assert.ok(SOURCE.includes('"data-po": "", style: S.wrap'), '视图根节点缺少 data-po 作用域');
    assert.ok(SOURCE.includes('"data-po-chip": ""'), '标签卡缺少 data-po-chip');
});

test('选中只在样式表里定义一次：内联的 chipOn 与样式表的强调底不打架', () => {
    // chipOn 只允许出现在三处共用点 + 定义本身，多一处就说明又有人开始各画各的。
    const uses = SOURCE.split('...S.chipOn').length - 1;
    assert.equal(uses, 3, `共用点应当是 3 处，实际 ${uses} 处`);
    assert.ok(THEME.includes('chipOn: {'), 'S.chipOn 定义丢了');
});
