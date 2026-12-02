/**
 * 「卸载插件」端点的行为测试。
 *
 * 卸载是不可撤销的动作，所以这里重点守三类拒绝：没确认、删自己、宿主不愿意删。
 * 用一个最小的假 pluginManager 顶替宿主服务，其余（profile 解析、清单读取）走真实代码。
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, mkdir as mkdirp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';

import { apply } from '../lib/index.js';

const REMOVE = '/api/dsh-plugin-organizer/remove';

let tmpRoot;
let savedHome;
let routes = [];
let manager = null;

async function makeProfile(dir) {
    await mkdirp(path.join(dir, 'profiles', 'desktop'), { recursive: true });
    const profileDir = path.join(dir, 'profiles', 'desktop');
    await writeFile(
        path.join(profileDir, 'package.json'),
        JSON.stringify({ name: 'desktop', dsh: { profile: { bundles: ['alpha-plugin'] } } }, null, 2),
        'utf8',
    );
    await writeFile(path.join(profileDir, 'cordis.patch.yml'), '- insert:\n    - id: alpha\n      name: alpha-plugin\n', 'utf8');
    await mkdir(path.join(profileDir, 'node_modules', 'alpha-plugin'), { recursive: true });
    await writeFile(
        path.join(profileDir, 'node_modules', 'alpha-plugin', 'package.json'),
        JSON.stringify({ name: 'alpha-plugin', version: '1.0.0' }),
        'utf8',
    );
    return profileDir;
}

function call(endpointPath, body) {
    const route = routes.find((item) => item.path === endpointPath && item.kind === 'exact');
    assert.ok(route, `路由必须存在：${endpointPath}`);
    const raw = body === undefined ? '' : JSON.stringify(body);
    const req = {
        method: 'POST',
        url: endpointPath,
        socket: { remoteAddress: '127.0.0.1' },
        async *[Symbol.asyncIterator]() {
            if (raw !== '') yield Buffer.from(raw, 'utf8');
        },
    };
    const captured = { status: 0, body: undefined };
    const res = {
        writeHead(status) {
            captured.status = status;
        },
        end(text) {
            try {
                captured.body = JSON.parse(String(text));
            } catch {
                captured.body = String(text);
            }
        },
    };
    return route.handler(req, res).then(() => captured);
}

before(async () => {
    tmpRoot = await mkdtemp(path.join(tmpdir(), 'po-remove-'));
    const home = path.join(tmpRoot, 'home');
    await makeProfile(home);
    savedHome = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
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
        // 宿主服务：测试中途可以换成 null，模拟「没装插件管理器」的 profile。
        get(name) {
            return name === 'pluginManager' ? manager : undefined;
        },
        logger: { warn() {} },
    };
    apply(ctx, { profileDir: path.join(home, 'profiles', 'desktop') });
});

after(async () => {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (tmpRoot !== undefined) await rm(tmpRoot, { recursive: true, force: true });
});

test('没带 confirm 不删：先让调用方明确一次', async () => {
    manager = null;
    const got = await call(REMOVE, { name: 'alpha-plugin' });
    assert.equal(got.status, 400);
    assert.equal(got.body.code, 'confirm-required');
});

test('不能卸载自己', async () => {
    manager = null;
    const got = await call(REMOVE, { name: 'dsh-plugin-organizer', confirm: true });
    assert.equal(got.status, 400);
    assert.equal(got.body.code, 'self-remove');
});

test('插件不存在：404，而不是静默成功', async () => {
    manager = null;
    const got = await call(REMOVE, { name: 'no-such-plugin', confirm: true });
    assert.equal(got.status, 404);
    assert.equal(got.body.code, 'plugin-not-found');
});

test('宿主没有插件管理服务：503，说清楚为什么', async () => {
    manager = null;
    const got = await call(REMOVE, { name: 'alpha-plugin', confirm: true });
    assert.equal(got.status, 503);
    assert.equal(got.body.code, 'manager-unavailable');
});

test('宿主说这个包不能删：400，并把宿主给的理由原样带出来', async () => {
    manager = {
        async listBundles() {
            return [{ name: 'alpha-plugin', removable: false, readOnlyReason: 'alpha-plugin carries plugin management and cannot be removed' }];
        },
        async removeBundle() {
            throw new Error('不该走到这里');
        },
    };
    const got = await call(REMOVE, { name: 'alpha-plugin', confirm: true });
    assert.equal(got.status, 400);
    assert.equal(got.body.code, 'not-removable');
    assert.match(got.body.error, /cannot be removed/);
});

test('可删：调一次 removeBundle，返回 ok 与宿主的结果', async () => {
    const calls = [];
    manager = {
        async listBundles() {
            return [{ name: 'alpha-plugin', removable: true }];
        },
        async removeBundle(name) {
            calls.push(name);
            return { changed: true, application: 'restart-required', target: name };
        },
    };
    const got = await call(REMOVE, { name: 'alpha-plugin', confirm: true });
    assert.equal(got.status, 200);
    assert.equal(got.body.ok, true);
    assert.equal(got.body.name, 'alpha-plugin');
    assert.equal(got.body.result.application, 'restart-required');
    assert.deepEqual(calls, ['alpha-plugin']);
});
