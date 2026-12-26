const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranch-lab-auto-pure-'));
process.env.FARM_DATA_DIR = tempDataDir;
process.env.FARM_ACCOUNT_ID = 'pure-lab-test';

const {
    RANCH_AUTOMATION_DEFAULTS,
    RANCH_LAB_PLANS,
    RANCH_LAB_BOOK_TARGETS,
    RANCH_LAB_BOOK_SCOPES,
    RANCH_LAB_ANIMAL_OPTIONS,
    RANCH_LAB_PERFECT_SCORE,
    RANCH_LAB_MAX_TIER,
    normalizeRanchSetting,
} = require('../dist/config/ranch-automation');
const { normalizeAccountConfig, DEFAULT_ACCOUNT_CONFIG } = require('../dist/config/account-config-rules');
const lab = require('../dist/services/ranch/lab');
const labAutoState = require('../dist/services/ranch/lab-auto-state');

const CATALOG = [60002, 60003, 60004, 60005];
const IDS = { duck: 60002, goose: 60003, rabbit: 60004, turkey: 60005 };

function makeBook(spec = {}) {
    return {
        animals: CATALOG.map(id => {
            const row = spec[id] || {};
            return {
                animalId: id,
                colors: [1, 2, 3, 4, 5].map(colorId => {
                    const index = colorId - 1;
                    const count = row.counts?.[index] ?? 0;
                    return {
                        colorId,
                        count,
                        collected: count > 0,
                        tier: row.tiers?.[index] ?? 0,
                        score: row.scores?.[index] ?? 0,
                    };
                }),
            };
        }),
    };
}

function allColors(count, tier = 0, score = 0) {
    return { counts: [count, count, count, count, count], tiers: [tier, tier, tier, tier, tier], scores: [score, score, score, score, score] };
}

function select(auto, level = 99, book = makeBook()) {
    return lab.selectLabAutoAnimal(auto, lab.labAnimals(undefined, level), book);
}

test.after(() => fs.rmSync(tempDataDir, { recursive: true, force: true }));

test('培育配置默认值、枚举校验与旧配置迁移', () => {
    assert.deepEqual([...RANCH_LAB_PLANS], ['illustrated', 'fixed', 'profit']);
    assert.deepEqual([...RANCH_LAB_BOOK_TARGETS], ['simple', 'advanced', 'perfect']);
    assert.deepEqual([...RANCH_LAB_BOOK_SCOPES], ['all', 'single']);
    assert.equal(RANCH_LAB_PERFECT_SCORE, 10000);
    assert.equal(RANCH_LAB_MAX_TIER, 5);
    assert.deepEqual(RANCH_LAB_ANIMAL_OPTIONS.map(row => row.value), CATALOG);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_lab_auto, false);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_lab_allow_coupon, false);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_lab_plan, 'illustrated');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_lab_book_target, 'simple');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_lab_book_scope, 'all');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_lab_animal, 0);

    for (const plan of RANCH_LAB_PLANS) assert.equal(normalizeRanchSetting('ranch_lab_plan', plan), plan);
    for (const target of RANCH_LAB_BOOK_TARGETS) assert.equal(normalizeRanchSetting('ranch_lab_book_target', target), target);
    for (const scope of RANCH_LAB_BOOK_SCOPES) assert.equal(normalizeRanchSetting('ranch_lab_book_scope', scope), scope);
    for (const animal of RANCH_LAB_ANIMAL_OPTIONS) assert.equal(normalizeRanchSetting('ranch_lab_animal', animal.value), animal.value);
    assert.equal(normalizeRanchSetting('ranch_lab_animal', 0), 0);
    assert.equal(normalizeRanchSetting('ranch_lab_allow_coupon', true), true);
    for (const bad of ['balance', '', null, 1]) assert.throws(() => normalizeRanchSetting('ranch_lab_plan', bad), /自动培育方案/);
    for (const bad of ['easy', '', null]) assert.throws(() => normalizeRanchSetting('ranch_lab_book_target', bad), /图鉴培育目标/);
    for (const bad of ['some', '', null]) assert.throws(() => normalizeRanchSetting('ranch_lab_book_scope', bad), /图鉴培育范围/);
    for (const bad of [-1, 1.5, 60001, 60006, 'x']) assert.throws(() => normalizeRanchSetting('ranch_lab_animal', bad), /闪耀动物/);
    assert.throws(() => normalizeRanchSetting('ranch_lab_allow_coupon', 'yes'), /布尔值/);

    const migrated = normalizeAccountConfig({ automation: { ranch_lab_auto: true } }, DEFAULT_ACCOUNT_CONFIG, 'stored');
    assert.equal(migrated.automation.ranch_lab_auto, true, '旧账号已有自动培育开关继续保留');
    assert.equal(migrated.automation.ranch_lab_allow_coupon, false, '默认不自动花点券');
    assert.equal(migrated.automation.ranch_lab_plan, 'illustrated');
    assert.equal(migrated.automation.ranch_lab_book_target, 'simple');
    assert.equal(migrated.automation.ranch_lab_book_scope, 'all');
    assert.equal(migrated.automation.ranch_lab_animal, 0);

    const patched = normalizeAccountConfig({
        automation: { ranch_lab_plan: 'fixed', ranch_lab_allow_coupon: true, ranch_lab_animal: 60004, ranch_lab_book_target: 'perfect', ranch_lab_book_scope: 'single' },
    }, DEFAULT_ACCOUNT_CONFIG, 'patch');
    assert.equal(patched.automation.ranch_lab_plan, 'fixed', '非布尔方案字段不能被归一成 true');
    assert.equal(patched.automation.ranch_lab_allow_coupon, true);
    assert.equal(patched.automation.ranch_lab_animal, 60004);
    assert.equal(patched.automation.ranch_lab_book_target, 'perfect');
    assert.equal(patched.automation.ranch_lab_book_scope, 'single');
});

