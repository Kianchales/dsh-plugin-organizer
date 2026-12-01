import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    normalizeMeta, normalizeNote, normalizeTagId, normalizeTags,
} from '../lib/store.js';

/**
 * 这些函数是「用户输入 → 落盘」之间的唯一闸门：
 * 前端、agent 工具、POST 端点三条路最终都经过它们，所以用例按防御面来写。
 */

test('normalizeTagId：只收小写字母数字与短横线', () => {
    assert.equal(normalizeTagId('ops'), 'ops');
    assert.equal(normalizeTagId('  UI  '), 'ui', '大小写与空白应被规整');
    assert.equal(normalizeTagId('my-tag-1'), 'my-tag-1');

    assert.equal(normalizeTagId('-leading'), undefined);
    assert.equal(normalizeTagId('has space'), undefined);
    assert.equal(normalizeTagId('中文'), undefined);
    assert.equal(normalizeTagId('../etc/passwd'), undefined, 'id 会进选择器/路径，必须挡住');
    assert.equal(normalizeTagId('a'.repeat(32)), undefined, '超长应拒绝');
    assert.equal(normalizeTagId('a'.repeat(31)), 'a'.repeat(31), '31 字是上限内');
    assert.equal(normalizeTagId(123), undefined);
    assert.equal(normalizeTagId(null), undefined);
});

test('normalizeNote：去控制字符、裁剪、上限 500', () => {
    assert.equal(normalizeNote('  正常备注  '), '正常备注');
    assert.equal(normalizeNote('带\u0000控制\u0007字符'), '带控制字符');
    assert.equal(normalizeNote('换行\n应保留'), '换行\n应保留');
    assert.equal(normalizeNote('x'.repeat(600)).length, 500);
    assert.equal(normalizeNote(null), '');
    assert.equal(normalizeNote(undefined), '');
    assert.equal(normalizeNote(42), '');
});

test('normalizeTags：去重 + 白名单 + 上限 30', () => {
    assert.deepEqual(normalizeTags(['ops', 'ui', 'ops']), ['ops', 'ui']);
    assert.deepEqual(normalizeTags(['ops', 'BAD ID', 'ui']), ['ops', 'ui'], '非法项应被丢掉而不是整体失败');
    assert.deepEqual(normalizeTags([]), []);
    assert.deepEqual(normalizeTags(null), []);
    assert.deepEqual(normalizeTags('ops'), [], '字符串不是数组，不该被当成单元素');
    assert.equal(normalizeTags(Array.from({ length: 50 }, (_, i) => `t${i}`)).length, 30);
});

test('normalizeMeta：三个可选字段各自裁剪，未知字段不进来', () => {
    assert.deepEqual(
        normalizeMeta({ displayName: '  中文名  ', alias: 'alias', author: ' 作者 ' }),
        { displayName: '中文名', alias: 'alias', author: '作者' },
    );
    // 空串要保留：调用方靠它判断「清除覆盖」。
    assert.deepEqual(normalizeMeta({ displayName: '' }), { displayName: '' });
    assert.deepEqual(normalizeMeta({ displayName: 'x'.repeat(100) }).displayName.length, 60);
    assert.deepEqual(normalizeMeta({ unknown: 'nope' }), {});
    assert.deepEqual(normalizeMeta(null), {});
    assert.deepEqual(normalizeMeta('str'), {});
});
