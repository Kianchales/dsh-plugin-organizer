/**
 * 极小的 HTTP 辅助层：本插件只暴露 16 条本机端点，不引入框架。
 *
 * 三件事只在这里做一次，避免每个路由各写各的（dsh-config-manager 的 routes/kit.js
 * 是同一个思路，只是它多扛了上传/加密等大件）：
 *   1. 访问面围栏：回环 + 同源 Origin，跨站一律 403；
 *   2. 方法白名单：不在白名单 → 405，而不是落到 webServer 的空体兜底；
 *   3. 顶层 try/catch：预期错误走 RouteError 的 status，其余 500，绝不把异常抛进宿主。
 */

export class RouteError extends Error {
    constructor(message, status = 500, code) {
        super(message);
        this.name = 'RouteError';
        this.status = status;
        this.code = code;
    }
}

/** 统一 JSON 写出点（content-type / no-referrer 只在这里维护）。 */
export function writeJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
    });
    res.end(payload);
}

export function writeRouteError(res, error) {
    if (res.headersSent) {
        res.end();
        return;
    }
    if (error instanceof RouteError) {
        writeJson(res, error.status, { error: error.message, code: error.code });
        return;
    }
    /*
     * 非预期异常才回 500。原始 message 可能带本机绝对路径 / 堆栈里的内部细节，
     * 不该回给浏览器（并且浏览器侧 `messageOf` 会把它当兜底文案直接显示）。
     * 详情写进宿主日志，前端只给一句可读的话。
     */
    console.error('[plugin-organizer] 未预期错误：', error);
    writeJson(res, 500, { error: '插件内部错误（详情见 DSH 日志）', code: 'internal' });
}

/** 4 MiB 上限；超限直接判非法（调用方按 400 处理）。 */
const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024;

export async function readJsonBody(req) {
    // 有 content-type 就必须是 JSON：本机网页的 `no-cors` 跨站请求只能发 text/plain，
    // 拦住它能让「忘记校验 Origin」时的爆炸半径小一半（完整围栏在 endpoint()）。
    const contentType = String(req.headers?.['content-type'] ?? '').toLowerCase();
    if (contentType !== '' && !contentType.includes('json')) return undefined;
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_JSON_BODY_BYTES) return undefined;
        chunks.push(chunk);
    }
    if (size === 0) return {};
    try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
    } catch {
        return undefined;
    }
}

/** 回环判定：本机浏览器（以及 Electron 内嵌页）永远是 127.0.0.1 / ::1。 */
function isLoopbackRequest(req) {
    const address = req.socket?.remoteAddress ?? '';
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/**
 * Origin 判定：浏览器对跨源 POST 一定会带 Origin，这是比 remoteAddress 更硬的围栏 ——
 * 本机随便一个网页（localhost:3000）发起的请求，remoteAddress 同样是 127.0.0.1，
 * 靠它分辨不出「是不是我们自己的界面」。
 *
 * 没有 Origin 头时放行：那说明不是浏览器发起的（curl / 测试 / 宿主内部调用）。
 *
 * 除回环主机名外，还接受「Origin 的 host 与本请求 Host 头一致」：用局域网 IP 或
 * 机器名打开界面时，页面自己发的请求就属这一类；否则整个界面会 403。两个头都由
 * 浏览器按真实 URL 填写，第三方页面伪造不出这种一致（它没法改写自己请求的 Host）。
 */
function isTrustedOrigin(value, req) {
    if (typeof value !== 'string' || value === '') return true;
    if (value === 'null') return false;
    try {
        const origin = new URL(value);
        const host = origin.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return true;
        const requestHost = String(req?.headers?.host ?? '').trim().toLowerCase();
        if (requestHost === '') return false;
        const originHost = origin.host.toLowerCase();
        if (originHost === requestHost) return true;
        // 默认端口写法差异：http://h 与 Host: h:80 视为同一来源。
        const stripDefaultPort = (hostPort) => hostPort.replace(/:(?:80|443)$/, '');
        return stripDefaultPort(originHost) === stripDefaultPort(requestHost);
    } catch {
        return false;
    }
}

/**
 * 声明一条端点。围栏 → 方法 → try/catch，顺序固定。
 * @param {{path: string, methods: string[], kind?: 'exact'|'prefix'}} spec
 * @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} handler
 */
export function endpoint(spec, handler) {
    const methods = [...spec.methods];
    return {
        kind: spec.kind ?? 'exact',
        path: spec.path,
        // 把方法白名单挂出来，路由表测试才能断言「哪条路径收哪些方法」：
        // 方法只藏在 handler 闭包里时，改成 ['GET','POST'] 这种事故测试根本发现不了。
        methods,
        handler: async (req, res) => {
            if (!isLoopbackRequest(req)) {
                writeJson(res, 403, { error: 'forbidden: loopback-only', code: 'loopback-only' });
                return;
            }
            if (!isTrustedOrigin(req.headers?.origin, req)) {
                writeJson(res, 403, { error: 'forbidden: cross-origin', code: 'cross-origin' });
                return;
            }
            if (String(req.headers?.['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') {
                writeJson(res, 403, { error: 'forbidden: cross-site', code: 'cross-site' });
                return;
            }
            if (!spec.methods.includes(req.method)) {
                writeJson(res, 405, { error: `method not allowed: ${req.method}` });
                return;
            }
            try {
                await handler(req, res);
            } catch (error) {
                writeRouteError(res, error);
            }
        },
    };
}
