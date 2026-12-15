import type {
    TravelLinkageCheckpoint,
    TravelLinkageMemberConfig,
    TravelLinkagePair,
    TravelLinkageState,
} from '../../services/travel-linkage-policy';

export {};

const { getDataFile } = require('../../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../../services/json-db');
const { normalizeIdList } = require('../../services/travel-linkage-policy');

const FILE_NAME = 'travel-linkages.json';
let cache: TravelLinkageState | null = null;

function filePath(): string {
    return getDataFile(FILE_NAME);
}

function text(value: unknown): string {
    return String(value == null ? '' : value).trim();
}

function normalizeMember(raw: any): TravelLinkageMemberConfig | null {
    const accountId = text(raw?.accountId);
    if (!accountId) return null;
    return {
        accountId,
        tiangongDogOrder: normalizeIdList(raw?.tiangongDogOrder),
        normalDogOrder: normalizeIdList(raw?.normalDogOrder),
    };
}

function normalizePair(raw: any): TravelLinkagePair | null {
    const members = (Array.isArray(raw?.members) ? raw.members : [])
        .map(normalizeMember)
        .filter(Boolean) as TravelLinkageMemberConfig[];
    if (members.length !== 2 || members[0].accountId === members[1].accountId) return null;
    const id = text(raw?.id);
    if (!id) return null;
    const fallbackLeader = members[0].accountId;
    const requestedLeader = text(raw?.nextLeaderAccountId || raw?.startLeaderAccountId);
    const leaderAccountId = members.some(member => member.accountId === requestedLeader)
        ? requestedLeader
        : fallbackLeader;
    const now = Date.now();
    return {
        id,
        name: text(raw?.name) || `联动 ${members[0].accountId} ↔ ${members[1].accountId}`,
        enabled: raw?.enabled === true,
        members,
        startLeaderAccountId: leaderAccountId,
        nextLeaderAccountId: leaderAccountId,
        createdAt: Number(raw?.createdAt) || now,
        updatedAt: Number(raw?.updatedAt) || now,
    };
}

function normalizeCheckpoint(raw: any): TravelLinkageCheckpoint {
    const phase = ['idle', 'waiting-invite', 'traveling', 'blocked'].includes(raw?.phase)
        ? raw.phase
        : 'idle';
    return {
        phase,
        leaderAccountId: text(raw?.leaderAccountId),
        inviteCode: text(raw?.inviteCode),
        invitedAt: Math.max(0, Number(raw?.invitedAt) || 0),
        legKey: text(raw?.legKey),
        lastCompletedLeg: text(raw?.lastCompletedLeg),
        lastFriendshipCheckAt: Math.max(0, Number(raw?.lastFriendshipCheckAt) || 0),
        lastCheckedAt: Math.max(0, Number(raw?.lastCheckedAt) || 0),
        lastError: text(raw?.lastError),
        nextCheckAt: Math.max(0, Number(raw?.nextCheckAt) || 0),
        memberUids: raw?.memberUids && typeof raw.memberUids === 'object' ? { ...raw.memberUids } : {},
        selectedDogs: raw?.selectedDogs && typeof raw.selectedDogs === 'object' ? { ...raw.selectedDogs } : {},
    };
}

function normalizeState(raw: unknown): TravelLinkageState {
    const source: any = raw && typeof raw === 'object' ? raw : {};
    const pairs = (Array.isArray(source.pairs) ? source.pairs : [])
        .map(normalizePair)
        .filter(Boolean) as TravelLinkagePair[];
    const checkpoints: Record<string, TravelLinkageCheckpoint> = {};
    for (const pair of pairs) {
        checkpoints[pair.id] = normalizeCheckpoint(source?.checkpoints?.[pair.id]);
    }
    return { version: 1, pairs, checkpoints };
}

function cloneState(state: TravelLinkageState): TravelLinkageState {
    return JSON.parse(JSON.stringify(state));
}

function load(): TravelLinkageState {
    const raw = readJsonFileStrict(filePath(), () => ({ version: 1, pairs: [], checkpoints: {} }));
    cache = normalizeState(raw);
    return cache;
}

function getState(): TravelLinkageState {
    return cloneState(cache || load());
}

function saveState(next: unknown): TravelLinkageState {
    const normalized = normalizeState(next);
    writeJsonFileAtomic(filePath(), normalized);
    cache = normalized;
    return cloneState(normalized);
}

function createPairId(): string {
    return `link_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function savePair(input: any): TravelLinkageState {
    const state = getState();
    const id = text(input?.id) || createPairId();
    const existing = state.pairs.find(pair => pair.id === id);
    const members = (Array.isArray(input?.members) ? input.members : [])
        .map(normalizeMember)
        .filter(Boolean) as TravelLinkageMemberConfig[];
    const pair = normalizePair({
        ...existing,
        ...input,
        id,
        members,
        enabled: existing ? existing.enabled && input?.enabled !== false : input?.enabled === true,
        nextLeaderAccountId: input?.nextLeaderAccountId || existing?.nextLeaderAccountId || input?.startLeaderAccountId,
        createdAt: existing?.createdAt || Date.now(),
        updatedAt: Date.now(),
    });
    if (!pair) throw new Error('联动必须包含两个不同的账号');
    const index = state.pairs.findIndex(item => item.id === id);
    if (index >= 0) state.pairs[index] = pair;
    else state.pairs.unshift(pair);
    if (!state.checkpoints[id]) state.checkpoints[id] = normalizeCheckpoint({});
    return saveState(state);
}

function setPairEnabled(id: string, enabled: boolean): TravelLinkageState {
    const state = getState();
    const pair = state.pairs.find(item => item.id === id);
    if (!pair) throw new Error('联动不存在');
    pair.enabled = !!enabled;
    pair.updatedAt = Date.now();
    if (!enabled && state.checkpoints[id]) {
        state.checkpoints[id].nextCheckAt = 0;
    }
    return saveState(state);
}

function setNextLeader(id: string, accountId: string): TravelLinkageState {
    const state = getState();
    const pair = state.pairs.find(item => item.id === id);
    if (!pair) throw new Error('联动不存在');
    if (!pair.members.some(member => member.accountId === accountId)) throw new Error('领队账号不在联动中');
    pair.nextLeaderAccountId = accountId;
    pair.updatedAt = Date.now();
    return saveState(state);
}

function updateCheckpoint(id: string, patch: Partial<TravelLinkageCheckpoint>): TravelLinkageState {
    const state = getState();
    if (!state.pairs.some(pair => pair.id === id)) throw new Error('联动不存在');
    state.checkpoints[id] = normalizeCheckpoint({
        ...(state.checkpoints[id] || {}),
        ...(patch || {}),
    });
    return saveState(state);
}

function removePair(id: string): TravelLinkageState {
    const state = getState();
    state.pairs = state.pairs.filter(pair => pair.id !== id);
    delete state.checkpoints[id];
    return saveState(state);
}

module.exports = {
    getState,
    saveState,
    savePair,
    setPairEnabled,
    setNextLeader,
    updateCheckpoint,
    removePair,
};
