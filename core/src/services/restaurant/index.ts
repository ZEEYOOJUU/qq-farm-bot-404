export {};

/**
 * 餐厅长期玩法服务（gamepb.restaurantpb，官方 1.19.0.2 生成代码静态恢复）。
 *
 * 协议边界与抓包证据见 docs/restaurant-protocols.md。
 * 所有写操作都走同一个后端正向校验入口，前端手工操作与后台自动化共用。
 */

const { types } = require('../../utils/proto');
const { sendMsgAsync } = require('../../utils/network');
const network = require('../../utils/network');
const { runExclusiveAutomationTask } = require('../automation-lock');
const { getServerTimeSec, log, toLong } = require('../../utils/utils');
const { getItemById, getItemImageById, getRestaurantCatalog, getRestaurantDishById, getRestaurantItemImageById } = require('../../config/gameConfig');

const RESTAURANT_PREFIX = 'gamepb.restaurantpb.';
const TABLE_FURNITURE_ITEM_ID = 18010001;
const SIDE_SLOT_IDS = new Set([4, 5, 6]);

/** PascalCase 服务方法 → 所属 service / 请求类型 / 回复类型。 */
const ACTIONS: Record<string, { service: string; req: string; resp: string }> = {
    GetAllRecipeProgress: { service: 'RestaurantRecipeService', req: 'GetAllRecipeProgressRequest', resp: 'RecipeProgressOverview' },
    SelectCuisine: { service: 'RestaurantRecipeService', req: 'SelectCuisineRequest', resp: 'SelectCuisineReply' },
    TrialRecipe: { service: 'RestaurantRecipeService', req: 'TrialRecipeRequest', resp: 'TrialRecipeReply' },
    RevealRecipe: { service: 'RestaurantRecipeService', req: 'RevealRecipeRequest', resp: 'RevealRecipeReply' },
    ResearchRecipe: { service: 'RestaurantRecipeService', req: 'ResearchRecipeRequest', resp: 'ResearchRecipeReply' },
    SpeedUpRecipeResearch: { service: 'RestaurantRecipeService', req: 'SpeedUpRecipeResearchRequest', resp: 'SpeedUpRecipeResearchReply' },
    RestockDish: { service: 'RestaurantRecipeService', req: 'RestockDishRequest', resp: 'RestockDishReply' },
    ReplaceDish: { service: 'RestaurantRecipeService', req: 'ReplaceDishRequest', resp: 'ReplaceDishReply' },
    RecycleDish: { service: 'RestaurantRecipeService', req: 'RecycleDishRequest', resp: 'RecycleDishReply' },
    MarkRecipeViewed: { service: 'RestaurantRecipeService', req: 'MarkRecipeViewedRequest', resp: 'MarkRecipeViewedReply' },
    MarkResearchPopupViewed: { service: 'RestaurantRecipeService', req: 'MarkResearchPopupViewedRequest', resp: 'MarkResearchPopupViewedReply' },
    MarkResearchableRedDot: { service: 'RestaurantRecipeService', req: 'MarkResearchableRedDotRequest', resp: 'MarkResearchableRedDotReply' },
    CreateRestaurant: { service: 'RestaurantService', req: 'CreateRestaurantRequest', resp: 'CreateRestaurantReply' },
    RenameRestaurant: { service: 'RestaurantService', req: 'RenameRestaurantRequest', resp: 'RenameRestaurantReply' },
    SetRestaurantCharacter: { service: 'RestaurantService', req: 'SetRestaurantCharacterRequest', resp: 'SetRestaurantCharacterReply' },
    GetRestaurant: { service: 'RestaurantService', req: 'GetRestaurantRequest', resp: 'GetRestaurantReply' },
    GetRestaurantVisitorView: { service: 'RestaurantService', req: 'GetRestaurantVisitorViewRequest', resp: 'GetRestaurantVisitorViewReply' },
    GetLayoutSet: { service: 'RestaurantBuildService', req: 'GetLayoutSetRequest', resp: 'GetLayoutSetReply' },
    GetLayout: { service: 'RestaurantBuildService', req: 'GetLayoutRequest', resp: 'GetLayoutReply' },
    BuyLayout: { service: 'RestaurantBuildService', req: 'BuyLayoutRequest', resp: 'BuyLayoutReply' },
    SwitchLayout: { service: 'RestaurantBuildService', req: 'SwitchLayoutRequest', resp: 'SwitchLayoutReply' },
    PreviewSaveLayout: { service: 'RestaurantBuildService', req: 'PreviewSaveLayoutRequest', resp: 'PreviewSaveLayoutReply' },
    SaveLayout: { service: 'RestaurantBuildService', req: 'SaveLayoutRequest', resp: 'SaveLayoutReply' },
    RenameLayout: { service: 'RestaurantBuildService', req: 'RenameLayoutRequest', resp: 'RenameLayoutReply' },
    ExpandLayout: { service: 'RestaurantBuildService', req: 'ExpandLayoutRequest', resp: 'ExpandLayoutReply' },
    UpgradeFurniture: { service: 'RestaurantBuildService', req: 'UpgradeFurnitureRequest', resp: 'UpgradeFurnitureReply' },
    GetBuildInventory: { service: 'RestaurantBuildService', req: 'GetBuildInventoryRequest', resp: 'GetBuildInventoryReply' },
    GetFurnitureLimits: { service: 'RestaurantBuildService', req: 'GetFurnitureLimitsRequest', resp: 'GetFurnitureLimitsReply' },
    GetDecorLevelRewards: { service: 'RestaurantBuildService', req: 'GetDecorLevelRewardsRequest', resp: 'GetDecorLevelRewardsReply' },
    MarkBuildViewed: { service: 'RestaurantBuildService', req: 'MarkBuildViewedRequest', resp: 'MarkBuildViewedReply' },
    ProcessOrders: { service: 'RestaurantOrderService', req: 'ProcessOrdersRequest', resp: 'ProcessOrdersReply' },
    GetEmployOverview: { service: 'RestaurantStaffService', req: 'GetEmployOverviewRequest', resp: 'GetEmployOverviewResponse' },
    GetStaffCandidates: { service: 'RestaurantStaffService', req: 'GetStaffCandidatesRequest', resp: 'GetStaffCandidatesResponse' },
    HireStaff: { service: 'RestaurantStaffService', req: 'HireStaffRequest', resp: 'HireStaffResponse' },
    ChangeStaffJob: { service: 'RestaurantStaffService', req: 'ChangeStaffJobRequest', resp: 'ChangeStaffJobResponse' },
    PreviewDismissStaff: { service: 'RestaurantStaffService', req: 'PreviewDismissStaffRequest', resp: 'PreviewDismissStaffResponse' },
    DismissStaff: { service: 'RestaurantStaffService', req: 'DismissStaffRequest', resp: 'DismissStaffResponse' },
    GetEmploymentRecords: { service: 'RestaurantStaffService', req: 'GetEmploymentRecordsRequest', resp: 'GetEmploymentRecordsResponse' },
    ClaimEmploymentReward: { service: 'RestaurantStaffService', req: 'ClaimEmploymentRewardRequest', resp: 'ClaimEmploymentRewardResponse' },
    PreviewResignEmployment: { service: 'RestaurantStaffService', req: 'PreviewResignEmploymentRequest', resp: 'PreviewResignEmploymentResponse' },
    ResignEmployment: { service: 'RestaurantStaffService', req: 'ResignEmploymentRequest', resp: 'ResignEmploymentResponse' },
    ClaimWage: { service: 'RestaurantStaffService', req: 'ClaimWageRequest', resp: 'ClaimWageResponse' },
    MoochDish: { service: 'RestaurantSocialService', req: 'MoochDishRequest', resp: 'MoochDishReply' },
    CleanTrash: { service: 'RestaurantSocialService', req: 'CleanTrashRequest', resp: 'CleanTrashReply' },
    CleanSocialItems: { service: 'RestaurantSocialService', req: 'CleanSocialItemsRequest', resp: 'CleanSocialItemsReply' },
    TrustCheckStart: { service: 'RestaurantSocialService', req: 'TrustCheckStartRequest', resp: 'TrustCheckStartReply' },
    TrustCheckDecide: { service: 'RestaurantSocialService', req: 'TrustCheckDecideRequest', resp: 'TrustCheckDecideReply' },
    TrustCheckMarkViewed: { service: 'RestaurantSocialService', req: 'TrustCheckMarkViewedRequest', resp: 'TrustCheckMarkViewedReply' },
    GetStudyCandidates: { service: 'RestaurantStudyService', req: 'GetStudyCandidatesRequest', resp: 'GetStudyCandidatesReply' },
    DispatchStudy: { service: 'RestaurantStudyService', req: 'DispatchStudyRequest', resp: 'DispatchStudyReply' },
    RecallStudy: { service: 'RestaurantStudyService', req: 'RecallStudyRequest', resp: 'RecallStudyReply' },
    PayStudyTuition: { service: 'RestaurantStudyService', req: 'PayStudyTuitionRequest', resp: 'PayStudyTuitionReply' },
    GetStudyDispatches: { service: 'RestaurantStudyService', req: 'GetStudyDispatchesRequest', resp: 'GetStudyDispatchesReply' },
    GetHostLearners: { service: 'RestaurantStudyService', req: 'GetHostLearnersRequest', resp: 'GetHostLearnersReply' },
    PreviewEvictLearner: { service: 'RestaurantStudyService', req: 'PreviewEvictLearnerRequest', resp: 'PreviewEvictLearnerReply' },
    EvictLearner: { service: 'RestaurantStudyService', req: 'EvictLearnerRequest', resp: 'EvictLearnerReply' },
    ExposeLearner: { service: 'RestaurantStudyService', req: 'ExposeLearnerRequest', resp: 'ExposeLearnerReply' },
};

