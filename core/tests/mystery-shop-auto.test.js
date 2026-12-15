const assert = require('node:assert/strict');
const test = require('node:test');

const {
    GOLD_ITEM_ID,
    COUPON_ITEM_ID,
    DIAMOND_ITEM_ID,
    GOLD_BEAN_ITEM_ID,
    isMysteryShopWatchEnabled,
    mysteryShopConfigChanged,
    isCurrencyAllowed,
    canAffordOffer,
    mysteryShopVisitKey,
    decideMysteryShopTick,
    resolveMysteryShopPushFlags,
    commitMysteryShopNotify,
    buildMysteryShopPush,
    checkMysteryShopTick,
    createMysteryShopAutoState,
    mysteryShopNextCheckDelay,
    MYSTERY_SHOP_INACTIVE_RETRY_MS,
    MYSTERY_SHOP_EXPIRY_GRACE_MS,
    loadMysteryShopState,
    saveMysteryShopState,
    formatPriceLabel,
} = require('../dist/services/mystery-shop-auto');

function automation(overrides = {}) {
    return {
        mystery_shop_auto_buy: false,
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        ...overrides,
    };
}

function shop(overrides = {}) {
    const npcOverrides = overrides.npc || {};
    const { price: priceOverrides, reward: rewardOverrides, ...npcRest } = npcOverrides;
    const { npc: _ignored, ...shopRest } = overrides;
    return {
        active: true,
        activeTime: 1_700_000_000_000,
        expireTime: Date.now() + (2 * 3600000) + (5 * 60000),
        npc: {
            id: 7,
            reward: { id: 20001, name: '艾草种子', count: 8, ...(rewardOverrides || {}) },
            price: {
                id: GOLD_ITEM_ID,
                name: '金币',
                count: 48000,
                balance: 100000,
                ...(priceOverrides || {}),
            },
            ...npcRest,
        },
        ...shopRest,
    };
}

const PRICE_TEXT = (48000).toLocaleString();

test('watch is enabled by auto-buy or arrival notify', () => {
    assert.equal(isMysteryShopWatchEnabled(automation()), false);
    assert.equal(isMysteryShopWatchEnabled(automation({ mystery_shop_auto_buy: true })), true);
    assert.equal(isMysteryShopWatchEnabled(automation({ mystery_shop_arrival_notify: true })), true);
    assert.equal(isMysteryShopWatchEnabled(automation({ mystery_shop_purchase_notify: true })), false);
});

test('活跃商人按到期时间检查，未活跃时才使用两小时兜底', () => {
    const now = 1_700_000_000_000;
    const expireTime = now + 24 * 60 * 60 * 1000;
    assert.equal(
        mysteryShopNextCheckDelay({ active: true, expireTime }, now),
        24 * 60 * 60 * 1000 + MYSTERY_SHOP_EXPIRY_GRACE_MS,
    );
    assert.equal(
        mysteryShopNextCheckDelay({ active: false }, now),
        MYSTERY_SHOP_INACTIVE_RETRY_MS,
    );
    assert.equal(
        mysteryShopNextCheckDelay({ active: true, expireTime: now - 1 }, now),
        MYSTERY_SHOP_INACTIVE_RETRY_MS,
    );
});

test('currency allow list defaults to gold only，钻石永远是手动货币', () => {
    const auto = automation();
    assert.equal(isCurrencyAllowed(GOLD_ITEM_ID, auto), true);
    assert.equal(isCurrencyAllowed(COUPON_ITEM_ID, auto), false);
    assert.equal(isCurrencyAllowed(GOLD_BEAN_ITEM_ID, auto), false);
    assert.equal(isCurrencyAllowed(DIAMOND_ITEM_ID, auto), false);
    assert.equal(
        isCurrencyAllowed(DIAMOND_ITEM_ID, automation({ mystery_shop_allow_diamond: true })),
        false,
        '旧配置残留 allow_diamond=true 也绝不能自动购买钻石',
    );
});

