const test = require('node:test');
const assert = require('node:assert/strict');

const {
    createTravelLinkageCoordinator,
    pairedTripLeader,
} = require('../dist/services/travel-linkage-coordinator');

function dog(id, rarity, extra = {}) {
    return {
        id: String(id),
        name: rarity >= 4 ? '天工狗' : '普通狗',
        rarity,
        speed: rarity >= 4 ? 500 : 200,
        skills: [],
        kind: rarity >= 4 ? 'tiangong' : 'normal',
        unlocked: true,
        state: 0,
        busy: false,
        resting: false,
        restEndTime: 0,
        restRemainingSec: 0,
        fatigued: false,
        guarding: false,
        ...extra,
    };
}

function idleSnapshot(uid, name, dogs) {
    return {
        identity: { uid, name, platform: 'qq' },
        active: true,
        serverTime: 1796980000,
        trip: { dogId: '', beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false },
        dogs,
        foods: [{
            id: '8010011',
            name: '宠物香肠',
            level: 1,
            rarity: 1,
            owned: 2,
            unlocked: true,
            shop: { goodsId: '30001', price: 10000, currencyId: '1001', currency: '金币' },
        }],
        toys: [],
        invites: {
            sent: [],
            received: [],
            companions: [],
            inviteCode: '',
            inviteOpen: false,
            inviteDeadline: 0,
        },
        automation: { travel_auto_buy_food: false },
    };
}

function createMemoryStore(pair, checkpoint = {}) {
    const state = {
        version: 1,
        pairs: [{ ...pair }],
        checkpoints: {
            [pair.id]: {
                phase: 'idle',
                leaderAccountId: '',
                inviteCode: '',
                invitedAt: 0,
                legKey: '',
                lastCompletedLeg: '',
                lastFriendshipCheckAt: 0,
                lastCheckedAt: 0,
                lastError: '',
                nextCheckAt: 0,
                memberUids: {},
                selectedDogs: {},
                ...checkpoint,
            },
        },
    };
    const clone = value => JSON.parse(JSON.stringify(value));
    return {
        getState: () => clone(state),
        setPairEnabled(id, enabled) {
            const found = state.pairs.find(row => row.id === id);
            if (found) found.enabled = enabled;
        },
        setNextLeader(id, accountId) {
            const found = state.pairs.find(row => row.id === id);
            if (found) found.nextLeaderAccountId = accountId;
        },
        updateCheckpoint(id, patch) {
            state.checkpoints[id] = { ...state.checkpoints[id], ...patch };
        },
        savePair() {},
        addPair(value) {
            state.pairs.push(value);
            state.checkpoints[value.id] = {
                phase: 'idle',
                leaderAccountId: '',
                inviteCode: '',
                invitedAt: 0,
                legKey: '',
                lastCompletedLeg: '',
                lastFriendshipCheckAt: 0,
                lastCheckedAt: 0,
                lastError: '',
                nextCheckAt: 0,
                memberUids: {},
                selectedDogs: {},
            };
        },
        removePair(id) {
            state.pairs = state.pairs.filter(row => row.id !== id);
        },
    };
}

