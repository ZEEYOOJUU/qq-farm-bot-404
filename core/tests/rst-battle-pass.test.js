const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { createRstBattlePassService } = require('../dist/services/activity-center/rst-battle-pass');
const {
    RST_BATTLE_PASS_BEGIN_SEC,
    RST_BATTLE_PASS_END_SEC,
    isRstBattlePassActive,
    normalizeRstBattlePassSwitches,
} = require('../dist/config/rst-battle-pass-window');
const { buildActivityDirectory } = require('../dist/services/activity-center');

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/milk-tea.proto'),
        path.join(__dirname, '../src/proto/activitypb.proto'),
    ], { keepCase: true });
    root.resolveAll();
    return {
        ActivityListRequest: root.lookupType('gamepb.activitypb.ActivityListRequest'),
        ActivityListReply: root.lookupType('gamepb.activitypb.ActivityListReply'),
        GetGroupRequest: root.lookupType('gamepb.activitypb.GetGroupRequest'),
        GetGroupReply: root.lookupType('gamepb.activitypb.GetGroupReply'),
        RstBattlePassOperateRequest: root.lookupType('gamepb.activitypb.RstBattlePassOperateRequest'),
        ActivityOperateReply: root.lookupType('gamepb.activitypb.ActivityOperateReply'),
    };
}

