const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const protobuf = require('protobufjs');

const network = require('../dist/utils/network');
const captured = [];
let forcedInfoReply = null;
const originalSend = network.sendMsgAsync;
network.sendMsgAsync = async (service, method, body) => {
    captured.push({ service, method, body: Buffer.from(body) });
    if (method === 'RefreshShopInfo' && forcedInfoReply) return { body: Buffer.from(forcedInfoReply, 'hex') };
    if (method === 'RequestAd') {
        const { types } = require('../dist/utils/proto');
        return {
            body: Buffer.from(types.RequestAdReply.encode(types.RequestAdReply.create({
                token: 'test-ad-token',
                extra: '',
                ad_unit: 'adunit-test',
            })).finish()),
        };
    }
    if (method === 'ReportAd') {
        const { types } = require('../dist/utils/proto');
        return { body: Buffer.from(types.ReportAdReply.encode(types.ReportAdReply.create({ success: true })).finish()) };
    }
    return { body: Buffer.alloc(0) };
};

const { loadProto, types } = require('../dist/utils/proto');
const rareShop = require('../dist/services/rare-shop');
const rareAuto = require('../dist/services/rare-shop-auto');

// 2026-12-04 抓包的 RefreshShopInfoReply 请求体（解密后），用于验证协议字段编号。
const REFRESH_INFO_REPLY_HEX = '08011211080110d09e01180420e90728c0b8023804'
    + '1210080210909d01180a20e90728d461380a'
    + '1213080310b0a001180920e90728904e3809420135'
    + '1214080410cbe201180120ec07280c38014203372e35'
    + '1a04080118011a0b08021801220508ec07101e'
    + '220620808dd6d806280130924e';

// 2026-12-04 22:34 抓包：紫薇 3 颗 40000/颗、勿忘我 7 颗 20000/颗、帝王血 7 颗 20000/颗、蔷薇 7 颗 12500/颗。
const REFRESH_INFO_REPLY_HEX_2234 = '08021211080110e9a601180320e90728c0b8023803'
    + '1211080210a19d01180720e90728a09c013807'
    + '1211080310a89e01180720e90728a09c013807'
    + '1210080410999d01180720e90728d4613807'
    + '1a060801100118011a0b08021801220508ec07101e'
    + '220620808dd6d80630924e';

async function loadProtoRoot() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/iaapb.proto'),
    ], { keepCase: true });
    return root;
}

test('稀有商店协议与抓包字节一致', async () => {
    const root = await loadProtoRoot();
    const infoReq = root.lookupType('gamepb.shoppb.RefreshShopInfoRequest');
    assert.equal(Buffer.from(infoReq.encode(infoReq.create({ shop_id: 8 })).finish()).toString('hex'), '0808');
    const buyReq = root.lookupType('gamepb.shoppb.RefreshShopBuyRequest');
    assert.equal(Buffer.from(buyReq.encode(buyReq.create({ shop_id: 8, source: 1, index: 1, count: 4 })).finish()).toString('hex'), '0808100118012004');

    const infoReply = root.lookupType('gamepb.shoppb.RefreshShopInfoReply');
    const decoded = infoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX, 'hex'));
    assert.equal(decoded.goods_list.length, 4);
    assert.equal(Number(decoded.goods_list[0].item_id), 20304);
    assert.equal(Number(decoded.goods_list[0].price), 40000);
    assert.equal(Number(decoded.goods_list[3].price_id), 1004);
    assert.equal(decoded.goods_list[3].discount, '7.5');
    assert.equal(Number(decoded.ad_unit_id), 10002);
    assert.equal(Number(decoded.rotation.next_refresh_time), 1796572800);
    // item_count=剩余可买颗数，bought_count=限购总颗数；每次购买固定 1 颗。
    const shop = rareShop.decodeShop(decoded);
    assert.equal(shop.goods[0].remaining, 4);
    assert.equal(shop.goods[0].totalLimit, 4);
    assert.equal(shop.goods[3].remaining, 1);
});

