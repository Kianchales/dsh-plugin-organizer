import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * 文案守卫。
 *
 * 这里不逐字比对某句话怎么写 —— 那样每次润色都得改测试，反而会挡住改文案。
 * 守的是「不该出现的性质」：
 *   - 内部实现词（update / append / cordis.patch.yml / .bak / {mode} / {backup}）不能漏到界面；
 *   - 斜杠堆叠的清单式表达不能回来；
 *   - 中英两套词条的键必须一一对应；
 *   - 已经删掉的死键不能复活。
 */

const SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

function dictBlocks() {
    const zhStart = SRC.indexOf('            zh: {');
    const enStart = SRC.indexOf('            en: {');
    assert.ok(zhStart >= 0 && enStart > zhStart, 'client.js 里必须保留 DICT 的 zh/en 两块');

    let depth = 0;
    let dictEnd = -1;
    const dictStart = SRC.indexOf('const DICT = {');
    for (let at = dictStart; at < SRC.length; at += 1) {
        if (SRC[at] === '{') depth += 1;
        else if (SRC[at] === '}') {
            depth -= 1;
            if (depth === 0) { dictEnd = at; break; }
        }
    }
    assert.ok(dictEnd > enStart, 'DICT 必须有收尾');

    return {
        zh: SRC.slice(zhStart, enStart),
        en: SRC.slice(enStart, dictEnd),
        code: `${SRC.slice(0, dictStart)}${SRC.slice(dictEnd)}`,
    };
}

/** 把一块词条解析成「键 → 值」，顺带查重。 */
function entries(block) {
    const found = new Map();
    for (const line of block.split('\n')) {
        const match = line.match(/^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",?\s*$/);
        if (match === null) continue;
        assert.equal(found.has(match[1]), false, `词条键重复：${match[1]}`);
        found.set(match[1], match[2]);
    }
    return found;
}

const blocks = dictBlocks();
const zh = entries(blocks.zh);
const en = entries(blocks.en);

test('中英词条键完全一一对应', () => {
    const onlyZh = [...zh.keys()].filter((key) => !en.has(key));
    const onlyEn = [...en.keys()].filter((key) => !zh.has(key));
    assert.deepEqual(onlyZh, [], `只有中文有：${onlyZh.join(', ')}`);
    assert.deepEqual(onlyEn, [], `只有英文有：${onlyEn.join(', ')}`);
    assert.ok(zh.size > 100, `词条太少（${zh.size}），DICT 可能没解析对`);
});

test('内部实现词不能漏到界面文案里', () => {
    // `update` / `append` 是补丁层的内部动作名；`cordis.patch.yml` 与 `.bak-` 是文件路径；
    // `{mode}` / `{backup}` 是内部结果字段 —— 用户都不需要看到。
    const banned = ['{mode}', '{backup}', 'cordis.patch.yml', '.bak', 'plugin(s)', '（update）', '（append）', ' update ', ' append '];
    for (const [label, table] of [['中文', zh], ['英文', en]]) {
        for (const [key, value] of table) {
            for (const token of banned) {
                assert.equal(
                    value.includes(token),
                    false,
                    `${label}词条 ${key} 里出现了内部实现词「${token}」：${value}`,
                );
            }
        }
    }
});

test('不再用斜杠堆叠清单（「A / B / C」）', () => {
    for (const [label, table] of [['中文', zh], ['英文', en]]) {
        for (const [key, value] of table) {
            assert.equal(value.includes(' / '), false, `${label}词条 ${key} 里有斜杠堆叠：${value}`);
        }
    }
});

test('英文用 {plugins} 占位来表达单复数，而不是 plugin(s)', () => {
    // 只要用到「几个插件」的句子，英文模板就该留 {plugins} 让 fillCount 去换；
    // 中文用「个插件」直说即可，不需要占位。
    const expectPlaceholder = ['menu.batch', 'menu.tagged', 'menu.newTagDone', 'menu.newTagReused', 'bulk.tagDone', 'bulk.toggleDone'];
    for (const key of expectPlaceholder) {
        assert.ok(en.get(key)?.includes('{plugins}') === true, `英文词条 ${key} 应当含 {plugins}`);
        assert.ok(zh.has(key), `中文必须也有 ${key}`);
    }
    assert.match(blocks.code, /const fillCount = /, 'fillCount 辅助函数不能删');
    assert.match(blocks.code, /const pluginCount = /, 'pluginCount 辅助函数不能删');
});

test('已删掉的死键不再复活', () => {
    const dead = ['plugins.count', 'note.save', 'status.disabled', 'tag.filter', 'tag.clear', 'tab.openSettings', 'menu.toggled'];
    for (const key of dead) {
        assert.equal(zh.has(key), false, `中文里不该再有死键 ${key}`);
        assert.equal(en.has(key), false, `英文里不该再有死键 ${key}`);
    }
});

test('代码里引用的词条都在字典里', () => {
    const used = new Set();
    // 包装调用：tt(t, "key") / t(t, "key")。
    for (const match of blocks.code.matchAll(/\btt?\(t, "([^"]+)"/g)) used.add(match[1]);
    // 修复前这里只扫上面两类包装：客户端里直接写 t("key") 的调用有 150 多处，
    // 一处都没被检查，漏一个字典键测试也照样绿。现在把直接调用也收进来；
    // 前面不许跟标识符字符或 `.`，避免把别的对象上的 `.t("…")` 方法调用误当词条。
    let direct = 0;
    for (const match of blocks.code.matchAll(/(?<![\w.])t\("([^"]+)"/g)) {
        used.add(match[1]);
        direct += 1;
    }
    assert.ok(direct > 100, `直接 t("…") 调用至少要扫到上百处，实扫 ${direct} 处 —— 正则失效会静默放过漏键`);
    const missing = [...used].filter((key) => !zh.has(key) && !en.has(key));
    assert.deepEqual(missing, [], `代码引用了不存在的词条：${missing.join(', ')}`);
});