function buildHarness(types, replies, nowRef = { sec: 1798438720 }) {
    const calls = [];
    const deps = {
        types,
        getServerTimeSec: () => nowRef.sec,
        int64String: value => (value == null ? '0' : String(value)),
        int64Number: value => (Number.isSafeInteger(Number(value)) ? Number(value) : 0),
        itemDto: item => ({ id: String(item.id), count: String(item.count ?? '0'), name: '', image: '' }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
        withRestaurantScene: fn => fn(),
        sendMsgAsync: async (service, method, body) => {
            calls.push({ service, method, hex: Buffer.from(body).toString('hex'), body: Buffer.from(body) });
            const handler = replies[method];
            if (!handler) throw new Error(`unexpected method ${method}`);
            const replyBody = await handler({ service, method, body: Buffer.from(body) });
            return { body: Buffer.from(replyBody), meta: { error_code: 0 } };
        },
    };
    const service = createRstBattlePassService(deps);
    return { service, calls };
}

function listReplyWith(types, { score = 500, claimable = true, unlocked = true } = {}) {
    const payload = {
        activities: [{
            activity: {
                activity_id: '2026123000', group_id: '2026123000', type: '1', name: '爆单计划',
                begin_time: String(RST_BATTLE_PASS_BEGIN_SEC), end_time: String(RST_BATTLE_PASS_END_SEC),
                status: 1,
            },
            children: [{
                activity: {
                    activity_id: '2026123001', group_id: '2026123000', type: '23', name: '爆单计划',
                    begin_time: String(RST_BATTLE_PASS_BEGIN_SEC), end_time: String(RST_BATTLE_PASS_END_SEC),
                    status: 1, client_id: '222',
                },
                growth_fund: {
                    score: String(score),
                    level: 3,
                    pass_type: 3,
                    exp_per_diamond: '10',
                    score_item_id: '1061',
                    groups: [{
                        group_id: 1,
                        unlocked,
                        level: 3,
                        has_claimable_reward: claimable,
                        tiers: [
                            { tier_id: 1, state: 3, reached: true, claimable: false, reward: [{ id: '1036', count: '50' }] },
                            { tier_id: 2, state: 2, reached: true, claimable, reward: [{ id: '80041', count: '1' }] },
                        ],
                    }],
                    offers: [{ offer_id: 2, unlock_cost: [{ id: '1004', count: '360' }], grant_group_ids: [2], available: true }],
                    gift_rules: [{ gift_rule_id: 1, grant_group_ids: [2], coupon_cost: { id: '1060', count: '1' } }],
                },
            }],
        }],
    };
    return Buffer.from(types.ActivityListReply.encode(types.ActivityListReply.fromObject(payload)).finish());
}

function operateReply(types, payload) {
    return Buffer.from(types.ActivityOperateReply.encode(types.ActivityOperateReply.fromObject(payload)).finish());
}

test('爆单计划活动窗口边界与开关归一化', () => {
    assert.equal(isRstBattlePassActive(RST_BATTLE_PASS_BEGIN_SEC - 1), false);
    assert.equal(isRstBattlePassActive(RST_BATTLE_PASS_BEGIN_SEC), true);
    assert.equal(isRstBattlePassActive(RST_BATTLE_PASS_END_SEC), true);
    assert.equal(isRstBattlePassActive(RST_BATTLE_PASS_END_SEC + 1), false);

    const automation = { restaurant_pass_auto_claim: true };
    normalizeRstBattlePassSwitches(automation, RST_BATTLE_PASS_END_SEC + 1);
    assert.equal(automation.restaurant_pass_auto_claim, false);

    const activeAutomation = { restaurant_pass_auto_claim: true };
    normalizeRstBattlePassSwitches(activeAutomation, RST_BATTLE_PASS_BEGIN_SEC);
    assert.equal(activeAutomation.restaurant_pass_auto_claim, true);
});

test('爆单计划活动目录绑定 rstpass 且合并 2026123000/2026123001', () => {
    const directory = buildActivityDirectory([
        { id: '2026123000', name: '爆单计划', beginTime: RST_BATTLE_PASS_BEGIN_SEC, endTime: RST_BATTLE_PASS_END_SEC },
        { id: '2026123001', name: '爆单计划', beginTime: RST_BATTLE_PASS_BEGIN_SEC, endTime: RST_BATTLE_PASS_END_SEC },
    ], null, null, null, null);
    const entry = directory.find(row => row.detailTarget === 'rstpass');
    assert.ok(entry);
    assert.equal(entry.gameplayKey, 'rstpass');
    assert.deepEqual(entry.activityIds.sort(), ['2026123000', '2026123001']);
});

test('活动未开始/已结束时自动领奖直接跳过', async () => {
    const types = await loadTypes();
    const nowRef = { sec: RST_BATTLE_PASS_BEGIN_SEC - 10 };
    const { service, calls } = buildHarness(types, {}, nowRef);
    const result = await service.autoClaimRstBattlePass();
    assert.equal(result.skipped, 'inactive');
    assert.equal(calls.length, 0);
});

test('爆单计划自动领奖：cmd 76 编码一致，并按回包自动上报 cmd 101', async () => {
    const types = await loadTypes();
    const handlers = {
        List: () => listReplyWith(types),
        Operate: ({ body }) => {
            const req = types.RstBattlePassOperateRequest.decode(body);
            if (String(req.cmd) === '76') {
                return operateReply(types, {
                    activity_id: '2026123001',
                    operate_type: '76',
                    growth_fund_claim: {
                        claimed_tier_ids: [2, 3],
                        claimed_tiers: [{ group_id: 1, tier_id: 2 }, { group_id: 1, tier_id: 3 }],
                        awards: [{ id: '80041', count: '1' }, { id: '6021', count: '1' }],
                    },
                    data: { growth_fund: { score: '500', level: 3, anim_played_tiers: { 1: 1 } } },
                });
            }
            if (String(req.cmd) === '101') {
                return operateReply(types, { activity_id: '2026123001', operate_type: '101' });
            }
            throw new Error(`unexpected cmd ${req.cmd}`);
        },
    };
    const { service, calls } = buildHarness(types, handlers);
    const result = await service.autoClaimRstBattlePass();
    assert.equal(result.claimed, true);
    assert.deepEqual(result.claimedTierIds, [2, 3]);
    assert.deepEqual(result.claimedTiers, [{ groupId: 1, tierId: 2 }, { groupId: 1, tierId: 3 }]);
    assert.deepEqual(result.animReported, { 1: 3 });

    const listCall = calls.find(call => call.method === 'List');
    assert.equal(listCall.hex, '0803');
    const operateCalls = calls.filter(call => call.method === 'Operate');
    assert.equal(operateCalls.length, 2);
    assert.equal(operateCalls[0].hex, '08f9dd90c607104cc20c020800');
    assert.equal(operateCalls[1].hex, '08f9dd90c6071065d20c060a0408011003');
});

test('爆单计划活动 DTO：等级取免费组 level，档位与报价完整归一化', async () => {
    const types = await loadTypes();
    const handlers = { List: () => listReplyWith(types, { score: 600, claimable: true }) };
    const { service } = buildHarness(types, handlers);
    const activity = await service.getRstBattlePassActivity();
    assert.equal(activity.active, true);
    assert.equal(activity.score, '600');
    assert.equal(activity.level, 3);
    assert.equal(activity.groups.length, 1);
    assert.equal(activity.groups[0].tiers[1].claimable, true);
    assert.equal(activity.groups[0].tiers[1].rewards[0].count, '1');
    assert.equal(activity.offers[0].offerId, 2);
    assert.equal(activity.giftRules[0].couponCost.count, '1');
    assert.equal(activity.canClaimAny, true);
});

test('爆单计划没有可领档位时不发 Operate', async () => {
    const types = await loadTypes();
    const handlers = { List: () => listReplyWith(types, { claimable: false, unlocked: false }) };
    const { service, calls } = buildHarness(types, handlers);
    const result = await service.autoClaimRstBattlePass();
    assert.equal(result.claimed, false);
    assert.equal(calls.filter(call => call.method === 'Operate').length, 0);
});

test('手工入口命令字与字段号正确编码', async () => {
    const types = await loadTypes();
    const handlers = {
        Operate: ({ body }) => {
            const req = types.RstBattlePassOperateRequest.decode(body);
            const cmd = Number(req.cmd);
            if (cmd === 102) return operateReply(types, { activity_id: '2026123001', operate_type: '102', growth_fund_buy_offer: { offer_id: 3 } });
            if (cmd === 100) return operateReply(types, { activity_id: '2026123001', operate_type: '100', growth_fund_buy_exp: { added_score: '100', score: '600', level: 4 } });
            if (cmd === 103) return operateReply(types, { activity_id: '2026123001', operate_type: '103', growth_fund_send_gift: { gift_id: 'gift-1' } });
            if (cmd === 104) return operateReply(types, { activity_id: '2026123001', operate_type: '104' });
            return operateReply(types, { activity_id: '2026123001', operate_type: String(cmd) });
        },
    };
    const { service, calls } = buildHarness(types, handlers);

    const offer = await service.buyRstBattlePassOffer(undefined, 3);
    assert.equal(offer.offerId, 3);
    assert.equal(Number(types.RstBattlePassOperateRequest.decode(calls.at(-1).body).cmd), 102);
    assert.equal(types.RstBattlePassOperateRequest.decode(calls.at(-1).body).growth_fund_buy_offer.offer_id, 3);

    const exp = await service.buyRstBattlePassExp(undefined, 10);
    assert.equal(exp.addedScore, '100');
    const expReq = types.RstBattlePassOperateRequest.decode(calls.at(-1).body);
    assert.equal(Number(expReq.cmd), 100);
    assert.equal(String(expReq.growth_fund_buy_exp.diamond_count), '10');

    const gift = await service.sendRstBattlePassGift(undefined, '123456', 1);
    assert.equal(gift.giftId, 'gift-1');
    const giftReq = types.RstBattlePassOperateRequest.decode(calls.at(-1).body);
    assert.equal(Number(giftReq.cmd), 103);
    assert.equal(String(giftReq.growth_fund_send_gift.target_gid), '123456');

    await service.resolveRstBattlePassGift(undefined, 'gift-1', true);
    const resolveReq = types.RstBattlePassOperateRequest.decode(calls.at(-1).body);
    assert.equal(Number(resolveReq.cmd), 104);
    assert.equal(resolveReq.growth_fund_resolve_gift.gift_id, 'gift-1');
    assert.equal(resolveReq.growth_fund_resolve_gift.accept, true);
});