test('22:34 抓包：剩余颗数、单价与整格总价对齐游戏内显示', async () => {
    const root = await loadProtoRoot();
    const infoReply = root.lookupType('gamepb.shoppb.RefreshShopInfoReply');
    const shop = rareShop.decodeShop(infoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX_2234, 'hex')));
    assert.deepEqual(shop.goods.map((item) => [item.index, item.itemId, item.remaining, item.totalLimit, item.price]), [
        [1, 21353, 3, 3, 40000],
        [2, 20129, 7, 7, 20000],
        [3, 20264, 7, 7, 20000],
        [4, 20121, 7, 7, 12500],
    ]);
    // 游戏卡面：紫薇 12万 = 40000×3，勿忘我 14万 = 20000×7，蔷薇 8.7万 = 12500×7。
    assert.deepEqual(shop.goods.map((item) => item.price * item.remaining), [120000, 140000, 140000, 87500]);
    // 购买请求 count 就是颗数：3 颗 → 3×40000=120000（与抓包 cost_item 一致）。
    assert.equal(shop.goods[0].price * 3, 120000);
});

test('稀有购买数量不得超过剩余颗数', async () => {
    await loadProto();
    captured.length = 0;
    forcedInfoReply = REFRESH_INFO_REPLY_HEX;
    try {
        await assert.rejects(() => rareShop.buySlot(1, 5), /仅剩 4 颗/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '数量校验失败时不应下单');
    } finally {
        forcedInfoReply = null;
    }
});

test('已售罄的货架不再下单', async () => {
    await loadProto();
    captured.length = 0;
    forcedInfoReply = REFRESH_INFO_REPLY_HEX_2234.replace('10e9a601180320e90728c0b8023803', '10e9a601180020e90728c0b8023803');
    try {
        await assert.rejects(() => rareShop.buySlot(1, 1), /已售罄/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '售罄时不应下单');
    } finally {
        forcedInfoReply = null;
    }
});

test('看广告刷新不可用：直接快速失败并给出友好提示，不发任何协议请求', async () => {
    await loadProto();
    captured.length = 0;
    const startedAt = Date.now();
    await assert.rejects(() => rareShop.refreshWithAd(), (error) => {
        assert.equal(error.code, 'RARE_SHOP_AD_UNAVAILABLE');
        const message = String(error?.message || '');
        assert.match(message, /暂不可用/);
        assert.match(message, /真实播放的广告回执/);
        assert.match(message, /游戏内看完广告/);
        assert.match(message, /自动购买不受影响/);
        return true;
    });
    assert.ok(Date.now() - startedAt < 2000, '应立即失败，不空等');
    assert.deepEqual(captured, [], '广告刷新不可用时不应发出 RequestAd / ReportAd / RefreshShopInfo 请求');
});

test('自动购买不再尝试看广告刷新，且永远跳过钻石货架', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-no-ad-${process.pid}-${Date.now()}.json`);
    fs.rmSync(filePath, { force: true });

    const shop = {
        goods: [
            { index: 1, remaining: 2, totalLimit: 2, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, name: '金币', count: 100, balance: 1000 }, available: true, affordable: true },
            { index: 2, remaining: 1, totalLimit: 1, reward: { id: 29003, name: '星语铃花种子' }, price: { id: 1004, name: '钻石', count: 12, balance: 100 }, available: true, affordable: true },
        ],
    };
    let refreshCalls = 0;
    const buyCalls = [];
    const common = {
        automation: {
            rare_shop_auto_buy: true,
            rare_shop_auto_refresh: true,
            rare_shop_allow_gold: true,
            rare_shop_allow_diamond: true,
        },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        refresh: async () => {
            refreshCalls++;
            throw new Error('不应再触发任何看广告刷新');
        },
        buy: async (index, count) => {
            buyCalls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    };

    const first = await rareAuto.checkRareShopTick(common);
    assert.equal(refreshCalls, 0, '自动路径绝不能调用看广告刷新');
    assert.deepEqual(buyCalls, [[1, 2]], '只自动购买金币货架，钻石货架必须手动购买');
    assert.equal('refreshed' in first, false, '自动刷新状态与返回值已退役');

    const second = await rareAuto.checkRareShopTick(common);
    assert.equal(refreshCalls, 0);
    assert.deepEqual(buyCalls, [[1, 2]], '已购买的货架不重复买');
    assert.equal(second.bought.length, 0);
    fs.rmSync(filePath, { force: true });
});

test('旧自动刷新开关不再触发后台监听、广告刷新或自动购买', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-legacy-switch-${process.pid}-${Date.now()}.json`);
    fs.rmSync(filePath, { force: true });
    let refreshCalls = 0;
    let buyCalls = 0;
    const result = await rareAuto.checkRareShopTick({
        automation: { rare_shop_auto_refresh: true, rare_shop_allow_gold: true },
        accountId: 'test',
        filePath,
        getShop: async () => ({ goods: [] }),
        refresh: async () => {
            refreshCalls++;
        },
        buy: async () => {
            buyCalls++;
        },
    });
    assert.equal(result.skipped, 'disabled');
    assert.equal(refreshCalls, 0);
    assert.equal(buyCalls, 0);
    fs.rmSync(filePath, { force: true });
});

