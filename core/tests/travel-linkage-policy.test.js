const test = require('node:test');
const assert = require('node:assert/strict');

const {
    dogRoleOf,
    rankTravelDogs,
    selectTravelDog,
    chooseTravelFood,
    planTravelLinkageDeparture,
    snapshotHasActiveTrip,
} = require('../dist/services/travel-linkage-policy');

function dog(id, rarity, speed, extra = {}) {
    return {
        id: String(id),
        name: `狗${id}`,
        rarity,
        speed,
        skills: [],
        unlocked: true,
        state: 0,
        busy: false,
        resting: false,
        restEndTime: 0,
        restRemainingSec: 0,
        fatigued: false,
        guarding: false,
        ...extra,
    };
}

function food(id, level, owned, extra = {}) {
    return {
        id: String(id),
        name: `食物${id}`,
        level,
        rarity: 1,
        owned,
        unlocked: true,
        shop: { goodsId: `goods-${id}`, price: 100, currencyId: '1001', currency: '金币' },
        ...extra,
    };
}

function snapshot(extra = {}) {
    return {
        identity: { uid: '10001', name: 'A', platform: 'qq' },
        active: true,
        serverTime: 1796980000,
        trip: {},
        dogs: [],
        foods: [],
        toys: [],
        invites: { sent: [], received: [], companions: [], inviteCode: '', inviteOpen: false, inviteDeadline: 0 },
        automation: {},
        ...extra,
    };
}

test('天工狗按官方宠物稀有度分类，速度优先且跳过休息和看护中的狗', () => {
    assert.equal(dogRoleOf(4), 'tiangong');
    assert.equal(dogRoleOf(3), 'normal');
    const dogs = [
        dog(90031, 4, 500, { resting: true, state: 3, restRemainingSec: 3600 }),
        dog(90021, 4, 500),
        dog(90011, 3, 200),
    ];
    const ranked = rankTravelDogs(dogs, 'tiangong');
    assert.deepEqual(ranked.map(row => row.id), ['90031', '90021']);
    const selected = selectTravelDog(snapshot({ dogs }), 'tiangong');
    assert.equal(selected.dog.id, '90021');

    const preferred = selectTravelDog(snapshot({ dogs: [dog(90021, 4, 500), dog(90031, 4, 500)] }), 'tiangong', ['90021']);
    assert.equal(preferred.dog.id, '90021');
});

test('没有可出发的同类狗时返回服务器休息等待，不跨类型替代', () => {
    const result = selectTravelDog(snapshot({
        dogs: [
            dog(90031, 4, 500, { resting: true, state: 3, restRemainingSec: 7200 }),
            dog(90011, 3, 200),
        ],
    }), 'tiangong');
    assert.equal(result.dog, null);
    assert.equal(result.owned.length, 1);
    assert.ok(result.waitingMs >= 7200 * 1000);
});

test('食物只使用库存或账号原本允许的购买权限', () => {
    const base = snapshot({
        foods: [
            food(8010011, 1, 2),
            food(8010014, 4, 0, { shop: { goodsId: '30004', price: 20, currencyId: '1004', currency: '钻石' } }),
        ],
        automation: { travel_auto_buy_food: true, travel_auto_buy_allow_gold: true, travel_auto_buy_allow_diamond: false },
    });
    const owned = chooseTravelFood(base);
    assert.equal(owned.food.id, '8010011');
    assert.equal(owned.needsBuy, false);

    const noDiamond = chooseTravelFood({
        ...base,
        foods: [base.foods[1]],
    });
    assert.equal(noDiamond.food, null);
    assert.match(noDiamond.reason, /未允许/);

    const allowed = chooseTravelFood({
        ...base,
        foods: [base.foods[1]],
        automation: { travel_auto_buy_food: true, travel_auto_buy_allow_diamond: true },
    });
    assert.equal(allowed.food.id, '8010014');
    assert.equal(allowed.needsBuy, true);
});

test('出发计划同时包含自动选狗、食物和可选玩具', () => {
    const result = planTravelLinkageDeparture(snapshot({
        dogs: [dog(90031, 4, 500), dog(90011, 3, 200)],
        foods: [food(8010011, 1, 1)],
        toys: [{ id: '70110003', name: '玩具', count: 1, rarity: 2 }],
    }), 'tiangong');
    assert.equal(result.ok, true);
    assert.deepEqual(result.plan, {
        dogId: '90031',
        foodId: '8010011',
        foodNeedsBuy: false,
        toyId: '70110003',
    });
});

test('旅行中判定覆盖狗状态、剩余时间和刚出发的 begin=end 回包', () => {
    assert.equal(snapshotHasActiveTrip(snapshot({ dogs: [dog(90031, 4, 500, { busy: true, state: 2 })] })), true);
    assert.equal(snapshotHasActiveTrip(snapshot({
        serverTime: 100,
        trip: { beginTime: 90, endTime: 110 },
    })), true);
    assert.equal(snapshotHasActiveTrip(snapshot({
        serverTime: 100,
        trip: { beginTime: 90, endTime: 90 },
    })), true);
    assert.equal(snapshotHasActiveTrip(snapshot({
        serverTime: 120,
        trip: { beginTime: 90, endTime: 110 },
    })), false);
});