test('unknown or insufficient balance cannot be spent', () => {
    assert.deepEqual(canAffordOffer({ count: 10, balance: null }), { ok: false, reason: 'balance_unknown' });
    assert.deepEqual(canAffordOffer({ count: 10, balance: undefined }), { ok: false, reason: 'balance_unknown' });
    assert.deepEqual(canAffordOffer({ count: 10, balance: 9 }), { ok: false, reason: 'insufficient' });
    assert.deepEqual(canAffordOffer({ count: 10, balance: 10 }), { ok: true });
});

test('inactive shop is skipped', () => {
    const decision = decideMysteryShopTick({ active: false, npc: null }, automation({ mystery_shop_auto_buy: true }));
    assert.equal(decision.skipReason, 'inactive');
    assert.equal(decision.shouldBuy, false);
    assert.equal(decision.notifyArrival, false);
});

test('auto-buy skips disallowed currency and unknown balance', () => {
    const auto = automation({ mystery_shop_auto_buy: true, mystery_shop_arrival_notify: true });
    const coupon = decideMysteryShopTick(shop({ npc: { price: { id: COUPON_ITEM_ID, name: '点券', count: 25, balance: 100 } } }), auto);
    assert.equal(coupon.shouldBuy, false);
    assert.equal(coupon.skipBuyReason, 'currency_not_allowed');
    assert.equal(coupon.notifyArrival, true);

    const diamond = decideMysteryShopTick(
        shop({ npc: { price: { id: DIAMOND_ITEM_ID, name: '钻石', count: 12, balance: 100 } } }),
        automation({ mystery_shop_auto_buy: true, mystery_shop_allow_diamond: true }),
    );
    assert.equal(diamond.shouldBuy, false, '钻石定价商品必须手动购买');
    assert.equal(diamond.skipBuyReason, 'currency_not_allowed');

    const unknown = decideMysteryShopTick(shop({ npc: { price: { balance: null } } }), auto);
    assert.equal(unknown.shouldBuy, false);
    assert.equal(unknown.skipBuyReason, 'balance_unknown');
});

test('钻石商人商品即使自动购买开启也不会下单', async () => {
    const auto = automation({ mystery_shop_auto_buy: true, mystery_shop_allow_diamond: true });
    const diamondOffer = shop({ npc: { price: { id: DIAMOND_ITEM_ID, name: '钻石', count: 12, balance: 100 } } });
    let buyCalls = 0;
    const result = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => diamondOffer,
        buy: async () => {
            buyCalls += 1;
            return { ok: true };
        },
        state: createMysteryShopAutoState(),
    });
    assert.equal(buyCalls, 0, '钻石商品不能走自动购买');
    assert.equal(result.bought, false);
});

test('auto-buy proceeds when currency is allowed and balance is enough', () => {
    const decision = decideMysteryShopTick(
        shop(),
        automation({ mystery_shop_auto_buy: true }),
    );
    assert.equal(decision.shouldBuy, true);
    assert.equal(decision.visitKey, mysteryShopVisitKey(shop()));
});

test('arrival notify is once per visit and purchase can merge on the same tick', () => {
    const auto = automation({
        mystery_shop_auto_buy: true,
        mystery_shop_arrival_notify: true,
        mystery_shop_purchase_notify: true,
    });
    const state = createMysteryShopAutoState();
    const offer = shop();
    const first = decideMysteryShopTick(offer, auto, state);
    const flags = resolveMysteryShopPushFlags(first, true, auto, state);
    assert.deepEqual(flags, { arrival: true, purchase: true });
    const merged = buildMysteryShopPush(offer, flags);
    assert.equal(merged.title, '神秘商人已自动购买');
    assert.match(merged.content, /到货 艾草种子 x8/);
    assert.match(merged.content, new RegExp(`花费 ${PRICE_TEXT} 金币`));

    commitMysteryShopNotify(state, first.visitKey, flags);
    const second = decideMysteryShopTick(offer, auto, state);
    assert.equal(second.notifyArrival, false);
    const later = resolveMysteryShopPushFlags(second, true, auto, state);
    assert.deepEqual(later, { arrival: false, purchase: false });
});