test('培育费用与收益口径：松果/点券档、金券成本只扣一次', () => {
    assert.deepEqual(lab.labCatalogIds(), CATALOG);
    const infoFree = lab.parseLabInfo({ field_1: 0, field_2: 3, field_3: 0, field_4: 3, field_5: 30, reset_time_ms: 1_800_000_000_000 });
    const infoPaid = lab.parseLabInfo({ field_1: 3, field_2: 3, field_3: 0, field_4: 3, field_5: 30, reset_time_ms: 1_800_000_000_000 });
    const infoDone = lab.parseLabInfo({ field_1: 3, field_2: 3, field_3: 3, field_4: 3, field_5: 30, reset_time_ms: 1_800_000_000_000 });
    assert.equal(infoFree.remaining, 6);
    assert.equal(infoPaid.freeRemaining, 0);
    assert.equal(infoPaid.paidRemaining, 3);
    assert.equal(infoDone.remaining, 0);

    const full = lab.labAnimals(infoFree, 99);
    const byId = new Map(full.map(row => [row.id, row]));
    assert.deepEqual(byId.get(IDS.duck).costItems.map(row => [row.id, row.count]), [[1008, '1000'], [1007, '1080']]);
    assert.deepEqual(byId.get(IDS.turkey).costItems.map(row => [row.id, row.count]), [[1008, '1000'], [1007, '5640']]);
    const paid = lab.labAnimals(infoPaid, 99);
    assert.deepEqual(paid[0].costItems.map(row => [row.id, row.count]), [[1002, '30'], [1007, '1080']], '松果次数耗尽后用点券档');
    assert.deepEqual(lab.labAnimals(infoDone, 99)[0].costItems, []);

    const net = (id, key) => byId.get(id).profit[key];
    const expected = [
        [IDS.duck, 1080, 2000, 2160, 920, 1080, 1080],
        [IDS.goose, 2712, 4000, 5424, 1288, 2712, 2712],
        [IDS.rabbit, 4068, 6000, 8136, 1932, 4068, 4068],
        [IDS.turkey, 5640, 6000, 11280, 360, 5640, 5640],
    ];
    for (const [id, cost, cubRevenue, adultRevenue, cubNet, adultNet, best] of expected) {
        assert.deepEqual(byId.get(id).profit, { breedCost: cost, cubRevenue, adultRevenue, cubNet, adultNet, net: best });
        assert.equal(net(id, 'net'), best);
        assert.equal(net(id, 'cubNet'), cubRevenue - cost, '两条路线分别只扣一次金券成本');
        assert.equal(net(id, 'adultNet'), adultRevenue - cost);
    }
});