test('自动购买只按金币与已买记录筛选，钻石永不进入候选', () => {
    const auto = {
        rare_shop_auto_buy: true,
        rare_shop_auto_refresh: true,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: true,
    };
    const shop = {
        goods: [
            { index: 1, reward: { id: 20304, count: 4 }, price: { id: 1001, count: 40000 }, available: true, affordable: true },
            { index: 2, reward: { id: 29003, count: 1 }, price: { id: 1004, count: 12 }, available: true, affordable: true },
        ],
    };
    const dateKey = '2026-12-04';
    const first = rareAuto.decideRareShopTick(shop, auto, rareAuto.emptyState(), dateKey);
    assert.deepEqual(first.buyCandidates.map(item => item.index), [1], '钻石定价商品永远不自动购买');

    const state = rareAuto.normalizeState({
        date: dateKey,
        bought: [rareAuto.slotKey(shop.goods[0])],
    }, dateKey);
    const second = rareAuto.decideRareShopTick(shop, auto, state, dateKey);
    assert.equal(second.buyCandidates.length, 0, '已购买的货架不再重复买');

    const disabled = rareAuto.decideRareShopTick(shop, { ...auto, rare_shop_auto_buy: false }, rareAuto.emptyState(), dateKey);
    assert.equal(disabled.skipped, 'disabled');
});

test('每日自动化：按剩余颗数买整格，余额不足时按余额压数量', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const { getSystemDateKey } = require('../dist/utils/utils');
    const filePath = path.join(os.tmpdir(), `rare-shop-auto-${process.pid}-${Date.now()}.json`);
    const dateKey = getSystemDateKey();
    fs.writeFileSync(filePath, JSON.stringify({
        test: { date: dateKey, bought: [] },
    }));

    const shop = {
        goods: [
            { index: 1, remaining: 3, totalLimit: 3, reward: { id: 21353, name: '紫薇种子', count: 1 }, price: { id: 1001, name: '金币', count: 40000, balance: 1000000 }, available: true, affordable: true },
            { index: 2, remaining: 7, totalLimit: 7, reward: { id: 20129, name: '勿忘我种子', count: 1 }, price: { id: 1001, name: '金币', count: 20000, balance: 60000 }, available: true, affordable: true },
        ],
    };
    const calls = [];
    const result = await rareAuto.checkRareShopTick({
        automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        buy: async (index, count) => {
            calls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    });
    fs.rmSync(filePath, { force: true });

    assert.deepEqual(calls, [[1, 3], [2, 3]], '每格买剩余颗数，余额只够 3 颗时买 3 颗');
    assert.equal(result.bought.length, 2);
});