test('purchase-only and arrival-only messages stay separate', () => {
    const offer = shop();
    const purchase = buildMysteryShopPush(offer, { arrival: false, purchase: true });
    assert.equal(purchase.title, '神秘商人已自动购买');
    assert.match(purchase.content, /购买 艾草种子 x8/);

    const arrival = buildMysteryShopPush(offer, { arrival: true, purchase: false });
    assert.equal(arrival.title, '神秘商人到货');
    assert.match(arrival.content, /艾草种子 x8/);
    assert.match(arrival.content, new RegExp(`价格 ${PRICE_TEXT} 金币`));
});

test('config change detection covers mystery shop keys', () => {
    assert.equal(
        mysteryShopConfigChanged(automation(), automation({ mystery_shop_auto_buy: true })),
        true,
    );
    assert.equal(mysteryShopConfigChanged(automation(), automation()), false);
});

test('checkMysteryShopTick buys once and returns a merged push', async () => {
    const state = createMysteryShopAutoState();
    const offer = shop();
    const auto = automation({
        mystery_shop_auto_buy: true,
        mystery_shop_arrival_notify: true,
        mystery_shop_purchase_notify: true,
    });
    let bought = 0;
    const first = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => {
            bought += 1;
            return { ok: true };
        },
        state,
    });
    assert.equal(bought, 1);
    assert.equal(first.bought, true);
    assert.equal(first.active, true);
    assert.equal(first.expireTime, offer.expireTime);
    assert.equal(first.push.title, '神秘商人已自动购买');

    const second = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => {
            bought += 1;
            return { ok: true };
        },
        state,
    });
    assert.equal(bought, 2);
    assert.equal(second.bought, true);
    assert.equal(second.active, true);
    assert.equal(second.push, undefined);
});

test('神秘商人动态排程从服务到 worker 完整接线', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..', '..');
    const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

    const sources = [
        'core/src/services/mystery-shop-auto.ts',
        'core/src/services/commerce.ts',
        'core/src/core/worker.ts',
        'core/src/config/account-config-rules.ts',
        'core/src/types/config.ts',
        'docs/network-concurrency.md',
        'docs/shop-protocols.md',
    ];
    for (const relative of sources)
        assert.ok(fs.existsSync(path.join(ROOT, relative)), `缺少 ${relative}`);

    // 固定 2 小时轮询换成「活跃等到期、未活跃兜底」，worker 必须按返回值重排。
    const worker = read('core/src/core/worker.ts');
    assert.match(worker, /mysteryShopNextCheckDelay/);
    assert.match(worker, /'mystery_shop_next'/);
    assert.doesNotMatch(worker, /setIntervalTask\('mystery_shop_interval'/);
    assert.match(read('core/src/services/mystery-shop-auto.ts'), /mysteryShopNextCheckDelay/);

    // 文档描述的排程契约不能和代码脱节。
    assert.match(read('docs/network-concurrency.md'), /expire_time/);
    assert.match(read('docs/shop-protocols.md'), /mystery_shop|神秘商人/);
});

test('到货去重键必须落盘，Worker 重启后同一次商人窗口不重推', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const filePath = path.join(os.tmpdir(), `mystery-shop-state-${process.pid}-${Date.now()}.json`);
    const auto = automation({ mystery_shop_arrival_notify: true });
    const offer = shop();

    const run = () => checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        accountId: 'test',
        filePath,
    });

    const first = await run();
    assert.equal(first.push?.title, '神秘商人到货', '首查必须推送');

    // 模拟 Worker 重启：不传 state，状态只能来自落盘文件。
    const second = await run();
    assert.equal(second.push, undefined, '同一商人窗口重启后不得重复推送');

    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(saved.test.lastArrivalKey, mysteryShopVisitKey(offer), '去重键必须写入状态文件');
    fs.rmSync(filePath, { force: true });
});