function createHarness(options = {}) {
    const now = options.now || (() => Date.parse('2026-12-16T08:00:00+08:00'));
    const calls = [];
    const snapshots = {
        a: idleSnapshot('10001', '账号A', [dog(90031, 4), dog(90011, 3)]),
        b: idleSnapshot('10002', '账号B', [dog(90021, 4), dog(90003, 3)]),
    };
    const accounts = [
        { id: 'a', name: '账号A', platform: 'qq', gid: '10001' },
        { id: 'b', name: '账号B', platform: options.platformB || 'qq', gid: '10002' },
    ];
    const friendUids = options.friendUids || {
        a: ['10001', '10002'],
        b: ['10001', '10002'],
    };
    const pair = {
        id: 'pair-1',
        name: 'A ↔ B',
        enabled: false,
        members: [
            { accountId: 'a', tiangongDogOrder: [], normalDogOrder: [] },
            { accountId: 'b', tiangongDogOrder: [], normalDogOrder: [] },
        ],
        startLeaderAccountId: 'a',
        nextLeaderAccountId: 'a',
        createdAt: now(),
        updatedAt: now(),
    };
    const store = createMemoryStore(pair);
    let inviteSerial = 0;
    const api = async (accountId, method, ...args) => {
        calls.push([accountId, method, ...args]);
        if (method === 'setTravelLinkageOwned')
            return args[0] === true;
        if (method === 'getFriends')
            return { gameFriends: (friendUids[accountId] || []).map(gid => ({ gid })) };
        if (method === 'getTravelLinkageSnapshot')
            return JSON.parse(JSON.stringify(snapshots[accountId]));
        if (method === 'sendTravelInvite') {
            const target = args[0];
            const code = `invite-${++inviteSerial}`;
            const leader = snapshots[accountId];
            const follower = Object.values(snapshots).find(snapshot => snapshot.identity.uid === target);
            if (!follower)
                throw new Error('target not found');
            leader.invites.inviteCode = code;
            leader.invites.inviteOpen = true;
            leader.invites.sent.push({ uid: follower.identity.uid, state: 1, pending: true, endTime: 0 });
            follower.invites.received.push({ uid: leader.identity.uid, state: 1, inviteCode: code, durationSec: 14400 });
            return { status: 1, inviteCode: code };
        }
        if (method === 'departTravelLinkage') {
            const input = args[0];
            const state = snapshots[accountId];
            if (input.role === 'tiangong') {
                const picked = state.dogs.find(row => row.kind === 'tiangong' && row.state === 0);
                picked.busy = true;
                picked.state = 2;
                state.trip = {
                    dogId: picked.id,
                    beginTime: Math.floor(now() / 1000),
                    endTime: Math.floor(now() / 1000) + 14400,
                    remainingSec: 14400,
                    settlePending: false,
                };
                return { alreadyActive: false, dogId: picked.id, snapshot: state };
            }
            const picked = state.dogs.find(row => row.kind === 'normal' && row.state === 0);
            picked.busy = true;
            picked.state = 2;
            state.trip = {
                dogId: picked.id,
                beginTime: Math.floor(now() / 1000),
                endTime: Math.floor(now() / 1000) + 14400,
                remainingSec: 14400,
                settlePending: false,
            };
            state.invites.companions = [{ uid: input.companionUid, nickname: '领队' }];
            for (const candidate of Object.values(snapshots)) {
                if (candidate.identity.uid === input.companionUid)
                    candidate.invites.companions = [{ uid: state.identity.uid, nickname: '同行者' }];
            }
            return { alreadyActive: false, dogId: picked.id, snapshot: state };
        }
        if (method === 'claimTravelSettle') {
            snapshots[accountId].trip.settlePending = false;
            return {};
        }
        throw new Error(`unexpected ${method}`);
    };
    const coordinator = createTravelLinkageCoordinator({
        callWorkerApi: api,
        getAccounts: () => ({ accounts }),
        getAccountStatus: () => ({ connection: { connected: true } }),
        linkageStore: store,
        log: () => {},
        addAccountLog: () => {},
        now,
        autoSchedule: false,
    });
    return { coordinator, store, snapshots, calls, accounts };
}

test('成功同行一次后才交换领队，并完成 A→B 的下一轮出发', async () => {
    const { coordinator, calls, snapshots } = createHarness();
    await coordinator.enablePair('pair-1');

    await coordinator.reconcilePair('pair-1');
    assert.ok(calls.some(row => row[0] === 'a' && row[1] === 'departTravelLinkage'));
    assert.ok(calls.some(row => row[0] === 'a' && row[1] === 'sendTravelInvite'));

    await coordinator.reconcilePair('pair-1');
    assert.ok(calls.some(row => row[0] === 'b' && row[1] === 'departTravelLinkage'));

    await coordinator.reconcilePair('pair-1');
    assert.equal(snapshots.a.invites.companions[0].uid, '10002');
    assert.equal(snapshots.b.invites.companions[0].uid, '10001');
    assert.equal(coordinator.getOverview().pairs[0].status.code, 'traveling');
    assert.equal(coordinator.getOverview().pairs[0].nextLeaderAccountId, 'a');

    // 两端游历都结束并回来：只有这一轮曾收到“双端确认同行”，才切换到 B 领队。
    for (const snapshot of [snapshots.a, snapshots.b]) {
        for (const currentDog of snapshot.dogs) {
            currentDog.busy = false;
            currentDog.state = 0;
        }
        snapshot.trip = { dogId: '', beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false };
        snapshot.invites.companions = [];
    }
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].nextLeaderAccountId, 'b');

    await coordinator.reconcilePair('pair-1');
    const lastDeparture = calls.filter(row => row[1] === 'departTravelLinkage').at(-1);
    assert.equal(lastDeparture[0], 'b');
    assert.equal(lastDeparture[2].role, 'tiangong');
});

test('天工狗单独出发但对方未加入时不交换领队', async () => {
    const { coordinator, snapshots, calls } = createHarness();
    await coordinator.enablePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    // 只有 A 的天工狗出发并发出邀请，B 从未加入；A 回来后不构成成功同行。
    snapshots.a.dogs[0].busy = false;
    snapshots.a.dogs[0].state = 0;
    snapshots.a.trip = { dogId: '', beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false };
    snapshots.a.invites.sent = [];
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].nextLeaderAccountId, 'a');
    assert.equal(calls.filter(row => row[1] === 'departTravelLinkage').at(-1)[0], 'a');
});

