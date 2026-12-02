/**
 * 路由表回归：确认 8 条端点全部注册，且路径与预期一致。
 *
 * 这里不拉起真 HTTP 服务，而是直接调用 lib/index.js 的 apply()，
 * 用一个假的 ctx 收集 server.register() 收到的 route 对象。
 * 目的很具体：防止「加了路由但忘了放进 routes 数组」这类静默失效 ——
 * 真机上表现为 401 unauthorized（宿主对未注册 POST 的兜底），极难从界面看出来。
 *
 * 注意：endpoint() 返回的是 {kind, path, handler}，HTTP 方法封装在 handler
 * 闭包里（先判回环、再判方法白名单），所以这里只校验路径，不校验 method 字段。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

const INDEX = new URL('../lib/index.js', import.meta.url).href;

/** 造一个只满足 apply() 需要的假 ctx。 */
async function collectRoutes() {
    const registered = [];
    const ctx = {
        // apply() 里两处 ctx.inject(['webServer']|['tools'], cb)：只跑 webServer 那条。
        inject(deps, callback) {
            if (!deps.includes('webServer')) return; // tools 分支跳过（走动态 import）
            callback({
                webServer: {
                    register(route) {
                        registered.push(route);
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
    };
    const mod = await import(INDEX);
    mod.apply(ctx, {});
    return registered;
}

test('21 条端点全部注册', async () => {
    const routes = await collectRoutes();
    const paths = routes.map((route) => route.path);
    assert.equal(routes.length, 21, `应为 21 条路由，实际 ${routes.length}：${JSON.stringify(paths)}`);
});

test('端点路径与预期一一对应', async () => {
    const routes = await collectRoutes();
    const got = routes.map((route) => route.path).sort();

    const expected = [
        '/api/dsh-plugin-organizer/state',
        '/api/dsh-plugin-organizer/note',
        '/api/dsh-plugin-organizer/meta',
        '/api/dsh-plugin-organizer/pluginTags',
        '/api/dsh-plugin-organizer/tag',
        '/api/dsh-plugin-organizer/toggle',
        '/api/dsh-plugin-organizer/bulkTags',
        '/api/dsh-plugin-organizer/bulkToggle',
        '/api/dsh-plugin-organizer/createTag',
        '/api/dsh-plugin-organizer/updates',
        '/api/dsh-plugin-organizer/checkUpdates',
        '/api/dsh-plugin-organizer/update',
        '/api/dsh-plugin-organizer/job',
        '/api/dsh-plugin-organizer/cancelJob',
        '/api/dsh-plugin-organizer/catalog',
        '/api/dsh-plugin-organizer/catalogSource',
        // GET 列摘要与 POST 执行动作各一条，所以这个路径出现两次。
        '/api/dsh-plugin-organizer/preset',
        '/api/dsh-plugin-organizer/preset',
        '/api/dsh-plugin-organizer/pluginOrder',
        '/api/dsh-plugin-organizer/backup',
        '/api/dsh-plugin-organizer/restore',
    ].sort();

    assert.deepEqual(got, expected);
});

test('每条端点都是 exact 且有 handler', async () => {
    const routes = await collectRoutes();
    for (const route of routes) {
        assert.equal(route.kind, 'exact', `路由 kind 应为 exact：${route.path}`);
        assert.equal(typeof route.handler, 'function', `路由缺 handler：${route.path}`);
    }
});
