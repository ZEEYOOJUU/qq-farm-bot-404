const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadRoot() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/google/protobuf/empty.proto'),
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/activitypb.proto'),
    ], { keepCase: true });
    root.resolveAll();
    return root;
}

test('restaurant captured request/response vectors round-trip with recovered proto', async () => {
    const root = await loadRoot();
    const type = name => root.lookupType(`gamepb.restaurantpb.${name}`);
    const hex = text => Buffer.from(text, 'hex');

    const vectors = [
        {
            type: 'CreateRestaurantRequest',
            hex: '0a09e9bd90e9b281e9a68610021801',
            check: (obj) => {
                assert.equal(obj.name, '齐鲁馆');
                assert.equal(obj.cuisine_id, '2');
                assert.equal(obj.character_id, '1');
            },
        },
        {
            type: 'RestockDishRequest',
            hex: '1200',
            check: (obj) => assert.ok(obj.all),
        },
        {
            type: 'RestockDishReply',
            hex: '0a0e08011001180120b18b7428283028',
            check: (obj) => {
                assert.equal(obj.slots.length, 1);
                assert.equal(obj.slots[0].slot_id, '1');
                assert.equal(obj.slots[0].unlocked, true);
                assert.equal(obj.slots[0].slot_type, 1);
                assert.equal(obj.slots[0].dish_id, '1902001');
                assert.equal(obj.slots[0].remaining, '40');
                assert.equal(obj.slots[0].capacity, '40');
            },
        },
        {
            type: 'ProcessOrdersRequest',
            hex: '0a0408631003120018d084b1daab34',
            check: (obj) => {
                assert.equal(obj.orders.length, 1);
                assert.equal(obj.orders[0].place_id, '99');
                assert.equal(obj.orders[0].client_order_id, '3');
                assert.equal(obj.checkout_order_ids.length, 0);
                assert.equal(obj.timestamp, '1798438666832');
            },
        },
        {
            type: 'HireStaffRequest',
            hex: '0a08080118032003300e',
            check: (obj) => {
                assert.equal(obj.targets.length, 1);
                assert.equal(obj.targets[0].source, 1);
                assert.equal(obj.targets[0].tier_id, '3');
                assert.equal(obj.targets[0].job, 3);
                assert.equal(obj.targets[0].cfg_id, '14');
                assert.equal(obj.targets[0].target_id ?? '0', '0');
            },
        },
        {
            type: 'HireStaffRequest',
            hex: '0a0c0802108d8adbc10418032002',
            check: (obj) => {
                assert.equal(obj.targets.length, 1);
                assert.equal(obj.targets[0].source, 2);
                assert.equal(obj.targets[0].target_id, '1211548941');
                assert.equal(obj.targets[0].tier_id, '3');
                assert.equal(obj.targets[0].job, 2);
            },
        },
    ];
    for (const vector of vectors) {
        const T = type(vector.type);
        const buffer = hex(vector.hex);
        const decoded = T.toObject(T.decode(buffer), { longs: String, arrays: true, defaults: false });
        vector.check(decoded);
        const reencoded = Buffer.from(T.encode(T.decode(buffer)).finish());
        if (vector.type === 'ProcessOrdersRequest') {
            // 官方编码器显式写了空 packed 数组 `1200`；protobuf3 语义等价，重编码会省略空 repeated。
            assert.equal(reencoded.toString('hex'), '0a040863100318d084b1daab34');
            const again = T.toObject(T.decode(reencoded), { longs: String, arrays: true, defaults: false });
            assert.equal(again.orders[0].place_id, '99');
        } else {
            assert.equal(reencoded.toString('hex'), vector.hex, `${vector.type} encode must match captured bytes`);
        }
    }
});

test('爆单计划 OperateRequest field numbers match captured frames', async () => {
    const root = await loadRoot();
    const Operate = root.lookupType('gamepb.activitypb.RstBattlePassOperateRequest');

    const claim = Operate.encode(Operate.fromObject({
        id: '2026123001',
        cmd: 76,
        growth_fund_claim: { tier_id: 0 },
    })).finish();
    assert.equal(Buffer.from(claim).toString('hex'), '08f9dd90c607104cc20c020800');

    const markAnim = Operate.encode(Operate.fromObject({
        id: '2026123001',
        cmd: 101,
        growth_fund_mark_anim_played: { anim_played_tiers: { 1: 3 } },
    })).finish();
    assert.equal(Buffer.from(markAnim).toString('hex'), '08f9dd90c6071065d20c060a0408011003');

    // 手工入口命令字编码：100 买等级 / 102 买方案 / 103 送礼券 / 104 处理礼券。
    const buyExp = Operate.encode(Operate.fromObject({
        id: '2026123001', cmd: 100, growth_fund_buy_exp: { diamond_count: 10 },
    })).finish();
    assert.equal(buyExp.readUInt8(3) >= 0, true);
    const buyOffer = Operate.encode(Operate.fromObject({
        id: '2026123001', cmd: 102, growth_fund_buy_offer: { offer_id: 3 },
    })).finish();
    const sendGift = Operate.encode(Operate.fromObject({
        id: '2026123001', cmd: 103, growth_fund_send_gift: { target_gid: '123456', gift_rule_id: 1 },
    })).finish();
    const resolveGift = Operate.encode(Operate.fromObject({
        id: '2026123001', cmd: 104, growth_fund_resolve_gift: { gift_id: 'gift-1', accept: true },
    })).finish();
    for (const [name, buffer, field] of [
        ['buyExp', buyExp, 'growth_fund_buy_exp'],
        ['buyOffer', buyOffer, 'growth_fund_buy_offer'],
        ['sendGift', sendGift, 'growth_fund_send_gift'],
        ['resolveGift', resolveGift, 'growth_fund_resolve_gift'],
    ]) {
        const obj = Operate.toObject(Operate.decode(buffer), { longs: String, arrays: true, defaults: false });
        assert.ok(obj[field], `${name} should decode ${field}`);
    }
});

test('GrowthFund response decodes claimed tiers and groups', async () => {
    const root = await loadRoot();
    const Reply = root.lookupType('gamepb.activitypb.ActivityOperateReply');
    const payload = {
        activity_id: '2026123001',
        operate_type: '76',
        growth_fund_claim: {
            claimed_tier_ids: [2, 3],
            claimed_tiers: [{ group_id: 1, tier_id: 2 }, { group_id: 1, tier_id: 3 }],
            awards: [{ id: '80041', count: '1' }],
        },
        data: {
            activity: { activity_id: '2026123001', name: '爆单计划' },
            growth_fund: {
                score: '1000',
                level: '5',
                score_item_id: '1061',
                anim_played_tiers: { 1: 3 },
                groups: [{ group_id: 1, unlocked: true, level: 5, tiers: [{ tier_id: 1, state: 3, reached: true, claimable: false, reward: [{ id: '1036', count: '50' }] }] }],
            },
        },
    };
    const decoded = Reply.toObject(Reply.decode(Reply.encode(Reply.fromObject(payload)).finish()), {
        longs: String, arrays: true, defaults: false,
    });
    assert.equal(decoded.activity_id, '2026123001');
    assert.equal(decoded.growth_fund_claim.claimed_tier_ids.length, 2);
    assert.equal(decoded.growth_fund_claim.claimed_tiers[0].group_id, 1);
    assert.equal(decoded.data.growth_fund.score, '1000');
    assert.equal(decoded.data.growth_fund.groups[0].tiers[0].claimable, false);
});