test('图鉴目标完成判据：简单点亮、高级极曜、完美 10000 分与单只范围', () => {
    const simpleAuto = { ranch_lab_plan: 'illustrated', ranch_lab_book_target: 'simple', ranch_lab_book_scope: 'all', ranch_lab_animal: 0 };
    assert.equal(lab.isLabBookTargetComplete(simpleAuto, makeBook(), CATALOG), false);
    assert.equal(lab.isLabBookTargetComplete(simpleAuto, makeBook({ 60002: allColors(1), 60003: allColors(1), 60004: allColors(1) }), CATALOG), false, '缺一只动物的 5 色不完成');
    assert.equal(lab.isLabBookTargetComplete(simpleAuto, makeBook({ 60002: allColors(1), 60003: allColors(1), 60004: allColors(1), 60005: { counts: [1, 1, 1, 1, 0] } }), CATALOG), false);
    const allSimple = makeBook({ 60002: allColors(1), 60003: allColors(1), 60004: allColors(1), 60005: allColors(1) });
    assert.equal(lab.isLabBookTargetComplete(simpleAuto, allSimple, CATALOG), true);

    const singleAuto = { ...simpleAuto, ranch_lab_book_scope: 'single', ranch_lab_animal: IDS.duck };
    assert.equal(lab.isLabBookTargetComplete(singleAuto, makeBook({ 60002: allColors(1) }), CATALOG), true, '单独指定只看该动物五格');
    assert.equal(lab.isLabBookTargetComplete({ ...singleAuto, ranch_lab_animal: 0 }, makeBook({ 60002: allColors(1) }), CATALOG), false);

    const advancedAuto = { ...simpleAuto, ranch_lab_book_target: 'advanced' };
    assert.equal(lab.isLabBookTargetComplete(advancedAuto, allSimple, CATALOG), false, '只点亮但未极曜不算完成');
    const allAdvanced = makeBook({ 60002: allColors(1, 5), 60003: allColors(1, 5), 60004: allColors(1, 5), 60005: allColors(1, 5) });
    assert.equal(lab.isLabBookTargetComplete(advancedAuto, allAdvanced, CATALOG), true);
    assert.equal(lab.isLabBookTargetComplete(advancedAuto, makeBook({ 60002: allColors(1, 5), 60003: allColors(1, 5), 60004: allColors(1, 5), 60005: { counts: [1, 1, 1, 1, 1], tiers: [5, 5, 5, 5, 4] } }), CATALOG), false);

    const perfectAuto = { ...simpleAuto, ranch_lab_book_target: 'perfect' };
    assert.equal(lab.isLabBookTargetComplete(perfectAuto, makeBook({ 60002: allColors(1, 5, 10000), 60003: allColors(1, 5, 10000), 60004: allColors(1, 5, 10000), 60005: allColors(1, 5, 9999) }), CATALOG), false);
    const allPerfect = makeBook({ 60002: allColors(1, 5, 10000), 60003: allColors(1, 5, 10000), 60004: allColors(1, 5, 10000), 60005: allColors(1, 5, 10000) });
    assert.equal(lab.isLabBookTargetComplete(perfectAuto, allPerfect, CATALOG), true);
    assert.equal(lab.isLabBookTargetComplete(perfectAuto, makeBook({ 60002: { counts: [1, 1, 1, 1, 1], tiers: [5, 5, 5, 5, 5], scores: [10000, 10000, 10000, 10000, 0] } }), CATALOG), false, '未激活色系 score=0 视为未完成');
});

