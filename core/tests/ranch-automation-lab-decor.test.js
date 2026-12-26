const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranch-lab-auto-test-'));
process.env.FARM_DATA_DIR = tempDataDir;
process.env.FARM_ACCOUNT_ID = 'ranch-lab-auto-test';

function makeBook(options = {}) {
    return {
        complete: options.complete === true,
        completeAt: options.completeAt,
        targets: options.targets || [60005, 60005, 60005, 60004, 60004, 60002],
    };
}

function harness(options = {}) {
    const labAutoState = require('../dist/services/ranch/lab-auto-state');
    labAutoState.clearLabAutoState();
    const clock = { now: Date.parse('2026-12-27T00:00:00+08:00') };
    const auto = {
        ranch_enabled: true,
        ranch_own_enabled: true,
        ranch_lab_auto: true,
        ranch_lab_allow_coupon: true,
        ranch_lab_plan: 'illustrated',
        ranch_lab_book_target: 'simple',
        ranch_lab_book_scope: 'all',
        ranch_lab_animal: 0,
        ranch_decor_place: true,
        ranch_decor_gift: true,
        ranch_check_minutes: 5,
        ...options.auto,
    };
    const book = makeBook(options.book);
    const labState = {
        used: 0,
        freeTotal: 3,
        paidTotal: 3,
        active: true,
        resetTimeMs: clock.now + 3_600_000,
        quoteCount: 0,
        denyQuotes: new Set(options.denyQuotes || []),
    };
    const logs = [];
    const quotes = [];
    const writes = [];
    let bookCalls = 0;
    let labCalls = 0;
    let selectCalls = 0;
    const decorState = {
        placed: [{ slot: 1, name: '火鸡', pendingGifts: 2, nextDropAtMs: 0 }],
        available: [{ uid: 10, tier: 1, score: 100 }, { uid: 11, tier: 3, score: 300 }],
        limit: 3,
    };
    const shineByAnimal = { 60002: 67002, 60003: 67003, 60004: 67004, 60005: 67005 };
    const animals = [60002, 60003, 60004, 60005].map(id => ({
        id,
        shineItemId: shineByAnimal[id],
        available: true,
        requiredLevel: id === 60002 ? 3 : id === 60003 ? 9 : id === 60004 ? 11 : 14,
        layer: id === 60002 ? 1 : id === 60005 ? 3 : 2,
    }));
    const raw = { cells: { facilities: [] }, bag: {} };
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../models/store': { getAutomation: () => auto },
        './transport': { isUnlocked: () => true, inScene: fn => fn({}) },
        './state': { loadRaw: async () => raw, snapshot: () => ({ facilities: [], serverTime: clock.now }), inventory: () => [] },
        './lab-auto-state': labAutoState,
        './lab': {
            labCatalogIds: () => [60002, 60003, 60004, 60005],
            getLabInfo: async () => {
                labCalls++;
                const freeUsed = Math.min(labState.freeTotal, labState.used);
                const paidUsed = Math.max(0, labState.used - labState.freeTotal);
                return {
                    active: labState.active,
                    remaining: labState.freeTotal + labState.paidTotal - labState.used,
                    freeTotal: labState.freeTotal,
                    freeUsed,
                    freeRemaining: labState.freeTotal - freeUsed,
                    paidTotal: labState.paidTotal,
                    paidUsed,
                    paidRemaining: labState.paidTotal - paidUsed,
                    resetTimeMs: labState.resetTimeMs,
                    animals,
                };
            },
            isLabBookTargetComplete: (_auto, currentBook) => currentBook?.complete === true,
            selectLabAutoAnimal: (currentAuto, _animals, currentBook) => {
                selectCalls++;
                if (currentAuto.ranch_lab_plan === 'fixed') {
                    const id = Number(currentAuto.ranch_lab_animal) || 60005;
                    return { target: { id, shineItemId: shineByAnimal[id] }, reason: '' };
                }
                const id = Number(currentBook?.targets?.[labState.used]);
                return id ? { target: { id, shineItemId: shineByAnimal[id] }, reason: '' } : { target: null, reason: 'no target' };
            },
        },
        './book': {
            getGiantBookEntries: async () => [],
            getShinyBook: async () => {
                bookCalls++;
                return book;
            },
        },
        './decor': {
            getRanchDecorPanel: async () => ({
                limit: decorState.limit,
                placedCount: decorState.placed.length,
                placed: decorState.placed.map(entry => ({ ...entry })),
                available: decorState.available.map(entry => ({ ...entry })),
            }),
            sortPlaceCandidates: available => [...available].sort((a, b) => b.tier - a.tier || b.score - a.score),
        },
        './actions': {
            prepareAction: async (action, input) => {
                quotes.push({ action, input });
                if (action === 'research') {
                    labState.quoteCount++;
                    if (labState.denyQuotes.has(labState.quoteCount))
                        throw Object.assign(new Error('培育资源不足'), { code: 'INSUFFICIENT_BALANCE' });
                    return { expected: {}, label: `研究${input.animalId}`, costItems: [], rewards: [{ id: shineByAnimal[input.animalId], count: '1' }], skipped: false, count: 1 };
                }
                if (action === 'placeDecor')
                    return { expected: {}, label: `放置${input.uid}`, costItems: [], rewards: [], skipped: false, count: 1 };
                if (action === 'claimDecorReward')
                    return { expected: {}, label: `领取${input.slot}`, costItems: [], rewards: [{ id: 300001, count: '2' }], skipped: false, count: 1 };
                return { expected: {}, label: action, costItems: [], rewards: [], skipped: true, count: 0 };
            },
            operate: async (action, input) => {
                writes.push({ action, ...input });
                if (action === 'research') {
                    labState.used++;
                    if (book.completeAt !== undefined && labState.used >= book.completeAt) book.complete = true;
                }
                if (action === 'placeDecor') {
                    const uid = Number(input.uid);
                    const picked = decorState.available.find(entry => entry.uid === uid);
                    decorState.available = decorState.available.filter(entry => entry.uid !== uid);
                    decorState.placed.push({ slot: decorState.placed.length + 1, name: '闪耀动物', uid, tier: picked?.tier, pendingGifts: 0 });
                }
                if (action === 'claimDecorReward') {
                    const entry = decorState.placed.find(row => row.slot === input.slot);
                    if (entry) entry.pendingGifts = 0;
                }
                return { status: 'confirmed', costs: [], rewards: [], notice: '' };
            },
        },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': { markTasksChanged() {} },
        './friends': { getInteractionQuotaResetAt: () => 0 },
        '../../utils/utils': {
            log: (...args) => logs.push(args),
            getServerTimeSec: () => clock.now / 1000,
            randomDelay: async () => {},
            formatSystemDateTime24: () => '2026-12-27 01:00:00',
        },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FARM_ACCOUNT_ID: 'ranch-lab-auto-test' } },
        Date: class extends Date {
            constructor(...args) { super(...(args.length ? args : [clock.now])); }
            static now() { return clock.now; }
        },
        Math, JSON, Number, String, Array, Object, Map, Set, Error, Promise,
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return {
        clock, auto, book, labState, logs, quotes, writes, decorState, labAutoState, routine: module.exports,
        counts: () => ({ bookCalls, labCalls, selectCalls }),
        researchIds: () => writes.filter(row => row.action === 'research').map(row => row.animalId),
    };
}

