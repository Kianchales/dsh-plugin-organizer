/**
 * 路由表回归：确认 16 条端点全部注册，且路径与预期一致、互不重复。
 *
 * 这里不拉起真 HTTP 服务，而是直接调用 lib/index.js 的 apply()，
 * 用一个假的 ctx 收集 server.register() 收到的 route 对象。
 * 目的很具体：防止「加了路由但忘了放进 routes 数组」这类静默失效 ——
 * 真机上表现为 401 unauthorized（宿主对未注册 POST 的兜底），极难从界面看出来。
 *
 * 「路径不许重复」这条尤其重要：宿主 webServer 按路径登记，同一路径注册第二次会抛错，
 * 而抛错发生在 routes.map(...) 里，会让**排在它后面的所有路由**一起注册不上。
 * 0.14.1 就是这么翻车的 —— /preset 有 GET 和 POST 两条，结果 /pluginOrder、/backup、
 * /restore、/remove 全部 401，界面上表现为「拖了没反应」。
 *
 * 注意：endpoint() 返回 {kind, path, methods, handler}，HTTP 方法白名单挂在 route.methods
 * 上（0.14.2 之前只藏在 handler 闭包里，测试无从断言 —— 把 /state 偷偷改成 POST 也能过）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

const INDEX = new URL('../lib/index.js', import.meta.url).href;
const API = '/api/dsh-plugin-organizer';

/** 只记录写出的最小 res：用来观察 405 的 status 与 body。 */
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

test('16 条端点全部注册', async () => {
    const routes = await collectRoutes();
    const paths = routes.map((route) => route.path);
    assert.equal(routes.length, 16, `应为 16 条路由，实际 ${routes.length}：${JSON.stringify(paths)}`);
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
        '/api/dsh-plugin-organizer/catalog',
        '/api/dsh-plugin-organizer/catalogSource',
        // GET 列摘要与 POST 执行动作合成一条（宿主按路径登记，拆成两条会连累后面的路由）。
        '/api/dsh-plugin-organizer/preset',
        '/api/dsh-plugin-organizer/pluginOrder',
        '/api/dsh-plugin-organizer/backup',
        '/api/dsh-plugin-organizer/restore',
        '/api/dsh-plugin-organizer/remove',
    ].sort();

    assert.deepEqual(got, expected);
});

test('每条端点都是 exact、有 handler，且方法白名单是数组', async () => {
    const routes = await collectRoutes();
    for (const route of routes) {
        assert.equal(route.kind, 'exact', `路由 kind 应为 exact：${route.path}`);
        assert.equal(typeof route.handler, 'function', `路由缺 handler：${route.path}`);
        assert.ok(Array.isArray(route.methods) && route.methods.length > 0, `路由缺方法白名单：${route.path}`);
        assert.ok(
            route.methods.every((method) => typeof method === 'string' && method === method.toUpperCase()),
            `方法必须是大写字符串：${route.path} → ${JSON.stringify(route.methods)}`,
        );
    }
});

test('方法白名单：路径 → 允许的方法一一对应', async () => {
    // 修复前这里完全不看方法：把 /state 改成 POST、把 /remove 改成 GET 都能通过测试，
    // 真机上则表现为 405 或「点了没反应」。现在每条路径收哪些方法都锁死。
    const routes = await collectRoutes();
    const expected = {
        [`${API}/state`]: ['GET'],
        [`${API}/note`]: ['POST'],
        [`${API}/meta`]: ['POST'],
        [`${API}/pluginTags`]: ['POST'],
        [`${API}/tag`]: ['POST'],
        [`${API}/toggle`]: ['POST'],
        [`${API}/createTag`]: ['POST'],
        [`${API}/bulkTags`]: ['POST'],
        [`${API}/bulkToggle`]: ['POST'],
        [`${API}/catalog`]: ['GET'],
        [`${API}/catalogSource`]: ['POST'],
        [`${API}/preset`]: ['GET', 'POST'],
        [`${API}/pluginOrder`]: ['POST'],
        [`${API}/backup`]: ['GET'],
        [`${API}/restore`]: ['POST'],
        [`${API}/remove`]: ['POST'],
    };
    const got = Object.fromEntries(routes.map((route) => [route.path, route.methods]));
    assert.deepEqual(got, expected);
});

test('错误方法在进入业务逻辑前就被 405 拦下', async () => {
    const routes = await collectRoutes();
    const state = routes.find((route) => route.path === `${API}/state`);
    const res = fakeRes();
    await state.handler(
        { method: 'POST', headers: { host: '127.0.0.1:3429' }, socket: { remoteAddress: '127.0.0.1' } },
        res,
    );
    assert.equal(res.captured.status, 405);
    assert.deepEqual(JSON.parse(res.captured.body), { error: 'method not allowed: POST' });
});

test('路径互不重复 —— 重复登记会让后面的路由全部失效', async () => {
    const routes = await collectRoutes();
    const seen = new Map();
    for (const route of routes) {
        const count = (seen.get(route.path) ?? 0) + 1;
        seen.set(route.path, count);
    }
    const duplicated = [...seen.entries()].filter(([, count]) => count > 1).map(([path]) => path);
    assert.deepEqual(
        duplicated,
        [],
        `这些路径被注册了多次，宿主会在第二次登记时抛错并连累后面所有路由：${duplicated.join(', ')}`,
    );
});
