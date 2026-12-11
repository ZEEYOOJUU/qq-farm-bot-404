const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('旅行协议类型按抓包字段注册', async () => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    for (const name of ['TravelGetTravelInfoReply', 'TravelPlaceItemRequest', 'TravelSendInviteRequest', 'TravelGetMapReply']) {
        assert.ok(types[name], `缺少协议类型 ${name}`);
    }
});

test('旅行目录与官方配置对齐', () => {
    const catalog = require(path.join(ROOT, 'core/src/activity-data/travel-2026122501.json'));
    assert.equal(catalog.activity_id, '2026122501');
    assert.equal(catalog.group_id, '2026122500');
    assert.equal(catalog.cities.length, 11);
    assert.equal(catalog.foods.length, 10);
    assert.equal(catalog.dogs.length, 6);
    assert.ok(catalog.cards.length >= 40);
    assert.equal(catalog.cities.find(city => city.city_id === 4010101).name, '成都');
});

test('P1 只开放四个只读接口', () => {
    const routes = fs.readFileSync(path.join(ROOT, 'core/src/controllers/admin/activity-center/travel-routes.ts'), 'utf8');
    const gets = [...routes.matchAll(/mountGet\('([^']+)'/g)].map(match => match[1]);
    assert.deepEqual(gets, [
        '/api/activity-center/travel',
        '/api/activity-center/travel/map',
        '/api/activity-center/travel/diaries',
        '/api/activity-center/travel/pass',
    ]);
    // 写操作在 P2 之前不得出现在路由里。
    assert.doesNotMatch(routes, /app\.post\(/);
});

test('活动中心导出旅行只读方法并登记玩法', () => {
    const aggregator = fs.readFileSync(path.join(ROOT, 'core/src/services/activity-center.ts'), 'utf8');
    for (const method of ['getTravelActivity', 'getTravelMap', 'getTravelDiaries', 'getTravelPass']) {
        assert.match(aggregator, new RegExp(`getTravel:?[A-Za-z]*.*${method}|${method}: travelService`));
    }
    const registry = fs.readFileSync(path.join(ROOT, 'core/src/services/activity-gameplay-registry.ts'), 'utf8');
    assert.match(registry, /gameplayKey: 'chuanshu'/);
    assert.match(registry, /2026122501/);
});

test('活动中心入口挂载旅行路由', () => {
    const source = fs.readFileSync(path.join(ROOT, 'core/src/controllers/admin/activity-center/index.ts'), 'utf8');
    assert.match(source, /mountTravelActivityRoutes/);
});

test('旅行协议文件保留抓包来源说明', () => {
    const source = fs.readFileSync(path.join(ROOT, 'core/src/proto/travelpb.proto'), 'utf8');
    assert.match(source, /gamepb\.travelpb/);
    assert.match(source, /抓包/);
});

test('旅行服务标注活动 id 与实测动作', () => {
    const source = fs.readFileSync(path.join(ROOT, 'core/src/services/activity-center/travel.ts'), 'utf8');
    assert.match(source, /2026122501/);
    assert.match(source, /TravelService/);
    // 未证实的邀请方法必须集中常量，便于一次改到位。
    assert.match(source, /INVITE_ACTIONS/);
});

test('协议清单文档保留实测方法表', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/travel-protocols.md'), 'utf8');
    assert.match(doc, /GetTravelInfo/);
    assert.match(doc, /PlaceItem/);
    assert.match(doc, /SendInvite/);
});

test('日记奖励把 id:数量 转成物品名', () => {
    const source = fs.readFileSync(path.join(ROOT, 'core/src/services/activity-center/travel.ts'), 'utf8');
    assert.match(source, /item_names/);
    assert.match(source, /物品\$\{itemId\}/);
});