test('已确认同行的两端先后回来时先等待，双方都回来才轮换一次', async () => {
    const { coordinator, snapshots } = createHarness();
    await coordinator.enablePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].status.code, 'traveling');

    // 领队先回来，搭档仍显示旅行中：不能改写成冲突，也不能提前换领队。
    snapshots.a.dogs[0].busy = false;
    snapshots.a.dogs[0].state = 0;
    snapshots.a.trip = { dogId: '', beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false };
    snapshots.a.invites.companions = [];
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].status.code, 'traveling');
    assert.equal(coordinator.getOverview().pairs[0].nextLeaderAccountId, 'a');

    snapshots.b.dogs[1].busy = false;
    snapshots.b.dogs[1].state = 0;
    snapshots.b.trip = { dogId: '', beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false };
    snapshots.b.invites.companions = [];
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].nextLeaderAccountId, 'b');
});

test('已确认同行的联动停用后，旅行自然结束并在重新启用时补做一次轮换', async () => {
    const { coordinator, snapshots } = createHarness();
    await coordinator.enablePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].status.code, 'traveling');

    await coordinator.disablePair('pair-1');
    for (const snapshot of [snapshots.a, snapshots.b]) {
        for (const currentDog of snapshot.dogs) {
            currentDog.busy = false;
            currentDog.state = 0;
        }
        snapshot.trip = { dogId: '', beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false };
        snapshot.invites.companions = [];
    }

    await coordinator.enablePair('pair-1');
    await coordinator.reconcilePair('pair-1');
    assert.equal(coordinator.getOverview().pairs[0].nextLeaderAccountId, 'b');
});

test('同行名单包含第三方或不是天工+普通组合时暂停，不轮换', async () => {
    const a = idleSnapshot('10001', 'A', [dog(90031, 4, { busy: true, state: 2 })]);
    const b = idleSnapshot('10002', 'B', [dog(90003, 3, { busy: true, state: 2 })]);
    a.invites.companions = [{ uid: '99999' }];
    b.invites.companions = [{ uid: '10001' }];
    const paired = pairedTripLeader('a', 'b', a, b);
    assert.equal(paired.valid, false);
    assert.match(paired.reason, /同行名单/);
});

test('不同平台或非双向好友不能启用', async () => {
    const crossPlatform = createHarness({ platformB: 'wx' });
    await assert.rejects(() => crossPlatform.coordinator.enablePair('pair-1'), /同一平台/);

    const oneWay = createHarness({ friendUids: { a: ['10001', '10002'], b: ['10002'] } });
    await assert.rejects(() => oneWay.coordinator.enablePair('pair-1'), /未在 B 的实时好友列表/);
    assert.equal(oneWay.store.getState().pairs[0].enabled, false);
});

test('账号被删除后联动自动关闭并释放占用', async () => {
    const { coordinator, store, accounts, calls } = createHarness();
    await coordinator.enablePair('pair-1');
    accounts.splice(1, 1);
    await coordinator.reconcilePair('pair-1');
    assert.equal(store.getState().pairs[0].enabled, false);
    assert.match(coordinator.getOverview().pairs[0].status.message, /账号已不存在|账号已被删除/);
    assert.ok(calls.some(row => row[0] === 'a' && row[1] === 'setTravelLinkageOwned' && row[2] === false));
});

test('同一账号不能同时加入两个启用中的联动', async () => {
    const { coordinator, store } = createHarness();
    store.addPair({
        id: 'pair-other',
        name: '已有配对',
        enabled: true,
        members: [
            { accountId: 'a', tiangongDogOrder: [], normalDogOrder: [] },
            { accountId: 'other', tiangongDogOrder: [], normalDogOrder: [] },
        ],
        startLeaderAccountId: 'a',
        nextLeaderAccountId: 'a',
        createdAt: Date.now(),
        updatedAt: Date.now(),
    });
    await assert.rejects(() => coordinator.enablePair('pair-1'), /已加入其他启用中的联动/);
    assert.equal(store.getState().pairs[0].enabled, false);
});

test('启用时任一账号已有行程会拒绝，不把普通旅行改造成联动行程', async () => {
    const { coordinator, snapshots, store } = createHarness();
    snapshots.a.dogs[0].busy = true;
    snapshots.a.dogs[0].state = 2;
    snapshots.a.trip = {
        dogId: '90031',
        beginTime: 1796980000,
        endTime: 1796987200,
        remainingSec: 7200,
        settlePending: false,
    };
    await assert.rejects(() => coordinator.enablePair('pair-1'), /都处于空闲状态/);
    assert.equal(store.getState().pairs[0].enabled, false);
});

test('活动结束后加载启用配对会自动关闭持久化开关', async () => {
    const now = () => Date.parse('2027-01-10T00:10:00+08:00');
    const { coordinator, store } = createHarness({ now });
    // 构造“上次退出时仍启用”的历史状态，再由协调器启动入口加载。
    store.setPairEnabled('pair-1', true);
    coordinator.start();
    coordinator.stop();
    assert.equal(store.getState().pairs[0].enabled, false);
    assert.match(coordinator.getOverview().pairs[0].status.message, /自动关闭/);
});

