export {};

/**
 * 餐厅自动化（长期玩法）：
 *   - 处理订单：结算已到期的 open_orders；为空闲桌椅补发顾客订单（受开关控制）；
 *   - 领取餐厅成长/每日任务奖励（TaskService，global_scene_id=3）；
 *   - 资源消耗类动作（补货消耗美食金币、时钟加速研发、社交清理）必须同时打开：
 *     restaurant_auto_enabled + restaurant_auto_allow_consume + 各自子开关，且默认全部关闭；
 *   - 爆单计划自动领奖：restaurant_pass_auto_claim，仅在活动有效期内运行。
 */

const { RST_BATTLE_PASS_BEGIN_SEC, RST_BATTLE_PASS_END_SEC, isRstBattlePassActive } = require('../../config/rst-battle-pass-window');

const RESTAURANT_CHECK_INTERVAL_MS = 10 * 60 * 1000;
/** 与节令 19 / 神秘商人 37 / 稀有商店 7 / 旅行 3 分钟相位错开。 */
const RESTAURANT_CHECK_PHASE_MS = 5 * 60 * 1000;
/** 首跑避开登录后 150s/170s 的节令与旅行首跑。 */
const RESTAURANT_INITIAL_DELAY_MS = 190_000;
const STEP_SPACER_MS = 800;
const MAX_ACCEPT_ORDERS_PER_TICK = 2;
const MAX_HIRE_FRIENDS_PER_TICK = 1;
const AUTO_HIRE_TIER_ID = 3;
const TABLE_FURNITURE_ITEM_ID = 18010001;
const RESTOCK_LOW_THRESHOLD = 0.2;

let lastIntervalMs = 0;
let nextClientOrderId = 0;

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function int64String(value: any): string {
    if (value == null) return '0';
    if (typeof value === 'object' && typeof value.low === 'number' && typeof value.high === 'number') {
        return require('long').fromBits(value.low, value.high, !!value.unsigned).toString();
    }
    if (typeof value === 'string' && /^-?\d+$/.test(value)) return value;
    const n = Number(value);
    return Number.isFinite(n) ? String(Math.trunc(n)) : '0';
}

function int64Number(value: any): number {
    const n = Number(int64String(value));
    return Number.isSafeInteger(n) ? n : 0;
}

/** 餐厅长期自动任务是否排程（餐厅自动化总开关或爆单计划自动领奖任一开启）。 */
function isRestaurantAutomationEnabled(automation: any = {}, nowSec = Date.now() / 1000): boolean {
    if (automation?.restaurant_auto_enabled === true) return true;
    if (automation?.restaurant_pass_auto_claim === true && isRstBattlePassActive(nowSec)) return true;
    return false;
}

function consumeAllowed(automation: any): boolean {
    return automation?.restaurant_auto_enabled === true && automation?.restaurant_auto_allow_consume === true;
}

function chooseHireTier(hireCosts: any[]): { tierId: number; wage: number; hireSec: number } | null {
    const costs = (hireCosts || []).map((cost: any) => ({
        tierId: int64Number(cost?.tier_id ?? cost?.tierId),
        wage: int64Number(cost?.wage),
        hireSec: int64Number(cost?.hire_sec ?? cost?.hireSec),
    })).filter(cost => cost.tierId > 0 && cost.wage >= 0 && cost.hireSec > 0);
    if (!costs.length) return null;
    return costs.find(cost => cost.tierId === AUTO_HIRE_TIER_ID)
        || costs.slice().sort((a, b) => b.hireSec - a.hireSec)[0];
}

