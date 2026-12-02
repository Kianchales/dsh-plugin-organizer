/**
 * 更新检查与批量更新。
 *
 * 全部能力都来自宿主的 `pluginManager` 服务（`listBundles` / `listVersions` / `updateBundle`），
 * 本模块只做三件事：**排序挑版本**、**串行执行**、**把进度摊平成界面能吃的快照**。
 *
 * 为什么要串行：`updateBundle` 会装包、改 profile、写补丁层；两条并发跑会撞同一份
 * package.json。宁可慢一点，也不要出现「装了一半」的状态。
 *
 * 为什么要后台任务而不是一次请求跑到底：检查更新要逐个插件打 registry，二十个插件
 * 就是二十次网络往返，同步跑必然被浏览器/网关掐超时。所以开一个任务、界面轮询进度。
 */

import { randomBytes } from 'node:crypto';

/** 一次最多处理多少个插件：再多就该分批，别在界面上一次点完。 */
export const UPDATE_LIMIT = 100;

const jobId = () => `job-${randomBytes(5).toString('hex')}`;

/**
 * 宽松的版本比较：只认 `major.minor.patch[-prerelease]`。
 * 故意不引 semver 依赖 —— 这里只需要「谁更新一点」，不需要完整的范围匹配。
 * 返回负数表示 a < b。
 */
export function compareVersions(a, b) {
    const parse = (value) => {
        const text = String(value ?? '').trim().replace(/^v/i, '');
        const [core, pre = ''] = text.split('-', 2);
        const parts = core.split('.').map((item) => Number.parseInt(item, 10) || 0);
        while (parts.length < 3) parts.push(0);
        return { parts, pre };
    };
    const left = parse(a);
    const right = parse(b);
    for (let index = 0; index < 3; index += 1) {
        if (left.parts[index] !== right.parts[index]) return left.parts[index] - right.parts[index];
    }
    // 正式版 > 预发布版；两个都是预发布就按字符串比（对 `rc.1` / `rc.2` 够用）。
    if (left.pre === '' && right.pre !== '') return 1;
    if (left.pre !== '' && right.pre === '') return -1;
    return left.pre.localeCompare(right.pre);
}

/**
 * 从 `listVersions` 的结果里挑「该升到哪个版本」。
 *
 * 取舍：优先最新的**非预发布**版本；只有全是预发布时才用预发布版。
 * 已是最新就返回 null。被拒绝（`refused`）时把原因带出来，界面要能说清为什么查不到。
 */
export function pickUpdateTarget(list, installed) {
    if (list === null || typeof list !== 'object') {
        return { ok: false, problem: 'unknown', reason: '版本列表为空' };
    }
    if (list.status === 'refused') {
        const problem = typeof list.problem === 'string' ? list.problem : 'unknown';
        const reason = typeof list.reason === 'string' ? list.reason : '';
        return { ok: false, problem, reason };
    }
    const versions = Array.isArray(list.versions) ? list.versions.filter((item) => item !== null && typeof item === 'object') : [];
    if (versions.length === 0) return { ok: false, problem: 'not-found', reason: '没有可用版本' };
    const current = typeof installed === 'string' && installed !== ''
        ? installed
        : typeof list.installed === 'string' ? list.installed : '';
    const stable = versions.filter((item) => item.prerelease !== true && item.version);
    const pool = stable.length > 0 ? stable : versions.filter((item) => item.version);
    if (pool.length === 0) return { ok: false, problem: 'not-found', reason: '没有可用版本' };
    let best = pool[0];
    for (const item of pool) {
        if (compareVersions(item.version, best.version) > 0) best = item;
    }
    const latest = String(best.version);
    if (current !== '' && compareVersions(latest, current) <= 0) {
        return { ok: true, update: false, installed: current, latest };
    }
    const incompatible = best.incompatible ?? undefined;
    return {
        ok: true,
        update: true,
        installed: current,
        latest,
        publishedAt: typeof best.publishedAt === 'string' ? best.publishedAt : undefined,
        tags: Array.isArray(best.tags) ? best.tags : [],
        // 官方标了不兼容就不能一键升：升上去这个插件可能直接起不来。
        incompatible: incompatible === undefined
            ? undefined
            : { reason: String(incompatible.reason ?? ''), requirement: incompatible.requirement ?? undefined },
    };
}

function emptyJob(kind) {
    return {
        id: jobId(),
        kind,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        running: true,
        cancelled: false,
        total: 0,
        done: 0,
        items: [],
    };
}

/**
 * 更新中心。
 *
 * `getManager()` 每次现取服务：`pluginManager` 可能比本插件晚组合，也可能在热重载后换成
 * 新实例 —— 缓存住引用迟早指向一个已经销毁的对象。
 */
export class UpdateHub {
    constructor({ getManager, warn = () => {} } = {}) {
        this.getManager = typeof getManager === 'function' ? getManager : () => undefined;
        this.warn = warn;
        this.job = null;
        this.cancelled = false;
    }

    manager() {
        const manager = this.getManager();
        return manager !== undefined && manager !== null ? manager : undefined;
    }

    /** 有没有可用的宿主服务。没有时界面要把更新相关的入口整个藏掉。 */
    available() {
        return this.manager() !== undefined;
    }

    status() {
        return this.job;
    }

    /** 取消：只置标志位，正在跑的那一个插件会跑完（装到一半不能硬中断）。 */
    cancel() {
        if (this.job === null || this.job.running !== true) return false;
        this.cancelled = true;
        this.job.cancelled = true;
        return true;
    }