class RestaurantError extends Error {
    code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'RestaurantError';
        this.code = code;
    }
}

function fail(message: string, code = 'RESTAURANT_UNAVAILABLE'): never {
    throw new RestaurantError(code, message);
}

function int64String(value: any): string {
    if (value == null) return '0';
    if (typeof value === 'object' && typeof value.low === 'number' && typeof value.high === 'number') {
        const Long = require('long');
        return Long.fromBits(value.low, value.high, !!value.unsigned).toString();
    }
    if (typeof value === 'string' && /^-?\d+$/.test(value)) return value;
    const n = Number(value);
    return Number.isFinite(n) ? String(Math.trunc(n)) : '0';
}

function int64Number(value: any): number {
    const n = Number(int64String(value));
    return Number.isSafeInteger(n) ? n : 0;
}

/** 递归转换 protobuf 解码消息为 JSON 安全对象（Long → 十进制字符串，bytes → base64）。 */
function plain(value: any): any {
    if (value == null) return value;
    if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
    if (typeof value === 'object' && typeof value.low === 'number' && typeof value.high === 'number') {
        return int64String(value);
    }
    if (Array.isArray(value)) return value.map(plain);
    if (typeof value === 'object') {
        const out: Record<string, any> = {};
        for (const key of Object.keys(value)) {
            const item = value[key];
            if (item === undefined) continue;
            out[key] = plain(item);
        }
        return out;
    }
    return value;
}

function itemDto(item: any) {
    const rawId = item?.id ?? item?.item_id ?? item?.itemId;
    const id = int64String(rawId);
    const numericId = int64Number(rawId);
    const metadata = numericId > 0 ? getItemById(numericId) : undefined;
    return {
        id,
        count: int64String(item?.count),
        name: metadata?.name || '',
        image: numericId > 0 ? (getRestaurantItemImageById(numericId) || getItemImageById(numericId)) : '',
        rarity: Number(metadata?.rarity) || 0,
    };
}

function mapKeyToInt64String(key: any): string {
    const text = String(key ?? '');
    if (/^-?\d+$/.test(text)) return text;
    const chars = [...text];
    if (chars.length === 8) {
        const bytes = chars.map(ch => ch.charCodeAt(0) & 0xff);
        let value = 0n;
        for (let index = 7; index >= 0; index -= 1) value = (value << 8n) | BigInt(bytes[index]);
        return value.toString();
    }
    return int64String(text);
}

function getDishMeta(dishId: any) {
    const numericId = int64Number(dishId);
    return numericId > 0 ? getRestaurantDishById(numericId) : undefined;
}

function normalizeProfile(raw: any) {
    const profile = raw || {};
    return {
        gid: int64String(profile.gid),
        name: String(profile.name || ''),
        avatarUrl: String(profile.avatar_url || ''),
        avatarId: int64String(profile.avatar_id),
        source: Number(profile.source) || 0,
        characterId: int64String(profile.character_id),
    };
}