test('换到另一个商人时仍然推送，持久化不会把所有提醒都吞掉', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const filePath = path.join(os.tmpdir(), `mystery-shop-swap-${process.pid}-${Date.now()}.json`);
    const auto = automation({ mystery_shop_arrival_notify: true });

    const run = offer => checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        accountId: 'test',
        filePath,
    });

    await run(shop());
    const next = await run(shop({ npc: { id: 8 }, activeTime: 1_700_000_100_000 }));
    assert.equal(next.push?.title, '神秘商人到货', '新商人必须再推一次');

    const state = loadMysteryShopState('test', { filePath });
    assert.equal(state.lastArrivalKey, '8:1700000100000');
    fs.rmSync(filePath, { force: true });
});

test('状态文件损坏或被清空时退化为重新推送，而不是永久静默', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const filePath = path.join(os.tmpdir(), `mystery-shop-corrupt-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(filePath, '{ 这不是 JSON');
    assert.deepEqual(loadMysteryShopState('test', { filePath }), { lastArrivalKey: '', lastPurchaseKey: '' });

    // 写入失败也不应该抛出，只是这轮去重失效。
    assert.doesNotThrow(() => saveMysteryShopState('test', createMysteryShopAutoState(), { filePath }));
    fs.rmSync(filePath, { force: true });
});

test('推送价格固定千分位', () => {
    assert.equal(formatPriceLabel(48000), '48,000');
    assert.equal(formatPriceLabel(1234567), '1,234,567');
    assert.equal(formatPriceLabel(0), '0');
    const push = buildMysteryShopPush(shop(), { arrival: true, purchase: false });
    assert.match(push.content, /48,000 金币/);
});

test('自动购买成功后默认必须告知买了什么，只有显式关闭 purchase_notify 才静默', () => {
    const offer = shop();
    const state = createMysteryShopAutoState();
    const decision = decideMysteryShopTick(offer, automation({ mystery_shop_auto_buy: true }), state);

    // 字段完全缺省（老账号配置里没有这个键）时也要推送购买结果。
    const bare = { mystery_shop_auto_buy: true, mystery_shop_allow_gold: true };
    const defaultFlags = resolveMysteryShopPushFlags(decision, true, bare, state);
    assert.equal(defaultFlags.purchase, true, '花钱动作默认必须告知');
    const push = buildMysteryShopPush(offer, defaultFlags);
    assert.match(push.content, /艾草种子 x8/, '必须写明买了什么');
    assert.match(push.content, new RegExp(`花费 .*金币`), '必须写明花了多少');

    // 显式关闭才允许静默。
    const offFlags = resolveMysteryShopPushFlags(
        decision, true, { ...bare, mystery_shop_purchase_notify: false }, state,
    );
    assert.equal(offFlags.purchase, false);
});

test('到货与购买在同一轮只产生一条消息，不重复推送', async () => {
    const state = createMysteryShopAutoState();
    const offer = shop();
    const auto = automation({
        mystery_shop_auto_buy: true,
        mystery_shop_arrival_notify: true,
        mystery_shop_purchase_notify: true,
    });
    const first = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => ({ ok: true }),
        state,
    });
    // 同一次到货只发一条合并消息，标题说明已买、内容含商品与价格。
    assert.equal(first.push.title, '神秘商人已自动购买');
    assert.equal((first.push.title.match(/神秘商人/g) || []).length, 1);
    assert.match(first.push.content, /到货 艾草种子 x8/);

    // 同一商人窗口内再次检查不再推送（到货和购买都已记录）。
    const second = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => ({ ok: true }),
        state,
    });
    assert.equal(second.push, undefined, '同一窗口内不得重复推送');
});