test('刷新身份忽略剩余库存，但包含轮换时间和商品变化', () => {
    const base = {
        nextRefreshTime: 1796572800000,
        goods: [
            { index: 1, remaining: 3, reward: { id: 21353 }, price: { id: 1001, count: 40000 } },
            { index: 2, remaining: 7, reward: { id: 20129 }, price: { id: 1001, count: 20000 } },
        ],
    };
    const afterBuy = {
        ...base,
        goods: base.goods.map(item => ({ ...item, remaining: Math.max(0, item.remaining - 1) })),
    };
    const rotated = {
        ...base,
        nextRefreshTime: base.nextRefreshTime + 86400000,
    };
    const changedGoods = {
        ...base,
        goods: [
            base.goods[0],
            { ...base.goods[1], reward: { id: 20264 } },
        ],
    };
    assert.equal(rareAuto.rareShopRefreshKey(base), rareAuto.rareShopRefreshKey(afterBuy));
    assert.notEqual(rareAuto.rareShopRefreshKey(base), rareAuto.rareShopRefreshKey(rotated));
    assert.notEqual(rareAuto.rareShopRefreshKey(base), rareAuto.rareShopRefreshKey(changedGoods));
});

test('稀有商店刷新提醒首次只建基线，轮换后推送一次且重启后不重复', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-notify-${process.pid}-${Date.now()}.json`);
    const baseShop = {
        nextRefreshTime: 1796572800000,
        goods: [
            {
                index: 1,
                remaining: 3,
                totalLimit: 3,
                reward: { id: 21353, name: '紫薇种子', count: 1 },
                price: { id: 1001, name: '金币', count: 40000, balance: 1000000 },
                available: true,
                affordable: true,
            },
        ],
    };
    const automation = {
        rare_shop_refresh_notify: true,
        rare_shop_allow_gold: true,
    };
    let shop = baseShop;
    const run = () => rareAuto.checkRareShopTick({
        automation,
        accountId: 'test',
        filePath,
        getShop: async () => shop,
    });

    const first = await run();
    assert.equal(first.push, null, '开启提醒时看到的旧货架不能误报为刚刷新');

    shop = {
        ...baseShop,
        goods: [{ ...baseShop.goods[0], remaining: 2 }],
    };
    const purchaseOnly = await run();
    assert.equal(purchaseOnly.push, null, '购买导致的剩余库存变化不是刷新');

    shop = {
        nextRefreshTime: baseShop.nextRefreshTime + 86400000,
        goods: [{
            index: 1,
            remaining: 5,
            totalLimit: 5,
            reward: { id: 20264, name: '帝王血种子', count: 1 },
            price: { id: 1001, name: '金币', count: 20000, balance: 1000000 },
            available: true,
            affordable: true,
        }],
    };
    const refreshed = await run();
    assert.equal(refreshed.push?.title, '稀有商店已刷新');
    assert.match(refreshed.push?.content || '', /帝王血种子/);
    assert.match(refreshed.push?.content || '', /20,000 金币/);

    const repeated = await run();
    assert.equal(repeated.push, null, '同一货架不能重复推送');

    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(saved.test.lastRefreshKey, rareAuto.rareShopRefreshKey(shop));
    fs.rmSync(filePath, { force: true });
});

test('自动购买只买金币货架，旧自动刷新与钻石允许残留也不生效', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const { getSystemDateKey } = require('../dist/utils/utils');
    const filePath = path.join(os.tmpdir(), `rare-shop-buy-only-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(filePath, JSON.stringify({
        test: { date: getSystemDateKey(), bought: [] },
    }));
    const shop = {
        nextRefreshTime: Date.now() + 24 * 60 * 60 * 1000,
        goods: [
            { index: 1, remaining: 2, totalLimit: 2, reward: { id: 21353, name: '紫薇种子', count: 1 }, price: { id: 1001, name: '金币', count: 40000, balance: 100000 }, available: true, affordable: true },
            { index: 2, remaining: 1, totalLimit: 1, reward: { id: 29003, name: '星语铃花种子', count: 1 }, price: { id: 1004, name: '钻石', count: 12, balance: 100 }, available: true, affordable: true },
        ],
    };
    const calls = [];
    const result = await rareAuto.checkRareShopTick({
        automation: {
            rare_shop_auto_buy: true,
            rare_shop_auto_refresh: true,
            rare_shop_allow_gold: true,
            rare_shop_allow_diamond: true,
        },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        buy: async (index, count) => {
            calls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    });
    fs.rmSync(filePath, { force: true });
    assert.deepEqual(calls, [[1, 2]], '钻石货架永远跳过，只手动购买');
    assert.equal(result.bought.length, 1);
});