function normalizeBrief(raw: any) {
    const brief = raw || {};
    return {
        name: String(brief.name || ''),
        level: int64String(brief.level),
        exp: int64String(brief.exp),
        createdAt: int64String(brief.created_at),
        cuisineId: int64String(brief.cuisine_id),
        characterId: int64String(brief.character_id),
        buildLevel: int64String(brief.build_level),
        buildScore: int64String(brief.build_score),
        coin: int64String(brief.coin),
    };
}

function dishSummaryFields(dishId: any) {
    const id = int64String(dishId);
    const meta = getDishMeta(id);
    return {
        dishId: id,
        dishName: meta?.name || '',
        dishIcon: meta?.icon || '',
        dishType: meta?.type || '',
        dishProfit: meta?.profit ?? 0,
        dishExp: meta?.exp ?? 0,
        dishRequiredLevel: meta?.requiredLevel ?? 0,
    };
}

function camelToSnakeKey(key: string): string {
    return key.replace(/[A-Z]/g, ch => `_${ch.toLowerCase()}`);
}

function toSnake(value: any): any {
    if (value == null) return value;
    if (Array.isArray(value)) return value.map(toSnake);
    if (typeof value === 'object') {
        const out: Record<string, any> = {};
        for (const [key, item] of Object.entries(value)) {
            if (item === undefined) continue;
            out[camelToSnakeKey(key)] = toSnake(item);
        }
        return out;
    }
    return value;
}

function requestType(name: string): any {
    const type = types[`Restaurant${name}`];
    if (!type) fail(`缺少餐厅协议类型: ${name}`, 'RESTAURANT_PROTOCOL_MISSING');
    return type;
}

let mutationTail: Promise<any> = Promise.resolve();
function serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = mutationTail.then(operation, operation);
    mutationTail = result.then(() => undefined, () => undefined);
    return result;
}

/** 餐厅是否已创建：与 normalizeRestaurant.exists 使用同一判定。 */
function hasRestaurantData(raw: any): boolean {
    if (!raw || typeof raw !== 'object') return false;
    const profile = raw.profile || {};
    return !!(profile.name || int64Number(profile.created_at) > 0 || Number(raw.status) > 0);
}

/** 解析 PlayerSceneLogin(3) 回包内 restaurant_scene_ext_data 携带的餐厅快照。 */
function extractSceneRestaurant(sceneReply: any): any {
    const raw = sceneReply?.restaurant_scene_ext_data;
    if (!raw || !raw.length) return null;
    try {
        const Ext = types.RestaurantSceneExtData;
        if (!Ext) return null;
        const bytes = raw instanceof Uint8Array ? Buffer.from(raw) : Buffer.from(raw);
        const decoded = Ext.decode(bytes);
        return decoded?.restaurant ? plain(decoded.restaurant) : null;
    } catch {
        return null;
    }
}

let sceneRestaurantSnapshot: any = null;

/**
 * 餐厅属于独立游戏场景（global_scene_id=3）：服务端只在 PlayerSceneLogin(3) 之后返回餐厅数据/接受餐厅操作。
 * 进入前记住原场景（通常是农场 1），执行完恢复；与牧场共用 automation-lock 的全局场景互斥，
 * 避免两个模块同时切场景。恢复失败时重试一次并只记录告警，不主动断线。
 */
async function withRestaurantScene<T>(operation: () => Promise<T>): Promise<T> {
    return runExclusiveAutomationTask('restaurant.scene', async () => {
        const previousScene = Number(network.getUserState()?.globalSceneId) || 1;
        const socket = network.getWs();
        const previousSnapshot = sceneRestaurantSnapshot;
        let switched = false;
        let result: any;
        try {
            if (previousScene !== 3) {
                const sceneReply = await network.loginGameScene(3);
                switched = true;
                // 官方进入餐厅场景时从 PlayerSceneLoginReply.restaurant_scene_ext_data
                // 直接拿餐厅快照；该场景下立即调用 GetRestaurant 可能返回空对象。
                const snapshot = extractSceneRestaurant(sceneReply);
                const hasSnapshot = hasRestaurantData(snapshot);
                sceneRestaurantSnapshot = hasSnapshot ? snapshot : null;
                log('餐厅', `已进入餐厅场景 3（${hasSnapshot ? '使用场景登录快照' : '场景快照无餐厅数据'}）`, {
                    module: 'restaurant', event: 'restaurant_scene_enter', has_snapshot: hasSnapshot,
                });
            }
            result = await operation();
            return result;
        } finally {
            if (switched && network.getWs() === socket) {
                const restoreScene = previousScene || 1;
                let restored = false;
                let lastError: any = null;
                for (let attempt = 0; attempt < 2 && !restored; attempt += 1) {
                    try {
                        await network.loginGameScene(restoreScene);
                        restored = true;
                    } catch (error: any) {
                        lastError = error;
                    }
                }
                if (!restored) {
                    require('../../utils/utils').logWarn('餐厅', `恢复场景 ${restoreScene} 失败：${lastError?.message || lastError}`, {
                        module: 'restaurant', event: 'restaurant_scene_restore',
                    });
                    // 把恢复失败信息带回前端，避免用户在未确认场景状态时误以为操作完全成功。
                    if (result && typeof result === 'object' && !Array.isArray(result)) {
                        Object.assign(result, { sceneRestored: false, refreshRequired: true });
                    }
                }
            }
            sceneRestaurantSnapshot = previousSnapshot;
        }
    }, { skipGap: true });
}

async function callRestaurantAction(actionName: string, payload: any = {}, options: any = {}): Promise<any> {
    const spec = ACTIONS[actionName];
    if (!spec) fail(`不支持的餐厅操作: ${actionName}`, 'RESTAURANT_ACTION_UNKNOWN');
    const Req = requestType(spec.req);
    const Resp = requestType(spec.resp);
    const bodyBytes = Buffer.from(Req.encode(Req.fromObject(payload || {})).finish());
    const { body, meta } = await sendMsgAsync(`${RESTAURANT_PREFIX.slice(0, -1)}.${spec.service}`, actionName, bodyBytes, {
        timeoutMs: options.timeoutMs ?? 20000,
    });
    const errorCode = Number(meta?.error_code ?? 0);
    if (errorCode !== 0) {
        const detail = String(meta?.error_message || '');
        const error = new RestaurantError(
            String(errorCode),
            `${actionName} 被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`,
        );
        throw error;
    }
    return plain(Resp.decode(body));
}

