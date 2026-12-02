/**
 * `POST /createTag` 的端到端用例：建标签 + 打给插件，必须是一个事务。
 *
 * 这条端点是为右键菜单的输入框加的：用户只输入名字，id 由服务端派生。
 * 所以这里重点锁三件事：
 *   1. 名字 → id 派生在真实请求里真的落到了注册表上（不是只在纯函数里绿）；
 *   2. 同名标签**复用**而不是报 409 —— 但那不叫「新建」，`created` 必须是 false；
 *   3. 建标签与打标签同生共死：插件名非法时不能留下一个孤儿标签。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { apply } from '../lib/index.js';

const CREATE = '/api/dsh-plugin-organizer/createTag';
const STATE = '/api/dsh-plugin-organizer/state';

let tmpRoot;
let profileDir;
let routes;
const savedHome = process.env.DSH_HOME;
const savedProfile = process.env.DSH_PROFILE;

/**
 * 造一个最小可用的 profile：两个包，各自有 package.json。
 * `readProfileInventory` 只要求 `dsh.profile` 存在、`dsh.profile.bundles` 是数组。
 */
async function makeProfile(dir) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
        name: 'test-profile',
        dsh: { profile: { bundles: ['alpha-plugin', 'beta-plugin'] } },
        dependencies: { 'alpha-plugin': '^1.0.0', 'beta-plugin': '^2.0.0' },
    }), 'utf8');
    for (const name of ['alpha-plugin', 'beta-plugin']) {
        const pkgDir = path.join(dir, 'node_modules', name);
        await fs.mkdir(pkgDir, { recursive: true });
        await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({
            name, version: '1.0.0', description: `${name} for tests`,
        }), 'utf8');
    }
}

/** 走真实的 endpoint 包装（回环围栏 / 方法白名单 / try-catch 都在里面）。 */
async function call(endpointPath, body, method = 'POST') {
    const route = routes.find((item) => item.path === endpointPath);
    assert.ok(route !== undefined, `端点必须已注册：${endpointPath}`);
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = {
        method,
        socket: { remoteAddress: '127.0.0.1' },
        async *[Symbol.asyncIterator]() {
            if (payload !== '') yield Buffer.from(payload, 'utf8');
        },
    };
    const captured = {};
    const res = {
        headersSent: false,
        writeHead(status, headers) {
            captured.status = status;
            captured.headers = headers;
        },
        end(got) {
            captured.body = got === undefined || got === '' ? undefined : JSON.parse(got);
        },
    };
    await route.handler(req, res);
    return captured;
}

/** GET /state 的简写：拿注册表与插件标签的当前真值。 */
const fetchState = () => call(STATE, undefined, 'GET');

before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'organizer-createtag-'));
    const homeDir = path.join(tmpRoot, 'home');
    profileDir = path.join(tmpRoot, 'profile');
    await fs.mkdir(homeDir, { recursive: true });
    await makeProfile(profileDir);
    // 数据目录跟着 DSH_HOME 走 —— 用例绝不能污染真机的 ~/.dsh。
    process.env.DSH_HOME = homeDir;
    delete process.env.DSH_PROFILE;

    routes = [];
    const ctx = {
        inject(deps, callback) {
            if (!deps.includes('webServer')) return;
            callback({
                webServer: {
                    register(route) {
                        routes.push(route);
                        return () => {};
                    },
                },
                effect(setup) {
                    const dispose = setup();
                    if (typeof dispose !== 'function') throw new Error('effect 必须返回 disposer');
                },
            });
        },
        effect() {},
        get() {
            return undefined;
        },
        logger: { warn() {} },
    };
    apply(ctx, { profileDir });
});

after(async () => {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (savedProfile === undefined) delete process.env.DSH_PROFILE;
    else process.env.DSH_PROFILE = savedProfile;
    if (tmpRoot !== undefined) await fs.rm(tmpRoot, { recursive: true, force: true });
});

test('新建标签并打上：id 由名字派生，注册表与插件标签同时落盘', async () => {
    const got = await call(CREATE, { plugins: ['alpha-plugin'], name: 'Build Tools' });
    assert.equal(got.status, 200);
    assert.equal(got.body.created, true);
    assert.equal(got.body.tag.id, 'build-tools', 'id 该从名字派生，用户不必知道 id 是什么');
    assert.equal(got.body.tag.name, 'Build Tools');
    assert.deepEqual(got.body.plugins, [{ plugin: 'alpha-plugin', tags: ['build-tools'] }]);
    assert.equal(got.body.count, 1);
    // 返回的注册表里也要有它（界面靠这份数据即时刷新）
    assert.ok(got.body.tagRegistry.some((tag) => tag.id === 'build-tools'));

    const snapshot = await fetchState();
    const plugin = snapshot.body.plugins.find((item) => item.name === 'alpha-plugin');
    assert.deepEqual(plugin.tags, ['build-tools']);
    assert.equal(plugin.tagSource, 'manual', '手工打上的标签不该被自动规则覆盖');
});

test('纯中文名也能建（压不出字母就退成 tag 兜底）', async () => {
    // 别用「运维」这种默认注册表里已有的名字 —— 那测的是复用，不是派生。
    const got = await call(CREATE, { plugins: ['beta-plugin'], name: '测试分类' });
    assert.equal(got.status, 200);
    assert.equal(got.body.created, true);
    assert.match(got.body.tag.id, /^tag(-\d+)?$/, `中文名该派生成 tag / tag-N，实际 ${got.body.tag.id}`);
    assert.equal(got.body.tag.name, '测试分类');
});

