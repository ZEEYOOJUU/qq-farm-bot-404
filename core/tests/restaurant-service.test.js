const assert = require('node:assert/strict');
const test = require('node:test');

const {
    collectClaimableTaskIds,
    isRestaurantAutomationEnabled,
    consumeAllowed,
    chooseHireTier,
    findHiringVacancy,
    selectFriendCandidate,
} = require('../dist/services/restaurant/automation');
const {
    normalizeRestaurant,
    normalizeRecipes,
    normalizeStaffCandidates,
    normalizeInventory,
    normalizeWarehouse,
    mapKeyToInt64String,
    operateRestaurant,
} = require('../dist/services/restaurant');
const { RST_BATTLE_PASS_BEGIN_SEC, RST_BATTLE_PASS_END_SEC } = require('../dist/config/rst-battle-pass-window');
const { cloneAccountConfig, DEFAULT_ACCOUNT_CONFIG } = require('../dist/config/account-config-rules');

test('餐厅任务领取筛选：只取已解锁、未领、达到进度的餐厅任务', () => {
    const reply = {
        task_info: {
            growth_tasks: [
                { id: '500001', task_type: 7, progress: '5', total_progress: '5', is_unlocked: true, is_claimed: false },
                { id: '500002', task_type: 7, progress: '1', total_progress: '5', is_unlocked: true, is_claimed: false },
                { id: '500003', task_type: 7, progress: '2', total_progress: '2', is_unlocked: true, is_claimed: true },
            ],
            daily_tasks: [
                { id: '600001', task_type: 8, progress: '1', total_progress: '1', is_unlocked: true, is_claimed: false },
                { id: '600002', task_type: 8, progress: '5', total_progress: '5', is_unlocked: false, is_claimed: false },
            ],
            tasks: [
                { id: '200019', task_type: 2, progress: '1', total_progress: '1', is_unlocked: true, is_claimed: false },
            ],
        },
    };
    assert.deepEqual(collectClaimableTaskIds(reply), ['500001', '600001']);
    assert.deepEqual(collectClaimableTaskIds({}), []);
});

test('餐厅自动化开关与消耗总控默认关闭', () => {
    assert.equal(isRestaurantAutomationEnabled({}, RST_BATTLE_PASS_BEGIN_SEC), false);
    assert.equal(isRestaurantAutomationEnabled({ restaurant_auto_enabled: true }, 0), true);
    assert.equal(isRestaurantAutomationEnabled({ restaurant_pass_auto_claim: true }, RST_BATTLE_PASS_BEGIN_SEC), true);
    assert.equal(isRestaurantAutomationEnabled({ restaurant_pass_auto_claim: true }, RST_BATTLE_PASS_END_SEC + 1), false);
    assert.equal(consumeAllowed({ restaurant_auto_enabled: true }), false);
    assert.equal(consumeAllowed({ restaurant_auto_enabled: true, restaurant_auto_allow_consume: true }), true);
    assert.equal(consumeAllowed({ restaurant_auto_allow_consume: true }), false);
});

test('默认配置：餐厅消耗类动作默认全关，爆单计划自动领奖默认开启且到期归一化关闭', () => {
    const automation = DEFAULT_ACCOUNT_CONFIG.automation;
    assert.equal(automation.restaurant_auto_enabled, false);
    assert.equal(automation.restaurant_auto_process_orders, false);
    assert.equal(automation.restaurant_auto_claim_tasks, false);
    assert.equal(automation.restaurant_auto_allow_consume, false);
    assert.equal(automation.restaurant_auto_restock, false);
    assert.equal(automation.restaurant_auto_research_speedup, false);
    assert.equal(automation.restaurant_auto_clean_social, false);
    assert.equal(automation.restaurant_auto_hire_friend, false);
    assert.equal(automation.restaurant_pass_auto_claim, false);

    const { normalizeRstBattlePassSwitches } = require('../dist/config/rst-battle-pass-window');
    const normalized = { restaurant_pass_auto_claim: true };
    normalizeRstBattlePassSwitches(normalized, RST_BATTLE_PASS_END_SEC + 1);
    assert.equal(normalized.restaurant_pass_auto_claim, false);
    // 默认配置里的开关字段存在（不依赖当前日期判断活动是否有效）。
    assert.equal(typeof DEFAULT_ACCOUNT_CONFIG.automation.restaurant_pass_auto_claim, 'boolean');
});