test('方案 1 简单图鉴：layer 降序 → 缺色数降序 → 需求等级/ID；跳过已完成动物', () => {
    const auto = { ranch_lab_plan: 'illustrated', ranch_lab_book_target: 'simple', ranch_lab_book_scope: 'all', ranch_lab_animal: 0 };
    // 火鸡 3 品先于 2 品，即使它只缺 1 色而兔子缺 3 色。
    const book = makeBook({
        60002: { counts: [1, 1, 1, 1, 0] },
        60003: { counts: [1, 1, 1, 1, 0] },
        60004: { counts: [1, 1, 0, 0, 0] },
        60005: { counts: [1, 1, 1, 1, 0] },
    });
    assert.equal(select(auto, 99, book).target.id, IDS.turkey);
    // 火鸡完成后，同层（2 品）的兔子缺 2 色比鹅缺 1 色优先（缺色数优先于需求等级）。
    const noTurkey = makeBook({
        60002: { counts: [1, 1, 1, 1, 0] },
        60003: { counts: [1, 1, 1, 1, 0] },
        60004: { counts: [1, 1, 1, 0, 0] },
        60005: allColors(1),
    });
    assert.equal(select(auto, 99, noTurkey).target.id, IDS.rabbit);
    // 同层且缺色数相同时沿用现有规则：requiredLevel 更高的兔子优先。
    const tie = makeBook({
        60002: { counts: [1, 1, 1, 1, 0] },
        60003: { counts: [1, 1, 1, 1, 0] },
        60004: { counts: [1, 1, 1, 1, 0] },
        60005: allColors(1),
    });
    assert.equal(select(auto, 99, tie).target.id, IDS.rabbit);
    // 已完成动物不参与；只剩锁定动物时无目标。
    assert.equal(select(auto, 99, makeBook({ 60002: allColors(1), 60003: allColors(1), 60004: allColors(1), 60005: { counts: [1, 0, 0, 0, 0] } })).target.id, IDS.turkey);
    const lockedOnly = select(auto, 10, makeBook({ 60002: allColors(1), 60003: allColors(1), 60004: { counts: [1, 0, 0, 0, 0] }, 60005: { counts: [1, 0, 0, 0, 0] } }));
    assert.equal(lockedOnly.target, null);
    assert.match(lockedOnly.reason, /没有已解锁/);
    // 单独指定只看该动物；指定动物尚未解锁时给出原因。
    const single = { ...auto, ranch_lab_book_scope: 'single', ranch_lab_animal: IDS.goose };
    assert.equal(select(single, 99, makeBook({ 60005: allColors(1), 60003: { counts: [1, 0, 0, 0, 0] } })).target.id, IDS.goose, '单独指定不因其它动物更优而切换');
    const lockedSingle = select({ ...single, ranch_lab_animal: IDS.turkey }, 10, makeBook());
    assert.equal(lockedSingle.target, null);
    assert.match(lockedSingle.reason, /尚未解锁/);
    const unset = select({ ...single, ranch_lab_animal: 0 }, 99, makeBook());
    assert.equal(unset.target, null);
    assert.match(unset.reason, /未选择/);
});

test('方案 1 高级图鉴：最低成色升序 → 离极曜总档位差降序 → layer/等级/ID', () => {
    const auto = { ranch_lab_plan: 'illustrated', ranch_lab_book_target: 'advanced', ranch_lab_book_scope: 'all', ranch_lab_animal: 0 };
    // 最低成色都为 3 时，鸭子总缺口 10 大于兔子 7（即使鸭子品阶更低），选鸭。
    const book = makeBook({
        60002: { counts: [1, 1, 1, 1, 1], tiers: [3, 3, 3, 3, 3] },
        60003: { counts: [1, 1, 1, 1, 1], tiers: [4, 4, 4, 4, 4] },
        60004: { counts: [1, 1, 1, 1, 1], tiers: [3, 3, 3, 3, 5] },
        60005: { counts: [1, 1, 1, 1, 1], tiers: [5, 5, 5, 5, 4] },
    });
    assert.equal(select(auto, 99, book).target.id, IDS.duck);
    // 最低成色更低的优先于缺口总和更大的：兔子最低 2 缺口 3，鹅最低 3 缺口 10。
    const minTierFirst = makeBook({
        60002: { counts: [1, 1, 1, 1, 1], tiers: [5, 5, 5, 5, 5] },
        60003: { counts: [1, 1, 1, 1, 1], tiers: [3, 3, 3, 3, 3] },
        60004: { counts: [1, 1, 1, 1, 1], tiers: [2, 5, 5, 5, 5] },
        60005: { counts: [1, 1, 1, 1, 1], tiers: [5, 5, 5, 5, 5] },
    });
    assert.equal(select(auto, 99, minTierFirst).target.id, IDS.rabbit);
    // 完全未激活时最低成色与缺口相同，再按 layer 降序选火鸡。
    assert.equal(select(auto, 99, makeBook()).target.id, IDS.turkey);
    const allMax = makeBook({ 60002: allColors(1, 5), 60003: allColors(1, 5), 60004: allColors(1, 5), 60005: allColors(1, 5) });
    const done = select(auto, 99, allMax);
    assert.equal(done.goalComplete, true);
    assert.equal(done.target, null);
});