    startCheck(names) {
        if (this.job !== null && this.job.running === true) {
            return { ok: false, code: 'busy', message: '已经有一个任务在跑', job: this.job };
        }
        const manager = this.manager();
        if (manager === undefined) return { ok: false, code: 'unavailable', message: '宿主没有提供 pluginManager 服务' };
        const wanted = Array.isArray(names) ? new Set(names.filter((item) => typeof item === 'string')) : null;
        const job = emptyJob('check');
        this.job = job;
        this.cancelled = false;
        void this.runCheck(manager, job, wanted);
        return { ok: true, job };
    }

    async runCheck(manager, job, wanted) {
        try {
            const bundles = await manager.listBundles();
            const targets = (Array.isArray(bundles) ? bundles : []).filter((bundle) => {
                if (bundle === null || typeof bundle !== 'object') return false;
                if (bundle.installed !== true) return false;
                // 只有这两种来源能查版本：installation（官方目录）与 git。
                const updatable = bundle.update === 'registry' || bundle.update === 'git';
                if (!updatable) return false;
                return wanted === null || wanted.has(bundle.name);
            });
            job.total = targets.length;
            job.items = targets.map((bundle) => ({
                name: bundle.name,
                title: bundle.meta?.title ?? undefined,
                from: typeof bundle.version === 'string' ? bundle.version : '',
                to: null,
                status: 'pending',
                problem: null,
                reason: null,
            }));
            for (let index = 0; index < targets.length; index += 1) {
                if (this.cancelled === true) break;
                const bundle = targets[index];
                const item = job.items[index];
                item.status = 'running';
                try {
                    const list = await manager.listVersions(bundle.name);
                    const decision = pickUpdateTarget(list, bundle.version);
                    if (decision.ok === true && decision.update === true) {
                        item.status = 'ok';
                        item.to = decision.latest;
                        item.incompatible = decision.incompatible ?? null;
                    } else if (decision.ok === true) {
                        item.status = 'current';
                        item.to = decision.latest ?? item.from;
                    } else {
                        item.status = 'failed';
                        item.problem = decision.problem;
                        item.reason = decision.reason;
                    }
                } catch (error) {
                    item.status = 'failed';
                    item.problem = 'unknown';
                    item.reason = String(error?.message ?? error);
                }
                job.done = index + 1;
            }
        } catch (error) {
            job.error = String(error?.message ?? error);
        } finally {
            job.running = false;
            job.finishedAt = new Date().toISOString();
        }
    }

    startUpdate(items) {
        if (this.job !== null && this.job.running === true) {
            return { ok: false, code: 'busy', message: '已经有一个任务在跑', job: this.job };
        }
        const manager = this.manager();
        if (manager === undefined) return { ok: false, code: 'unavailable', message: '宿主没有提供 pluginManager 服务' };
        const list = Array.isArray(items) ? items : [];
        if (list.length === 0) return { ok: false, code: 'empty', message: '没有要更新的插件' };
        if (list.length > UPDATE_LIMIT) {
            return { ok: false, code: 'too-many', message: `一次最多更新 ${UPDATE_LIMIT} 个插件` };
        }
        const clean = [];
        for (const raw of list) {
            if (raw === null || typeof raw !== 'object') continue;
            const name = typeof raw.name === 'string' ? raw.name.trim() : '';
            const version = typeof raw.version === 'string' ? raw.version.trim() : '';
            if (name === '' || version === '') continue;
            clean.push({ name, version, registry: typeof raw.registry === 'string' ? raw.registry : undefined });
        }
        if (clean.length === 0) return { ok: false, code: 'empty', message: '没有要更新的插件' };

        const job = emptyJob('update');
        job.total = clean.length;
        job.items = clean.map((entry) => ({
            name: entry.name,
            from: '',
            to: entry.version,
            status: 'pending',
            problem: null,
            reason: null,
            application: null,
        }));
        this.job = job;
        this.cancelled = false;
        void this.runUpdate(manager, job, clean);
        return { ok: true, job };
    }

    async runUpdate(manager, job, entries) {
        try {
            for (let index = 0; index < entries.length; index += 1) {
                if (this.cancelled === true) break;
                const entry = entries[index];
                const item = job.items[index];
                item.status = 'running';
                try {
                    const options = {};
                    if (entry.registry !== undefined) options.registry = entry.registry;
                    const result = await manager.updateBundle(entry.name, entry.version, options);
                    const change = result?.result ?? result;
                    item.from = typeof result?.from === 'string' ? result.from : '';
                    item.application = typeof change?.application === 'string' ? change.application : null;
                    const failed = change?.application === 'failed' || change?.application === 'cancelled';
                    if (failed) {
                        item.status = 'failed';
                        item.problem = change?.application;
                        item.reason = typeof change?.error === 'string' ? change.error : '更新没有生效';
                    } else {
                        item.status = 'ok';
                        item.restartRequired = change?.application === 'restart-required';
                    }
                } catch (error) {
                    item.status = 'failed';
                    item.problem = 'unknown';
                    item.reason = String(error?.message ?? error);
                }
                job.done = index + 1;
            }
        } catch (error) {
            job.error = String(error?.message ?? error);
        } finally {
            job.running = false;
            job.finishedAt = new Date().toISOString();
        }
    }
}

/** 给界面用的汇总：多少可更新、多少已最新、多少失败。 */
export function summarizeJob(job) {
    if (job === null || typeof job !== 'object') return { updateable: 0, current: 0, failed: 0, done: 0, total: 0 };
    let updateable = 0;
    let current = 0;
    let failed = 0;
    for (const item of Array.isArray(job.items) ? job.items : []) {
        if (item.status === 'ok' && job.kind === 'check') updateable += 1;
        else if (item.status === 'current') current += 1;
        else if (item.status === 'failed') failed += 1;
        else if (item.status === 'ok' && job.kind === 'update') current += 1;
    }
    return { updateable, current, failed, done: job.done ?? 0, total: job.total ?? 0 };
}