function preparePayload(actionName: string, payload: any): any {
    const input = payload && typeof payload === 'object' ? payload : {};
    if (actionName === 'RestockDish') {
        if (input.all === true || (input.all && typeof input.all === 'object')) return { all: {} };
        const slot = input.slot && typeof input.slot === 'object' ? input.slot : input;
        return toSnake({
            slot: {
                slotId: slot.slotId ?? slot.slot_id,
                dishId: slot.dishId ?? slot.dish_id,
                count: slot.count,
            },
        });
    }
    if (actionName === 'ProcessOrders') {
        return toSnake({
            orders: Array.isArray(input.orders) ? input.orders : [],
            checkoutOrderIds: Array.isArray(input.checkoutOrderIds) ? input.checkoutOrderIds : (Array.isArray(input.checkout_order_ids) ? input.checkout_order_ids : []),
            timestamp: input.timestamp ?? Date.now(),
        });
    }
    return toSnake(input);
}

const READ_ONLY_ACTIONS = new Set([
    'GetAllRecipeProgress', 'GetRestaurant', 'GetRestaurantVisitorView', 'GetLayoutSet', 'GetLayout',
    'GetBuildInventory', 'GetFurnitureLimits', 'GetDecorLevelRewards', 'GetEmployOverview',
    'GetStaffCandidates', 'GetEmploymentRecords', 'GetStudyCandidates', 'GetStudyDispatches', 'GetHostLearners',
]);

/** 统一动作入口：前端手工操作与自动化都复用同一份请求校验。 */
async function operateRestaurant(_accountId: any, action: string, payload: any = {}): Promise<any> {
    const actionName = ACTIONS[action]
        ? action
        : `${String(action || '').charAt(0).toUpperCase()}${String(action || '').slice(1)}`;
    if (actionName !== 'ClaimRestaurantTasks' && actionName !== 'UseRestaurantItem' && !ACTIONS[actionName]) {
        fail(`不支持的餐厅操作: ${action}`, 'RESTAURANT_ACTION_UNKNOWN');
    }
    return withRestaurantScene(async () => {
        if (actionName === 'UseRestaurantItem') {
            return serializeMutation(() => useRestaurantItemInner(payload));
        }
        if (actionName === 'ClaimRestaurantTasks') {
            return serializeMutation(async () => {
                const reply = await readRestaurantTaskInfo();
                const info = reply?.task_info || {};
                const rows = [
                    ...(info.growth_tasks || []),
                    ...(info.daily_tasks || []),
                    ...(info.tasks || []),
                ];
                const ids = rows
                    .filter((task: any) => task?.is_unlocked && !task?.is_claimed
                        && int64Number(task?.total_progress) > 0
                        && int64Number(task?.progress) >= int64Number(task?.total_progress))
                    .map((task: any) => int64String(task?.id))
                    .filter((id: string) => id !== '0');
                if (!ids.length) return { claimedTaskIds: [], items: [] };
                const result = await claimRestaurantTaskIds(ids);
                return { claimedTaskIds: ids, items: result.items, taskInfo: result.taskInfo };
            });
        }
        if (!ACTIONS[actionName]) fail(`不支持的餐厅操作: ${action}`, 'RESTAURANT_ACTION_UNKNOWN');
        const requestPayload = preparePayload(actionName, payload);
        if (READ_ONLY_ACTIONS.has(actionName)) return callRestaurantAction(actionName, requestPayload);
        return serializeMutation(() => callRestaurantAction(actionName, requestPayload));
    });
}