test('只有自动购买开启时也启用后台监听，但不会触发广告刷新', () => {
    const auto = {
        rare_shop_auto_buy: true,
        rare_shop_allow_gold: true,
    };
    assert.equal(rareAuto.isRareShopWatchEnabled(auto), true);
    assert.equal(rareAuto.isRareShopAutoBuyEnabled(auto), true);
    assert.equal(rareAuto.isRareShopWatchEnabled({ rare_shop_auto_refresh: true }), false);
    const decision = rareAuto.decideRareShopTick({
        goods: [{ index: 1, remaining: 1, reward: { id: 21353 }, price: { id: 1001, count: 40000 }, available: true, affordable: true }],
    }, auto, rareAuto.emptyState(), '2026-12-14');
    assert.deepEqual(decision.buyCandidates.map(item => item.index), [1]);
});
test('稀有商店按协议轮换时间排程，字段缺失时才六小时退避', () => {
    const now = 1_700_000_000_000;
    const nextRefreshTime = now + 8 * 60 * 60 * 1000;
    assert.equal(
        rareAuto.rareShopNextCheckDelay({ nextRefreshTime }, now),
        8 * 60 * 60 * 1000 + rareAuto.RARE_SHOP_REFRESH_GRACE_MS,
    );
    assert.equal(
        rareAuto.rareShopNextCheckDelay({}, now),
        rareAuto.RARE_SHOP_RETRY_INTERVAL_MS,
    );
    assert.equal(rareAuto.RARE_SHOP_RETRY_INTERVAL_MS, 6 * 60 * 60 * 1000);
});

test('轮换时刻已到但服务端未换架时快速复查，不直接退避六小时', () => {
    const now = 1_700_000_000_000;
    const justOverdue = now - 5 * 60 * 1000;
    assert.equal(
        rareAuto.rareShopNextCheckDelay({ nextRefreshTime: justOverdue }, now),
        rareAuto.RARE_SHOP_ROTATION_RECHECK_MS,
        '刚过轮换时刻应复查，而不是等到六小时后',
    );
    assert.ok(
        rareAuto.rareShopNextCheckDelay({ nextRefreshTime: justOverdue }, now) < rareAuto.RARE_SHOP_RETRY_INTERVAL_MS,
    );

    // 复查窗口内持续复查。
    const insideWindow = now - (rareAuto.RARE_SHOP_ROTATION_RECHECK_WINDOW_MS - 60_000);
    assert.equal(
        rareAuto.rareShopNextCheckDelay({ nextRefreshTime: insideWindow }, now),
        rareAuto.RARE_SHOP_ROTATION_RECHECK_MS,
    );

    // 超过窗口说明整轮已错过，转低频兜底。
    const beyondWindow = now - (rareAuto.RARE_SHOP_ROTATION_RECHECK_WINDOW_MS + 60_000);
    assert.equal(
        rareAuto.rareShopNextCheckDelay({ nextRefreshTime: beyondWindow }, now),
        rareAuto.RARE_SHOP_RETRY_INTERVAL_MS,
    );
});

test('推送价格用固定千分位，不随运行时 locale 漂移', () => {
    assert.equal(rareAuto.formatPriceLabel(20000), '20,000');
    assert.equal(rareAuto.formatPriceLabel(1000), '1,000');
    assert.equal(rareAuto.formatPriceLabel(999), '999');
    assert.equal(rareAuto.formatPriceLabel(0), '0');
    assert.equal(rareAuto.formatPriceLabel(1234567), '1,234,567');
    assert.equal(rareAuto.formatPriceLabel(-5), '0', '负数价格按 0 处理');
    assert.equal(rareAuto.formatPriceLabel(undefined), '0');

    const push = rareAuto.buildRareShopRefreshPush({
        goods: [{ index: 1, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, name: '金币', count: 40000 } }],
    });
    assert.match(push.content, /40,000 金币/, '推送文案必须和固定千分位一致，不受 ICU locale 影响');
});

