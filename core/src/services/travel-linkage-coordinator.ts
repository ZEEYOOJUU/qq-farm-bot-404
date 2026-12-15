import type {
    TravelDogRole,
    TravelLinkageCheckpoint,
    TravelLinkagePair,
    TravelLinkageSnapshot,
} from './travel-linkage-policy';

export {};

const { randomUUID } = require('node:crypto');
const { isTravelActivityActive, TRAVEL_ACTIVITY_BEGIN_SEC, TRAVEL_ACTIVITY_END_SEC } = require('../config/travel-activity-window');
const catalog = require('../activity-data/travel-2026122501.json');
const { getItemById } = require('../config/gameConfig');
const {
    dogRoleOf,
    normalizeIdList,
    planTravelLinkageDeparture,
    snapshotActiveDog,
    snapshotCompanionUids,
    snapshotHasActiveTrip,
} = require('./travel-linkage-policy');

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const TEN_MINUTES_MS = 10 * 60 * 1000;
const FRIENDSHIP_REFRESH_MS = 30 * 60 * 1000;
// 邀请窗口有 60 分钟；一分钟一次既能较快加入，也避免对同一账号持续打网关。
const INVITE_READY_DELAY_MS = 60 * 1000;

interface CoordinatorOptions {
    callWorkerApi: (accountId: string, method: string, ...args: any[]) => Promise<any>;
    getAccounts: () => { accounts: any[] };
    getAccountStatus?: (accountId: string) => any;
    linkageStore: any;
    log?: (tag: string, message: string, meta?: Record<string, any>) => void;
    addAccountLog?: (action: string, message: string, accountId?: string, accountName?: string, extra?: any) => void;
    now?: () => number;
    autoSchedule?: boolean;
}

function text(value: unknown): string {
    return String(value == null ? '' : value).trim();
}

function validUid(value: unknown): boolean {
    return /^[1-9]\d{4,19}$/.test(text(value));
}

function normalizePlatform(value: unknown): string {
    const platform = text(value).toLowerCase();
    return platform === 'wechat' ? 'wx' : platform;
}

function errorMessage(error: any): string {
    return String(error?.errorMessage || error?.message || error || '未知错误');
}

function friendUids(reply: any): Set<string> {
    const list = Array.isArray(reply)
        ? reply
        : (Array.isArray(reply?.friends)
            ? reply.friends
            : (Array.isArray(reply?.gameFriends)
                ? reply.gameFriends
                : (Array.isArray(reply?.game_friends) ? reply.game_friends : [])));
    return new Set(list
        .map((friend: any) => text(friend?.gid ?? friend?.uid))
        .filter(validUid));
}

function activeTripIsLeaderSolo(snapshot: TravelLinkageSnapshot): boolean {
    const dog = snapshotActiveDog(snapshot);
    return !!dog && dog.kind === 'tiangong' && snapshotCompanionUids(snapshot).length === 0;
}

function pairedTripLeader(
    memberA: string,
    memberB: string,
    snapshotA: TravelLinkageSnapshot,
    snapshotB: TravelLinkageSnapshot,
): { valid: boolean; leaderAccountId: string; dogIds: Record<string, string>; reason: string } {
    const dogA = snapshotActiveDog(snapshotA);
    const dogB = snapshotActiveDog(snapshotB);
    const uidA = snapshotA.identity.uid;
    const uidB = snapshotB.identity.uid;
    const companionA = snapshotCompanionUids(snapshotA);
    const companionB = snapshotCompanionUids(snapshotB);
    const companionsMatch = companionA.length === 1 && companionA[0] === uidB
        && companionB.length === 1 && companionB[0] === uidA;
    if (!companionsMatch) {
        return { valid: false, leaderAccountId: '', dogIds: {}, reason: '两端的同行名单不一致，无法确认是本配对' };
    }
    if (!dogA || !dogB || dogA.kind === dogB.kind || !['tiangong', 'normal'].includes(dogA.kind) || !['tiangong', 'normal'].includes(dogB.kind)) {
        return { valid: false, leaderAccountId: '', dogIds: {}, reason: '同行双方的狗不符合“一只天工狗、一只普通狗”' };
    }
    const leaderAccountId = dogA.kind === 'tiangong' ? memberA : memberB;
    return {
        valid: true,
        leaderAccountId,
        dogIds: { [memberA]: String(dogA.id), [memberB]: String(dogB.id) },
        reason: '',
    };
}

function defaultStatus(
    pair: TravelLinkagePair,
    checkpoint: TravelLinkageCheckpoint | undefined,
    activityPhase: 'before' | 'active' | 'ended',
): any {
    if (activityPhase !== 'active') {
        return {
            code: activityPhase === 'before' ? 'activity-not-started' : 'activity-ended',
            label: activityPhase === 'before' ? '活动未开始' : '活动已结束',
            message: activityPhase === 'before'
                ? '到活动开始时间后才能启用，历史配对保留'
                : '联动已自动关闭，历史配对保留',
            lastCheckedAt: checkpoint?.lastCheckedAt || 0,
            nextCheckAt: 0,
        };
    }
    if (!pair.enabled) {
        return {
            code: 'disabled',
            label: '未启用',
            message: checkpoint?.lastError || '启用后才会检查并按服务器状态行动',
            lastCheckedAt: checkpoint?.lastCheckedAt || 0,
            nextCheckAt: 0,
        };
    }
    const phase = checkpoint?.phase || 'idle';
    if (phase === 'traveling') {
        return {
            code: 'traveling',
            label: '同行中',
            message: '两端都已确认同行，等待游历结束',
            leaderAccountId: checkpoint?.leaderAccountId || '',
            lastCheckedAt: checkpoint?.lastCheckedAt || 0,
        };
    }
    if (phase === 'waiting-invite') {
        return {
            code: 'waiting-invite',
            label: '等待同行',
            message: checkpoint?.lastError || '天工狗已出发，等待对方带普通狗加入',
            leaderAccountId: checkpoint?.leaderAccountId || pair.nextLeaderAccountId,
            lastCheckedAt: checkpoint?.lastCheckedAt || 0,
        };
    }
    if (phase === 'blocked') {
        return {
            code: 'blocked',
            label: '等待条件恢复',
            message: checkpoint?.lastError || '当前条件不满足，联动不会绕过后继续',
            leaderAccountId: checkpoint?.leaderAccountId || pair.nextLeaderAccountId,
            lastCheckedAt: checkpoint?.lastCheckedAt || 0,
        };
    }
    return {
        code: 'idle',
        label: '准备下一轮',
        message: checkpoint?.lastError || '正在核对双方狗、好友与行囊状态',
        leaderAccountId: pair.nextLeaderAccountId,
        lastCheckedAt: checkpoint?.lastCheckedAt || 0,
    };
}