test('方案 1 完美图鉴：五色最低分升序 → layer 降序 → 需求等级/ID，未激活按 0 分', () => {
    const auto = { ranch_lab_plan: 'illustrated', ranch_lab_book_target: 'perfect', ranch_lab_book_scope: 'all', ranch_lab_animal: 0 };
    const book = makeBook({
        60002: { counts: [1, 1, 1, 1, 0], scores: [9000, 9000, 9000, 9000, 0] },
        60003: { counts: [1, 1, 1, 1, 1], scores: [500, 8000, 8000, 8000, 8000] },
        60004: { counts: [1, 1, 1, 1, 1], scores: [300, 300, 300, 300, 300] },
        60005: { counts: [1, 1, 1, 1, 1], scores: [700, 700, 700, 700, 700] },
    });
    assert.equal(select(auto, 99, book).target.id, IDS.duck, '未激活色系 0 分最低，优先鸭子');
    const tie = makeBook({
        60002: { counts: [1, 1, 1, 1, 1], scores: [400, 400, 400, 400, 400] },
        60003: { counts: [1, 1, 1, 1, 1], scores: [300, 9000, 9000, 9000, 9000] },
        60004: { counts: [1, 1, 1, 1, 1], scores: [300, 300, 9000, 9000, 9000] },
        60005: { counts: [1, 1, 1, 1, 1], scores: [500, 500, 500, 500, 500] },
    });
    assert.equal(select(auto, 99, tie).target.id, IDS.rabbit, '同为 300 分时 2 品兔子优先于 2 品鹅（需求等级更高）');
    const almost = makeBook({
        60002: { counts: [1, 1, 1, 1, 1], scores: [10000, 10000, 10000, 10000, 10000] },
        60003: { counts: [1, 1, 1, 1, 1], scores: [10000, 10000, 10000, 10000, 9999] },
        60004: { counts: [1, 1, 1, 1, 1], scores: [10000, 10000, 10000, 10000, 10000] },
        60005: { counts: [1, 1, 1, 1, 1], scores: [10000, 10000, 10000, 10000, 10000] },
    });
    assert.equal(select(auto, 99, almost).target.id, IDS.goose, '已完成 10000 分的动物跳过，9999 分仍需培育');
    const allPerfect = makeBook({ 60002: allColors(1, 5, 10000), 60003: allColors(1, 5, 10000), 60004: allColors(1, 5, 10000), 60005: allColors(1, 5, 10000) });
    assert.equal(select(auto, 99, allPerfect).goalComplete, true);
});

test('方案 2 固定培育与方案 3 收益优先：只从已解锁且可培育的动物中选择', () => {
    const fixed = { ranch_lab_plan: 'fixed', ranch_lab_animal: IDS.rabbit };
    const fullBook = makeBook({ 60002: allColors(1, 5, 10000), 60003: allColors(1, 5, 10000), 60004: allColors(1, 5, 10000), 60005: allColors(1, 5, 10000) });
    assert.equal(select(fixed, 99, fullBook).target.id, IDS.rabbit, '方案 2 不因图鉴已满而停止');
    const locked = select(fixed, 10, makeBook());
    assert.equal(locked.target, null);
    assert.match(locked.reason, /尚未解锁/);
    assert.match(select({ ...fixed, ranch_lab_animal: 0 }, 99, makeBook()).reason, /未选择/);

    const profit = { ranch_lab_plan: 'profit', ranch_lab_animal: 0 };
    assert.equal(select(profit, 8, makeBook()).target.id, IDS.duck);
    assert.equal(select(profit, 10, makeBook()).target.id, IDS.goose);
    assert.equal(select(profit, 11, makeBook()).target.id, IDS.rabbit);
    assert.equal(select(profit, 99, makeBook()).target.id, IDS.turkey);
    assert.equal(select(profit, 99, fullBook).target.id, IDS.turkey, '方案 3 图鉴已满也继续选择最高收益');
    assert.equal(select(profit, 99, makeBook()).target.profit.net, 5640);
    const missingProfit = lab.labAnimals(undefined, 99).map(row => ({ ...row, profit: null }));
    assert.match(lab.selectLabAutoAnimal(profit, missingProfit, makeBook()).reason, /收益可计算/);
});

