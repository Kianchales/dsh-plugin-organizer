import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { normalizeCatalogDoc, normalizeCatalogSource, resolveCatalog } from '../lib/catalog.js';
import { endpoint, readJsonBody } from '../lib/http.js';
import { mergeRestoredTags } from '../lib/index.js';
import { OrganizerStore } from '../lib/store.js';

/**
 * P1 回归：来源围栏 / 目录源 SSRF / 状态迁移收窄 / 备份恢复并集 / 客户端交互。
 *
 * 每个用例都按「修复前的行为」写反例断言 —— 在旧代码上这些断言会失败：
 *   1. http.js 只认 127.0.0.1/localhost/::1 三种 hostname，局域网 IP 打开界面全 403；
 *   2. catalog.js 的 http 源接受任意 URL，且 fetch 自动跟随重定向、先 text() 再判长度；
 *   3. store.js 的迁移条件是 version !== 3，未来的 v4 会被当成 v2 重写、标签被默认值顶掉；
 *   4. index.js 备份恢复整份覆盖 pluginTags，备份里的空数组等于清空；
 *   5. client.js 备注不看 isComposing、先清未保存再发请求；拖拽落点混在 setState updater 里。
 */

const root = fileURLToPath(new URL('../', import.meta.url));
const clientSource = readFileSync(path.join(root, 'lib', 'client.js'), 'utf8');
const catalogSource = readFileSync(path.join(root, 'lib', 'catalog.js'), 'utf8');