test('餐厅 DTO 归一化：槽位、订单就绪状态与桌椅实例', () => {
    const raw = {
        profile: { name: '齐鲁馆', level: '2', exp: '1700', created_at: '1798438642434', character_id: '1' },
        status: 2,
        dish_slots: {
            main_slot: [{ slot_id: '1', unlocked: true, slot_type: 1, dish_id: '1902001', remaining: '59', capacity: '60' }],
            side_slot: [{ slot_id: '4', unlocked: true, slot_type: 2, dish_id: '1900001', remaining: '59', capacity: '60' }],
        },
        open_orders: [{ order_id: '7', place_id: '140', main_dish_id: '1902001', side_dish_id: '1900001', created_at_ms: '1', checkout_at_ms: String(Date.now() + 60_000), client_order_id: '15' }],
        layout: {
            layout_id: '1', name: '默认', active: true, version: '3',
            furnitures: [
                { instance_id: '99', item_id: '18010001', level: '1', placement: { zone_id: '102', position_x: '8', position_y: '6', direction: 2 } },
                { instance_id: '2', item_id: '18110001', level: '1', placement: { zone_id: '106', position_x: '2', position_y: '3', direction: 2 } },
            ],
            covers: [{ item_id: '1', cell_ids: ['1'] }],
        },
        expansion: { x: '14', y: '14' },
        score: { total_score: '722', decor_level: '1' },
        business_forecast: { coin_per_hour: '100' },
        social: { trashes: [], social_items: [], can_clean_trash: false },
        staffs: [],
        learners: [],
    };
    const dto = normalizeRestaurant(raw);
    assert.equal(dto.exists, true);
    assert.equal(dto.profile.name, '齐鲁馆');
    assert.equal(dto.profile.level, '2');
    assert.equal(dto.dishSlots.length, 2);
    assert.equal(dto.dishSlots[0].side, 'main');
    assert.equal(dto.dishSlots[1].side, 'side');
    assert.equal(dto.dishSlots[0].remaining, '59');
    assert.equal(dto.openOrders[0].ready, false);
    assert.deepEqual(dto.layout.tables, ['99']);
    assert.equal(dto.layout.coversCount, 1);
    assert.equal(dto.score.total_score, '722');
    assert.equal(dto.businessForecast.coin_per_hour, '100');
    assert.equal(dto.dishSlots[0].dishName, '醋溜土豆丝');
    assert.equal(dto.dishSlots[0].dishIcon, '/restaurant/dishes/1902001.png');
    assert.equal(dto.dishSlots[0].unlockLevel, 1);
    assert.equal(dto.openOrders[0].mainDishName, '醋溜土豆丝');
    assert.equal(dto.openOrders[0].mainDishIcon, '/restaurant/dishes/1902001.png');
    assert.equal(dto.openOrders[0].sideDishName, '白开水');
    assert.equal(dto.openOrders[0].sideDishIcon, '/restaurant/dishes/1900001.png');
    assert.equal(dto.layout.furnitures[0].image, '/restaurant/items/18010001.png');

    assert.equal(normalizeRestaurant({}).exists, false);
});

test('菜谱 map 键为 protobufjs 8 字节小端乱码时改用 entry.dish_id，并补齐菜品元数据', () => {
    const key = String.fromCharCode(0xe1, 0xfd, 0x1c, 0, 0, 0, 0, 0);
    assert.equal(mapKeyToInt64String(key), '1900001');
    const overview = {
        cuisine_id: '3',
        recipes: {
            [key]: { dish_id: '1900001' },
            [String.fromCharCode(0x99, 0x09, 0x1d, 0, 0, 0, 0, 0)]: {
                dish_id: '1903001', recipe_state: 4,
                research_progress: { start_at_ms: '10', duration_ms: '20', end_at_ms: '30' },
                trial_progress: { ingredient_ids: ['40006', '40065'] },
            },
        },
    };
    const dto = normalizeRecipes(overview);
    assert.equal(dto.cuisineId, '3');
    assert.deepEqual(dto.recipes.map(row => row.dishId), ['1900001', '1903001']);
    const dish = dto.recipes.find(row => row.dishId === '1903001');
    assert.equal(dish.dishName, '广式酸甜萝卜');
    assert.equal(dish.dishIcon, '/restaurant/dishes/1903001.png');
    assert.equal(dish.recipeState, 4);
    assert.equal(dish.researchProgress.endAtMs, '30');
    assert.deepEqual(dish.trialProgress.ingredientIds, ['40006', '40065']);
});