test.after(() => fs.rmSync(tempDataDir, { recursive: true, force: true }));

test('牧场自动化：按最新目标逐次培育，次数用完后暂停查询且不阻塞装扮任务', async () => {
    const h = harness();
    await h.routine.run();
    assert.deepEqual(h.researchIds(), [60005, 60005, 60005, 60004, 60004, 60002]);
    assert.equal(h.labState.used, 6);
    // 初始读一次 + 每次成功培育后重读一次，不再使用旧的固定 6 步内存计划。
    assert.equal(h.counts().labCalls, 7);
    assert.equal(h.counts().bookCalls, 7, '每次培育后都重新读取闪耀图鉴');
    assert.equal(h.counts().selectCalls, 6);
    assert.deepEqual(h.writes.filter(row => row.action === 'placeDecor').map(row => row.uid), [11, 10]);
    assert.deepEqual(h.writes.filter(row => row.action === 'claimDecorReward').map(row => row.slot), [1]);

    const paused = h.labAutoState.readLabAutoState();
    assert.equal(paused.status, 'exhausted');
    const resetAt = h.labState.resetTimeMs;
    assert.equal(paused.resetAtMs, resetAt);
    assert.ok(paused.pausedUntilMs >= resetAt + 60_000);
    assert.ok(paused.pausedUntilMs <= resetAt + 15 * 60_000);

    // 只剩培育任务时不再进入牧场巡查：doneToday=true，下一次唤醒就是重置时间+随机延迟。
    h.auto.ranch_decor_place = false;
    h.auto.ranch_decor_gift = false;
    const pausedState = h.routine.getRoutineState();
    assert.equal(pausedState.doneToday, true);
    assert.equal(pausedState.nextCheckAt, paused.pausedUntilMs);
    const before = h.counts();
    await h.routine.run();
    assert.deepEqual(h.counts(), before, '暂停期间不查询图鉴和培育所');

    h.clock.now = paused.pausedUntilMs;
    h.labState.used = 0;
    h.labState.resetTimeMs = h.clock.now + 3_600_000;
    assert.equal(h.routine.getRoutineState().doneToday, false, '到达暂停截止时间后恢复');
    await h.routine.run();
    assert.equal(h.researchIds().length, 12);
});

