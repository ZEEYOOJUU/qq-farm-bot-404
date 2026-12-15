export {};

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('./json-db');
const { getAutomation } = require('../models/store');
const { log, logWarn } = require('../utils/utils');

const MYSTERY_SHOP_STATE_FILE = getDataFile('mystery-shop-state.json');

const GOLD_ITEM_ID = 1001;
const COUPON_ITEM_ID = 1002;
const DIAMOND_ITEM_ID = 1004;
const GOLD_BEAN_ITEM_ID = 1005;

const CURRENCY_ALLOW_KEYS: Record<number, string> = {
    [GOLD_ITEM_ID]: 'mystery_shop_allow_gold',
    [COUPON_ITEM_ID]: 'mystery_shop_allow_coupon',
    [GOLD_BEAN_ITEM_ID]: 'mystery_shop_allow_gold_bean',
};

const MYSTERY_SHOP_AUTOMATION_KEYS = [
    'mystery_shop_auto_buy',
    'mystery_shop_allow_gold',
    'mystery_shop_allow_coupon',
    'mystery_shop_allow_gold_bean',
    'mystery_shop_arrival_notify',
    'mystery_shop_purchase_notify',
] as const;

const MYSTERY_SHOP_INACTIVE_RETRY_MS = 2 * 60 * 60 * 1000;
const MYSTERY_SHOP_EXPIRY_GRACE_MS = 2 * 60 * 1000;

interface MysteryShopAutoState {
    lastArrivalKey: string;
    lastPurchaseKey: string;
}

interface MysteryShopStateOptions {
    filePath?: string;
    accountId?: string;
}

interface MysteryShopDecision {
    skipReason?: 'inactive' | 'disabled';
    visitKey?: string;
    notifyArrival: boolean;
    shouldBuy: boolean;
    skipBuyReason?: 'auto_buy_off' | 'currency_not_allowed' | 'balance_unknown' | 'insufficient';
}

interface MysteryShopPushFlags {
    arrival: boolean;
    purchase: boolean;
}

const defaultState: MysteryShopAutoState = {
    lastArrivalKey: '',
    lastPurchaseKey: '',
};

function createMysteryShopAutoState(): MysteryShopAutoState {
    return { lastArrivalKey: '', lastPurchaseKey: '' };
}

/**
 * 到货/购买去重键必须落盘：同一次 24 小时商人窗口内，账号断线重连、手动重启、
 * 换 Code 重登都会重建 Worker，纯内存状态会让同一个商人重复推送。
 */
function normalizeMysteryShopState(raw: any): MysteryShopAutoState {
    return {
        lastArrivalKey: typeof raw?.lastArrivalKey === 'string' ? raw.lastArrivalKey : '',
        lastPurchaseKey: typeof raw?.lastPurchaseKey === 'string' ? raw.lastPurchaseKey : '',
    };
}