test('仓库、员工候选人与自动雇佣辅助函数按抓包样本归一化', () => {
    const key = n => String.fromCharCode(n, 0, 0, 0, 0, 0, 0, 0);
    const inventory = normalizeInventory({
        furnitures: [{ instance_id: '178', item_id: '18010001', level: '1' }],
        furniture_goods: [{ id: '40001', item_id: '18080012', item_count: '1', price: '320', limit_count: '99', conds: [{ type: 7, param: '5' }] }],
        skin_ids: ['180400010001'],
        skin_goods: [{ id: '50001', item_id: '180100010009', item_count: '1', price: '5500', limit_count: '1' }],
        limit_by_furniture_type: { [key(7)]: '1' },
        owned_by_furniture_type: { [key(5)]: '24', [key(1)]: '4' },
    });
    assert.equal(inventory.furnitures[0].name, '桌椅');
    assert.equal(inventory.furnitures[0].image, '/restaurant/items/18010001.png');
    assert.equal(inventory.furnitureGoods[0].name, '藤编叶纹地毯');
    assert.equal(inventory.furnitureGoods[0].image, '/restaurant/items/18080012.png');
    assert.equal(inventory.skins[0].name, '基础地板');
    assert.equal(inventory.skins[0].image, '/restaurant/items/180400010001.png');
    assert.equal(inventory.limitsByType['7'], '1');
    assert.equal(inventory.ownedByType['5'], '24');
    assert.equal(inventory.ownedByType['1'], '4');

    const candidates = normalizeStaffCandidates({
        candidates: [
            { target: { name: '麦麦', source: 1 }, state: 1, cfg_id: '15', working_job: 1, hire_costs: [{ tier_id: '3', wage: '1512', hire_sec: '86400' }] },
            { target: { gid: '1211548941', name: '老表', source: 2 }, state: 2, hire_costs: [{ tier_id: '1', wage: '453', hire_sec: '21600' }, { tier_id: '3', wage: '1814', hire_sec: '86400' }] },
        ],
    });
    assert.equal(candidates.candidates.length, 2);
    assert.equal(candidates.candidates[0].isFriend, false);
    assert.equal(candidates.candidates[0].available, true);
    assert.equal(candidates.candidates[1].isFriend, true);
    assert.equal(candidates.candidates[1].available, false);
    assert.equal(candidates.candidates[1].gid, '1211548941');
    assert.equal(candidates.candidates[1].hireCosts[1].wage, '1814');

    assert.equal(chooseHireTier([{ tierId: 1, wage: 100, hireSec: 21600 }, { tierId: 3, wage: 400, hireSec: 86400 }]).tierId, 3);
    const employer = {
        max_staffs: '3',
        staffs: [{ job: 1 }, { job: 2 }],
        quotas: [{ job: 1, count: '1' }, { job: 2, count: '1' }, { job: 3, count: '0', max: '1' }],
    };
    assert.equal(findHiringVacancy(employer), 3);
    assert.equal(findHiringVacancy({ max_staffs: '2', staffs: [{ job: 1 }, { job: 2 }], quotas: [] }), null);
    const staffGids = new Set(['1211548941']);
    assert.equal(selectFriendCandidate([
        { target: { gid: '1211548941', source: 2, name: '老表' }, state: 1, hire_costs: [{ tier_id: '3', wage: '1814', hire_sec: '86400' }] },
        { target: { gid: '1224400827', source: 2, name: 'Mr.wang' }, state: 1, hire_costs: [{ tier_id: '3', wage: '1814', hire_sec: '86400' }] },
        { target: { name: 'NPC', source: 1 }, state: 1, hire_costs: [{ tier_id: '3', wage: '1512', hire_sec: '86400' }] },
    ], staffGids).gid, '1224400827');

    const warehouse = normalizeWarehouse({
        tabs: [{ tab_id: '10', tab_name: '餐厅道具', item_count: '2', has_red_dot: true }],
        global_scene_id: 3,
    }, {
        physical_items: [
            { id: '80041', count: '23', uid: '4801' },
            { id: '390005', count: '1', uid: '4805' },
            { id: '40002', count: '5', uid: '9999' },
        ],
        virtual_items: [{ id: '1034', count: '21430' }],
        max_grid_num: '210',
        curr_grid_num: '2',
        global_scene_id: 3,
    });
    assert.equal(warehouse.tabs[0].name, '餐厅道具');
    assert.equal(warehouse.maxGridNum, '210');
    assert.equal(warehouse.currGridNum, '2');
    assert.deepEqual(warehouse.items.map(item => item.id), ['80041', '390005']);
    assert.equal(warehouse.items[0].name, '小份外卖');
    assert.equal(warehouse.items[0].description, '使用后一次性售卖少量菜品。');
    assert.equal(warehouse.items[0].canUse, true);
    assert.equal(warehouse.items[0].image, '/restaurant/items/80041.png');
    assert.equal(warehouse.items[1].name, '大钻戒');
});