test('随机延迟 1~15 分钟、配置签名与暂停状态生成', () => {
    assert.equal(labAutoState.randomLabJitterMs(() => 0), 60_000);
    assert.equal(labAutoState.randomLabJitterMs(() => 0.999999999), 900_000);
    for (const value of [0.1, 0.5, 0.9]) {
        const jitter = labAutoState.randomLabJitterMs(() => value);
        assert.ok(jitter >= 60_000 && jitter <= 900_000);
    }
    const auto = {
        ...RANCH_AUTOMATION_DEFAULTS, ranch_enabled: true, ranch_own_enabled: true, ranch_lab_auto: true,
    };
    const signature = labAutoState.getLabConfigSignature(auto, CATALOG);
    assert.equal(signature, labAutoState.getLabConfigSignature({ ...auto, ranch_check_minutes: 17, ranch_lab_auto: false }, [...CATALOG].reverse()));
    for (const change of [
        { ranch_lab_plan: 'fixed' }, { ranch_lab_book_target: 'advanced' }, { ranch_lab_book_scope: 'single' },
        { ranch_lab_animal: IDS.rabbit }, { ranch_lab_allow_coupon: true },
    ]) assert.notEqual(labAutoState.getLabConfigSignature({ ...auto, ...change }, CATALOG), signature);
    assert.notEqual(labAutoState.getLabConfigSignature(auto, [...CATALOG, 60006]), signature, '配置新增闪耀动物改变签名');

    const now = 1_000_000;
    const exhausted = labAutoState.buildLabPauseState({
        auto, catalogIds: CATALOG, status: 'exhausted', nowMs: now, serverNowMs: now,
        resetTimeMs: 4_600_000, jitterMs: 300_000,
    });
    assert.equal(exhausted.status, 'exhausted');
    assert.equal(exhausted.resetAtMs, 4_600_000);
    assert.equal(exhausted.pausedUntilMs, 4_900_000, '重置时间 + 随机延迟');
    const missing = labAutoState.buildLabPauseState({
        auto, catalogIds: CATALOG, status: 'exhausted', nowMs: now, serverNowMs: now, resetTimeMs: 0, jitterMs: 120_000,
    });
    assert.equal(missing.resetAtMs, null);
    assert.equal(missing.pausedUntilMs, now + 6 * 60 * 60_000 + 120_000, 'resetTimeMs 缺失每 6 小时 + 随机延迟');
    const past = labAutoState.buildLabPauseState({
        auto, catalogIds: CATALOG, status: 'exhausted', nowMs: now, serverNowMs: now, resetTimeMs: now - 1000, jitterMs: 60_000,
    });
    assert.equal(past.pausedUntilMs, now + 6 * 60 * 60_000 + 60_000, '已过期的重置时间按缺失处理');
    const complete = labAutoState.buildLabPauseState({ auto, catalogIds: CATALOG, status: 'goal_complete', nowMs: now });
    assert.equal(complete.status, 'goal_complete');
    assert.equal(complete.pausedUntilMs, null);
});

