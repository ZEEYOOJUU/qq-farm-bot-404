const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const levels = require(path.join(ROOT, 'core/src/gameConfig/LandLevel.json'));
const proMap = require(path.join(ROOT, 'core/src/gameConfig/LandProLevelMap.json'));
const { buildLandUpgradeDetail } = require('../dist/services/farm/land-upgrade');

test('Level 表覆盖单格与三种多格土地', () => {
    const ids = levels.map(entry => entry.id);
    assert.equal(ids.length, 20);
    for (const id of [1, 2, 3, 4, 5, 6, 10001, 10006, 10011, 10014, 10021, 10024]) {
        assert.ok(ids.includes(id), `缺少等级 ${id}`);
    }
    assert.equal(levels.find(entry => entry.id === 6).level_name, '蓝晶土地');
    assert.equal(levels.find(entry => entry.id === 10001).level_name, '四方福地');
    assert.equal(levels.find(entry => entry.id === 10011).level_name, '九宫良田');
    assert.equal(levels.find(entry => entry.id === 10021).level_name, '阡陌沃土');
});

test('LandProLevelMap 把 (尺寸, 等级) 映射到多格等级 id', () => {
    assert.equal(proMap.length, 14);
    const find = (size, level) => proMap.find(entry => entry.land_size === size && entry.land_level === level)?.landpro_level_id;
    assert.equal(find(2, 1), 10001);
    assert.equal(find(2, 6), 10006);
    assert.equal(find(3, 4), 10014);
    assert.equal(find(4, 1), 10021);
});

test('2x2 土地详情显示四方福地及其加成', () => {
    const detail = buildLandUpgradeDetail({
        id: 61, unlocked: true, level: 5, max_level: 6, land_size: 2, could_upgrade: true,
    });
    assert.equal(detail.current.name, '四方福地');
    assert.equal(detail.next.name, '四方福地');
    // 官方 Level 10005：产量 300%、提速 20%、经验 25%、变异 1.2 倍、共鸣 25%。
    // 加成以百分数返回（300 即 300%），变异倍率是 12000/10000。
    assert.equal(detail.current.yieldBonus, 300);
    assert.equal(detail.current.growthReduction, 20);
    assert.equal(detail.current.expBonus, 25);
    assert.equal(detail.current.mutantMultiplier, 1.2);
    assert.equal(detail.current.resonanceBonus, 25);
});

test('1x1 土地保持原有名称与升级校验', () => {
    const detail = buildLandUpgradeDetail({
        id: 3, unlocked: true, level: 5, max_level: 6, land_size: 1, could_upgrade: true,
    });
    assert.equal(detail.current.name, '紫晶土地');
    assert.equal(detail.next.name, '蓝晶土地');
    assert.equal(detail.current.mutantMultiplier, 1.2);
});

test('未解锁的 2x2 土地预览下一级为四方福地', () => {
    const detail = buildLandUpgradeDetail({
        id: 62, unlocked: false, level: 0, max_level: 6, land_size: 2,
        unlock_condition: { need_gold: 1000, need_level: 10 },
    });
    assert.equal(detail.mode, 'unlock');
    assert.equal(detail.next.name, '四方福地');
});

test('前端列表按地块尺寸显示多格土地名称', () => {
    const source = fs.readFileSync(path.join(ROOT, 'web/src/components/FarmLandList.vue'), 'utf8');
    assert.match(source, /四方福地/);
    assert.match(source, /九宫良田/);
    assert.match(source, /landSize/);
});

test('升级服务按地块尺寸解析等级配置', () => {
    const source = fs.readFileSync(path.join(ROOT, 'core/src/services/farm/land-upgrade.ts'), 'utf8');
    assert.match(source, /resolveLevelConfig/);
    assert.match(source, /land_size/);
    assert.match(source, /LandProLevelMap\.json/);
});