function normalizeRestaurant(raw: any) {
    const restaurant = raw || {};
    const profile = restaurant.profile || {};
    const exists = hasRestaurantData(restaurant);
    const slots: any[] = [];
    const dishSlots = restaurant.dish_slots || {};
    const catalog = getRestaurantCatalog();
    const pushSlots = (list: any[], side: 'main' | 'side') => {
        for (const slot of list || []) {
            const slotId = int64Number(slot.slot_id);
            const dishId = int64String(slot.dish_id);
            const meta = getDishMeta(dishId);
            slots.push({
                slotId,
                side,
                unlocked: !!slot.unlocked,
                slotType: Number(slot.slot_type) || (side === 'side' ? 2 : 1),
                dishId,
                dishName: meta?.name || '',
                dishIcon: meta?.icon || '',
                dishProfit: meta?.profit ?? 0,
                dishExp: meta?.exp ?? 0,
                unlockLevel: Number(catalog?.slotUnlockLevels?.[String(slotId)] || 0),
                remaining: int64String(slot.remaining),
                capacity: int64String(slot.capacity),
            });
        }
    };
    pushSlots(dishSlots.main_slot, 'main');
    pushSlots(dishSlots.side_slot, 'side');
    const nowMs = Date.now();
    const openOrders = (restaurant.open_orders || []).map((order: any) => {
        const main = dishSummaryFields(order.main_dish_id);
        const side = dishSummaryFields(order.side_dish_id);
        return {
            orderId: int64String(order.order_id),
            placeId: int64String(order.place_id),
            mainDishId: main.dishId,
            mainDishName: main.dishName,
            mainDishIcon: main.dishIcon,
            sideDishId: side.dishId,
            sideDishName: side.dishName,
            sideDishIcon: side.dishIcon,
            createdAtMs: int64String(order.created_at_ms),
            checkoutAtMs: int64String(order.checkout_at_ms),
            clientOrderId: int64String(order.client_order_id),
            ready: int64Number(order.checkout_at_ms) > 0 && int64Number(order.checkout_at_ms) <= nowMs,
        };
    });
    const layout = restaurant.layout || {};
    const furnitures = (layout.furnitures || []).map((f: any) => ({
        instanceId: int64String(f.instance_id),
        itemId: int64String(f.item_id),
        name: (() => { const m = getItemById(int64Number(f.item_id)); return m?.name || ''; })(),
        image: (() => { const id = int64Number(f.item_id); return (id > 0 ? getRestaurantItemImageById(id) || getItemImageById(id) : '') || ''; })(),
        level: int64String(f.level),
        placement: plain(f.placement),
        skin: plain(f.skin),
        buffs: plain(f.buffs || []),
    }));
    const tables = furnitures.filter((f: any) => int64Number(f.itemId) === TABLE_FURNITURE_ITEM_ID).map((f: any) => f.instanceId);
    const social = restaurant.social || {};
    const staffs = (restaurant.staffs || []).map((s: any) => ({
        staffId: int64String(s.staff_id),
        profile: plain(s.profile),
        job: Number(s.job) || 0,
        buffs: plain(s.buffs || []),
        endAt: int64String(s.end_at),
        canChangeJob: !!s.can_change_job,
        cfgId: int64String(s.cfg_id),
        trustChecks: plain(s.trust_checks || []),
        employmentId: int64String(s.employment_id),
    }));
    return {
        exists,
        status: Number(restaurant.status) || 0,
        profile: {
            name: String(profile.name || ''),
            level: int64String(profile.level),
            exp: int64String(profile.exp),
            createdAt: int64String(profile.created_at),
            characterId: int64String(profile.character_id),
            renameInfo: plain(profile.rename_info),
        },
        dishSlots: slots,
        openOrders,
        layout: {
            layoutId: int64String(layout.layout_id),
            name: String(layout.name || ''),
            active: !!layout.active,
            hasSavedLayout: !!layout.has_saved_layout,
            lastSaveAt: int64String(layout.last_save_at),
            version: int64String(layout.version),
            furnitures,
            coversCount: (layout.covers || []).length,
            tables,
        },
        expansion: plain(restaurant.expansion),
        score: plain(restaurant.score),
        businessForecast: plain(restaurant.business_forecast),
        social: {
            moochStatus: plain(social.mooch_status),
            trashes: (social.trashes || []).map((trash: any) => ({
                trashId: int64String(trash.trash_id),
                placerGid: int64String(trash.placer_gid),
                item: itemDto(trash.item),
                appearanceId: int64String(trash.appearance_id),
            })),
            socialItems: (social.social_items || []).map((entry: any) => ({
                instanceId: int64String(entry.instance_id),
                itemId: int64String(entry.item_id),
                name: (() => { const m = getItemById(int64Number(entry.item_id)); return m?.name || ''; })(),
                placerGid: int64String(entry.placer_gid),
                expiresAt: int64String(entry.expires_at),
                useConfigId: int64String(entry.use_config_id),
                x: int64String(entry.x),
                y: int64String(entry.y),
                placerAvatarUrl: String(entry.placer_avatar_url || ''),
            })),
            canCleanTrash: !!social.can_clean_trash,
        },
        learners: (restaurant.learners || []).map((learner: any) => ({
            profile: plain(learner.profile),
            dispatchId: int64String(learner.dispatch_id),
            dishId: int64String(learner.dish_id),
            learnedSec: int64String(learner.learned_sec),
            planStudySec: int64String(learner.plan_study_sec),
            protectionEndAt: int64String(learner.protection_end_at),
            exposeThreshold: int64String(learner.expose_threshold),
            exposerGids: plain(learner.exposer_gids || []),
            canExpose: !!learner.can_expose,
            expectedProficiency: int64String(learner.expected_proficiency),
            pendingProficiency: int64String(learner.pending_proficiency),
        })),
        staffs,
    };
}

function normalizeRecipes(raw: any) {
    const overview = raw || {};
    const recipes = Object.entries(overview.recipes || {}).map(([rawKey, entry]: [string, any]) => {
        const entryDishId = int64String(entry?.dish_id);
        const dishId = entryDishId !== '0' ? entryDishId : mapKeyToInt64String(rawKey);
        const meta = getDishMeta(dishId);
        const research = entry?.research_progress || {};
        const trial = entry?.trial_progress || {};
        return {
            dishId,
            dishName: meta?.name || '',
            dishIcon: meta?.icon || '',
            dishType: meta?.type || '',
            dishProfit: meta?.profit ?? 0,
            dishExp: meta?.exp ?? 0,
            dishRequiredLevel: meta?.requiredLevel ?? 0,
            recipeState: Number(entry?.recipe_state) || 0,
            hasRedDot: !!entry?.has_red_dot,
            learnSource: Number(entry?.learn_source) || 0,
            proficiency: int64String(entry?.proficiency),
            researchProgress: entry?.research_progress ? {
                startAtMs: int64String(research.start_at_ms),
                durationMs: int64String(research.duration_ms),
                endAtMs: int64String(research.end_at_ms),
                popupUnshown: !!research.popup_unshown,
            } : null,
            trialProgress: {
                failCount: int64String(trial.fail_count),
                canReveal: !!trial.can_reveal,
                ingredientIds: (trial.ingredient_ids || []).map((id: any) => int64String(id)),
            },
            researchableRedDotViewed: !!entry?.researchable_red_dot_viewed,
        };
    }).sort((a, b) => Number(a.dishId) - Number(b.dishId));
    return {
        cuisineId: int64String(overview.cuisine_id),
        cuisineChangesUsed: Number(overview.cuisine_changes_used) || 0,
        settings: plain(overview.settings),
        recipes,
    };
}

function normalizeStaff(raw: any) {
    const overview = raw || {};
    const employer = overview.employer_state || {};
    const employee = overview.employee_state || {};
    const normalizeEmployment = (e: any) => ({
        employmentId: int64String(e?.employment_id),
        profile: normalizeProfile(e?.profile),
        shop: normalizeBrief(e?.shop),
        buffs: plain(e?.buffs || []),
        startAt: int64String(e?.start_at),
        endAt: int64String(e?.end_at),
        expectWage: int64String(e?.expect_wage),
        actualWage: int64String(e?.actual_wage),
        status: Number(e?.status) || 0,
        workSec: int64String(e?.work_sec),
        reason: Number(e?.reason) || 0,
        trustChecks: plain(e?.trust_checks || []),
        job: Number(e?.job) || 0,
        settledWage: int64String(e?.settled_wage),
    });
    return {
        activeBuffs: plain(overview.active_buffs || []),
        employer: {
            staffs: (employer.staffs || []).map((s: any) => ({
                staffId: int64String(s.staff_id),
                profile: normalizeProfile(s.profile),
                job: Number(s.job) || 0,
                buffs: plain(s.buffs || []),
                endAt: int64String(s.end_at),
                canChangeJob: !!s.can_change_job,
                cfgId: int64String(s.cfg_id),
                trustChecks: plain(s.trust_checks || []),
                employmentId: int64String(s.employment_id),
            })),
            maxStaffs: int64String(employer.max_staffs),
            quotas: (employer.quotas || []).map((q: any) => ({
                job: Number(q.job) || 0,
                count: int64String(q.count),
                max: int64String(q.max),
            })),
        },
        employee: {
            hireState: Number(employee.hire_state) || 0,
            active: (employee.active || []).map(normalizeEmployment),
            history: (employee.history || []).map(normalizeEmployment),
            todayBuffs: plain(employee.today_buffs || []),
            recalculatedAt: getServerTimeSec(),
        },
    };
}