/** 根据员工配额选一个待补岗位：优先有 max 上限的空缺，否则按人数最少岗位补齐。 */
function findHiringVacancy(employerState: any): number | null {
    const staffs = Array.isArray(employerState?.staffs) ? employerState.staffs : [];
    const maxStaffs = int64Number(employerState?.max_staffs ?? employerState?.maxStaffs);
    if (maxStaffs > 0 && staffs.length >= maxStaffs) return null;
    const quotas = Array.isArray(employerState?.quotas) ? employerState.quotas : [];
    const counts = new Map<number, number>([[1, 0], [2, 0], [3, 0]]);
    for (const staff of staffs) {
        const job = Number(staff?.job) || 0;
        if (counts.has(job)) counts.set(job, (counts.get(job) || 0) + 1);
    }
    for (const job of [1, 2, 3]) {
        const quota = quotas.find((row: any) => Number(row?.job) === job);
        const max = int64Number(quota?.max);
        const count = Math.max(counts.get(job) || 0, int64Number(quota?.count));
        if (max > 0 && count < max) return job;
    }
    if (!(maxStaffs > 0)) return null;
    const ranked = [1, 2, 3].sort((a, b) => (counts.get(a) || 0) - (counts.get(b) || 0) || a - b);
    return ranked[0] || null;
}

/** 仅选好友来源、可雇佣状态且不在本店员工里的候选人。 */
function selectFriendCandidate(candidates: any[], staffGids: Set<string>): any | null {
    for (const candidate of candidates || []) {
        const target = candidate?.target || {};
        if (Number(target?.source) !== 2) continue;
        const gid = int64String(target?.gid);
        if (gid === '0' || staffGids.has(gid)) continue;
        if (Number(candidate?.state) !== 1) continue;
        const tier = chooseHireTier(candidate?.hire_costs || candidate?.hireCosts || []);
        if (!tier) continue;
        return { candidate, target, gid, tier };
    }
    return null;
}

function collectClaimableTaskIds(reply: any): string[] {
    const info = reply?.task_info || reply || {};
    const rows = [
        ...(info.growth_tasks || []),
        ...(info.daily_tasks || []),
        ...(info.tasks || []),
    ];
    const ids: string[] = [];
    for (const task of rows) {
        const taskType = Number(task?.task_type) || 0;
        if (taskType !== 7 && taskType !== 8) continue;
        if (!task?.is_unlocked || task?.is_claimed) continue;
        const progress = int64Number(task?.progress);
        const total = int64Number(task?.total_progress);
        if (total <= 0 || progress < total) continue;
        const id = int64String(task?.id);
        if (id !== '0') ids.push(id);
    }
    return ids;
}

async function runRestaurantAutomation(automation: any, logger?: (message: string, level?: string) => void): Promise<any> {
    const svc = require('./index');
    if (automation?.restaurant_auto_enabled !== true) return {
        ordersCheckedOut: 0, ordersAccepted: 0, tasksClaimed: 0, restocked: false,
        researchSpedUp: false, cleanedTrash: 0, cleanedSocialItems: 0, hiredFriends: 0, errors: [] as string[],
    };
    return svc.withRestaurantScene(() => runRestaurantAutomationInner(automation, logger));
}

