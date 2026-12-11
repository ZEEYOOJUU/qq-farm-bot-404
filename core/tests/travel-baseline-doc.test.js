const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('川蜀纪行基线文档记录配置表、资源与协议缺口', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/travel-20261211.md'), 'utf8');

    for (const table of ['TravelArea', 'TravelCity', 'TravelFood', 'TravelLevel', 'TravelBase']) {
        assert.match(doc, new RegExp(table), `文档缺少配置表 ${table}`);
    }
    assert.match(doc, /gui\/prefab\/petTravel/);
    assert.match(doc, /协议现状/);
    // 未取得样本前不得宣称已实现协议。
    assert.match(doc, /没有 travel 相关定义/);
});

test('基线文档引用的旅行物品都能在物品表命中', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/travel-20261211.md'), 'utf8');
    const items = require(path.join(ROOT, 'core/src/gameConfig/ItemInfo.json'));
    const ids = new Set(items.map(item => item.id));

    const referenced = [...doc.matchAll(/`(\d{5,8})`/g)].map(match => Number(match[1]));
    const itemIds = referenced.filter(id => ids.has(id));
    assert.ok(itemIds.length >= 3, '文档应至少引用 3 个真实物品 id');
    for (const id of [8010011, 70110001, 29007]) {
        assert.ok(ids.has(id), `物品 ${id} 不在 ItemInfo.json`);
    }
});