/** 从源码里按函数头 + 大括号配对抽出一个函数声明（async / 解构参数都能抽）。 */
function extractFunction(source, name) {
    const asyncMarker = `async function ${name}(`;
    const syncMarker = `function ${name}(`;
    const asyncStart = source.indexOf(asyncMarker);
    const start = asyncStart !== -1 ? asyncStart : source.indexOf(syncMarker);
    assert.notEqual(start, -1, `源码里找不到 ${name}`);
    // 先配对参数表，再找函数体：解构参数里有花括号，直接找第一个 '{' 会截断。
    const openParen = source.indexOf('(', start);
    let parenDepth = 0;
    let closeParen = -1;
    for (let index = openParen; index < source.length; index += 1) {
        if (source[index] === '(') parenDepth += 1;
        else if (source[index] === ')') {
            parenDepth -= 1;
            if (parenDepth === 0) {
                closeParen = index;
                break;
            }
        }
    }
    assert.notEqual(closeParen, -1, `${name} 的参数表不闭合`);
    const open = source.indexOf('{', closeParen);
    let depth = 0;
    for (let index = open; index < source.length; index += 1) {
        const char = source[index];
        if (char === '{') depth += 1;
        else if (char === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error(`${name} 的大括号不平衡`);
}

/* ------------------------------------------------------------------ http.js */

function makeRes() {
    const record = { status: null, headers: null, body: undefined };
    const res = {
        headersSent: false,
        writeHead(status, headers) {
            record.status = status;
            record.headers = headers ?? null;
        },
        end(payload) {
            record.body = payload === undefined ? undefined : JSON.parse(String(payload));
        },
    };
    return { record, res };
}

function makeReq(headers = {}, method = 'POST') {
    return { headers, method, socket: { remoteAddress: '127.0.0.1' } };
}

async function invoke(spec, req) {
    const { record, res } = makeRes();
    const route = endpoint(spec, async (request, response) => {
        response.writeHead(200, {});
        response.end(JSON.stringify({ ok: true }));
    });
    await route.handler(req, res);
    return record;
}

test('P1-1 回环来源照旧放行（含 Electron 发来的 Origin）', async () => {
    for (const origin of [undefined, 'http://127.0.0.1:3429', 'http://localhost:3429', 'http://[::1]:3429']) {
        const headers = { host: '127.0.0.1:3429' };
        if (origin !== undefined) headers.origin = origin;
        const record = await invoke({ path: '/x', methods: ['POST'] }, makeReq(headers));
        assert.equal(record.status, 200, `Origin=${origin} 应该放行`);
    }
});

test('P1-1 局域网 IP / 机器名打开界面时，Origin 与 Host 一致要放行', async () => {
    // 修复前只认 127.0.0.1 / localhost / ::1：从 http://192.168.1.5:3429 打开界面时，
    // 页面自己发的每个写请求都 403，用户看到的是「整个界面全是错误」。
    const cases = [
        ['http://192.168.1.5:3429', '192.168.1.5:3429'],
        ['http://my-desktop:3429', 'my-desktop:3429'],
        // 默认端口的写法差异：Origin 省略 :80，Host 带上。
        ['http://192.168.1.5', '192.168.1.5:80'],
        ['http://192.168.1.5', '192.168.1.5:443'],
    ];
    for (const [origin, host] of cases) {
        const record = await invoke({ path: '/x', methods: ['POST'] }, makeReq({ origin, host }));
        assert.equal(record.status, 200, `${origin}（Host: ${host}）应该放行`);
    }
});

test('P1-1 第三方来源仍然 403（Host 对不上 / Origin: null / 非法 URL）', async () => {
    const cases = [
        ['http://evil.example', '127.0.0.1:3429'],
        // 别的站点发起的跨站 POST：Host 是它自己的，不是我们的。
        ['http://192.168.1.5:3429', '127.0.0.1:3429'],
        // 沙箱 iframe / file:// 的 Origin 是字符串 "null"，不能当「没有 Origin」放行。
        ['null', '127.0.0.1:3429'],
        ['not a url', '127.0.0.1:3429'],
    ];
    for (const [origin, host] of cases) {
        const record = await invoke({ path: '/x', methods: ['POST'] }, makeReq({ origin, host }));
        assert.equal(record.status, 403, `Origin=${origin} 应该被拒`);
        assert.equal(record.body.code, 'cross-origin');
    }
});

test('P1-1 Sec-Fetch-Site: cross-site 一律 403（连 Origin 都没带时）', async () => {
    // 修复前只要没带 Origin 就直接放行：本机任意网页用 no-cors 发的 POST 也能改状态。
    // 现在即使 Origin 缺失，看到 Sec-Fetch-Site: cross-site 也拒。
    const blocked = await invoke({ path: '/x', methods: ['POST'] },
        makeReq({ host: '127.0.0.1:3429', 'sec-fetch-site': 'cross-site' }));
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'cross-site');

    const sameOrigin = await invoke({ path: '/x', methods: ['POST'] },
        makeReq({ host: '127.0.0.1:3429', 'sec-fetch-site': 'same-origin' }));
    assert.equal(sameOrigin.status, 200, '同站请求不受影响');
});

test('P1-1 非回环来源仍然 403', async () => {
    const req = makeReq({ host: '192.168.1.5:3429' });
    req.socket.remoteAddress = '192.168.1.9';
    const record = await invoke({ path: '/x', methods: ['POST'] }, req);
    assert.equal(record.status, 403);
    assert.equal(record.body.code, 'loopback-only');
});

function bodyReq(headers, text) {
    return {
        headers,
        async *[Symbol.asyncIterator]() {
            if (text !== null) yield Buffer.from(text);
        },
    };
}

test('P1-1 非 JSON 的 content-type 不解析请求体', async () => {
    // 修复前只按长度和 JSON.parse 判断：text/plain 的跨站「简单请求」体也被当成合法 JSON，
    // 相当于给 no-cors 请求开了后门（浏览器只允许简单类型，正好是 text/plain）。
    assert.equal(await readJsonBody(bodyReq({ 'content-type': 'text/plain' }, '{"a":1}')), undefined);
    assert.equal(await readJsonBody(bodyReq({ 'content-type': 'application/x-www-form-urlencoded' }, 'a=1')), undefined);
    // JSON 的几种正常写法照收。
    assert.deepEqual(await readJsonBody(bodyReq({ 'content-type': 'application/json; charset=utf-8' }, '{"a":1}')), { a: 1 });
    assert.deepEqual(await readJsonBody(bodyReq({}, '{"a":1}')), { a: 1 }, '没有 content-type 的（curl / 宿主内部）照旧放行');
});

/* ----------------------------------------------------------------- catalog.js */

test('P1-2 私网 / 环回 / 链路本地地址不能当 http 目录源', () => {
    const rejected = [
        'http://127.0.0.1:8080/catalog.json',
        'http://localhost/catalog.json',
        'http://0.0.0.0/catalog.json',
        'http://10.1.2.3/catalog.json',
        'http://172.16.0.1/catalog.json',
        'http://172.31.255.254/catalog.json',
        'http://192.168.1.2/catalog.json',
        'http://169.254.169.254/latest/meta-data',
        'http://100.64.0.1/catalog.json',
        'http://[::1]/catalog.json',
        'http://[fd12::1]/catalog.json',
        'http://[fe80::1]/catalog.json',
        'http://nas.local/catalog.json',
        'http://metadata.internal/catalog.json',
    ];
    // 修复前 http 源只校验了协议：上面每一个都能填进去，插件会替用户去敲内网服务。
    for (const target of rejected) {
        assert.equal(normalizeCatalogSource({ id: 'src', kind: 'http', target }), undefined, `${target} 不该被收`);
    }
    // 公网地址照旧放行（172.32 已经在私网段之外）。
    for (const target of ['https://example.com/catalog.json', 'http://8.8.8.8/c.json', 'http://172.32.0.1/c.json']) {
        assert.notEqual(normalizeCatalogSource({ id: 'src', kind: 'http', target }), undefined, `${target} 应该放行`);
    }
});

test('P1-2 file 源只能读 DSH_HOME 下的文件（任意路径读被堵住）', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'po-home-'));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'po-outside-'));
    try {
        const doc = { plugins: { 'p1-file-source-demo': { zh: { name: '演示插件', description: '一句话' } } } };
        const insideFile = path.join(home, 'catalog.json');
        const outsideFile = path.join(outside, 'secret.json');
        await fs.writeFile(insideFile, JSON.stringify(doc), 'utf8');
        await fs.writeFile(outsideFile, JSON.stringify(doc), 'utf8');
        const previous = process.env.DSH_HOME;
        process.env.DSH_HOME = home;
        try {
            const inside = await resolveCatalog([{ id: 'mine', kind: 'file', target: insideFile }]);
            assert.equal(inside.errors.length, 0, JSON.stringify(inside.errors));
            assert.equal(inside.plugins['p1-file-source-demo'].zh.name, '演示插件');

            // 修复前只要求 path.isAbsolute：用户填 C:\Users\...\.ssh\id_rsa 也会被读出来
            // （随后 JSON.parse 报错，但文件内容已经进了进程）。现在必须落在 DSH_HOME 里。
            const blocked = await resolveCatalog([{ id: 'evil', kind: 'file', target: outsideFile }]);
            assert.equal(blocked.errors.length, 1);
            assert.match(blocked.errors[0].message, /必须放在/);
            assert.equal(blocked.plugins['p1-file-source-demo'], undefined);

            // 相对路径也不行：它会被 path.resolve 到进程 cwd。
            const relative = await resolveCatalog([{ id: 'rel', kind: 'file', target: '../catalog.json' }]);
            assert.equal(relative.errors.length, 1);
            assert.match(relative.errors[0].message, /必须放在/);
        } finally {
            if (previous === undefined) delete process.env.DSH_HOME;
            else process.env.DSH_HOME = previous;
        }
    } finally {
        await fs.rm(home, { recursive: true, force: true });
        await fs.rm(outside, { recursive: true, force: true });
    }
});

