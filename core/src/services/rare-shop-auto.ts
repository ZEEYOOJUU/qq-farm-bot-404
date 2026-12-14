export {};
/**
 * 稀有商店每日自动化：看一次广告刷新货架，再把新刷出来的稀有种子买下来。
 *
 * 一天一次是按系统时区自然日判定的，状态写在 data/rare-shop-state.json。
 * 执行顺序刻意是「先买当前货架 → 再看广告刷新 → 再买新货架」：
 * 官方提示未购买货架会被刷新替换，先买不会浪费当前这一架。
 */

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('./json-db');
const { getSystemDateKey, getServerTimeSec, log, logWarn } = require('../utils/utils');

const RARE_SHOP_STATE_FILE = getDataFile('rare-shop-state.json');
const GOLD_ITEM_ID = 1001;
const DIAMOND_ITEM_ID = 1004;
const RARE_SHOP_RETRY_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** 轮换时刻已到但服务端还没换架时的快速复查间隔。 */
const RARE_SHOP_ROTATION_RECHECK_MS = 15 * 60 * 1000;
/** 快速复查最多持续这么久，超过后判定本轮轮换已错过，转低频兜底。 */
const RARE_SHOP_ROTATION_RECHECK_WINDOW_MS = 2 * 60 * 60 * 1000;
const RARE_SHOP_REFRESH_GRACE_MS = 2 * 60 * 1000;

const RARE_SHOP_AUTOMATION_KEYS = [
    'rare_shop_auto_refresh',
    'rare_shop_auto_buy',
    'rare_shop_refresh_notify',
    'rare_shop_allow_gold',
    'rare_shop_allow_diamond',
    'rare_shop_purchase_notify',
] as const;

interface RareShopState {
    date: string;
    refreshed: boolean;
    refreshedAt: number;
    bought: string[];
    /** 货架身份：下次轮换时间 + 四格商品/币种/单价，用于识别服务端刷新。 */
    lastRefreshKey: string;
    lastRefreshAt: number;
}

interface RareShopDecision {
    skipped?: 'disabled';
    shouldRefresh: boolean;
    buyCandidates: any[];
    dateKey: string;
}

interface StateOptions {
    filePath?: string;
    accountId?: string;
}

interface RareShopPush {
    title: string;
    content: string;
}

function emptyState(): RareShopState {
    return { date: '', refreshed: false, refreshedAt: 0, bought: [], lastRefreshKey: '', lastRefreshAt: 0 };
}

function slotKey(slot: any): string {
    return `${Math.max(0, Number(slot?.index) || 0)}:${Math.max(0, Number(slot?.reward?.id) || 0)}:${Math.max(0, Number(slot?.price?.count) || 0)}`;
}

/**
 * 只使用轮换时间和商品身份，不包含 remaining/bought。
 * 购买会让剩余数量变化，但这不是刷新，不能因此重复推送。
 */
function rareShopRefreshKey(shop: any): string {
    const nextRefreshTime = Math.max(0, Number(shop?.nextRefreshTime) || 0);
    const goods = (Array.isArray(shop?.goods) ? shop.goods : [])
        .map((slot: any) => {
            const index = Math.max(0, Number(slot?.index) || 0);
            const rewardId = Math.max(0, Number(slot?.reward?.id ?? slot?.itemId) || 0);
            const priceId = Math.max(0, Number(slot?.price?.id ?? slot?.priceId) || 0);
            const unitPrice = Math.max(0, Number(slot?.price?.count ?? slot?.price) || 0);
            return `${index}:${rewardId}:${priceId}:${unitPrice}`;
        })
        .sort()
        .join('|');
    return `${nextRefreshTime}|${goods}`;
}

/**
 * 推送文案里的价格分组固定用中文千分位，不依赖运行时 ICU 默认 locale：
 * 服务器 locale 不同会让同一个价格变成 20.000 或 20,000，测试与用户看到的文案都不稳定。
 */