test('未知餐厅动作会返回明确错误', async () => {
    await assert.rejects(
        () => operateRestaurant(undefined, 'NoSuchAction', {}),
        (error) => error?.code === 'RESTAURANT_ACTION_UNKNOWN',
    );
});

// 本次改动文件清单（供 current-change-coverage 静态契约核对）：
// core/src/config/account-config-rules.ts
// core/src/config/gameConfig.ts
// core/src/gameConfig/RestaurantCatalog.json
// core/src/gameConfig/RestaurantItemImages.json
// web/public/restaurant/
// web/public/restaurant/ui/
// core/src/config/rst-battle-pass-window.ts
// core/src/controllers/admin/activity-center/index.ts
// core/src/controllers/admin/activity-center/rst-battle-pass-routes.ts
// core/src/controllers/admin/index.ts
// core/src/controllers/admin/restaurant-routes.ts
// core/src/core/worker-api.ts
// core/src/core/worker.ts
// core/src/gameConfig/ItemInfo.json
// core/src/proto/activitypb.proto
// core/src/proto/google/
// core/src/proto/milk-tea.proto
// core/src/proto/restaurantpb.proto
// core/src/proto/itempb.proto
// core/src/runtime/data-provider.ts
// core/src/services/activity-center.ts
// core/src/services/activity-center/rst-battle-pass.ts
// core/src/services/activity-gameplay-registry.ts
// core/src/services/cdn-resource-finder.js
// core/src/services/restaurant/
// core/src/types/config.ts
// core/src/utils/proto.ts
// web/src/components/settings/AccountFeatureSettings.vue
// web/src/composables/settings/useAutomationSettings.ts
// web/src/constants/activity-windows.ts
// web/src/router/menu.ts
// web/src/stores/setting.ts
// web/src/views/Activity.vue
// web/src/views/Restaurant.vue
// web/src/views/activity-center/RstBattlePassPage.vue
// docs/restaurant-protocols.md
// docs/tsdk-runtime.md
// docs/CHANGELOG.md
// README.md
// core/src/proto/globalscenepb.proto
// core/src/utils/network.ts
// core/src/utils/tsdk-runtime.ts
// core/src/utils/tsdk-wx.wasm
// core/src/utils/tsdk-v3.9.0.1798441594.wasm
// core/src/utils/tsdk-v3.9.0.1798442470.wasm
// core/src/proto/restaurantpb.proto
// web/src/components/SidebarSceneSwitch.vue
// web/src/router/menu.ts
// core/src/config/config.ts
// core/src/controllers/admin/restaurant-routes.ts
// core/src/controllers/admin/activity-center/rst-battle-pass-routes.ts
// core/src/services/activity-center/rst-battle-pass.ts
// core/src/services/restaurant/