function normalizeStaffCandidates(raw: any) {
    const reply = raw || {};
    const candidates = (reply.candidates || []).map((c: any) => {
        const target = normalizeProfile(c?.target);
        return {
            target,
            source: target.source,
            isFriend: target.source === 2,
            gid: target.gid,
            shop: c?.shop ? normalizeBrief(c.shop) : null,
            employerShop: c?.employer_shop ? normalizeBrief(c.employer_shop) : null,
            buffs: plain(c?.buffs || []),
            state: Number(c?.state) || 0,
            endAt: int64String(c?.end_at),
            hireCosts: (c?.hire_costs || []).map((cost: any) => ({
                tierId: int64String(cost?.tier_id),
                wage: int64String(cost?.wage),
                hireSec: int64String(cost?.hire_sec),
            })).sort((a: any, b: any) => Number(a.tierId) - Number(b.tierId)),
            workingJob: Number(c?.working_job) || 0,
            cfgId: int64String(c?.cfg_id),
            available: (Number(c?.state) || 0) === 1,
        };
    });
    return { candidates };
}

function normalizeGoods(raw: any) {
    const goods = raw || {};
    const itemId = int64String(goods.item_id);
    const numericItemId = int64Number(goods.item_id);
    const meta = numericItemId > 0 ? getItemById(numericItemId) : undefined;
    return {
        goodsId: int64String(goods.id),
        itemId,
        itemCount: int64String(goods.item_count),
        name: meta?.name || '',
        image: numericItemId > 0 ? (getRestaurantItemImageById(numericItemId) || getItemImageById(numericItemId) || '') : '',
        price: int64String(goods.price),
        currencyId: '1034',
        boughtNum: int64String(goods.bought_num),
        limitCount: int64String(goods.limit_count),
        unlocked: !!goods.unlocked,
        owned: !!goods.owned,
        conds: plain(goods.conds || []),
        discountPrice: int64String(goods.discount_price),
    };
}

function normalizeInventory(raw: any) {
    const reply = raw || {};
    const numericMap = (source: any) => {
        const out: Record<string, string> = {};
        for (const [key, value] of Object.entries(source || {})) {
            const id = mapKeyToInt64String(key);
            if (id && id !== '0') out[id] = int64String(value);
        }
        return out;
    };
    const skins = (reply.skin_ids || []).map((rawId: any) => {
        const id = int64String(rawId);
        const numericId = int64Number(rawId);
        return {
            id,
            name: (numericId > 0 ? getItemById(numericId)?.name : '') || '',
            image: numericId > 0 ? (getRestaurantItemImageById(numericId) || getItemImageById(numericId) || '') : '',
        };
    });
    return {
        furnitures: (reply.furnitures || []).map((f: any) => {
            const itemId = int64Number(f.item_id);
            return {
                instanceId: int64String(f.instance_id),
                itemId: int64String(f.item_id),
                name: itemId > 0 ? (getItemById(itemId)?.name || '') : '',
                image: itemId > 0 ? (getRestaurantItemImageById(itemId) || getItemImageById(itemId) || '') : '',
                level: int64String(f.level),
                placement: plain(f.placement),
                skin: plain(f.skin),
                buffs: plain(f.buffs || []),
            };
        }),
        furnitureGoods: (reply.furniture_goods || []).map(normalizeGoods),
        skinGoods: (reply.skin_goods || []).map(normalizeGoods),
        skinIds: (reply.skin_ids || []).map((id: any) => int64String(id)),
        skins,
        limitsByType: numericMap(reply.limit_by_furniture_type),
        ownedByType: numericMap(reply.owned_by_furniture_type),
        redDot: plain(reply.red_dot || {}),
    };
}

async function callItemService(method: string, payload: any = {}, options: any = {}): Promise<any> {
    const Req = method === 'GetBag'
        ? types.GetBagRequest
        : method === 'GetBagTab'
            ? types.GetBagTabRequest
            : types.UseRequest;
    const Resp = method === 'GetBag'
        ? types.GetBagReply
        : method === 'GetBagTab'
            ? types.GetBagTabReply
            : types.UseReply;
    if (!Req || !Resp) fail(`缺少物品协议类型: ${method}`, 'RESTAURANT_PROTOCOL_MISSING');
    const body = Req.encode(Req.fromObject(payload)).finish();
    const { body: replyBody, meta } = await sendMsgAsync('gamepb.itempb.ItemService', method, Buffer.from(body), {
        timeoutMs: options.timeoutMs ?? 20000,
    });
    const errorCode = Number(meta?.error_code ?? 0);
    if (errorCode !== 0) {
        fail(`${method} 被拒绝（code=${errorCode}）`, 'RESTAURANT_ITEM_REJECTED');
    }
    return Resp.decode(replyBody);
}

function isRestaurantWarehouseItem(itemId: any): boolean {
    const meta = getItemById(int64Number(itemId));
    if (!meta) return false;
    const tabs = String(meta.show_tab_ids || '').split(/[;,\s]+/).map(value => value.trim());
    return tabs.includes('10') || [201, 202, 208, 209].includes(Number(meta.type || 0));
}

function normalizeWarehouse(tabsRaw: any, bagRaw: any) {
    const tabs = (tabsRaw?.tabs || []).map((tab: any) => ({
        tabId: int64String(tab.tab_id),
        name: String(tab.tab_name || ''),
        itemCount: int64String(tab.item_count),
        hasRedDot: !!tab.has_red_dot,
    }));
    const items = (bagRaw?.physical_items || [])
        .filter((item: any) => isRestaurantWarehouseItem(item.id))
        .map((item: any) => {
            const numericId = int64Number(item.id);
            const meta = numericId > 0 ? getItemById(numericId) : undefined;
            return {
                ...itemDto(item),
                uid: int64String(item.uid),
                expireTime: int64String(item.expire_time),
                isNew: !!item.is_new,
                locked: !!item.locked,
                type: Number(meta?.type) || 0,
                description: String(meta?.desc || ''),
                effectDesc: String(meta?.effectDesc || ''),
                canUse: meta?.can_use === 1 || meta?.can_use === true,
            };
        });
    return {
        tabs,
        items,
        maxGridNum: int64String(bagRaw?.max_grid_num),
        currGridNum: int64String(bagRaw?.curr_grid_num),
        globalSceneId: int64String(bagRaw?.global_scene_id),
    };
}