test('通知开关会启用稀有商店监听并纳入配置变更检测', () => {
    assert.equal(rareAuto.isRareShopWatchEnabled({}), false);
    assert.equal(rareAuto.isRareShopWatchEnabled({ rare_shop_refresh_notify: true }), true);
    assert.equal(rareAuto.isRareShopWatchEnabled({ rare_shop_auto_buy: true }), true);
    assert.equal(rareAuto.isRareShopWatchEnabled({ rare_shop_auto_refresh: true }), false);
    assert.equal(
        rareAuto.rareShopConfigChanged({}, { rare_shop_refresh_notify: true }),
        true,
    );
});

test('旧 rare_shop_auto_refresh 配置迁移为自动购买，钻石旧开关残留被丢弃', () => {
    const { DEFAULT_ACCOUNT_CONFIG, normalizeAccountConfig } = require('../dist/config/account-config-rules');
    const migrated = normalizeAccountConfig({
        automation: {
            rare_shop_auto_refresh: true,
            rare_shop_auto_buy: false,
            rare_shop_allow_diamond: true,
            mystery_shop_allow_diamond: true,
        },
    }, DEFAULT_ACCOUNT_CONFIG, 'stored');
    assert.equal(migrated.automation.rare_shop_auto_buy, true, '旧自动刷新开启时保留自动购买行为');
    assert.equal('rare_shop_auto_refresh' in migrated.automation, false);
    assert.equal('rare_shop_allow_diamond' in migrated.automation, false);
    assert.equal('mystery_shop_allow_diamond' in migrated.automation, false);

    const off = normalizeAccountConfig({ automation: { rare_shop_auto_buy: false } }, DEFAULT_ACCOUNT_CONFIG, 'stored');
    assert.equal(off.automation.rare_shop_auto_buy, false, '没有旧开关时不凭空开启');
});