async function runRestaurantAutomationInner(automation: any, logger?: (message: string, level?: string) => void): Promise<any> {
    const svc = require('./index');
    const log = (message: string, level = 'info') => {
        try {
            if (logger) logger(message, level);
            else {
                const { log: writeLog, logWarn } = require('../../utils/utils');
                if (level === 'warn') logWarn('餐厅', message);
                else writeLog('餐厅', message);
            }
        } catch {}
    };
    const summary: any = {
        ordersCheckedOut: 0,
        ordersAccepted: 0,
        tasksClaimed: 0,
        restocked: false,
        researchSpedUp: false,
        cleanedTrash: 0,
        cleanedSocialItems: 0,
        hiredFriends: 0,
        errors: [] as string[],
    };
    if (automation?.restaurant_auto_enabled !== true) return summary;

    const pushError = (stage: string, error: any) => {
        const message = `${stage}: ${error?.message || error}`;
        summary.errors.push(message);
        log(message, 'warn');
    };

    let restaurant: any = null;
    try {
        restaurant = await svc.readRawRestaurant();
    } catch (error: any) {
        pushError('读取餐厅状态失败', error);
        return summary;
    }

    // 1) 订单：先结算已就绪订单，再为 1~2 个空闲桌椅补发订单。
    if (automation.restaurant_auto_process_orders) {
        const now = Date.now();
        const openOrders: any[] = Array.isArray(restaurant?.open_orders) ? restaurant.open_orders : [];
        const readyIds = openOrders
            .filter(order => int64Number(order?.checkout_at_ms) > 0 && int64Number(order?.checkout_at_ms) <= now + 1000)
            .map(order => int64String(order?.order_id))
            .filter(id => id !== '0');
        if (readyIds.length) {
            try {
                await svc.operateRestaurant(undefined, 'ProcessOrders', { checkoutOrderIds: readyIds, timestamp: now });
                summary.ordersCheckedOut += readyIds.length;
            } catch (error: any) {
                pushError('结算订单失败', error);
            }
            await sleep(STEP_SPACER_MS);
        }
        const furnitures: any[] = Array.isArray(restaurant?.layout?.furnitures) ? restaurant.layout.furnitures : [];
        const tables = furnitures
            .filter(furniture => int64Number(furniture?.item_id) === TABLE_FURNITURE_ITEM_ID)
            .map(furniture => int64String(furniture?.instance_id))
            .filter(id => id !== '0');
        const busy = new Set(openOrders.map(order => int64String(order?.place_id)));
        const freeTables = tables.filter(id => !busy.has(id)).slice(0, MAX_ACCEPT_ORDERS_PER_TICK);
        const mainSlots: any[] = restaurant?.dish_slots?.main_slot || [];
        const hasMainDish = mainSlots.some(slot => slot?.unlocked && int64Number(slot?.remaining) > 0);
        if (freeTables.length && hasMainDish) {
            if (!nextClientOrderId) {
                let maxExisting = 0;
                for (const order of openOrders) maxExisting = Math.max(maxExisting, int64Number(order?.client_order_id));
                nextClientOrderId = Math.max(maxExisting + 2, (Date.now() % 100_000_000) * 2 + 1);
            }
            for (const placeId of freeTables) {
                try {
                    await svc.operateRestaurant(undefined, 'ProcessOrders', {
                        orders: [{ placeId, clientOrderId: nextClientOrderId }],
                        timestamp: Date.now(),
                    });
                    nextClientOrderId += 2;
                    summary.ordersAccepted++;
                } catch (error: any) {
                    pushError(`接单失败(place=${placeId})`, error);
                    break;
                }
                await sleep(STEP_SPACER_MS);
            }
        }
    }

    // 2) 餐厅成长/每日任务领奖（槽位查询 global_scene_id=3）。
    if (automation.restaurant_auto_claim_tasks) {
        try {
            const reply = await svc.readRestaurantTaskInfo();
            const ids = collectClaimableTaskIds(reply);
            if (ids.length) {
                await svc.claimRestaurantTaskIds(ids);
                summary.tasksClaimed += ids.length;
            }
        } catch (error: any) {
            pushError('领取餐厅任务奖励失败', error);
        }
        await sleep(STEP_SPACER_MS);
    }

    // 3) 消耗资源动作：必须同时打开「允许消耗资源」总开关。
    if (consumeAllowed(automation)) {
        if (automation.restaurant_auto_restock) {
            const slots = [
                ...(restaurant?.dish_slots?.main_slot || []),
                ...(restaurant?.dish_slots?.side_slot || []),
            ];
            const low = slots.some(slot => {
                if (!slot?.unlocked || int64Number(slot?.dish_id) <= 0) return false;
                const capacity = int64Number(slot?.capacity);
                const remaining = int64Number(slot?.remaining);
                return capacity > 0 && remaining <= Math.floor(capacity * RESTOCK_LOW_THRESHOLD);
            });
            if (low) {
                try {
                    await svc.restockDish(undefined, { all: true });
                    summary.restocked = true;
                } catch (error: any) {
                    pushError('自动补货失败', error);
                }
                await sleep(STEP_SPACER_MS);
            }
        }
        if (automation.restaurant_auto_research_speedup) {
            try {
                const overview = await svc.operateRestaurant(undefined, 'GetAllRecipeProgress', {});
                const now = Date.now();
                const recipes = Object.entries(overview?.recipes || {}) as Array<[string, any]>;
                const researching = recipes.find(([, recipe]) => {
                    const end = int64Number(recipe?.research_progress?.end_at_ms);
                    return Number(recipe?.recipe_state) === 4 && end > now;
                });
                if (researching) {
                    const [, recipe] = researching;
                    const dishId = int64String(recipe?.dish_id);
                    const remainMs = int64Number(recipe?.research_progress?.end_at_ms) - now;
                    const count = Math.max(1, Math.ceil(remainMs / 1000));
                    await svc.operateRestaurant(undefined, 'SpeedUpRecipeResearch', { dishId, count });
                    summary.researchSpedUp = true;
                }
            } catch (error: any) {
                pushError('时钟加速研发失败', error);
            }
            await sleep(STEP_SPACER_MS);
        }
        if (automation.restaurant_auto_clean_social) {
            const social = restaurant?.social || {};
            const trashIds = (social.trashes || [])
                .map((trash: any) => int64String(trash?.trash_id))
                .filter((id: string) => id !== '0');
            if (trashIds.length) {
                try {
                    await svc.operateRestaurant(undefined, 'CleanTrash', { hostGid: 0, trashIds });
                    summary.cleanedTrash += trashIds.length;
                } catch (error: any) {
                    pushError('清理餐厅垃圾桶失败', error);
                }
                await sleep(STEP_SPACER_MS);
            }
            const socialIds = (social.social_items || [])
                .map((item: any) => int64String(item?.instance_id))
                .filter((id: string) => id !== '0');
            if (socialIds.length) {
                try {
                    await svc.operateRestaurant(undefined, 'CleanSocialItems', { instanceIds: socialIds });
                    summary.cleanedSocialItems += socialIds.length;
                } catch (error: any) {
                    pushError('清理社交物品失败', error);
                }
            }
        }
        if (automation.restaurant_auto_hire_friend) {
            try {
                const overview = await svc.operateRestaurant(undefined, 'GetEmployOverview', {});
                const employer = overview?.employer_state || overview?.employerState || {};
                const job = findHiringVacancy(employer);
                if (job) {
                    const staffs = Array.isArray(employer.staffs) ? employer.staffs : [];
                    const staffGids = new Set<string>(staffs
                        .map((staff: any) => int64String(staff?.profile?.gid))
                        .filter((gid: string) => gid !== '0'));
                    const candidatesReply = await svc.operateRestaurant(undefined, 'GetStaffCandidates', {});
                    let hired = 0;
                    for (const candidate of candidatesReply?.candidates || []) {
                        if (hired >= MAX_HIRE_FRIENDS_PER_TICK) break;
                        const picked = selectFriendCandidate([candidate], staffGids);
                        if (!picked) continue;
                        // 一次只有一个岗位，补满后停止；每轮最多雇 1 人，避免消耗失控。
                        const targetJob = hired === 0 ? job : findHiringVacancy(employer);
                        if (!targetJob) break;
                        await svc.operateRestaurant(undefined, 'HireStaff', {
                            targets: [{
                                source: 2,
                                targetId: picked.gid,
                                tierId: picked.tier.tierId,
                                job: targetJob,
                            }],
                        });
                        hired += 1;
                        summary.hiredFriends += 1;
                        log(`已自动雇佣好友 ${picked.target?.name || picked.gid}（岗位 ${targetJob}，${Math.round(picked.tier.hireSec / 3600)} 小时，${picked.tier.wage} 美食金币）`);
                    }
                }
            } catch (error: any) {
                pushError('自动雇佣好友失败', error);
            }
            await sleep(STEP_SPACER_MS);
        }
    }

    return summary;
}