async function useRestaurantItemInner(payload: any = {}): Promise<any> {
    const itemId = int64Number(payload.itemId ?? payload.id);
    const count = Math.max(1, int64Number(payload.count ?? 1));
    const uid = int64Number(payload.uid ?? 0);
    if (itemId <= 0) fail('物品参数无效', 'RESTAURANT_ITEM_INVALID');
    const reply = await callItemService('Use', {
        item: { id: toLong(itemId), count: toLong(count), uid: toLong(uid) },
    });
    return plain(reply);
}

function normalizeTasks(raw: any) {
    const info = raw?.task_info || raw || {};
    const normalizeTask = (task: any) => ({
        id: int64String(task.id),
        desc: String(task.desc || ''),
        progress: int64String(task.progress),
        totalProgress: int64String(task.total_progress),
        isClaimed: !!task.is_claimed,
        isUnlocked: !!task.is_unlocked,
        shareMultiple: int64String(task.share_multiple),
        params: plain(task.params || []),
        taskType: Number(task.task_type) || 0,
        group: int64String(task.group),
        condType: int64String(task.cond_type),
        rewards: (task.rewards || []).map(itemDto),
        activityRewards: (task.activity_rewards || []).map(itemDto),
        extraRewards: (task.extra_rewards || []).map(itemDto),
    });
    return {
        growthTasks: (info.growth_tasks || []).map(normalizeTask),
        dailyTasks: (info.daily_tasks || []).map(normalizeTask),
        tasks: (info.tasks || []).map(normalizeTask),
    };
}

function normalizeStudy(dispatchesRaw: any, hostRaw: any) {
    const dispatch = dispatchesRaw || {};
    const host = hostRaw || {};
    return {
        hasRedDot: !!dispatch.has_red_dot,
        dispatches: (dispatch.records || []).map((row: any) => ({
            dispatchId: int64String(row.dispatch_id),
            state: Number(row.state) || 0,
            hostGid: int64String(row.host_gid),
            dishId: int64String(row.dish_id),
            startAt: int64String(row.start_at),
            learnedSec: int64String(row.learned_sec),
            planStudySec: int64String(row.plan_study_sec),
            protectionEndAt: int64String(row.protection_end_at),
            expectedProficiency: int64String(row.expected_proficiency),
            pendingProficiency: int64String(row.pending_proficiency),
            gainedProficiency: int64String(row.gained_proficiency),
            recallReadyAt: int64String(row.recall_ready_at),
            tuition: itemDto(row.tuition),
            endReason: Number(row.end_reason) || 0,
            hostType: Number(row.host_type) || 0,
        })),
        hostLearners: (host.learners || []).map((row: any) => ({
            learner: {
                profile: plain(row.learner?.profile),
                dispatchId: int64String(row.learner?.dispatch_id),
                dishId: int64String(row.learner?.dish_id),
                learnedSec: int64String(row.learner?.learned_sec),
                planStudySec: int64String(row.learner?.plan_study_sec),
                protectionEndAt: int64String(row.learner?.protection_end_at),
                canExpose: !!row.learner?.can_expose,
                expectedProficiency: int64String(row.learner?.expected_proficiency),
                pendingProficiency: int64String(row.learner?.pending_proficiency),
            },
            payableTuition: itemDto(row.payable_tuition),
        })),
        dailyTuitionEarned: itemDto(host.daily_tuition_earned),
        dailyTuitionCap: itemDto(host.daily_tuition_cap),
    };
}

async function safeSection(label: string, operation: () => Promise<any>, errors: Record<string, string>) {
    try {
        return await operation();
    } catch (error: any) {
        errors[label] = String(error?.message || error || '未知错误');
        return null;
    }
}

async function readRestaurantTaskInfoInner(): Promise<any> {
    const Req = types.TaskInfoRequest;
    const Resp = types.TaskInfoReply;
    if (!Req || !Resp) fail('缺少任务协议类型', 'RESTAURANT_PROTOCOL_MISSING');
    const body = Req.encode(Req.fromObject({ global_scene_id: 3 })).finish();
    const { body: replyBody, meta } = await sendMsgAsync('gamepb.taskpb.TaskService', 'TaskInfo', Buffer.from(body), { timeoutMs: 20000 });
    const errorCode = Number(meta?.error_code ?? 0);
    if (errorCode !== 0) fail(`餐厅任务读取失败（code=${errorCode}）`, 'RESTAURANT_TASK_REJECTED');
    return Resp.decode(replyBody);
}

async function readRestaurantTaskInfo(): Promise<any> {
    return withRestaurantScene(() => readRestaurantTaskInfoInner());
}

function isRestaurantNotCreatedError(error: any): boolean {
    const text = `${String(error?.message || error || '')} ${String(error?.errorMessage || '')}`;
    return /餐厅/.test(text) && /(不存在|未创建|未开设|未开启|还没有)/.test(text);
}

async function readRawRestaurantInner(): Promise<any> {
    // 场景登录快照就是当前场景下的完整餐厅快照；优先使用，避免额外触发 GetRestaurant。
    if (hasRestaurantData(sceneRestaurantSnapshot)) return sceneRestaurantSnapshot;
    try {
        const reply = await callRestaurantAction('GetRestaurant', {});
        const raw = reply.restaurant || {};
        return hasRestaurantData(raw) ? raw : (sceneRestaurantSnapshot || raw);
    } catch (error: any) {
        // 未创建餐厅时服务端可能直接拒绝 GetRestaurant；此时返回空快照，让前端展示创建入口。
        if (isRestaurantNotCreatedError(error)) return {};
        throw error;
    }
}

async function readRawRestaurant(): Promise<any> {
    return withRestaurantScene(() => readRawRestaurantInner());
}