function loadHttpSourceFactory() {
    const extracted = extractFunction(catalogSource, 'loadHttpSource');
    return new Function('MAX_SOURCE_BYTES', 'FETCH_TIMEOUT_MS', 'normalizeCatalogDoc',
        `${extracted}\nreturn loadHttpSource;`)(2 * 1024 * 1024, 8000, normalizeCatalogDoc);
}

async function startServer(handler) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}/catalog.json`,
        async close() {
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        },
    };
}

test('P1-2 http 目录源不跟重定向（公网 → 内网的跳板）', async () => {
    const loadHttpSource = loadHttpSourceFactory();
    const server = await startServer((request, response) => {
        response.writeHead(302, { location: 'http://127.0.0.1:1/catalog.json' });
        response.end();
    });
    try {
        // 修复前 fetch 默认自动跟随：网关或短链把公网地址 302 到 127.0.0.1 就绕开了私网黑名单。
        await assert.rejects(loadHttpSource({ target: server.url }), /重定向/);
    } finally {
        await server.close();
    }
});

test('P1-2 http 目录源超过 2 MB 立即断流，而不是整份读进内存', async () => {
    const loadHttpSource = loadHttpSourceFactory();
    const chunk = Buffer.alloc(64 * 1024, 0x20);
    const server = await startServer((request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        const timer = setInterval(() => {
            if (response.destroyed || response.writableEnded) {
                clearInterval(timer);
                return;
            }
            response.write(chunk);
        }, 1);
        response.on('close', () => clearInterval(timer));
    });
    try {
        // 修复前是 await response.text() 之后再判长度：4 MB / 4 GB 的响应会整份进内存，
        // 而永不结束的流会一直等到 8 秒超时。现在累计到 2 MB 就 cancel。
        await assert.rejects(loadHttpSource({ target: server.url }), /超过 2 MB/);
    } finally {
        await server.close();
    }
});

test('P1-2 http 目录源正常响应仍能解析', async () => {
    const loadHttpSource = loadHttpSourceFactory();
    const server = await startServer((request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ plugins: { demo: { en: { name: 'Demo' } } } }));
    });
    try {
        const doc = await loadHttpSource({ target: server.url });
        assert.equal(doc.demo.en.name, 'Demo');
    } finally {
        await server.close();
    }
});

/* ------------------------------------------------------------------- store.js */

async function loadState(raw) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'po-store-'));
    try {
        await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(raw), 'utf8');
        return await new OrganizerStore(dir).load();
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}

test('P1-4 未知的更高版本不被当成 v2 重写（自定义标签不丢）', async () => {
    const state = await loadState({
        version: 4,
        tags: [{ id: 'mine', name: '我的', color: '#4c8dff', order: 10 }],
        pluginTags: { 'dsh-x': ['mine'] },
    });
    // 修复前是 `parsed.version !== STATE_VERSION` 就迁移：v4 会被当成 v2，
    // migrateFromV2 只认 groups/assign，于是整份自定义标签被默认标签顶掉。
    assert.deepEqual(state.tags.map((tag) => tag.id), ['mine']);
    assert.deepEqual(state.pluginTags, { 'dsh-x': ['mine'] });
});

test('P1-4 v2 旧结构照旧迁移（groups/assign → tags）', async () => {
    const state = await loadState({
        version: 2,
        groups: [{ id: 'mine', name: '我的', color: '#4c8dff', order: 5 }],
        assign: { 'dsh-x': 'mine' },
    });
    assert.ok(state.tags.some((tag) => tag.id === 'mine'), '自定义分组要变成标签');
    assert.ok(state.tags.some((tag) => tag.id === 'mcp'), '默认标签也要在');
    assert.deepEqual(state.pluginTags, { 'dsh-x': ['mine'] });
});

test('P1-4 版本号缺失但确实是旧结构时仍迁移', async () => {
    const state = await loadState({ groups: [{ id: 'legacy', name: '旧组' }], assign: { p: 'legacy' } });
    assert.ok(state.tags.some((tag) => tag.id === 'legacy'));
    assert.deepEqual(state.pluginTags, { p: ['legacy'] });
});

test('P1-4 显式空 tags 不能被默认标签顶回来', async () => {
    // 用户把标签全删了，state.json 里是 tags: []。修复前的条件是 length > 0，
    // 于是空数组落到 defaults.tags —— 重启一次默认标签全部复活。
    for (const raw of [{ version: 3, tags: [] }, { tags: [] }]) {
        const state = await loadState(raw);
        assert.deepEqual(state.tags, [], JSON.stringify(raw));
    }
});

test('P1-4 v3 正常文件逐字段读（不触发迁移）', async () => {
    const state = await loadState({
        version: 3,
        tags: [{ id: 'ui', name: '界面', color: '#4c8dff', order: 10 }],
        pluginTags: { p: ['ui'] },
    });
    assert.deepEqual(state.tags.map((tag) => tag.id), ['ui']);
    assert.deepEqual(state.pluginTags, { p: ['ui'] });
    assert.equal(state.version, 3);
});

/* ------------------------------------------------------------------- index.js */

test('P1-3 备份恢复的标签是并集，不是整份覆盖', () => {
    // 修复前 pluginTags[packageName] = tags：备份里只有 ops 就把现在的 ui 抹掉。
    assert.deepEqual(mergeRestoredTags(['ui'], ['ops']), ['ui', 'ops']);
    assert.deepEqual(mergeRestoredTags(['ops', 'ui'], ['ui']), ['ops', 'ui']);
});

test('P1-3 备份里某插件是空标签时不清空现有标签', () => {
    // 修复前空数组会原样写进去 —— 导入一份旧备份等于把标签清空（数据丢失）。
    assert.deepEqual(mergeRestoredTags(['ui'], []), ['ui']);
    assert.deepEqual(mergeRestoredTags([], []), []);
    assert.deepEqual(mergeRestoredTags(undefined, ['ui']), ['ui']);
    // 非法 id 不并进去。
    assert.deepEqual(mergeRestoredTags(['ui'], ['../etc', 'ops']), ['ui', 'ops']);
});

/* ------------------------------------------------------------------ client.js */

/**
 * 最小 hooks 运行时：state / ref / effect 各按调用顺序分槽，setState 同步重渲染。
 * 这样能直接挂载 client.js 里的 NoteField 并模拟输入法回车、失焦、请求失败。
 */
function mountNoteField({ initialNote = '', onSave }) {
    const slots = [];
    let cursor = 0;
    let tree = null;

    const React = {
        useState(initial) {
            const key = cursor++;
            if (!(key in slots)) slots[key] = initial;
            const set = (next) => {
                const value = typeof next === 'function' ? next(slots[key]) : next;
                if (Object.is(value, slots[key])) return;
                slots[key] = value;
                render();
            };
            return [slots[key], set];
        },
        useRef(initial) {
            const key = cursor++;
            if (!(key in slots)) slots[key] = { current: initial };
            return slots[key];
        },
        useEffect() {},
    };

    const h = (type, props, ...children) => ({ type, props: props ?? {}, children });
    const S = { input: {}, faint: {} };
    const C = { accent: '#4c8dff' };
    const t = (key) => key;
    const factory = new Function('React', 'h', 'S', 'C', 't',
        `${extractFunction(clientSource, 'NoteField')}\nreturn NoteField;`);
    const NoteField = factory(React, h, S, C, t);

    const render = () => {
        cursor = 0;
        tree = NoteField({ plugin: { name: 'dsh-demo', note: initialNote }, t, onSave, busy: false });
    };
    render();
    return {
        get tree() { return tree; },
        get input() { return tree.children[0]; },
        get unsaved() { return tree.children[1]; },
        render,
    };
}

test('P1-5 备注：输入法选词的回车不提交，普通回车才提交', () => {
    const calls = [];
    const mount = mountNoteField({ onSave: (name, text) => { calls.push({ name, text }); return Promise.resolve(); } });
    mount.input.props.onChange({ target: { value: '下午再看' } });
    assert.equal(mount.input.props.value, '下午再看');

    let prevented = false;
    const prevent = () => { prevented = true; };
    mount.input.props.onKeyDown({ key: 'Enter', isComposing: true, preventDefault: prevent });
    mount.input.props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true }, preventDefault: prevent });
    // 修复前不看 isComposing：中文输入法按回车选词就把半截备注提交了。
    assert.equal(calls.length, 0, '选词中的回车不该提交');
    assert.equal(prevented, false);

    mount.input.props.onKeyDown({ key: 'Enter', preventDefault: prevent });
    assert.equal(prevented, true, '普通回车要 preventDefault，避免触发表单默认行为');
    assert.deepEqual(calls, [{ name: 'dsh-demo', text: '下午再看' }]);
});

test('P1-5 备注：写成功之后才清「未保存」，失败要留着让用户重试', async () => {
    let settle = null;
    const calls = [];
    const mount = mountNoteField({
        onSave: (name, text) => {
            calls.push({ name, text });
            return new Promise((resolve, reject) => { settle = { resolve, reject }; });
        },
    });
    mount.input.props.onChange({ target: { value: 'v1' } });
    mount.input.props.onKeyDown({ key: 'Enter', preventDefault() {} });
    assert.equal(calls.length, 1);
    // 修复前是先 setDirty(false) 再发请求：请求还没回来（或失败）界面就显示已保存。
    assert.deepEqual(mount.unsaved.children, ['note.unsaved']);

    // 写还没回来时第二次提交（失焦 + 回车连着来）不重复发请求。
    mount.input.props.onKeyDown({ key: 'Enter', preventDefault() {} });
    mount.input.props.onBlur();
    assert.equal(calls.length, 1, '请求在飞的时候不重复提交');

    settle.reject(new Error('write failed'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(mount.unsaved.children, ['note.unsaved'], '失败后仍显示未保存');

    mount.input.props.onKeyDown({ key: 'Enter', preventDefault() {} });
    assert.equal(calls.length, 2, '失败后还能再试一次');
    settle.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(mount.unsaved, null, '成功后才清掉未保存');
});

test('P1-5 插入线按拖拽方向画上沿 / 下沿', () => {
    const factory = new Function('C', `${extractFunction(clientSource, 'dragOutline')}\nreturn dragOutline;`);
    const dragOutline = factory({ accent: '#4c8dff' });
    // 修复前只记「悬停与否」，插入线永远画上沿：向上拖和向下拖看起来一样，
    // 用户无法判断会落到目标之前还是之后。
    assert.deepEqual(dragOutline('top'), { boxShadow: 'inset 0 2px 0 #4c8dff' });
    assert.deepEqual(dragOutline('bottom'), { boxShadow: 'inset 0 -2px 0 #4c8dff' });
    assert.equal(dragOutline(''), null);
});

test('P1-5 「未分类」分组用 __untagged__ 哨兵，不和平铺视图共用空串 scope', () => {
    // 修复前两份列表都注册在 scope="" 上：在「未分类」里拖一行会被平铺视图当成自己的落点。
    assert.ok(clientSource.includes('const UNTAGGED_SCOPE = "__untagged__"'), '哨兵常量要在');
    assert.ok(clientSource.includes('bucket.key === "" ? UNTAGGED_SCOPE : bucket.key'), '渲染分组行时换成哨兵');
    assert.ok(clientSource.includes('const key = scope === UNTAGGED_SCOPE ? "" : scope;'), '落盘前换回空 key');
    assert.ok(clientSource.includes('"data-po-owner": owner.current'), '每行要带列表实例 id');
    assert.ok(clientSource.includes('spot.owner === owner.current'), '落点要校验列表实例 id');
});