function formatPriceLabel(value: number): string {
    const amount = Math.max(0, Math.trunc(Number(value) || 0));
    return String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * 生成刷新文案。传入 boughtIndexes 时在对应商品后标注「已自动购买 xN」，
 * 这样合并推送里不必再单列一遍商品名。
 */
function buildRareShopRefreshPush(shop: any, boughtCounts: Map<number, number> | null = null): RareShopPush {
    const goods = (Array.isArray(shop?.goods) ? shop.goods : [])
        .map((slot: any) => {
            const index = Math.max(0, Number(slot?.index) || 0);
            const rewardId = Math.max(0, Number(slot?.reward?.id ?? slot?.itemId) || 0);
            const name = String(slot?.reward?.name || (rewardId > 0 ? `稀有种子 ${rewardId}` : '稀有商品')).trim();
            const price = Math.max(0, Number(slot?.price?.count ?? slot?.price) || 0);
            const currency = String(slot?.price?.name || '货币').trim();
            const base = price > 0 ? `${name}（${formatPriceLabel(price)} ${currency}）` : name;
            const boughtCount = boughtCounts?.get(index) || 0;
            return boughtCount > 0 ? `${base} · 已买 x${boughtCount}` : base;
        })
        .filter(Boolean);
    return {
        title: '稀有商店已刷新',
        content: goods.length > 0 ? `当前货架：${goods.join('、')}` : '货架已更新，请打开商城查看。',
    };
}

/**
 * 购买结果是花钱动作的回执，必须写清楚"买了什么、各多少、共花多少"。
 * 优先用回包里的实际成交数据（costCount 是这笔交易的总花费），回包缺字段时退回货架快照。
 */
function describeRareShopPurchase(entry: any): string {
    const slot = entry?.slot || {};
    const purchase = entry?.result?.purchase || {};
    const reward = purchase.reward || slot.reward || {};
    const name = String(reward.name || '稀有种子').trim();
    const count = Math.max(0, Number(reward.count ?? purchase.count) || 0) || 1;
    const cost = purchase.cost || {};
    const totalCost = Math.max(0, Number(cost.count) || 0);
    const currency = String(cost.name || slot.price?.name || '').trim();
    const label = totalCost > 0
        ? `${formatPriceLabel(totalCost)}${currency ? ` ${currency}` : ''}`
        : '';
    return label ? `${name} x${count}（${label}）` : `${name} x${count}`;
}

function buildRareShopPurchasePush(bought: any[]): RareShopPush | null {
    if (!Array.isArray(bought) || bought.length === 0) return null;
    const items = bought.map(describeRareShopPurchase).filter(Boolean);
    if (items.length === 0) return null;
    const totalLine = describeRareShopCostTotal(bought);
    return {
        title: '稀有商店已自动购买',
        content: `自动购买：${items.join('、')}${totalLine}`,
    };
}

/** 按币种分别累计花费，避免金币与钻石被加在一起。返回带换行的合计行，无花费时为空串。 */
function describeRareShopCostTotal(bought: any[]): string {
    const totals = new Map<string, number>();
    for (const entry of bought || []) {
        const cost = entry?.result?.purchase?.cost || {};
        const counted = Math.max(0, Number(cost.count) || 0);
        if (counted <= 0) continue;
        const currency = String(cost.name || entry?.slot?.price?.name || '货币').trim() || '货币';
        totals.set(currency, (totals.get(currency) || 0) + counted);
    }
    if (totals.size === 0) return '';
    return `\n合计花费 ${[...totals].map(([currency, amount]) => `${formatPriceLabel(amount)} ${currency}`).join(' + ')}`;
}

/**
 * 合并成一条推送，避免用户同时收到"刷新了"和"买了"两条消息。
 *
 * 商品名已在「当前货架」里逐格出现过；合并时购买段落只保留花费合计，
 * 不再重复一遍"自动购买：X、Y"。只有单独发购买推送（没有刷新）时才列明细。
 */
function mergeRareShopPushes(refreshPush: RareShopPush | null, purchasePush: RareShopPush | null, bought: any[] = []): RareShopPush | null {
    if (refreshPush && purchasePush) {
        const costLine = bought.length > 0 ? describeRareShopCostTotal(bought) : '';
        return {
            title: '稀有商店已刷新并自动购买',
            content: costLine ? `${refreshPush.content}${costLine}` : refreshPush.content,
        };
    }
    return refreshPush || purchasePush;
}

function isRareShopAutomationEnabled(automation: any = {}): boolean {
    return automation.rare_shop_auto_refresh === true;
}

/** 独立自动购买不依赖看广告刷新；保留旧行为：开启自动刷新时也自动购买。 */
function isRareShopAutoBuyEnabled(automation: any = {}): boolean {
    return automation.rare_shop_auto_buy === true || isRareShopAutomationEnabled(automation);
}

/** 自动刷新、自动购买或单独的刷新推送都需要后台监听货架。 */
function isRareShopWatchEnabled(automation: any = {}): boolean {
    return isRareShopAutomationEnabled(automation)
        || isRareShopAutoBuyEnabled(automation)
        || automation.rare_shop_refresh_notify === true;
}

/**
 * 稀有商店协议直接下发下一次轮换的绝对时间；官方规则为每周一、周五凌晨。
 * 有明确时间时只在该时刻后检查；只有读取失败或字段缺失时才退避 6 小时。
 *
 * 轮换时刻到了但服务端还没换架时不能直接退避 6 小时：那样一次抖动就会丢掉
 * 半天内的刷新提醒。此时在 15 分钟内复查，最多复查到过期 2 小时，之后才转低频。
 */
function rareShopNextCheckDelay(result: any, nowMs: number = Date.now()): number {
    const nextRefreshTime = Math.max(0, Number(result?.nextRefreshTime) || 0);
    if (nextRefreshTime <= 0) return RARE_SHOP_RETRY_INTERVAL_MS;
    if (nextRefreshTime > nowMs) {
        return Math.max(60_000, nextRefreshTime - nowMs + RARE_SHOP_REFRESH_GRACE_MS);
    }
    const overdueMs = nowMs - nextRefreshTime;
    if (overdueMs <= RARE_SHOP_ROTATION_RECHECK_WINDOW_MS) return RARE_SHOP_ROTATION_RECHECK_MS;
    return RARE_SHOP_RETRY_INTERVAL_MS;
}

function rareShopConfigChanged(prevAuto: any = {}, nextAuto: any = {}): boolean {
    return RARE_SHOP_AUTOMATION_KEYS.some(key => !!prevAuto[key] !== !!nextAuto[key]);
}

function isCurrencyAllowed(currencyId: number, automation: any = {}): boolean {
    if (currencyId === GOLD_ITEM_ID) return automation.rare_shop_allow_gold !== false;
    if (currencyId === DIAMOND_ITEM_ID) return automation.rare_shop_allow_diamond === true;
    return false;
}

function normalizeState(raw: any, dateKey: string): RareShopState {
    const base = emptyState();
    if (!raw || typeof raw !== 'object') return { ...base, date: dateKey };
    const sameDay = raw.date === dateKey;
    const bought: string[] = Array.isArray(raw.bought)
        ? (raw.bought as unknown[]).filter((item): item is string => typeof item === 'string')
        : [];
    return {
        date: dateKey,
        refreshed: sameDay && raw.refreshed === true,
        refreshedAt: sameDay && Number(raw.refreshedAt) > 0 ? Number(raw.refreshedAt) : 0,
        bought: sameDay ? [...new Set(bought)] : [],
        // 刷新身份跨自然日保留，否则跨日后的第一次读取会被误判成一次新刷新。
        lastRefreshKey: typeof raw.lastRefreshKey === 'string' ? raw.lastRefreshKey : '',
        lastRefreshAt: Number(raw.lastRefreshAt) > 0 ? Number(raw.lastRefreshAt) : 0,
    };
}

/** 纯决策函数：便于单测覆盖「一天一次」「币种开关」「已买过不再重复买」。 */
function decideRareShopTick(shop: any, automation: any = {}, state: RareShopState = emptyState(), dateKey: string = getSystemDateKey()): RareShopDecision {
    const autoRefreshEnabled = isRareShopAutomationEnabled(automation);
    const autoBuyEnabled = isRareShopAutoBuyEnabled(automation);
    if (!autoRefreshEnabled && !autoBuyEnabled) return { skipped: 'disabled', shouldRefresh: false, buyCandidates: [], dateKey };
    const normalized = normalizeState(state, dateKey);
    const bought = new Set(normalized.bought);
    const buyCandidates = autoBuyEnabled
        ? (Array.isArray(shop?.goods) ? shop.goods : []).filter((slot: any) => {
            if (!slot?.available || slot.affordable !== true) return false;
            if (!isCurrencyAllowed(Number(slot?.price?.id) || 0, automation)) return false;
            return !bought.has(slotKey(slot));
        })
        : [];
    return { shouldRefresh: autoRefreshEnabled && !normalized.refreshed, buyCandidates, dateKey };
}

function readState(options: StateOptions = {}): Record<string, any> {
    const file = options.filePath || RARE_SHOP_STATE_FILE;
    try {
        const raw = readJsonFileStrict(file, () => ({}));
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch {
        return {};
    }
}

function loadAccountState(accountId: string, dateKey: string, options: StateOptions = {}): RareShopState {
    return normalizeState(readState(options)[accountId], dateKey);
}

function saveAccountState(accountId: string, state: RareShopState, options: StateOptions = {}): void {
    const file = options.filePath || RARE_SHOP_STATE_FILE;
    try {
        const all = readState(options);
        all[accountId] = state;
        writeJsonFileAtomic(file, all);
    } catch (error: any) {
        logWarn('商城', `稀有商店自动化状态保存失败: ${error.message}`, {
            module: 'shop', event: '稀有商店自动化', result: 'error',
        });
    }
}

async function buySlots(slots: any[], buy: (index: number, count: number, expected: any) => Promise<any>, state: RareShopState): Promise<any[]> {
    const bought: any[] = [];
    for (const slot of slots) {
        const index = Math.max(0, Number(slot.index) || 0);
        if (!index) continue;
        // 每次购买 1 颗；自动买整格剩余，余额不够时按余额能买的最大数量买。
        const remaining = Math.max(0, Number(slot.remaining) || 0);
        const unitPrice = Math.max(0, Number(slot.price?.count) || 0);
        const balance = Number(slot.price?.balance);
        const affordable = Number.isFinite(balance) && unitPrice > 0 ? Math.floor(balance / unitPrice) : remaining;
        const count = Math.max(0, Math.min(remaining, affordable, 999));
        if (count <= 0) continue;
        try {
            const result = await buy(index, count, {
                itemId: slot.reward?.id,
                priceId: slot.price?.id,
                price: slot.price?.count,
            });
            state.bought.push(slotKey(slot));
            bought.push({ slot, result });
            log('商城', `稀有商店自动购买：${slot.reward?.name || '稀有种子'} x${count}，花费 ${unitPrice * count} ${slot.price?.name || ''}`, {
                module: 'shop', event: '稀有商店自动购买', result: 'success',
                itemId: Number(slot.reward?.id) || 0, currencyId: Number(slot.price?.id) || 0,
            });
        } catch (error: any) {
            logWarn('商城', `稀有商店自动购买失败: ${error.message}`, {
                module: 'shop', event: '稀有商店自动购买', result: 'error', itemId: Number(slot.reward?.id) || 0,
            });
        }
    }
    return bought;
}

async function checkRareShopTick(options: StateOptions & {
    automation?: any;
    accountId?: string;
    getShop?: () => Promise<any>;
    refresh?: () => Promise<any>;
    buy?: (index: number, count: number, expected: any) => Promise<any>;
} = {}): Promise<{ skipped?: string; refreshed?: boolean; bought: any[]; nextRefreshTime?: number; push: RareShopPush | null }> {
    const automation = options.automation || require('../models/store').getAutomation() || {};
    if (!isRareShopWatchEnabled(automation)) return { skipped: 'disabled', bought: [], push: null };

    const accountId = String(options.accountId || process.env.FARM_ACCOUNT_ID || 'default');
    const dateKey = getSystemDateKey();
    const state = loadAccountState(accountId, dateKey, options);
    const commerce = require('./commerce');
    const getShop = options.getShop || commerce.getRareShop;
    const refresh = options.refresh || commerce.refreshRareShop;
    const buy = options.buy || ((index: number, count: number, expected: any) => commerce.purchaseRareShop(index, count, expected));

    let shop: any;
    try {
        shop = await getShop();
    } catch (error: any) {
        logWarn('商城', `稀有商店读取失败: ${error.message}`, {
            module: 'shop', event: '稀有商店自动化', result: 'error',
        });
        return { skipped: 'error', bought: [], push: null };
    }

    // 第一次读取只建立基线，不把“功能刚开启时看到的旧货架”当成刷新。
    // 后续只要轮换时间或商品身份变化，就视为服务端已刷新。
    const previousRefreshKey = state.lastRefreshKey;
    let currentRefreshKey = rareShopRefreshKey(shop);
    let refreshDetected = previousRefreshKey !== '' && previousRefreshKey !== currentRefreshKey;
    if (refreshDetected) {
        state.lastRefreshAt = getServerTimeSec() * 1000;
        // 换了新货架就必须清空已买记录：旧货架的 index/商品/单价去重键会命中新货架，
        // 导致新上架的同类商品被误判成"已买过"而永远不买。
        state.bought = [];
    } else if (!state.lastRefreshAt) {
        state.lastRefreshAt = getServerTimeSec() * 1000;
    }
    state.lastRefreshKey = currentRefreshKey;

    const autoRefreshEnabled = isRareShopAutomationEnabled(automation);
    const autoBuyEnabled = isRareShopAutoBuyEnabled(automation);
    let decision: RareShopDecision = decideRareShopTick(shop, automation, state, dateKey);
    const bought = autoBuyEnabled ? await buySlots(decision.buyCandidates, buy, state) : [];

    let refreshed = false;
    if (autoRefreshEnabled && decision.shouldRefresh) {
        try {
            shop = await refresh();
            refreshed = true;
            state.refreshed = true;
            state.refreshedAt = getServerTimeSec() * 1000;
            log('商城', '稀有商店已通过免费广告刷新一架', {
                module: 'shop', event: '稀有商店广告刷新', result: 'success',
            });
        } catch (error: any) {
            // Issue #61：纯协议客户端拿不到广告平台回执，看广告刷新是确定性失败。
            // 标记为当日已处理，避免每 30 分钟重试一次无效请求刷 warn 日志；自动购买不受影响。
            const unavailable = error?.code === 'RARE_SHOP_AD_UNAVAILABLE';
            logWarn('商城', unavailable
                ? '看广告刷新暂不可用（需在游戏内真实看完广告），今日不再重试；自动购买继续正常执行'
                : `稀有商店广告刷新失败: ${error.message}`, {
                module: 'shop', event: '稀有商店广告刷新', result: 'error',
            });
            if (unavailable) {
                state.refreshed = true;
                state.refreshedAt = getServerTimeSec() * 1000;
            }
        }
    }

    if (refreshed) {
        decision = decideRareShopTick(shop, automation, state, dateKey);
        if (autoBuyEnabled) bought.push(...await buySlots(decision.buyCandidates, buy, state));
        currentRefreshKey = rareShopRefreshKey(shop);
        if (currentRefreshKey !== state.lastRefreshKey) {
            refreshDetected = true;
            state.lastRefreshKey = currentRefreshKey;
            state.lastRefreshAt = getServerTimeSec() * 1000;
        }
    }
    saveAccountState(accountId, state, options);

    // 刷新文案在购买之后生成，才能给已成交的货格标注「已买 xN」，
    // 合并推送里就不用再重复一遍商品名。
    const boughtCounts = new Map<number, number>();
    for (const entry of bought) {
        const index = Math.max(0, Number(entry?.slot?.index) || 0);
        if (!index) continue;
        const count = Math.max(0, Number(entry?.result?.purchase?.reward?.count ?? entry?.result?.purchase?.count) || 0)
            || Math.max(0, Number(entry?.slot?.remaining) || 0)
            || 1;
        boughtCounts.set(index, (boughtCounts.get(index) || 0) + count);
    }
    const refreshPush = refreshDetected && automation.rare_shop_refresh_notify === true
        ? buildRareShopRefreshPush(shop, boughtCounts)
        : null;

    // 自动购买是花钱动作：只要真的成交就必须告知用户买了什么，不再被开关静默丢弃。
    // purchase_notify 现在只作为「关掉购买提醒」的显式退出开关，默认开启。
    const purchasePush = automation.rare_shop_purchase_notify !== false
        ? buildRareShopPurchasePush(bought)
        : null;
    return {
        refreshed,
        bought,
        nextRefreshTime: Math.max(0, Number(shop?.nextRefreshTime) || 0),
        push: mergeRareShopPushes(refreshPush, purchasePush, bought),
    };
}
module.exports = {
    RARE_SHOP_RETRY_INTERVAL_MS,
    RARE_SHOP_ROTATION_RECHECK_MS,
    RARE_SHOP_ROTATION_RECHECK_WINDOW_MS,
    RARE_SHOP_REFRESH_GRACE_MS,
    RARE_SHOP_AUTOMATION_KEYS,
    GOLD_ITEM_ID,
    DIAMOND_ITEM_ID,
    emptyState,
    slotKey,
    normalizeState,
    isRareShopAutomationEnabled,
    isRareShopAutoBuyEnabled,
    isRareShopWatchEnabled,
    rareShopNextCheckDelay,
    rareShopConfigChanged,
    rareShopRefreshKey,
    buildRareShopRefreshPush,
    buildRareShopPurchasePush,
    mergeRareShopPushes,
    formatPriceLabel,
    isCurrencyAllowed,
    decideRareShopTick,
    checkRareShopTick,
};