async function claimRestaurantTaskIdsInner(ids: string[]): Promise<any> {
    const unique = [...new Set((ids || []).map(id => int64String(id)).filter(id => id !== '0'))];
    if (!unique.length) return { items: [], taskInfo: null };
    const Req = types.BatchClaimTaskRewardRequest;
    const Resp = types.BatchClaimTaskRewardReply;
    if (!Req || !Resp) fail('缺少批量领奖协议类型', 'RESTAURANT_PROTOCOL_MISSING');
    const body = Req.encode(Req.fromObject({ ids: unique, do_shared: false })).finish();
    const { body: replyBody, meta } = await sendMsgAsync('gamepb.taskpb.TaskService', 'BatchClaimTaskReward', Buffer.from(body), { timeoutMs: 20000 });
    const errorCode = Number(meta?.error_code ?? 0);
    if (errorCode !== 0) fail(`餐厅任务领奖被拒绝（code=${errorCode}）`, 'RESTAURANT_TASK_REJECTED');
    const reply = plain(Resp.decode(replyBody));
    return { items: (reply.items || []).map(itemDto), taskInfo: normalizeTasks(reply) };
}

async function claimRestaurantTaskIds(ids: string[]): Promise<any> {
    return withRestaurantScene(() => claimRestaurantTaskIdsInner(ids));
}

function normalizeRestaurantView(view: any): string {
    const value = String(view || 'all').trim().toLowerCase();
    return ['all', 'overview', 'recipes', 'warehouse', 'work', 'decor', 'orders', 'study', 'tasks'].includes(value)
        ? value
        : 'all';
}

async function getRestaurantStateInner(view?: any): Promise<any> {
    const requestedView = normalizeRestaurantView(view);
    const wantsAll = requestedView === 'all' || requestedView === 'overview';
    const wants = (section: string) => wantsAll || requestedView === section;
    const wantsRecipes = wants('recipes');
    const wantsStudy = wants('study') || wantsRecipes;
    const wantsWork = wants('work');
    const wantsDecor = wants('decor');
    const wantsWarehouse = wants('warehouse');
    const wantsTasks = wants('tasks');

    const errors: Record<string, string> = {};
    const rawRestaurant = await safeSection('restaurant', () => readRawRestaurant(), errors);
    const restaurant = rawRestaurant !== null ? normalizeRestaurant(rawRestaurant) : null;
    const state: any = {
        serverTime: getServerTimeSec(),
        view: requestedView,
        restaurant,
    };
    if (wantsRecipes) {
        const recipesRaw = await safeSection('recipes', () => callRestaurantAction('GetAllRecipeProgress', {}), errors);
        state.recipes = recipesRaw ? normalizeRecipes(recipesRaw) : null;
    }
    if (wantsRecipes || wantsStudy) state.catalog = getRestaurantCatalog();
    if (wantsStudy) {
        const dispatchesRaw = await safeSection('studyDispatches', () => callRestaurantAction('GetStudyDispatches', {}), errors);
        const hostLearnersRaw = await safeSection('hostLearners', () => callRestaurantAction('GetHostLearners', {}), errors);
        state.study = (dispatchesRaw || hostLearnersRaw) ? normalizeStudy(dispatchesRaw, hostLearnersRaw) : null;
    }
    if (wantsWork) {
        const staffRaw = await safeSection('staff', () => callRestaurantAction('GetEmployOverview', {}), errors);
        state.staff = staffRaw ? normalizeStaff(staffRaw) : null;
        const staffCandidatesRaw = await safeSection('staffCandidates', () => callRestaurantAction('GetStaffCandidates', {}), errors);
        state.staffCandidates = staffCandidatesRaw ? normalizeStaffCandidates(staffCandidatesRaw) : null;
    }
    if (wantsDecor) {
        const buildInventoryRaw = await safeSection('inventory', () => callRestaurantAction('GetBuildInventory', {}), errors);
        state.inventory = buildInventoryRaw ? normalizeInventory(buildInventoryRaw) : null;
        const limitsRaw = await safeSection('furnitureLimits', () => callRestaurantAction('GetFurnitureLimits', {}), errors);
        state.furnitureLimits = plain(limitsRaw);
        const decorRaw = await safeSection('decorRewards', () => callRestaurantAction('GetDecorLevelRewards', {}), errors);
        state.decorRewards = plain(decorRaw);
    }
    if (wantsWarehouse) {
        state.warehouse = await safeSection('warehouse', async () => {
            const tabs = await callItemService('GetBagTab', { global_scene_id: 3 });
            const bag = await callItemService('GetBag', { global_scene_id: 3 });
            return normalizeWarehouse(tabs, bag);
        }, errors);
    }
    if (wantsTasks) {
        const tasksRaw = await safeSection('tasks', () => readRestaurantTaskInfo(), errors);
        state.tasks = tasksRaw ? normalizeTasks(tasksRaw) : null;
    }
    if (wantsAll) {
        // 全量视图（总览 / 旧接口兼容）：补齐固定字段，保持与旧返回结构一致。
        state.recipes ??= null;
        state.staff ??= null;
        state.staffCandidates ??= null;
        state.inventory ??= null;
        state.warehouse ??= null;
        state.study ??= null;
        state.tasks ??= null;
        state.furnitureLimits ??= null;
        state.decorRewards ??= null;
        state.catalog ??= getRestaurantCatalog();
    }
    state.errors = errors;
    return state;
}

async function getRestaurantState(_accountId?: any, view?: any): Promise<any> {
    return withRestaurantScene(() => getRestaurantStateInner(view));
}

/** 自动补货：背包/金币校验交给服务端，消耗资源由开关控制。 */
async function restockDish(_accountId: any, payload: any = {}) {
    return withRestaurantScene(() => serializeMutation(() => callRestaurantAction('RestockDish', preparePayload('RestockDish', payload))));
}

module.exports = {
    ACTIONS,
    withRestaurantScene,
    TABLE_FURNITURE_ITEM_ID,
    operateRestaurant,
    getRestaurantState,
    getRestaurant: getRestaurantState,
    readRawRestaurant,
    readRestaurantTaskInfo,
    claimRestaurantTaskIds,
    restockDish,
    normalizeRestaurant,
    extractSceneRestaurant,
    hasRestaurantData,
    isRestaurantNotCreatedError,
    normalizeRestaurantView,
    normalizeRecipes,
    normalizeStaff,
    normalizeStaffCandidates,
    normalizeInventory,
    normalizeWarehouse,
    normalizeTasks,
    normalizeStudy,
    itemDto,
    mapKeyToInt64String,
    int64String,
    int64Number,
    plain,
};