async function runRstBattlePassAutoClaim(automation: any, logger?: (message: string, level?: string) => void): Promise<any> {
    if (automation?.restaurant_pass_auto_claim !== true) return { skipped: 'disabled', claimed: false };
    if (!isRstBattlePassActive()) return { skipped: 'inactive', claimed: false };
    const service = require('../activity-center');
    try {
        const result = await service.autoClaimRstBattlePass();
        if (result?.claimed && logger) {
            logger(`爆单计划已自动领取 ${result.claimedTierIds?.length || 0} 个档位奖励`);
        }
        return result;
    } catch (error: any) {
        if (logger) logger(`爆单计划自动领奖失败: ${error?.message || error}`, 'warn');
        return { claimed: false, error: String(error?.message || error) };
    }
}

async function runRestaurantTick(scheduler: any, isReady: () => boolean): Promise<void> {
    if (!isReady()) return;
    const { getAutomation } = require('../../models/store');
    const { runExclusiveAutomationTask } = require('../automation-lock');
    const { runWithLedgerSource } = require('../../utils/request-context');
    const automation = getAutomation() || {};
    if (!isRestaurantAutomationEnabled(automation)) {
        if (scheduler) {
            scheduler.clear('restaurant_initial');
            scheduler.clear('restaurant_interval');
            lastIntervalMs = 0;
        }
        return;
    }
    await runExclusiveAutomationTask('restaurant', async () => {
        if (!isReady()) return;
        const { log, logWarn } = require('../../utils/utils');
        const logger = (message: string, level = 'info') => {
            if (level === 'warn') logWarn('餐厅', message);
            else log('餐厅', message);
        };
        try {
            await runWithLedgerSource('餐厅自动', async () => {
                if (automation.restaurant_auto_enabled === true) {
                    await runRestaurantAutomation(automation, logger);
                }
                if (automation.restaurant_pass_auto_claim === true) {
                    await runRstBattlePassAutoClaim(automation, logger);
                }
            });
        } catch (error: any) {
            logger(`餐厅自动化本轮异常: ${error?.message || error}`, 'warn');
        }
    });
}