test('暂停状态持久化、到期恢复、签名变化恢复与界面状态文案', () => {
    const auto = {
        ...RANCH_AUTOMATION_DEFAULTS, ranch_enabled: true, ranch_own_enabled: true, ranch_lab_auto: true,
        ranch_lab_allow_coupon: true, ranch_lab_plan: 'illustrated',
    };
    const now = 10_000_000;
    const stateFile = path.join(tempDataDir, 'schedule-state.json');
    const exhausted = labAutoState.buildLabPauseState({
        auto, catalogIds: CATALOG, status: 'exhausted', nowMs: now, serverNowMs: now,
        resetTimeMs: now + 3_600_000, jitterMs: 240_000,
    });
    labAutoState.writeLabAutoState(exhausted, stateFile);
    assert.deepEqual(labAutoState.readLabAutoState(stateFile), exhausted);
    assert.deepEqual(labAutoState.getLabAutoPauseInfo(auto, { nowMs: now, catalogIds: CATALOG, stateFile }), {
        status: 'exhausted', paused: true, pausedUntilMs: now + 3_840_000, resetAtMs: now + 3_600_000,
    });
    assert.equal(labAutoState.getLabAutoPauseInfo(auto, { nowMs: now + 3_839_999, catalogIds: CATALOG, stateFile }).paused, true);
    assert.equal(labAutoState.getLabAutoPauseInfo(auto, { nowMs: now + 3_840_000, catalogIds: CATALOG, stateFile }).paused, false, '到点即恢复评估');
    assert.equal(labAutoState.getLabAutoPauseInfo({ ...auto, ranch_lab_book_target: 'advanced' }, { nowMs: now + 1000, catalogIds: CATALOG, stateFile }).paused, false, '切换目标立即恢复');
    assert.equal(labAutoState.getLabAutoPauseInfo({ ...auto, ranch_lab_allow_coupon: false }, { nowMs: now + 1000, catalogIds: CATALOG, stateFile }).paused, false, '切换点券开关立即恢复');
    assert.equal(labAutoState.getLabAutoPauseInfo(auto, { nowMs: now + 1000, catalogIds: [...CATALOG, 60006], stateFile }).paused, false, '配置新增可培育动物立即恢复');
    assert.equal(labAutoState.getLabAutoPauseInfo({ ...auto, ranch_own_enabled: false }, { nowMs: now + 1000, catalogIds: CATALOG, stateFile }).status, 'disabled');

    assert.equal(labAutoState.describeLabAutoState({ ...auto, ranch_lab_auto: false }, { nowMs: now, catalogIds: CATALOG, stateFile }).status, 'off');
    const disabled = labAutoState.describeLabAutoState({ ...auto, ranch_own_enabled: false }, { nowMs: now, catalogIds: CATALOG, stateFile });
    assert.equal(disabled.status, 'disabled');
    assert.equal(disabled.enabled, false);
    const activeView = labAutoState.describeLabAutoState(auto, { nowMs: now + 3_840_000, catalogIds: CATALOG, stateFile });
    assert.equal(activeView.status, 'active');
    assert.equal(activeView.label, '自动培育运行中');
    const waiting = labAutoState.describeLabAutoState(auto, { nowMs: now, catalogIds: CATALOG, stateFile });
    assert.equal(waiting.status, 'waiting_reset');
    assert.equal(waiting.paused, true);
    assert.equal(waiting.pausedUntilMs, now + 3_840_000);

    const complete = labAutoState.buildLabPauseState({ auto, catalogIds: CATALOG, status: 'goal_complete', nowMs: now });
    labAutoState.writeLabAutoState(complete, stateFile);
    assert.equal(labAutoState.getLabAutoPauseInfo(auto, { nowMs: now + 999_999_999, catalogIds: CATALOG, stateFile }).paused, true, '目标完成无到期时间');
    const goalView = labAutoState.describeLabAutoState(auto, { nowMs: now + 999_999_999, catalogIds: CATALOG, stateFile });
    assert.equal(goalView.status, 'goal_complete');
    assert.equal(goalView.label, '目标已完成/休眠');
    assert.equal(labAutoState.getLabAutoPauseInfo({ ...auto, ranch_lab_book_scope: 'single' }, { nowMs: now, catalogIds: CATALOG, stateFile }).paused, false);

    // 默认账号路径按 FARM_DATA_DIR 落盘并校验损坏文件回退为重新评估。
    labAutoState.clearLabAutoState();
    labAutoState.writeLabAutoState(exhausted);
    const accountFile = labAutoState.getLabAutoStateFile();
    assert.ok(accountFile.startsWith(path.join(tempDataDir, 'ranch-lab')));
    assert.equal(labAutoState.readLabAutoState().status, 'exhausted');
    fs.writeFileSync(accountFile, '{bad json');
    assert.equal(labAutoState.readLabAutoState(), null);
    assert.equal(labAutoState.getLabAutoPauseInfo(auto, { nowMs: now, catalogIds: CATALOG }).paused, false);
    labAutoState.clearLabAutoState();
    assert.equal(fs.existsSync(accountFile), false);
});