function dogCatalog(): any[] {
    return (Array.isArray(catalog.dogs) ? catalog.dogs : []).map((dog: any) => {
        const item: any = getItemById(Number(dog.dog_id)) || {};
        const rarity = Number(item.rarity) || 0;
        return {
            id: String(dog.dog_id),
            name: String(dog.name || ''),
            speed: Number(dog.speed) || 0,
            skills: String(dog.skill_ids || '').split(';').filter(Boolean),
            rarity,
            kind: dogRoleOf(rarity),
        };
    });
}

function createTravelLinkageCoordinator(options: CoordinatorOptions) {
    const now = typeof options.now === 'function' ? options.now : () => Date.now();
    const autoSchedule = options.autoSchedule !== false;
    const timers = new Map<string, any>();
    const running = new Map<string, Promise<any>>();
    const timerDue = new Map<string, number>();
    const ownedAccounts = new Set<string>();
    const connectedAccounts = new Set<string>();
    const lastConnectedUptime = new Map<string, number>();
    let started = false;

    function log(message: string, meta: Record<string, any> = {}): void {
        if (typeof options.log === 'function') {
            options.log('联动', message, { module: 'travel_linkage', event: '宠物旅行联动', ...meta });
        }
    }

    function addLog(pair: TravelLinkagePair, accountId: string, message: string, extra: Record<string, any> = {}): void {
        if (typeof options.addAccountLog !== 'function') return;
        const account = accountList().find(row => row.id === accountId);
        options.addAccountLog('travel_linkage', message, accountId, account?.name || '', { pairId: pair.id, ...extra });
    }

    function accountList(): any[] {
        const data = options.getAccounts();
        return Array.isArray(data?.accounts) ? data.accounts : [];
    }

    function findPair(id: string): TravelLinkagePair {
        const pair = options.linkageStore.getState().pairs.find((item: TravelLinkagePair) => item.id === id);
        if (!pair) throw Object.assign(new Error('联动不存在'), { statusCode: 404 });
        return pair;
    }

    function checkpointOf(id: string): TravelLinkageCheckpoint {
        return options.linkageStore.getState().checkpoints[id] || {};
    }

    function patchCheckpoint(id: string, patch: Partial<TravelLinkageCheckpoint>): void {
        options.linkageStore.updateCheckpoint(id, {
            ...patch,
            lastCheckedAt: now(),
        });
    }

    function clearTimer(id: string): void {
        const timer = timers.get(id);
        if (timer) clearTimeout(timer);
        timers.delete(id);
        timerDue.delete(id);
    }

    function schedulePair(id: string, delayMs: number): void {
        if (!autoSchedule || !started) return;
        const current = options.linkageStore.getState().pairs.find((pair: TravelLinkagePair) => pair.id === id);
        if (!current?.enabled) return;
        clearTimer(id);
        const delay = Math.max(0, Math.min(6 * 60 * 60 * 1000, Math.round(Number(delayMs) || 0)));
        timerDue.set(id, now() + delay);
        const timer = setTimeout(() => {
            timers.delete(id);
            timerDue.delete(id);
            void reconcilePair(id).catch(() => null);
        }, delay);
        timer.unref?.();
        timers.set(id, timer);
    }

    function isOnline(accountId: string): boolean {
        if (typeof options.getAccountStatus !== 'function') return true;
        const status = options.getAccountStatus(accountId);
        return !!status && status.connection?.connected === true;
    }

    async function setOwnership(accountId: string, owned: boolean): Promise<void> {
        if (!accountId) return;
        if (!owned) {
            ownedAccounts.delete(accountId);
            if (!isOnline(accountId)) return;
            try {
                await options.callWorkerApi(accountId, 'setTravelLinkageOwned', false);
            } catch {}
            return;
        }
        if (!isOnline(accountId)) return;
        if (owned && ownedAccounts.has(accountId)) return;
        try {
            await options.callWorkerApi(accountId, 'setTravelLinkageOwned', owned);
            if (owned) ownedAccounts.add(accountId);
            else ownedAccounts.delete(accountId);
        } catch {
            // 写接口会等待正在执行的自动化任务释放锁；离线时等下一次在线唤醒再设置。
        }
    }

    async function releaseOwnership(pair: TravelLinkagePair): Promise<void> {
        await Promise.all(pair.members.map(member => setOwnership(member.accountId, false)));
    }

    async function claimOwnership(pair: TravelLinkagePair): Promise<void> {
        await Promise.all(pair.members.map(member => setOwnership(member.accountId, true)));
    }

    async function readSnapshot(accountId: string): Promise<TravelLinkageSnapshot> {
        return options.callWorkerApi(accountId, 'getTravelLinkageSnapshot');
    }

    function pairMember(pair: TravelLinkagePair, accountId: string): any {
        return pair.members.find(member => member.accountId === accountId);
    }

    function otherMember(pair: TravelLinkagePair, accountId: string): any {
        return pair.members.find(member => member.accountId !== accountId);
    }

    function validatePairAccounts(pair: TravelLinkagePair, forEnable = false): any[] {
        const accounts = accountList();
        const activePairs = options.linkageStore.getState().pairs as TravelLinkagePair[];
        const members = pair.members.map(member => {
            const account = accounts.find(item => String(item.id) === member.accountId);
            if (!account) throw new Error('联动中的账号已不存在');
            return account;
        });
        if (members[0].id === members[1].id) throw new Error('联动不能选择同一个账号两次');
        if (normalizePlatform(members[0].platform) !== normalizePlatform(members[1].platform)) {
            throw new Error('两个账号必须属于同一平台');
        }
        if (forEnable) {
            const duplicate = activePairs.find(other => (
                other.id !== pair.id
                && other.enabled === true
                && other.members.some(member => pair.members.some(own => own.accountId === member.accountId))
            ));
            if (duplicate) throw new Error('其中一个账号已加入其他启用中的联动');
        }
        return members;
    }

    async function verifyMutualFriendship(
        pair: TravelLinkagePair,
        snapshotA: TravelLinkageSnapshot,
        snapshotB: TravelLinkageSnapshot,
        force: boolean,
    ): Promise<void> {
        const cp = checkpointOf(pair.id);
        if (!force && cp.lastFriendshipCheckAt && now() - cp.lastFriendshipCheckAt < FRIENDSHIP_REFRESH_MS) return;
        const a = pair.members[0].accountId;
        const b = pair.members[1].accountId;
        const [friendsA, friendsB] = await Promise.all([
            options.callWorkerApi(a, 'getFriends', true, true),
            options.callWorkerApi(b, 'getFriends', true, true),
        ]);
        if (!friendUids(friendsA).has(snapshotB.identity.uid)) {
            throw new Error('未在 A 的实时好友列表中确认 B');
        }
        if (!friendUids(friendsB).has(snapshotA.identity.uid)) {
            throw new Error('未在 B 的实时好友列表中确认 A');
        }
        patchCheckpoint(pair.id, { lastFriendshipCheckAt: now() });
    }

    function checkIdentityAndActivity(pair: TravelLinkagePair, snapshots: TravelLinkageSnapshot[], accounts: any[]): void {
        for (const snapshot of snapshots) {
            if (!validUid(snapshot.identity.uid)) throw new Error('账号尚未取得有效的游戏 UID');
            if (snapshot.active !== true) throw new Error('当前不在川蜀纪行活动有效期内');
        }
        const platformA = normalizePlatform(accounts[0].platform);
        const platformB = normalizePlatform(accounts[1].platform);
        const identityPlatformA = normalizePlatform(snapshots[0].identity.platform);
        const identityPlatformB = normalizePlatform(snapshots[1].identity.platform);
        if (platformA !== platformB || (identityPlatformA && identityPlatformA !== platformA) || (identityPlatformB && identityPlatformB !== platformB)) {
            throw new Error('两个账号的运行平台不一致，或登录身份与账号记录不一致');
        }
        for (let index = 0; index < pair.members.length; index += 1) {
            const storedGid = text(accounts[index].gid);
            if (storedGid && storedGid !== snapshots[index].identity.uid) {
                throw new Error('账号的登录 UID 与配对时记录不一致，需要重新确认配对');
            }
        }
    }

    function eachMemberHasBothRoles(pair: TravelLinkagePair, snapshots: TravelLinkageSnapshot[]): void {
        for (let index = 0; index < snapshots.length; index += 1) {
            const owned = snapshots[index].dogs.filter(dog => dog.unlocked === true);
            if (!owned.some(dog => dog.kind === 'tiangong')) {
                const account = accountList().find(row => row.id === pair.members[index].accountId);
                throw new Error(`${account?.name || pair.members[index].accountId} 没有已拥有的天工狗`);
            }
            if (!owned.some(dog => dog.kind === 'normal')) {
                const account = accountList().find(row => row.id === pair.members[index].accountId);
                throw new Error(`${account?.name || pair.members[index].accountId} 没有已拥有的普通狗`);
            }
        }
    }

    function travelRetryDelay(snapshots: TravelLinkageSnapshot[]): number {
        const remaining = snapshots
            .map(snapshot => Number(snapshot.trip?.remainingSec) || 0)
            .filter(value => value > 0);
        if (!remaining.length) return INVITE_READY_DELAY_MS;
        return Math.min(TEN_MINUTES_MS, Math.max(INVITE_READY_DELAY_MS, Math.min(...remaining) * 1000 + 30 * 1000));
    }

    function setBlocked(pair: TravelLinkagePair, message: string, retryMs = TEN_MINUTES_MS, leaderAccountId = ''): void {
        patchCheckpoint(pair.id, {
            phase: 'blocked',
            leaderAccountId: leaderAccountId || pair.nextLeaderAccountId,
            lastError: message,
            nextCheckAt: now() + retryMs,
        });
        log(message, { pairId: pair.id, result: 'waiting' });
        schedulePair(pair.id, retryMs);
    }

    function preferredDogs(pair: TravelLinkagePair, accountId: string, role: TravelDogRole): string[] {
        const member = pairMember(pair, accountId);
        return normalizeIdList(role === 'tiangong' ? member?.tiangongDogOrder : member?.normalDogOrder);
    }

    async function claimPendingSettlements(pair: TravelLinkagePair, snapshots: TravelLinkageSnapshot[]): Promise<TravelLinkageSnapshot[]> {
        const next = [...snapshots];
        for (let index = 0; index < pair.members.length; index += 1) {
            if (!next[index].trip.settlePending) continue;
            const accountId = pair.members[index].accountId;
            await options.callWorkerApi(accountId, 'claimTravelSettle');
            next[index] = await readSnapshot(accountId);
            if (next[index].trip.settlePending) {
                throw new Error('上一趟游历结算领取后仍处于待领取状态');
            }
        }
        return next;
    }

    async function sendInvite(
        pair: TravelLinkagePair,
        leaderAccountId: string,
        followerAccountId: string,
        followerUid: string,
        leaderSnapshot: TravelLinkageSnapshot,
    ): Promise<void> {
        if (!findPair(pair.id).enabled) return;
        const cp = checkpointOf(pair.id);
        const alreadySent = leaderSnapshot.invites.sent.find(row => row.uid === followerUid);
        if (alreadySent?.pending || (cp.inviteCode && leaderSnapshot.invites.inviteCode === cp.inviteCode && now() - cp.invitedAt < FIVE_MINUTES_MS)) {
            schedulePair(pair.id, INVITE_READY_DELAY_MS);
            return;
        }
        if (cp.invitedAt && now() - cp.invitedAt < FIVE_MINUTES_MS) {
            schedulePair(pair.id, INVITE_READY_DELAY_MS);
            return;
        }
        patchCheckpoint(pair.id, {
            phase: 'waiting-invite',
            leaderAccountId,
            inviteCode: leaderSnapshot.invites.inviteCode || cp.inviteCode || '',
            invitedAt: now(),
            lastError: '天工狗已出发，正在邀请搭档',
        });
        try {
            const reply = await options.callWorkerApi(leaderAccountId, 'sendTravelInvite', followerUid);
            patchCheckpoint(pair.id, {
                phase: 'waiting-invite',
                leaderAccountId,
                inviteCode: text(reply?.inviteCode) || leaderSnapshot.invites.inviteCode || cp.inviteCode || '',
                invitedAt: now(),
                lastError: '等对方带普通狗加入',
            });
            log('已发出联动同行邀请', { pairId: pair.id, leaderAccountId, followerAccountId, result: 'ok' });
            addLog(pair, leaderAccountId, '已向联动账号发出同行邀请', { result: 'ok' });
        } catch (error: any) {
            // 不把异常当作“一定未发出”；下一轮先回读邀请与行程，再决定是否补发。
            patchCheckpoint(pair.id, {
                phase: 'waiting-invite',
                leaderAccountId,
                invitedAt: now(),
                lastError: `邀请响应未确认：${errorMessage(error)}`,
            });
        }
        schedulePair(pair.id, INVITE_READY_DELAY_MS);
    }

    async function tryJoinFollower(
        pair: TravelLinkagePair,
        leaderAccountId: string,
        followerAccountId: string,
        leaderSnapshot: TravelLinkageSnapshot,
        followerSnapshot: TravelLinkageSnapshot,
    ): Promise<boolean> {
        const leaderUid = leaderSnapshot.identity.uid;
        const invite = followerSnapshot.invites.received.find(row => (
            row.uid === leaderUid
            && Number(row.state) === 1
            && !!row.inviteCode
            && (!leaderSnapshot.invites.inviteCode || row.inviteCode === leaderSnapshot.invites.inviteCode)
        ));
        if (!invite) return false;
        if (!findPair(pair.id).enabled) return true;

        const follower = pairMember(pair, followerAccountId);
        const plan = planTravelLinkageDeparture(followerSnapshot, 'normal', follower?.normalDogOrder || []);
        if (!plan.ok) {
            setBlocked(pair, `搭档暂时不能加入：${plan.reason}`, Math.max(INVITE_READY_DELAY_MS, plan.waitingMs), leaderAccountId);
            return true;
        }

        patchCheckpoint(pair.id, {
            phase: 'waiting-invite',
            leaderAccountId,
            inviteCode: invite.inviteCode,
            lastError: `正在由搭档带普通狗「${leaderSnapshot.dogs.find(dog => dog.id === plan.plan?.dogId)?.name || plan.plan?.dogId}」加入`,
        });
        let joinDelayMs = 15 * 1000;
        try {
            await options.callWorkerApi(followerAccountId, 'departTravelLinkage', {
                role: 'normal',
                companionUid: leaderUid,
                inviteCode: invite.inviteCode,
                preferredDogs: follower?.normalDogOrder || [],
            });
            patchCheckpoint(pair.id, {
                phase: 'waiting-invite',
                leaderAccountId,
                selectedDogs: {
                    ...checkpointOf(pair.id).selectedDogs,
                    [followerAccountId]: plan.plan?.dogId || '',
                },
                lastError: '同行出发已提交，等待两端回读确认',
            });
            addLog(pair, followerAccountId, `带普通狗加入同行邀请`, {
                dogId: plan.plan?.dogId || '',
                result: 'ok',
            });
        } catch (error: any) {
            joinDelayMs = INVITE_READY_DELAY_MS;
            patchCheckpoint(pair.id, {
                phase: 'waiting-invite',
                leaderAccountId,
                lastError: `搭档加入未确认：${errorMessage(error)}`,
            });
        }
        schedulePair(pair.id, joinDelayMs);
        return true;
    }

    async function reconcileActive(
        pair: TravelLinkagePair,
        snapshots: TravelLinkageSnapshot[],
    ): Promise<any> {
        const [snapshotA, snapshotB] = snapshots;
        const memberA = pair.members[0].accountId;
        const memberB = pair.members[1].accountId;
        const activeA = snapshotHasActiveTrip(snapshotA);
        const activeB = snapshotHasActiveTrip(snapshotB);

        if (activeA && activeB) {
            const paired = pairedTripLeader(memberA, memberB, snapshotA, snapshotB);
            if (!paired.valid) {
                // 已经完成过一次双端确认的同行不能被后续短暂的状态缺字段“降级”成冲突；
                // 等两端都回来后仍只按那一次确认轮换。
                if (checkpointOf(pair.id).phase === 'traveling') {
                    patchCheckpoint(pair.id, {
                        lastError: '同行已确认，等待两端完成本次行程',
                        nextCheckAt: now() + INVITE_READY_DELAY_MS,
                    });
                    schedulePair(pair.id, INVITE_READY_DELAY_MS);
                    return { ok: true, phase: 'traveling' };
                }
                setBlocked(pair, paired.reason, TEN_MINUTES_MS);
                return { ok: false, reason: paired.reason };
            }
            const leaderSnapshot = paired.leaderAccountId === memberA ? snapshotA : snapshotB;
            const leaderDog = snapshotActiveDog(leaderSnapshot);
            const legKey = `${paired.leaderAccountId}:${leaderDog?.id || ''}:${Number(leaderSnapshot.trip.beginTime) || 0}`;
            const cp = checkpointOf(pair.id);
            patchCheckpoint(pair.id, {
                phase: 'traveling',
                leaderAccountId: paired.leaderAccountId,
                legKey,
                selectedDogs: paired.dogIds,
                memberUids: {
                    [memberA]: snapshotA.identity.uid,
                    [memberB]: snapshotB.identity.uid,
                },
                lastError: '',
                nextCheckAt: now() + travelRetryDelay(snapshots),
            });
            if (cp.phase !== 'traveling' || cp.legKey !== legKey) {
                log('两端已确认同行，开始等待本次游历结束', {
                    pairId: pair.id,
                    leaderAccountId: paired.leaderAccountId,
                    result: 'ok',
                });
                addLog(pair, paired.leaderAccountId, '天工狗与搭档普通狗已确认同行', {
                    result: 'ok',
                    dogs: paired.dogIds,
                });
            }
            schedulePair(pair.id, travelRetryDelay(snapshots));
            return { ok: true, phase: 'traveling' };
        }

        // 同行双方可能不会在同一秒从“旅行中”变为空闲。已经确认过的同行轮次
        // 只要还有一端未回来就继续等待，不能把另一端先回来误判成新冲突并丢掉轮换记录。
        if (checkpointOf(pair.id).phase === 'traveling') {
            patchCheckpoint(pair.id, {
                lastError: activeA ? '领队已归来，等待搭档也完成本次同行' : '搭档已归来，等待领队也完成本次同行',
                nextCheckAt: now() + INVITE_READY_DELAY_MS,
            });
            schedulePair(pair.id, INVITE_READY_DELAY_MS);
            return { ok: true, phase: 'traveling' };
        }

        if (activeA === activeB) {
            return { ok: true, phase: 'idle' };
        }

        const leaderAccountId = activeA ? memberA : memberB;
        const followerAccountId = activeA ? memberB : memberA;
        const leaderSnapshot = activeA ? snapshotA : snapshotB;
        const followerSnapshot = activeA ? snapshotB : snapshotA;
        const activeCompanions = snapshotCompanionUids(leaderSnapshot);
        if (activeCompanions.includes(followerSnapshot.identity.uid)) {
            patchCheckpoint(pair.id, {
                phase: 'waiting-invite',
                leaderAccountId: pair.nextLeaderAccountId || pair.startLeaderAccountId,
                lastError: '一端已读到同行名单，正在等待另一端状态同步',
                nextCheckAt: now() + INVITE_READY_DELAY_MS,
            });
            schedulePair(pair.id, INVITE_READY_DELAY_MS);
            return { ok: true, phase: 'waiting-invite' };
        }
        const expectedLeader = checkpointOf(pair.id).leaderAccountId || pair.nextLeaderAccountId || pair.startLeaderAccountId;
        if (leaderAccountId !== expectedLeader || !activeTripIsLeaderSolo(leaderSnapshot)) {
            const reason = leaderAccountId !== expectedLeader
                ? '实际领队与已记录的下一轮领队不一致，已暂停避免重复轮换'
                : '当前行程不是预期的“天工狗单独出发且尚未同行”，联动不会接管其他行程';
            setBlocked(pair, reason, TEN_MINUTES_MS, expectedLeader);
            return { ok: false, reason };
        }

        if (!leaderSnapshot.invites.inviteOpen) {
            setBlocked(
                pair,
                '本次邀请窗口已经结束，等待天工狗归来后仍由本账号重试，不交换领队',
                travelRetryDelay([leaderSnapshot]),
                leaderAccountId,
            );
            return { ok: false, reason: 'invite-window-closed' };
        }

        const leaderDog = snapshotActiveDog(leaderSnapshot);
        patchCheckpoint(pair.id, {
            phase: 'waiting-invite',
            leaderAccountId,
            selectedDogs: {
                [leaderAccountId]: String(leaderDog?.id || ''),
            },
            memberUids: {
                [memberA]: snapshotA.identity.uid,
                [memberB]: snapshotB.identity.uid,
            },
            lastError: '等待搭档带普通狗加入',
            nextCheckAt: now() + INVITE_READY_DELAY_MS,
        });

        const joinedOrAttempted = await tryJoinFollower(
            pair,
            leaderAccountId,
            followerAccountId,
            leaderSnapshot,
            followerSnapshot,
        );
        if (joinedOrAttempted) return { ok: true, phase: 'waiting-invite' };

        await sendInvite(
            pair,
            leaderAccountId,
            followerAccountId,
            followerSnapshot.identity.uid,
            leaderSnapshot,
        );
        return { ok: true, phase: 'waiting-invite' };
    }

    async function reconcileIdle(
        pair: TravelLinkagePair,
        snapshots: TravelLinkageSnapshot[],
        forceFriendship: boolean,
    ): Promise<any> {
        let [snapshotA, snapshotB] = snapshots;
        let checkpoint = checkpointOf(pair.id);

        if (checkpoint.phase === 'traveling') {
            const follower = otherMember(pair, checkpoint.leaderAccountId);
            if (checkpoint.legKey && checkpoint.lastCompletedLeg !== checkpoint.legKey && follower) {
                options.linkageStore.setNextLeader(pair.id, follower.accountId);
                patchCheckpoint(pair.id, {
                    phase: 'idle',
                    lastCompletedLeg: checkpoint.legKey,
                    invitedAt: 0,
                    inviteCode: '',
                    lastError: '',
                });
                log('本次同行结束，已交换下一轮领队', {
                    pairId: pair.id,
                    previousLeader: checkpoint.leaderAccountId,
                    nextLeader: follower.accountId,
                    result: 'ok',
                });
                addLog(pair, follower.accountId, '本轮同行结束，下一次改由本账号带天工狗出发', { result: 'ok' });
                checkpoint = checkpointOf(pair.id);
            }
            schedulePair(pair.id, 2 * 1000);
            return { ok: true, phase: 'idle', rotated: true };
        }
        if (checkpoint.phase === 'waiting-invite') {
            patchCheckpoint(pair.id, {
                phase: 'idle',
                invitedAt: 0,
                inviteCode: '',
                lastError: '上一趟未完成同行；不交换领队，等待同一领队重试',
            });
            addLog(pair, checkpoint.leaderAccountId || pair.nextLeaderAccountId, '上一趟未完成同行，不交换领队', {
                result: 'waiting',
            });
            checkpoint = checkpointOf(pair.id);
        }

        [snapshotA, snapshotB] = await claimPendingSettlements(pair, [snapshotA, snapshotB]);
        await verifyMutualFriendship(pair, snapshotA, snapshotB, forceFriendship);

        const freshPair = findPair(pair.id);
        const leaderAccountId = freshPair.nextLeaderAccountId || freshPair.startLeaderAccountId;
        const followerAccountId = otherMember(freshPair, leaderAccountId)?.accountId;
        if (!followerAccountId) {
            throw new Error('联动缺少下一轮同行账号');
        }
        const leaderSnapshot = leaderAccountId === freshPair.members[0].accountId ? snapshotA : snapshotB;
        const followerSnapshot = followerAccountId === freshPair.members[0].accountId ? snapshotA : snapshotB;
        const leaderPlan = planTravelLinkageDeparture(leaderSnapshot, 'tiangong', preferredDogs(freshPair, leaderAccountId, 'tiangong'));
        const followerPlan = planTravelLinkageDeparture(followerSnapshot, 'normal', preferredDogs(freshPair, followerAccountId, 'normal'));
        if (!leaderPlan.ok || !followerPlan.ok) {
            const reason = !leaderPlan.ok
                ? `领队暂不能出发：${leaderPlan.reason}`
                : `搭档暂不能加入：${followerPlan.reason}`;
            const retry = Math.max(INVITE_READY_DELAY_MS, leaderPlan.waitingMs || 0, followerPlan.waitingMs || 0);
            setBlocked(freshPair, reason, retry, leaderAccountId);
            return { ok: false, reason };
        }

        patchCheckpoint(freshPair.id, {
            phase: 'idle',
            leaderAccountId,
            selectedDogs: {
                [leaderAccountId]: leaderPlan.plan?.dogId || '',
                [followerAccountId]: followerPlan.plan?.dogId || '',
            },
            memberUids: {
                [freshPair.members[0].accountId]: snapshotA.identity.uid,
                [freshPair.members[1].accountId]: snapshotB.identity.uid,
            },
            lastError: '',
        });

        if (!findPair(freshPair.id).enabled) return { ok: true, phase: 'disabled' };
        try {
            await options.callWorkerApi(leaderAccountId, 'departTravelLinkage', {
                role: 'tiangong',
                preferredDogs: preferredDogs(freshPair, leaderAccountId, 'tiangong'),
            });
        } catch (error: any) {
            const message = `天工狗出发未确认：${errorMessage(error)}`;
            setBlocked(freshPair, message, INVITE_READY_DELAY_MS, leaderAccountId);
            return { ok: false, reason: message };
        }

        const leaderAfter = await readSnapshot(leaderAccountId);
        if (!snapshotHasActiveTrip(leaderAfter) || !activeTripIsLeaderSolo(leaderAfter)) {
            setBlocked(freshPair, '出发后未回读到预期的天工狗行程，已停止后续动作', INVITE_READY_DELAY_MS, leaderAccountId);
            return { ok: false, reason: 'departure-unconfirmed' };
        }
        const leaderDog = snapshotActiveDog(leaderAfter);
        patchCheckpoint(freshPair.id, {
            phase: 'waiting-invite',
            leaderAccountId,
            selectedDogs: {
                [leaderAccountId]: String(leaderDog?.id || leaderPlan.plan?.dogId || ''),
                [followerAccountId]: followerPlan.plan?.dogId || '',
            },
            invitedAt: 0,
            inviteCode: leaderAfter.invites.inviteCode || '',
            lastError: '天工狗已出发，准备发送邀请',
        });
        addLog(freshPair, leaderAccountId, `带天工狗「${leaderDog?.name || leaderDog?.id || ''}」出发`, {
            dogId: leaderDog?.id || '',
            result: 'ok',
        });
        await sendInvite(
            freshPair,
            leaderAccountId,
            followerAccountId,
            followerSnapshot.identity.uid,
            leaderAfter,
        );
        return { ok: true, phase: 'waiting-invite' };
    }

    async function reconcilePairCore(pair: TravelLinkagePair, forceFriendship: boolean): Promise<any> {
        if (!pair.enabled) return { ok: true, phase: 'disabled' };
        if (!isTravelActivityActive(Math.floor(now() / 1000))) {
            options.linkageStore.setPairEnabled(pair.id, false);
            patchCheckpoint(pair.id, {
                phase: 'idle',
                lastError: '活动已结束，联动已自动关闭',
                nextCheckAt: 0,
            });
            await releaseOwnership(pair);
            clearTimer(pair.id);
            log('活动已结束，联动自动关闭', { pairId: pair.id, result: 'ended' });
            return { ok: true, phase: 'activity-ended' };
        }

        const accounts = validatePairAccounts(pair);
        const [a, b] = pair.members.map(member => member.accountId);
        if (!isOnline(a) || !isOnline(b)) {
            const online = [isOnline(a), isOnline(b)];
            await claimOwnership(pair);
            const message = `${!online[0] ? accountList().find(acc => acc.id === a)?.name || a : accountList().find(acc => acc.id === b)?.name || b} 未连接`;
            setBlocked(pair, message, 60 * 1000, pair.nextLeaderAccountId);
            return { ok: false, reason: message };
        }

        await claimOwnership(pair);
        let snapshots: TravelLinkageSnapshot[];
        try {
            snapshots = await Promise.all([readSnapshot(a), readSnapshot(b)]);
        } catch (error: any) {
            const message = `读取旅行状态失败：${errorMessage(error)}`;
            setBlocked(pair, message, 2 * 60 * 1000, pair.nextLeaderAccountId);
            return { ok: false, reason: message };
        }
        checkIdentityAndActivity(pair, snapshots, accounts);
        eachMemberHasBothRoles(pair, snapshots);

        const active = snapshots.map(snapshotHasActiveTrip);
        if (active[0] || active[1]) return reconcileActive(pair, snapshots);
        return reconcileIdle(pair, snapshots, forceFriendship);
    }

    async function reconcilePair(id: string, reconcileOptions: any = {}): Promise<any> {
        const pair = findPair(id);
        const existing = running.get(id);
        if (existing) return existing;
        const task = (async () => {
            try {
                return await reconcilePairCore(pair, reconcileOptions.forceFriendship === true);
            } catch (error: any) {
                const message = errorMessage(error);
                const currentIds = new Set(accountList().map((account: any) => String(account.id)));
                const missingMember = pair.members.some(member => !currentIds.has(member.accountId));
                if (missingMember) {
                    options.linkageStore.setPairEnabled(pair.id, false);
                    patchCheckpoint(pair.id, {
                        phase: 'idle',
                        lastError: '配对中的账号已被删除，联动已自动关闭',
                        nextCheckAt: 0,
                    });
                    clearTimer(pair.id);
                    await releaseOwnership(pair);
                    return { ok: false, reason: message };
                }
                patchCheckpoint(pair.id, {
                    phase: 'blocked',
                    lastError: message,
                    nextCheckAt: now() + FIVE_MINUTES_MS,
                });
                log(message, { pairId: pair.id, result: 'error' });
                addLog(pair, pair.nextLeaderAccountId, `联动暂停：${message}`, { result: 'error' });
                schedulePair(pair.id, FIVE_MINUTES_MS);
                return { ok: false, reason: message };
            }
        })();
        running.set(id, task);
        try {
            return await task;
        } finally {
            if (running.get(id) === task) running.delete(id);
        }
    }

    async function enablePair(id: string): Promise<any> {
        const pair = findPair(id);
        if (!isTravelActivityActive(Math.floor(now() / 1000))) throw new Error('活动未开始或已结束，不能启用联动');
        validatePairAccounts(pair, true);
        const a = pair.members[0].accountId;
        const b = pair.members[1].accountId;
        if (!isOnline(a) || !isOnline(b)) throw new Error('启用前需要两个账号都已连接');
        const snapshots = await Promise.all([readSnapshot(a), readSnapshot(b)]);
        const accounts = validatePairAccounts(pair, true);
        checkIdentityAndActivity(pair, snapshots, accounts);
        eachMemberHasBothRoles(pair, snapshots);
        await verifyMutualFriendship(pair, snapshots[0], snapshots[1], true);

        // 启用前要求双方都在空闲态：若普通旅行自动化恰好抢在占用位生效前出发，
        // 随后重新回读会发现该行程并拒绝启用，不会把一个已有行程改造成联动行程。
        if (snapshotHasActiveTrip(snapshots[0]) || snapshotHasActiveTrip(snapshots[1])) {
            throw new Error('启用前需要两个账号都处于空闲状态，请等当前旅行结束后再启用');
        }

        options.linkageStore.setPairEnabled(id, true);
        patchCheckpoint(id, {
            lastError: '',
            nextCheckAt: now(),
        });
        await claimOwnership(findPair(id));
        const afterOwnership = await Promise.all([readSnapshot(a), readSnapshot(b)]).catch(() => null);
        if (!afterOwnership || afterOwnership.some(snapshotHasActiveTrip)) {
            options.linkageStore.setPairEnabled(id, false);
            patchCheckpoint(id, {
                phase: 'idle',
                lastError: '启用时检测到账号已开始其他旅行，请等待结束后重新启用',
                nextCheckAt: 0,
            });
            await releaseOwnership(pair);
            throw new Error('启用时检测到账号已开始其他旅行，请等待结束后重新启用');
        }
        schedulePair(id, 100);
        log('已启用联动', { pairId: id, result: 'ok' });
        return getOverview().pairs.find((item: any) => item.id === id);
    }

    async function disablePair(id: string): Promise<any> {
        const pair = findPair(id);
        options.linkageStore.setPairEnabled(id, false);
        clearTimer(id);
        await running.get(id)?.catch(() => null);
        await releaseOwnership(pair);
        log('已停用联动', { pairId: id, result: 'ok' });
        return getOverview().pairs.find((item: any) => item.id === id);
    }

    async function removePair(id: string): Promise<void> {
        const pair = findPair(id);
        options.linkageStore.setPairEnabled(id, false);
        clearTimer(id);
        await running.get(id)?.catch(() => null);
        await releaseOwnership(pair);
        options.linkageStore.removePair(id);
    }

    function savePair(input: any): any {
        const id = text(input?.id);
        const existing = id ? findPair(id) : null;
        if (existing?.enabled) throw new Error('请先停用联动，再修改配对账号或起始领队');
        const memberIds = (Array.isArray(input?.members) ? input.members : [])
            .map((member: any) => text(member?.accountId))
            .filter(Boolean);
        if (memberIds.length !== 2 || memberIds[0] === memberIds[1]) throw new Error('请选择两个不同的账号');
        const accounts = accountList();
        if (memberIds.some(accountId => !accounts.some(account => String(account.id) === accountId))) {
            throw new Error('联动账号已不存在');
        }
        const startLeaderAccountId = text(input?.startLeaderAccountId || existing?.nextLeaderAccountId || memberIds[0]);
        if (!memberIds.includes(startLeaderAccountId)) throw new Error('起始领队必须是配对中的账号');
        const overlap = options.linkageStore.getState().pairs.find((pair: TravelLinkagePair) => (
            pair.enabled && pair.id !== id && pair.members.some(member => memberIds.includes(member.accountId))
        ));
        if (overlap) throw new Error('其中一个账号已加入其他启用中的联动');
        const memberNames = memberIds.map(accountId => (
            accounts.find(account => String(account.id) === accountId)?.name || accountId
        ));
        const savedId = id || `link_${randomUUID()}`;
        options.linkageStore.savePair({
            id: savedId,
            name: text(input?.name) || `${memberNames[0]} ↔ ${memberNames[1]}`,
            members: (Array.isArray(input?.members) ? input.members : []).map((member: any) => ({
                accountId: text(member?.accountId),
                tiangongDogOrder: normalizeIdList(member?.tiangongDogOrder),
                normalDogOrder: normalizeIdList(member?.normalDogOrder),
            })),
            startLeaderAccountId,
            // 停用状态下编辑时，“起始领队”就是用户指定的下一轮领队；启用期间禁止改配置。
            nextLeaderAccountId: startLeaderAccountId,
            enabled: false,
        });
        patchCheckpoint(savedId, {
            phase: 'idle',
            leaderAccountId: '',
            inviteCode: '',
            invitedAt: 0,
            legKey: '',
            lastCompletedLeg: '',
            lastFriendshipCheckAt: 0,
            lastError: '',
            nextCheckAt: 0,
            memberUids: {},
            selectedDogs: {},
        });
        return getOverview();
    }

    function getOverview(): any {
        const state = options.linkageStore.getState();
        const accounts = accountList();
        const nowSec = Math.floor(now() / 1000);
        const active = isTravelActivityActive(nowSec);
        const activityPhase: 'before' | 'active' | 'ended' = nowSec < TRAVEL_ACTIVITY_BEGIN_SEC
            ? 'before'
            : (nowSec > TRAVEL_ACTIVITY_END_SEC ? 'ended' : 'active');
        return {
            activityId: '2026122501',
            active,
            beginTime: TRAVEL_ACTIVITY_BEGIN_SEC,
            endTime: TRAVEL_ACTIVITY_END_SEC,
            serverNow: Math.floor(now() / 1000),
            dogCatalog: dogCatalog(),
            accounts: accounts.map((account: any) => ({
                id: String(account.id),
                name: String(account.name || account.nick || account.id),
                platform: normalizePlatform(account.platform),
                online: isOnline(String(account.id)),
            })),
            pairs: state.pairs.map((pair: TravelLinkagePair) => {
                const checkpoint = state.checkpoints[pair.id];
                const status = defaultStatus(pair, checkpoint, activityPhase);
                return {
                    ...pair,
                    status: {
                        ...status,
                        nextCheckAt: timerDue.get(pair.id) || checkpoint?.nextCheckAt || 0,
                        selectedDogs: checkpoint?.selectedDogs || {},
                        memberUids: checkpoint?.memberUids || {},
                    },
                };
            }),
        };
    }

    function noteAccountStatus(accountId: string, status: any): void {
        const id = String(accountId || '');
        if (!id) return;
        const connected = status?.connection?.connected === true;
        if (!connected) {
            connectedAccounts.delete(id);
            lastConnectedUptime.delete(id);
            const pairs = options.linkageStore.getState().pairs
                .filter((pair: TravelLinkagePair) => pair.enabled && pair.members.some(member => member.accountId === id));
            for (const pair of pairs) schedulePair(pair.id, 1000);
            return;
        }
        const uptime = Math.max(0, Number(status?.uptime) || 0);
        const previousUptime = lastConnectedUptime.get(id);
        const restarted = previousUptime !== undefined && uptime + 2000 < previousUptime;
        lastConnectedUptime.set(id, uptime);
        if (connectedAccounts.has(id) && !restarted) return;
        connectedAccounts.add(id);
        // Worker 重启会清空进程内占用位；在线事件到达时先作废主进程缓存再重新设置。
        ownedAccounts.delete(id);
        const pairs = options.linkageStore.getState().pairs
            .filter((pair: TravelLinkagePair) => pair.enabled && pair.members.some(member => member.accountId === id));
        const shouldOwn = pairs.length > 0;
        void options.callWorkerApi(id, 'setTravelLinkageOwned', shouldOwn).then(() => {
            if (shouldOwn) ownedAccounts.add(id);
            for (const pair of pairs) schedulePair(pair.id, 1000);
        }).catch(() => null);
    }

    function start(): void {
        if (started) return;
        started = true;
        const state = options.linkageStore.getState();
        for (const pair of state.pairs) {
            if (!pair.enabled) continue;
            if (!isTravelActivityActive(Math.floor(now() / 1000))) {
                options.linkageStore.setPairEnabled(pair.id, false);
                continue;
            }
            schedulePair(pair.id, 15000);
        }
    }

    function stop(): void {
        started = false;
        for (const id of Array.from(timers.keys())) clearTimer(id);
    }

    return {
        start,
        stop,
        noteAccountStatus,
        getOverview,
        savePair,
        enablePair,
        disablePair,
        removePair,
        checkNow: async (id: string) => {
            const result = await reconcilePair(id, { forceFriendship: true });
            return { result, pair: getOverview().pairs.find((item: any) => item.id === id) };
        },
        reconcilePair,
    };
}

module.exports = {
    createTravelLinkageCoordinator,
    friendUids,
    pairedTripLeader,
};