test('同名标签复用，不报 409，但 created 必须是 false', async () => {
    const first = await call(CREATE, { plugins: ['alpha-plugin'], name: '运维' });
    assert.equal(first.status, 200);
    assert.equal(first.body.created, false, '标签已存在时不能谎报新建');
    // 复用之后再打给另一个插件，两个插件都该有它
    const second = await call(CREATE, { plugins: ['beta-plugin'], name: '运维' });
    assert.equal(second.body.created, false);
    assert.equal(second.body.tag.id, first.body.tag.id, '同名必须指向同一个标签');

    const snapshot = await fetchState();
    for (const name of ['alpha-plugin', 'beta-plugin']) {
        const plugin = snapshot.body.plugins.find((item) => item.name === name);
        assert.ok(plugin.tags.includes(second.body.tag.id), `${name} 应该被打上同一个标签`);
    }
});

test('一次打给多个插件', async () => {
    const got = await call(CREATE, { plugins: ['alpha-plugin', 'beta-plugin'], name: 'Multi' });
    assert.equal(got.status, 200);
    assert.equal(got.body.count, 2);
    assert.deepEqual(
        got.body.plugins.map((item) => item.plugin).sort(),
        ['alpha-plugin', 'beta-plugin'],
    );
    for (const item of got.body.plugins) assert.ok(item.tags.includes('multi'));
});

test('空名字被挡在写盘之前（不留半个标签）', async () => {
    const before = (await fetchState()).body.tags.length;
    const got = await call(CREATE, { plugins: ['alpha-plugin'], name: '   ' });
    assert.equal(got.status, 400);
    assert.equal(got.body.code, 'bad-tag-name');
    assert.equal((await fetchState()).body.tags.length, before, '失败时注册表不能变');
});

test('插件名非法时整体 404，且不留下孤儿标签', async () => {
    const before = (await fetchState()).body.tags.length;
    const got = await call(CREATE, { plugins: ['no-such-plugin'], name: '无用标签' });
    assert.equal(got.status, 404);
    assert.equal(got.body.code, 'plugin-not-found');
    const after = (await fetchState()).body.tags.length;
    assert.equal(after, before, '插件校验在事务之前，不该建出孤儿标签');
});

test('缺 plugins 数组时 400', async () => {
    const got = await call(CREATE, { name: 'X' });
    assert.equal(got.status, 400);
    assert.equal(got.body.code, 'missing-plugins');
});

test('颜色跟着走：不传就用默认灰，传了调色板色就用它', async () => {
    const def = await call(CREATE, { plugins: ['alpha-plugin'], name: 'DefColored' });
    assert.equal(def.body.tag.color, '#8a8a8a');
    const picked = await call(CREATE, { plugins: ['alpha-plugin'], name: 'RedColored', color: 'red' });
    assert.equal(picked.body.tag.color, '#e5484d');
});

/* ------------------------------------------------------------------ */

/**
 * 标签管理卡片（`POST /tag`）也改成「只填名字」了。
 *
 * 以前这里和右键菜单两套门槛：卡片要人先想一个英文 id，菜单只要名字。同一个功能
 * 不该有两种难度，所以 id 统一由后端派生 —— 这两条用例锁住派生仍然生效，以及显式
 * 传 id 的老路子（脚本、测试）没被顺手删掉。
 */
const TAG = '/api/dsh-plugin-organizer/tag';

test('标签管理里新建：只给名字也能建，id 由后端派生', async () => {
    const got = await call(TAG, { action: 'create', name: 'Ops Tools', color: 'blue' });
    assert.equal(got.status, 200);
    const created = got.body.tags.find((tag) => tag.name === 'Ops Tools');
    assert.ok(created !== undefined, '注册表里该出现这个标签');
    assert.equal(created.id, 'ops-tools', 'id 该从名字派生，界面不再让人填');
    assert.equal(created.color, '#4c8dff');
});

test('标签管理里新建：显式给 id 仍然有效（脚本/测试留的口子）', async () => {
    const got = await call(TAG, { action: 'create', id: 'scripted-id', name: 'Scripted' });
    assert.equal(got.status, 200);
    const created = got.body.tags.find((tag) => tag.id === 'scripted-id');
    assert.ok(created !== undefined);
    assert.equal(created.name, 'Scripted');
});

test('标签管理里新建：显式给的 id 不合法时报 bad-tag-id，而不是悄悄换一个', async () => {
    const before = (await fetchState()).body.tags.length;
    const got = await call(TAG, { action: 'create', id: 'Bad Id!', name: 'Nope' });
    assert.equal(got.status, 400);
    assert.equal(got.body.code, 'bad-tag-id');
    assert.equal((await fetchState()).body.tags.length, before, '失败不能留下标签');
});

test('标签管理里新建：重名 id 报 409，不覆盖已有标签', async () => {
    const got = await call(TAG, { action: 'create', id: 'ops-tools', name: 'Duplicate' });
    assert.equal(got.status, 409);
    assert.equal(got.body.code, 'tag-exists');
    const kept = (await fetchState()).body.tags.find((tag) => tag.id === 'ops-tools');
    assert.equal(kept.name, 'Ops Tools', '不能把已存在的标签改名');
});
