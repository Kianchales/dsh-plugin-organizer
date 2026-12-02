/**
 * P2 服务端回归：入口校验、预设恢复回滚、清单缓存。
 *
 * 走的是「真 apply() + 假 ctx + 假 req/res」：不拉真服务，但路由守卫、读写盘、
 * 锁与回滚都是真跑。每条注释写清「修复前会怎样」。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { parsePatchRows } from '../lib/inventory.js';

const INDEX = new URL('../lib/index.js', import.meta.url).href;
const API = '/api/dsh-plugin-organizer';

const PROFILE_PATCH = '- id: dsh-x\n  name: dsh-x\n  disabled: true\n';

const STATE = (presets = []) => ({
    version: 3,
    tags: [{ id: 'mcp', name: 'MCP', color: '#4c8dff', order: 10 }],
    pluginTags: {},
    notes: {},
    meta: {},
    presets,
    catalogSources: [],
    pluginOrder: [],
});

function fakeRes() {
    const captured = { status: 0, headers: null, body: null };
    return {
        headersSent: false,
        captured,
        writeHead(status, headers) {
            captured.status = status;
            captured.headers = headers;
            this.headersSent = true;
        },
        end(payload) {
            captured.body = payload;
        },
    };
}

async function boot(profileDir) {
    const registered = [];
    const ctx = {
        inject(deps, callback) {
            if (!deps.includes('webServer')) return;
            callback({
                webServer: {
                    register(route) {
                        registered.push(route);
                        return () => {};
                    },
                },
                effect(setup) {
                    setup();
                },
            });
        },
        effect() {},
        get() {
            return undefined;
        },
        logger: { warn() {}, info() {} },
    };
    const mod = await import(INDEX);
    mod.apply(ctx, { profileDir });
    return new Map(registered.map((route) => [route.path, route]));
}

async function writeJsonFile(file, value) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const PRESET = {
    id: 'p-test',
    name: '启用 dsh-x',
    createdAt: '2026-01-01T00:00:00.000Z',
    pluginCount: 1,
    data: { enabled: { 'dsh-x': true }, tags: {}, notes: {}, meta: {} },
};

async function setup({ presets = [] } = {}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'po-p2-server-'));
    const home = path.join(root, 'home');
    const profile = path.join(root, 'profile');
    await writeJsonFile(path.join(profile, 'package.json'), {
        name: 'fixture',
        dsh: { profile: { bundles: ['dsh-x'] } },
        dependencies: { 'dsh-x': '1.0.0' },
    });
    await writeJsonFile(path.join(profile, 'node_modules', 'dsh-x', 'package.json'), {
        name: 'dsh-x',
        version: '1.0.0',
        description: '测试用插件',
    });
    await fs.writeFile(path.join(profile, 'cordis.patch.yml'), PROFILE_PATCH, 'utf8');
    await writeJsonFile(path.join(home, 'plugin-organizer', 'state.json'), STATE(presets));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
    const routes = await boot(profile);
    return {
        root,
        home,
        profile,
        routes,
        async cleanup() {
            if (previousHome === undefined) delete process.env.DSH_HOME;
            else process.env.DSH_HOME = previousHome;
            await fs.rm(root, { recursive: true, force: true });
        },
    };
}

async function call(routes, routePath, { method = 'GET', body } = {}) {
    const res = fakeRes();
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')];
    const req = Readable.from(chunks);
    req.method = method;
    req.headers = body === undefined ? {} : { 'content-type': 'application/json' };
    req.socket = { remoteAddress: '127.0.0.1' };
    await routes.get(routePath).handler(req, res);
    return {
        status: res.captured.status,
        body: res.captured.body === null ? null : JSON.parse(res.captured.body),
    };
}

test('POST /preset：空名字 / 缺名字给 400，不建空名快照', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    // 修复前 `buildPresetSnapshot({ name: body.name })` 直接收下 undefined：
    // 列表里多出一行空白，恢复时更不知道它是什么。
    for (const body of [{}, { name: '   ' }, { name: 42 }]) {
        const res = await call(env.routes, `${API}/preset`, {
            method: 'POST',
            body: { action: 'save', ...body },
        });
        assert.equal(res.status, 400, `name=${JSON.stringify(body.name)} 应被拒`);
        assert.equal(res.body.code, 'bad-preset-name');
    }
    const state = JSON.parse(await fs.readFile(path.join(env.home, 'plugin-organizer', 'state.json'), 'utf8'));
    assert.deepEqual(state.presets, [], '被拒的保存不能留下任何快照');
});

test('/pluginTags：tags 不是数组时给 400，绝不悄悄清空', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    // 修复前 normalizeTags("mcp") 被当成空数组，接口照常 200 —— 客户端传错一次，
    // 这个插件的标签就被整份清空，而且用户完全看不到报错。
    const bad = await call(env.routes, `${API}/pluginTags`, { method: 'POST', body: { plugin: 'dsh-x', tags: 'mcp' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'bad-tags');
    const state = JSON.parse(await fs.readFile(path.join(env.home, 'plugin-organizer', 'state.json'), 'utf8'));
    assert.deepEqual(state.pluginTags, {});
});

test('/pluginTags：注册表里没有的标签 id 给 404，不写脏数据', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    // 修复前 unknown id 直接落盘，界面上就成了「挂着一个不存在的标签」：
    // 按它筛不到任何插件，删标签时还要单独清一次。
    const bad = await call(env.routes, `${API}/pluginTags`, { method: 'POST', body: { plugin: 'dsh-x', tags: ['mcp', 'no-such-tag'] } });
    assert.equal(bad.status, 404);
    assert.equal(bad.body.code, 'tag-not-found');
    const state = JSON.parse(await fs.readFile(path.join(env.home, 'plugin-organizer', 'state.json'), 'utf8'));
    assert.deepEqual(state.pluginTags, {});
});

test('/pluginTags：合法标签照旧写入（空数组仍是显式未分类）', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    const ok = await call(env.routes, `${API}/pluginTags`, { method: 'POST', body: { plugin: 'dsh-x', tags: ['mcp'] } });
    assert.equal(ok.status, 200);
    const cleared = await call(env.routes, `${API}/pluginTags`, { method: 'POST', body: { plugin: 'dsh-x', tags: [] } });
    assert.equal(cleared.status, 200);
    const state = JSON.parse(await fs.readFile(path.join(env.home, 'plugin-organizer', 'state.json'), 'utf8'));
    assert.deepEqual(state.pluginTags['dsh-x'], []);
});

test('/toggle 与 /bulkToggle：enabled 缺失或非布尔必须 400', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    // 修复前 `body.enabled !== false` 把缺失值当 true：拼错字段名的请求
    // （比如写成 disabled）会静默把插件启用，补丁层被改掉却没有任何提示。
    const one = await call(env.routes, `${API}/toggle`, { method: 'POST', body: { plugin: 'dsh-x' } });
    assert.equal(one.status, 400);
    assert.equal(one.body.code, 'bad-enabled');
    const many = await call(env.routes, `${API}/bulkToggle`, { method: 'POST', body: { plugins: ['dsh-x'] } });
    assert.equal(many.status, 400);
    assert.equal(many.body.code, 'bad-enabled');
    const text = await fs.readFile(path.join(env.profile, 'cordis.patch.yml'), 'utf8');
    assert.equal(text, PROFILE_PATCH, '被拒的请求不能改动补丁层');
});

test('/bulkTags：tags 不是数组时给 400（replace 不能被当成清空）', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    // 修复前 replace + 非数组：normalizeTags 悄悄给空数组，一次调用把整批标签清光。
    const bad = await call(env.routes, `${API}/bulkTags`, { method: 'POST', body: { plugins: ['dsh-x'], mode: 'replace', tags: null } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'bad-tags');
});

test('预设恢复：state 写入失败时把补丁层退回原样', async (t) => {
    const env = await setup({ presets: [PRESET] });
    t.after(() => env.cleanup());
    // 用「state.json.lock 被占住」让第二步必然失败：修复前补丁层已经被 applyToggle
    // 改成了 disabled: false，而 state.json 没写成 —— 留下插件已启用、标签仍旧的中间态。
    await fs.mkdir(path.join(env.home, 'plugin-organizer', 'state.json.lock'), { recursive: true });
    const result = await call(env.routes, `${API}/preset`, {
        method: 'POST',
        body: { action: 'restore', id: PRESET.id, confirm: true },
    });
    assert.equal(result.status, 500, JSON.stringify(result.body));
    const text = await fs.readFile(path.join(env.profile, 'cordis.patch.yml'), 'utf8');
    assert.equal(text, PROFILE_PATCH, '失败后补丁层必须回到原样');
});

test('清单缓存：补丁层变了，下一次 /state 立刻反映新状态', async (t) => {
    const env = await setup();
    t.after(() => env.cleanup());
    const before = await call(env.routes, `${API}/state`);
    assert.equal(before.status, 200);
    assert.equal(before.body.plugins[0].enabled, false);
    const toggled = await call(env.routes, `${API}/toggle`, { method: 'POST', body: { plugin: 'dsh-x', enabled: true, confirm: true } });
    assert.equal(toggled.status, 200, JSON.stringify(toggled.body));
    // 缓存键含 cordis.patch.yml 的 size/mtime：启停改的是这个文件，必须立刻失效，
    // 否则界面刷新后还是旧状态，用户会以为「点了没生效」。
    const after = await call(env.routes, `${API}/state`);
    assert.equal(after.body.plugins[0].enabled, true);
});

test('inventory：config 块里的 disabled 不算整行停用', () => {
    // 修复前只按「同名键取缩进最浅」判断，config 内部唯一一个 disabled: true
    // 也会被提升成整行属性，界面把正常插件显示成「已停用」。
    const rows = parsePatchRows([
        '- id: dsh-x',
        '  name: dsh-x',
        '  config:',
        '    disabled: true',
        '',
    ].join('\n'));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].disabled, undefined, 'config 内的 disabled 不能冒领');
    assert.equal(rows[0].name, 'dsh-x');
    const explicit = parsePatchRows('- id: dsh-x\n  disabled: true\n  config:\n    disabled: false\n');
    assert.equal(explicit[0].disabled, 'true', '真正的整行 disabled 仍要读到');
});