test('稀有商店从协议到路由、worker 与前端设置完整接线', () => {
    const fs = require('node:fs');
    const ROOT = path.resolve(__dirname, '..', '..');
    const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');
    const sources = [
        'core/src/proto/shoppb.proto',
        'core/src/proto/iaapb.proto',
        'core/src/utils/proto.ts',
        'core/src/services/rare-shop.ts',
        'core/src/services/rare-shop-auto.ts',
        'core/src/services/commerce.ts',
        'core/src/controllers/admin/commerce-routes.ts',
        'core/src/runtime/data-provider.ts',
        'core/src/core/worker-api.ts',
        'core/src/core/worker.ts',
        'core/src/config/account-config-rules.ts',
        'core/src/types/config.ts',
    ];
    for (const relative of sources)
        assert.ok(fs.existsSync(path.join(ROOT, relative)), `缺少 ${relative}`);

    assert.match(read('core/src/controllers/admin/commerce-routes.ts'), /app\.get\('\/api\/rare-shop'/);
    assert.match(read('core/src/controllers/admin/commerce-routes.ts'), /app\.post\('\/api\/rare-shop\/refresh'/);
    assert.match(read('core/src/controllers/admin/commerce-routes.ts'), /app\.post\('\/api\/rare-shop\/purchase'/);
    assert.match(read('core/src/core/worker-api.ts'), /case 'refreshRareShop'[\s\S]*?commerce'\)\.refreshRareShop\(\)/);
    assert.match(read('core/src/core/worker.ts'), /startRareShopTimer\(\)/);
    assert.match(read('core/src/core/worker.ts'), /rareShopConfigChanged\(prevAuto, nextAuto\)/);
    assert.match(read('core/src/config/account-config-rules.ts'), /rare_shop_auto_buy: false/);
    assert.match(read('core/src/config/account-config-rules.ts'), /rare_shop_refresh_notify: false/);
    assert.doesNotMatch(read('core/src/config/account-config-rules.ts'), /rare_shop_auto_refresh: false|rare_shop_allow_diamond|mystery_shop_allow_diamond/);
    assert.match(read('core/src/types/config.ts'), /rare_shop_auto_buy: boolean/);
    assert.match(read('core/src/types/config.ts'), /rare_shop_refresh_notify: boolean/);
    assert.doesNotMatch(read('core/src/types/config.ts'), /rare_shop_auto_refresh|rare_shop_allow_diamond|mystery_shop_allow_diamond/);
    assert.match(read('core/src/core/worker.ts'), /isRareShopWatchEnabled/);
    assert.match(read('core/src/core/worker.ts'), /scheduleRareShopCheck/);
    assert.match(read('core/src/core/worker.ts'), /rareShopNextCheckDelay/);
    assert.match(read('core/src/core/worker.ts'), /'rare_shop_next'/);
    assert.doesNotMatch(read('core/src/core/worker.ts'), /setIntervalTask\('rare_shop_interval'/);
});

test('自动购买结果必须说明买了什么、花了多少，默认不被静默', () => {
    const bought = [{
        slot: { index: 1, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, count: 40000, name: '金币' } },
        result: { purchase: { reward: { name: '紫薇种子', count: 2 }, cost: { name: '金币', count: 80000 } } },
    }];
    const push = rareAuto.buildRareShopPurchasePush(bought);
    assert.equal(push.title, '稀有商店已自动购买');
    assert.match(push.content, /紫薇种子 x2/, '必须写明买了什么');
    assert.match(push.content, /80,000 金币/, '必须写明花了多少');
    assert.match(push.content, /合计花费/, '多件成交要给合计');

    // 没有成交就不该产生购买推送。
    assert.equal(rareAuto.buildRareShopPurchasePush([]), null);
    assert.equal(rareAuto.buildRareShopPurchasePush(null), null);
});

test('刷新与购买合并成一条，商品名不重复出现', () => {
    const bought = [{
        slot: { index: 1, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, count: 40000, name: '金币' } },
        result: { purchase: { reward: { name: '紫薇种子', count: 2 }, cost: { name: '金币', count: 80000 } } },
    }];
    const shop = {
        nextRefreshTime: 1796572800000,
        goods: [{ index: 1, remaining: 2, reward: { id: 21353, name: '紫薇种子' }, price: { id: 1001, name: '金币', count: 40000 } }],
    };
    const counts = new Map([[1, 2]]);
    const refreshPush = rareAuto.buildRareShopRefreshPush(shop, counts);
    assert.match(refreshPush.content, /已买 x2/, '已成交的货格就地标注');

    const merged = rareAuto.mergeRareShopPushes(refreshPush, rareAuto.buildRareShopPurchasePush(bought), bought);
    assert.equal(merged.title, '稀有商店已刷新并自动购买');
    // 商品名只应出现在「当前货架」那一处，购买段落不再重复列一遍。
    assert.equal((merged.content.match(/紫薇种子/g) || []).length, 1, '合并后商品名不得重复');
    assert.match(merged.content, /合计花费 80,000 金币/);
});

test('换架后必须清空已买记录，否则新货架的同类商品永远不会被买', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-reset-${process.pid}-${Date.now()}.json`);
    const goods = () => ([
        { index: 1, remaining: 2, totalLimit: 2, reward: { id: 21353, name: '紫薇种子', count: 1 }, price: { id: 1001, name: '金币', count: 40000, balance: 1e9 }, available: true, affordable: true },
    ]);
    const auto = { rare_shop_auto_buy: true, rare_shop_allow_gold: true };
    let shop = { nextRefreshTime: 1000, goods: goods() };
    const calls = [];
    const opts = () => ({
        automation: auto, accountId: 'test', filePath,
        getShop: async () => shop,
        buy: async (index, count) => {
            calls.push([index, count]);
            return { purchase: { reward: { name: '紫薇种子', count }, cost: { name: '金币', count: count * 40000 } } };
        },
    });

    await rareAuto.checkRareShopTick(opts());
    assert.equal(calls.length, 1, '首轮买一次');

    // 同一货架再查，不应重复购买。
    await rareAuto.checkRareShopTick(opts());
    assert.equal(calls.length, 1, '同一货架不重复买');

    // 服务端轮换到新货架：同 index、同商品、同单价也必须重新可买。
    shop = { nextRefreshTime: 2000, goods: goods() };
    await rareAuto.checkRareShopTick(opts());
    assert.equal(calls.length, 2, '换架后同类商品必须重新购买');
    fs.rmSync(filePath, { force: true });
});
