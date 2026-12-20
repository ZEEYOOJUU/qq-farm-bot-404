const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { calculateHarvestForecast } = require('../dist/services/farm/harvest-forecast');
const { buildLandDetail } = require('../dist/services/farm/land-analysis');

const plants = {
    1: { id: 1, exp: 1000, fruit: { id: 101, count: 10 } },
    2: { id: 2, exp: 1000, fruit: { id: 202, count: 10 } },
    3: { id: 3, exp: 100, fruit: { id: 303, count: 48 } },
    4: { id: 4, exp: 1000, fruit: { id: 304, count: 10 } },
};
const items = {
    101: { name: '原果实', sells: '1001:100' },
    202: { name: '特殊果实', sells: '1005:3' },
    303: { name: '黄金原果', sells: '1001:120' },
    304: { name: '多币果实', sells: '1005:60;1017:10' },
    1001: { name: '金币' },
    1005: { name: '金豆豆' },
    1017: { name: '南瓜印章' },
};
const effects = {
    2: { actions: '2:3', ignore_land_yield_bonus: false },
    3: { actions: '3:2', ignore_land_yield_bonus: false },
    4: { actions: '2:2', ignore_land_yield_bonus: false },
    5: { actions: '4:0', ignore_land_yield_bonus: false },
    7: { actions: '4:0', ignore_land_yield_bonus: true },
    12: { actions: '3:4', ignore_land_yield_bonus: false },
    13: { actions: '5:1', ignore_land_yield_bonus: false },
    14: { actions: '2:4', ignore_land_yield_bonus: false },
    18: { actions: '6:0', ignore_land_yield_bonus: false },
    99: { actions: '9:2', ignore_land_yield_bonus: false },
};

function fixture(overrides = {}) {
    return {
        getPlantById: id => plants[id],
        getItemById: id => items[id],
        getMutantEffectRaw: id => effects[id],
        getMutantDisplayPlantId: (plantId, ids) => {
            if (ids.includes(7))
                return 4;
            if (ids.includes(5))
                return 2;
            return plantId;
        },
        ...overrides,
    };
}

const fullLandBuff = { plant_exp_bonus: '2500', plant_yield_bonus: '30000' };

test('land analysis wires the harvest forecast source module into land details', () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const source = fs.readFileSync(path.join(repoRoot, 'core/src/services/farm/harvest-forecast.ts'), 'utf8');
    const analysis = fs.readFileSync(path.join(repoRoot, 'core/src/services/farm/land-analysis.ts'), 'utf8');
    assert.match(source, /export function calculateHarvestForecast\(/)
    assert.match(analysis, /const \{ calculateHarvestForecast \} = require\('\.\/harvest-forecast'\)/)
    assert.match(analysis, /harvestForecast = status === 'growing' \|\| status === 'harvestable'/)
});

test('base crop applies server land bonuses to single-harvest experience and income', () => {
    const result = calculateHarvestForecast({ plantId: 1, buff: fullLandBuff }, fixture());
    assert.equal(result.expBase, 1000);
    assert.equal(result.expBonus, 2500);
    assert.equal(result.exp, 1250);
    assert.equal(result.fruitBaseCount, 10);
    assert.equal(result.fruitCount, 40);
    assert.equal(result.fruitLandYieldApplied, true);
    assert.equal(result.fruitYieldBonus, 30000);
    assert.equal(result.saleMultiplier, 1);
    assert.deepEqual(result.incomes, [{
        currencyId: 1001,
        currencyName: '金币',
        basePrice: 100,
        unitPrice: 100,
        total: 4000,
    }]);
});

test('quantity, fixed-add and price mutations compose without changing experience', () => {
    const result = calculateHarvestForecast({
        plantId: 1,
        mutantConfigIds: [4, 14, 13, 3, 12, 18],
        buff: fullLandBuff,
    }, fixture());
    assert.equal(result.fruitCountAdd, 1);
    assert.equal(result.fruitCountMultiplier, 8);
    assert.equal(result.saleMultiplier, 8);
    assert.equal(result.fruitCount, 352);
    assert.equal(result.exp, 1250);
    assert.equal(result.incomes[0].unitPrice, 800);
    assert.equal(result.incomes[0].total, 281600);
});

test('replacement uses the mapped plant and fruit while retaining allowed land yield bonus', () => {
    const result = calculateHarvestForecast({
        plantId: 3,
        mutantConfigIds: [5],
        buff: fullLandBuff,
    }, fixture());
    assert.equal(result.effectivePlantId, 2);
    assert.equal(result.fruitId, 202);
    assert.equal(result.fruitName, '特殊果实');
    assert.equal(result.fruitBaseCount, 10);
    assert.equal(result.fruitCount, 40);
    assert.equal(result.fruitLandYieldApplied, true);
    assert.equal(result.expBase, 100);
    assert.equal(result.exp, 125);
    assert.deepEqual(result.incomes, [{
        currencyId: 1005,
        currencyName: '金豆豆',
        basePrice: 3,
        unitPrice: 3,
        total: 120,
    }]);
});