function readMysteryShopStateFile(options: MysteryShopStateOptions = {}): Record<string, any> {
    const file = options.filePath || MYSTERY_SHOP_STATE_FILE;
    try {
        const raw = readJsonFileStrict(file, () => ({}));
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch {
        return {};
    }
}

function loadMysteryShopState(accountId: string, options: MysteryShopStateOptions = {}): MysteryShopAutoState {
    return normalizeMysteryShopState(readMysteryShopStateFile(options)[accountId]);
}

function saveMysteryShopState(accountId: string, state: MysteryShopAutoState, options: MysteryShopStateOptions = {}): void {
    const file = options.filePath || MYSTERY_SHOP_STATE_FILE;
    try {
        const all = readMysteryShopStateFile(options);
        all[accountId] = normalizeMysteryShopState(state);
        writeJsonFileAtomic(file, all);
    } catch (error: any) {
        logWarn('商城', `神秘商人通知状态保存失败: ${error.message}`, {
            module: 'shop', event: '神秘商人刷新提醒', result: 'error',
        });
    }
}

function isMysteryShopWatchEnabled(automation: any = {}): boolean {
    return automation.mystery_shop_auto_buy === true || automation.mystery_shop_arrival_notify === true;
}

/**
 * 神秘商人单次活动窗口是 24 小时；协议没有“下一次出现时间”。
 * 活跃时等到 expire_time 后再检查，未活跃时才用低频兜底探测。
 */
function mysteryShopNextCheckDelay(result: any, nowMs: number = Date.now()): number {
    const expireTime = Math.max(0, Number(result?.expireTime) || 0);
    if (result?.active === true && expireTime > nowMs) {
        return Math.max(60_000, expireTime - nowMs + MYSTERY_SHOP_EXPIRY_GRACE_MS);
    }
    return MYSTERY_SHOP_INACTIVE_RETRY_MS;
}

function mysteryShopConfigChanged(prevAuto: any = {}, nextAuto: any = {}): boolean {
    return MYSTERY_SHOP_AUTOMATION_KEYS.some(key => !!prevAuto[key] !== !!nextAuto[key]);
}

function isCurrencyAllowed(currencyId: number, automation: any = {}): boolean {
    const id = Number(currencyId) || 0;
    // 钻石定价商品必须手动购买：即使旧配置残留 allow_diamond=true 或调用方直接传入，也绝不自动扣钻。
    if (id === DIAMOND_ITEM_ID) return false;
    const key = CURRENCY_ALLOW_KEYS[id];
    return !!key && automation[key] === true;
}

function canAffordOffer(price: any): { ok: boolean; reason?: 'balance_unknown' | 'insufficient' } {
    if (price?.balance === null || price?.balance === undefined) {
        return { ok: false, reason: 'balance_unknown' };
    }
    if (Number(price.balance) < Number(price.count)) {
        return { ok: false, reason: 'insufficient' };
    }
    return { ok: true };
}

function mysteryShopVisitKey(shop: any): string {
    const npcId = Math.max(0, Number(shop?.npc?.id) || 0);
    const activeTime = Math.max(0, Number(shop?.activeTime) || 0);
    return `${npcId}:${activeTime}`;
}

function decideMysteryShopTick(shop: any, automation: any = {}, state: MysteryShopAutoState = defaultState): MysteryShopDecision {
    const npc = shop?.npc;
    if (!shop?.active || !npc?.id || Number(npc?.reward?.count) <= 0) {
        return { notifyArrival: false, shouldBuy: false, skipReason: 'inactive' };
    }

    const visitKey = mysteryShopVisitKey(shop);
    const notifyArrival = automation.mystery_shop_arrival_notify === true && state.lastArrivalKey !== visitKey;

    if (automation.mystery_shop_auto_buy !== true) {
        return { visitKey, notifyArrival, shouldBuy: false, skipBuyReason: 'auto_buy_off' };
    }
    if (!isCurrencyAllowed(npc.price?.id, automation)) {
        return { visitKey, notifyArrival, shouldBuy: false, skipBuyReason: 'currency_not_allowed' };
    }
    const afford = canAffordOffer(npc.price);
    if (!afford.ok) {
        return { visitKey, notifyArrival, shouldBuy: false, skipBuyReason: afford.reason };
    }
    return { visitKey, notifyArrival, shouldBuy: true };
}

function resolveMysteryShopPushFlags(
    decision: MysteryShopDecision,
    bought: boolean,
    automation: any = {},
    state: MysteryShopAutoState = defaultState,
): MysteryShopPushFlags {
    if (!decision.visitKey) return { arrival: false, purchase: false };
    return {
        arrival: !!decision.notifyArrival,
        // 自动购买是花钱动作：只要真的成交就必须告知买了什么。
        // purchase_notify 现在只作为显式退出开关（设为 false 才静默），默认告知。
        purchase: !!(bought
            && automation.mystery_shop_purchase_notify !== false
            && state.lastPurchaseKey !== decision.visitKey),
    };
}

function commitMysteryShopNotify(state: MysteryShopAutoState, visitKey: string, flags: MysteryShopPushFlags): void {
    if (!visitKey) return;
    if (flags.arrival) state.lastArrivalKey = visitKey;
    if (flags.purchase) state.lastPurchaseKey = visitKey;
}

function remainingLabel(expireTime: number): string {
    const diff = Math.max(0, Number(expireTime) || 0) - Date.now();
    if (diff <= 0) return '';
    const hours = Math.floor(diff / 3600000);
    const minutes = Math.floor((diff % 3600000) / 60000);
    return `${hours}小时${minutes}分`;
}

/** 推送价格固定用中文千分位，不依赖运行时 ICU 默认 locale。 */
function formatPriceLabel(value: number): string {
    const amount = Math.max(0, Math.trunc(Number(value) || 0));
    return String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function buildMysteryShopPush(shop: any, flags: MysteryShopPushFlags): { title: string; content: string } | null {
    if (!flags.arrival && !flags.purchase) return null;
    const npc = shop?.npc;
    const item = `${npc?.reward?.name || '神秘商品'} x${Number(npc?.reward?.count) || 0}`;
    const price = `${formatPriceLabel(Number(npc?.price?.count || 0))} ${npc?.price?.name || '货币'}`;
    const remain = remainingLabel(shop?.expireTime);
    const remainLine = remain ? `\n剩余 ${remain}` : '';

    if (flags.arrival && flags.purchase) {
        return {
            title: '神秘商人已自动购买',
            content: `到货 ${item}\n花费 ${price}${remainLine}`,
        };
    }
    if (flags.purchase) {
        return {
            title: '神秘商人已自动购买',
            content: `购买 ${item}\n花费 ${price}`,
        };
    }
    return {
        title: '神秘商人到货',
        content: `${item}\n价格 ${price}${remainLine}`,
    };
}

function skipBuyLog(decision: MysteryShopDecision, shop: any): string {
    const currencyId = Number(shop?.npc?.price?.id) || 0;
    const currencyName = shop?.npc?.price?.name || '该货币';
    if (decision.skipBuyReason === 'currency_not_allowed') {
        if (currencyId === DIAMOND_ITEM_ID) {
            return '神秘商人自动购买已跳过：钻石定价商品需手动购买，自动购买不使用钻石';
        }
        return `神秘商人自动购买已跳过：未允许使用${currencyName}`;
    }
    if (decision.skipBuyReason === 'insufficient') {
        return `神秘商人自动购买已跳过：${currencyName}余额不足`;
    }
    if (decision.skipBuyReason === 'balance_unknown') {
        return `神秘商人自动购买已跳过：未能读取${currencyName}余额`;
    }
    return '';
}

async function checkMysteryShopTick(options: MysteryShopStateOptions & {
    getAutomation?: () => any;
    getShop?: () => Promise<any>;
    buy?: (npcId: number) => Promise<any>;
    state?: MysteryShopAutoState;
} = {}): Promise<{ skipped?: boolean; reason?: string; bought?: boolean; active?: boolean; expireTime?: number; push?: { title: string; content: string } | null }> {
    const automation = (options.getAutomation || getAutomation)() || {};
    const accountId = String(options.accountId || process.env.FARM_ACCOUNT_ID || 'default');
    // 显式传入 state 的调用方（测试、或需要外层持有状态的场景）自己负责持久化；
    // 生产路径没有传，就从账号状态文件读，保证 Worker 重启后仍能去重。
    const persisted = options.state ? null : loadMysteryShopState(accountId, options);
    const state = options.state || persisted || defaultState;
    if (!isMysteryShopWatchEnabled(automation)) {
        return { skipped: true, reason: 'disabled' };
    }

    const commerce = require('./commerce');
    const getShop = options.getShop || commerce.getMysteryShop;
    const buy = options.buy || ((npcId: number) => commerce.purchaseMysteryOffer(npcId));

    let shop: any;
    try {
        shop = await getShop();
    } catch (err: any) {
        logWarn('商城', `神秘商人检查失败: ${err.message}`, {
            module: 'shop', event: '神秘商人自动购买', result: 'error', error: err.message,
        });
        return { skipped: true, reason: 'error' };
    }

    const decision = decideMysteryShopTick(shop, automation, state);
    if (decision.skipReason === 'inactive' || decision.skipReason === 'disabled') {
        return { skipped: true, reason: decision.skipReason, active: false };
    }
    const activeResult = {
        active: true,
        expireTime: Math.max(0, Number(shop?.expireTime) || 0),
    };

    let bought = false;
    if (decision.shouldBuy) {
        try {
            await buy(shop.npc.id);
            bought = true;
            log('商城', `神秘商人自动购买成功：${shop.npc.reward.name} x${shop.npc.reward.count}，花费 ${shop.npc.price.count} ${shop.npc.price.name}`, {
                module: 'shop',
                event: '神秘商人自动购买',
                result: 'success',
                itemId: shop.npc.reward.id,
                count: shop.npc.reward.count,
                currencyId: shop.npc.price.id,
                price: shop.npc.price.count,
            });
        } catch (err: any) {
            logWarn('商城', `神秘商人自动购买失败: ${err.message}`, {
                module: 'shop', event: '神秘商人自动购买', result: 'error', error: err.message,
            });
        }
    } else {
        const message = skipBuyLog(decision, shop);
        if (message) {
            log('商城', message, {
                module: 'shop',
                event: '神秘商人自动购买',
                result: 'skip',
                reason: decision.skipBuyReason,
                currencyId: shop.npc.price?.id,
            });
        }
    }

    const flags = resolveMysteryShopPushFlags(decision, bought, automation, state);
    if (!flags.arrival && !flags.purchase) {
        return { bought, ...activeResult };
    }
    commitMysteryShopNotify(state, String(decision.visitKey), flags);
    // 只有去重键真的前进了才落盘，避免每 2 小时的空探测都写一次文件。
    if (persisted) saveMysteryShopState(accountId, state, options);
    return { bought, ...activeResult, push: buildMysteryShopPush(shop, flags) };
}

module.exports = {
    GOLD_ITEM_ID,
    COUPON_ITEM_ID,
    DIAMOND_ITEM_ID,
    GOLD_BEAN_ITEM_ID,
    MYSTERY_SHOP_AUTOMATION_KEYS,
    MYSTERY_SHOP_INACTIVE_RETRY_MS,
    MYSTERY_SHOP_EXPIRY_GRACE_MS,
    MYSTERY_SHOP_STATE_FILE,
    createMysteryShopAutoState,
    normalizeMysteryShopState,
    loadMysteryShopState,
    saveMysteryShopState,
    isMysteryShopWatchEnabled,
    mysteryShopNextCheckDelay,
    mysteryShopConfigChanged,
    isCurrencyAllowed,
    canAffordOffer,
    mysteryShopVisitKey,
    formatPriceLabel,
    decideMysteryShopTick,
    resolveMysteryShopPushFlags,
    commitMysteryShopNotify,
    buildMysteryShopPush,
    checkMysteryShopTick,
};