test('牧场自动化：关闭点券只用松果三次即暂停，开启点券后取消暂停继续到全部六次', async () => {
    const h = harness({ auto: { ranch_lab_allow_coupon: false, ranch_decor_place: false, ranch_decor_gift: false } });
    await h.routine.run();
    assert.equal(h.researchIds().length, 3);
    assert.equal(h.labState.used, 3);
    const paused = h.labAutoState.readLabAutoState();
    assert.equal(paused.status, 'exhausted');
    assert.equal(h.routine.getRoutineState().doneToday, true);
    assert.equal(h.routine.getRoutineState().nextCheckAt, paused.pausedUntilMs);

    // 仍处于旧的暂停窗口内，仅改变点券开关（配置下发会 resetSchedule）：签名变化立即恢复。
    h.auto.ranch_lab_allow_coupon = true;
    h.routine.resetSchedule();
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.equal(h.researchIds().length, 6);
    assert.equal(h.labState.used, 6);
    assert.equal(h.labAutoState.readLabAutoState().status, 'exhausted');
});

test('牧场自动化：资源不足时只跳过当前培育，不阻塞同轮其他任务，下次巡查从已用次数继续', async () => {
    const h = harness({ denyQuotes: [4] });
    await h.routine.run();
    assert.equal(h.researchIds().length, 3);
    assert.equal(h.labState.used, 3);
    assert.deepEqual(h.writes.filter(row => row.action === 'placeDecor').map(row => row.uid), [11, 10]);
    assert.deepEqual(h.writes.filter(row => row.action === 'claimDecorReward').map(row => row.slot), [1]);
    assert.equal(h.labAutoState.readLabAutoState(), null, '余额不足不是次数用完，不写暂停状态');
    assert.ok(h.logs.some(args => String(args[1] || '').includes('暂未执行')));

    h.labState.denyQuotes.clear();
    h.clock.now += 10 * 60_000;
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.equal(h.researchIds().length, 6);
    assert.equal(h.labState.used, 6);
    assert.equal(h.labAutoState.readLabAutoState().status, 'exhausted');
});

test('牧场自动化：目标完成后进入休眠并停止查询，其它牧场任务仍可运行，切换目标立即恢复', async () => {
    const h = harness({ book: { completeAt: 1 } });
    await h.routine.run();
    assert.deepEqual(h.researchIds(), [60005], '目标达成后不再继续使用剩余次数');
    assert.deepEqual(h.writes.filter(row => row.action === 'placeDecor').map(row => row.uid), [11, 10]);
    const state = h.labAutoState.readLabAutoState();
    assert.equal(state.status, 'goal_complete');
    assert.equal(state.pausedUntilMs, null);
    const before = h.counts();
    await h.routine.run();
    assert.deepEqual(h.counts(), before);
    assert.equal(h.counts().bookCalls, before.bookCalls, '目标已完成/休眠时即使因其它任务进入牧场，也不查询闪耀图鉴');
    assert.equal(h.counts().labCalls, before.labCalls, '目标已完成/休眠时也不查询培育所');

    h.auto.ranch_decor_place = false;
    h.auto.ranch_decor_gift = false;
    assert.equal(h.routine.getRoutineState().doneToday, true);
    assert.equal(h.routine.getRoutineState().nextCheckAt, Infinity);
    h.clock.now += 3 * 86_400_000;
    await h.routine.run();
    assert.equal(h.counts().bookCalls, before.bookCalls, '目标完成后跨天/周刷新也不再查询');

    // 切换目标：配置签名变化立即恢复；当前图鉴对新目标尚未完成。
    h.book.complete = false;
    delete h.book.completeAt;
    h.auto.ranch_lab_book_target = 'advanced';
    h.routine.resetSchedule();
    assert.equal(h.routine.getRoutineState().doneToday, false);
    await h.routine.run();
    assert.equal(h.researchIds().length, 6, '用服务端已用次数继续，不重新从零开始，直到新目标或本周次数耗尽');
    assert.equal(h.labState.used, 6);
});

test('牧场自动化：新功能开关关闭时不发起培育、放置和领取', async () => {
    const h = harness({ auto: { ranch_lab_auto: false, ranch_decor_place: false, ranch_decor_gift: false } });
    await h.routine.run();
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.quotes, []);
});