test('replacement with ignore_land_yield_bonus keeps quantity/price mutations and returns multiple currencies', () => {
    const result = calculateHarvestForecast({
        plantId: 1,
        mutantConfigIds: [7, 2, 3, 18],
        buff: fullLandBuff,
    }, fixture());
    assert.equal(result.effectivePlantId, 4);
    assert.equal(result.fruitCountMultiplier, 3);
    assert.equal(result.saleMultiplier, 2);
    assert.equal(result.fruitLandYieldApplied, false);
    assert.equal(result.fruitCount, 30);
    assert.deepEqual(result.incomes, [
        { currencyId: 1005, currencyName: '金豆豆', basePrice: 60, unitPrice: 120, total: 3600 },
        { currencyId: 1017, currencyName: '南瓜印章', basePrice: 10, unitPrice: 20, total: 600 },
    ]);
});

test('conditional sell prices are not treated as guaranteed income', () => {
    const conditionalItems = {
        ...items,
        101: { name: '条件果实', sells: null, cond_sells: '1001:500' },
    };
    const result = calculateHarvestForecast({
        plantId: 1,
        buff: fullLandBuff,
    }, fixture({ getItemById: id => conditionalItems[id] }));
    assert.equal(result.fruitCount, 40);
    assert.equal(result.fruitId, 101);
    assert.deepEqual(result.incomes, []);
});

test('missing land buff is unknown unless replacement ignores land yield bonus', () => {
    const unknown = calculateHarvestForecast({ plantId: 1 }, fixture());
    assert.equal(unknown.expBase, 1000);
    assert.equal(unknown.exp, null);
    assert.equal(unknown.fruitBaseCount, 10);
    assert.equal(unknown.fruitCount, null);
    assert.deepEqual(unknown.incomes, []);

    const ignored = calculateHarvestForecast({ plantId: 1, mutantConfigIds: [7, 2, 3] }, fixture());
    assert.equal(ignored.exp, null);
    assert.equal(ignored.fruitCount, 30);
    assert.equal(ignored.fruitLandYieldApplied, false);
    assert.equal(ignored.incomes[0].total, 3600);

    const zeroMissingField = calculateHarvestForecast({
        plantId: 1,
        buff: { plant_exp_bonus: '0' },
    }, fixture());
    assert.equal(zeroMissingField.exp, 1000);
    assert.equal(zeroMissingField.fruitCount, 10);
    assert.equal(zeroMissingField.incomes[0].total, 1000);
});

test('duplicate mutant ids are deduplicated before applying multipliers', () => {
    const result = calculateHarvestForecast({
        plantId: 1,
        mutantConfigIds: [2, '2', 2],
        buff: fullLandBuff,
    }, fixture());
    assert.equal(result.fruitCountMultiplier, 3);
    assert.equal(result.fruitCount, 120);
});

test('unknown mutations, missing replacement mappings and unsafe inputs degrade only the forecast', () => {
    const unknownEffect = calculateHarvestForecast({
        plantId: 1,
        mutantConfigIds: [99],
        buff: fullLandBuff,
    }, fixture());
    assert.equal(unknownEffect.exp, 1250);
    assert.equal(unknownEffect.fruitCount, null);
    assert.deepEqual(unknownEffect.incomes, []);

    const missingMapping = calculateHarvestForecast({
        plantId: 1,
        mutantConfigIds: [5],
        buff: fullLandBuff,
    }, fixture({ getMutantDisplayPlantId: plantId => plantId }));
    assert.equal(missingMapping.exp, 1250);
    assert.equal(missingMapping.fruitCount, null);
    assert.deepEqual(missingMapping.incomes, []);
});

test('real config resolves the golden replacement fruit and its gold-bean price', () => {
    const result = calculateHarvestForecast({
        plantId: 1029007,
        mutantConfigIds: [5],
        buff: fullLandBuff,
    });
    assert.equal(result.effectivePlantId, 1129007);
    assert.equal(result.fruitId, 1049007);
    assert.equal(result.exp, 1800);
    assert.equal(result.fruitBaseCount, 10);
    assert.equal(result.fruitCount, 40);
    assert.deepEqual(result.incomes, [{
        currencyId: 1005,
        currencyName: '金豆豆',
        basePrice: 3,
        unitPrice: 3,
        total: 120,
    }]);
});

test('land detail exposes forecast only for growing and harvestable crops', () => {
    const now = Math.floor(Date.now() / 1000);
    const baseLand = {
        id: 1,
        unlocked: true,
        level: 5,
        buff: { plant_exp_bonus: '2500', plant_yield_bonus: '30000' },
        plant: {
            id: 1029007,
            season: 1,
            phases: [
                { phase: 1, begin_time: now - 60 },
                { phase: 6, begin_time: now + 3600 },
            ],
        },
    };
    const growing = buildLandDetail(baseLand);
    assert.equal(growing.status, 'growing');
    assert.equal(growing.harvestForecast.exp, 1800);
    assert.equal(growing.harvestForecast.fruitCount, 192);
    assert.equal(growing.harvestForecast.incomes[0].total, 46080);

    const dead = buildLandDetail({
        ...baseLand,
        plant: { ...baseLand.plant, phases: [{ phase: 7, begin_time: now - 60 }] },
    });
    assert.equal(dead.status, 'dead');
    assert.equal(dead.harvestForecast, null);

    const empty = buildLandDetail({ id: 1, unlocked: true, level: 5 });
    assert.equal(empty.status, 'empty');
    assert.equal(empty.harvestForecast, null);

    const locked = buildLandDetail({ id: 1, unlocked: false, level: 5 });
    assert.equal(locked.status, 'locked');
    assert.equal(locked.harvestForecast, null);
});
