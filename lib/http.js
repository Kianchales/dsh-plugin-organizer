/**
 * 极小的 HTTP 辅助层：本插件只暴露 17 条本机端点，不引入框架。
 *
 * 三件事只在这里做一次，避免每个路由各写各的（dsh-config-manager 的 routes/kit.js
 * 是同一个思路，只是它多扛了上传/加密等大件）：
 *   1. 访问面围栏：默认只放行回环来源，LAN / 反代来源一律 403；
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
    writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
}

/** 4 MiB 上限；超限直接判非法（调用方按 400 处理）。 */
const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024;

export async function readJsonBody(req) {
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
 * 声明一条端点。围栏 → 方法 → try/catch，顺序固定。
 * @param {{path: string, methods: string[], kind?: 'exact'|'prefix'}} spec
 * @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} handler
 */
export function endpoint(spec, handler) {
    return {
        kind: spec.kind ?? 'exact',
        path: spec.path,
        handler: async (req, res) => {
            if (!isLoopbackRequest(req)) {
                writeJson(res, 403, { error: 'forbidden: loopback-only', code: 'loopback-only' });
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
