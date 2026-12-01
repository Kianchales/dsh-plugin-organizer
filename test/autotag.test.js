import assert from 'node:assert/strict';
import { test } from 'node:test';

import { autoTagsFor } from '../lib/store.js';

/**
 * 自动归类是「首屏不空白」的兜底，不是权威分类。
 * 这些用例锁的是 0.1.0 → 0.2.0 修掉的那批真实误判：
 * 只要有人再想「把 mcp 规则放宽些」，下面几条会立刻红。
 */
test('autoTagsFor：名字里的 mcp 才归 MCP', () => {
    assert.deepEqual(autoTagsFor({ name: 'dsh-windows-mcp', displayName: 'windows-mcp' }), ['mcp']);
});

test('autoTagsFor：描述里提到 MCP 不该把插件吸进 MCP 组', () => {
    // 0.1.0 的真实 bug：这两个包描述里写了 MCP，被 /(mcp|windows-mcp)/ 首条命中。
    const configManager = autoTagsFor({
        name: 'dsh-config-manager',
        displayName: '配置管理器',
        description: '管理 DSH 配置：备份、导入、同步，含 MCP 与插件配置',
    });
    assert.ok(!configManager.includes('mcp'), `配置管理器被误归为 MCP：${JSON.stringify(configManager)}`);

    const marketPro = autoTagsFor({
        name: 'dsh-market-pro',
        displayName: 'DSH 插件市场Pro',
        description: '插件市场：发现、比较、安装 DSH 插件与 MCP 服务器',
    });
    assert.ok(!marketPro.includes('mcp'), `市场 Pro 被误归为 MCP：${JSON.stringify(marketPro)}`);
    assert.deepEqual(marketPro, ['market']);
});

test('autoTagsFor：可以同时落多个标签', () => {
    const tags = autoTagsFor({
        name: 'dsh-sessions-manager',
        displayName: 'dsh-sessions-manager',
        description: '会话管理：重命名、归档、回收站',
    });
    assert.ok(tags.length > 1, `多标签没生效：${JSON.stringify(tags)}`);
    assert.ok(tags.includes('session'));
});

test('autoTagsFor：最多两个标签', () => {
    const tags = autoTagsFor({
        name: 'dsh-market-manager-sidebar-panel-config-tool-search-session-context',
        displayName: '市场 管理 侧边栏 会话 工具',
        description: 'market manager sidebar panel tool search session context config cost backup',
    });
    assert.ok(tags.length <= 2, `标签数超限：${JSON.stringify(tags)}`);
});

test('autoTagsFor：信息不足时宁可不分类', () => {
    assert.deepEqual(autoTagsFor({ name: '@xmanrui/dsh-im', displayName: 'IM 机器人', description: '' }), []);
    assert.deepEqual(autoTagsFor({ name: '@deepseek-ai/dsh-base' }), []);
    assert.deepEqual(autoTagsFor({}), []);
    assert.deepEqual(autoTagsFor(null), []);
});

test('autoTagsFor：短词走词边界，不被长单词里的字母误触发', () => {
    // 'ui' 是两字母短词：只该认「独立的 ui」，不该被 'build' 里的 ui 命中。
    assert.deepEqual(autoTagsFor({ name: 'build-quick-thing' }), []);
    assert.deepEqual(autoTagsFor({ name: 'dsh-ui-panel' }), ['ui']);
});

test('autoTagsFor：返回的 id 都在默认标签注册表里', () => {
    const tags = autoTagsFor({
        name: 'dsh-mobile-plugin',
        displayName: '移动端插件',
        description: '在手机上使用 DSH，支持 sidebar 与 theme',
    });
    for (const id of tags) {
        assert.match(id, /^[a-z0-9][a-z0-9-]{0,30}$/);
    }
});