function startRestaurantTimer(scheduler: any, isReady: () => boolean): void {
    if (!isReady()) return;
    const { getAutomation } = require('../../models/store');
    if (!isRestaurantAutomationEnabled(getAutomation())) {
        scheduler.clear('restaurant_initial');
        scheduler.clear('restaurant_interval');
        lastIntervalMs = 0;
        return;
    }
    if (typeof scheduler.has === 'function' && scheduler.has('restaurant_interval') && lastIntervalMs === RESTAURANT_CHECK_INTERVAL_MS) return;
    scheduler.clear('restaurant_initial');
    scheduler.clear('restaurant_interval');
    lastIntervalMs = RESTAURANT_CHECK_INTERVAL_MS;
    scheduler.setTimeoutTask('restaurant_initial', RESTAURANT_INITIAL_DELAY_MS, () => {
        runRestaurantTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('restaurant_interval', RESTAURANT_CHECK_INTERVAL_MS, () => {
        runRestaurantTick(scheduler, isReady).catch(() => null);
    }, { phaseMs: RESTAURANT_CHECK_PHASE_MS });
}

module.exports = {
    runRestaurantAutomation,
    runRstBattlePassAutoClaim,
    runRestaurantTick,
    startRestaurantTimer,
    isRestaurantAutomationEnabled,
    consumeAllowed,
    collectClaimableTaskIds,
    chooseHireTier,
    findHiringVacancy,
    selectFriendCandidate,
    RESTAURANT_CHECK_INTERVAL_MS,
    RESTAURANT_CHECK_PHASE_MS,
    RESTAURANT_INITIAL_DELAY_MS,
    RST_BATTLE_PASS_BEGIN_SEC,
    RST_BATTLE_PASS_END_SEC,
};
