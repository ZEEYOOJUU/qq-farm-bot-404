export {};

export type TravelDogRole = 'tiangong' | 'normal';

export interface TravelLinkageMemberConfig {
    accountId: string;
    tiangongDogOrder: string[];
    normalDogOrder: string[];
}

export interface TravelLinkagePair {
    id: string;
    name: string;
    enabled: boolean;
    members: TravelLinkageMemberConfig[];
    startLeaderAccountId: string;
    nextLeaderAccountId: string;
    createdAt: number;
    updatedAt: number;
}

export interface TravelLinkageCheckpoint {
    phase: 'idle' | 'waiting-invite' | 'traveling' | 'blocked';
    leaderAccountId: string;
    inviteCode: string;
    invitedAt: number;
    legKey: string;
    lastCompletedLeg: string;
    lastFriendshipCheckAt: number;
    lastCheckedAt: number;
    lastError: string;
    nextCheckAt: number;
    memberUids: Record<string, string>;
    selectedDogs: Record<string, string>;
}

export interface TravelLinkageState {
    version: 1;
    pairs: TravelLinkagePair[];
    checkpoints: Record<string, TravelLinkageCheckpoint>;
}

export interface TravelLinkageSnapshot {
    identity: {
        uid: string;
        name: string;
        platform: string;
    };
    active: boolean;
    serverTime: number;
    trip: {
        dogId?: string;
        beginTime?: number;
        endTime?: number;
        remainingSec?: number;
        settlePending?: boolean;
    };
    dogs: Array<{
        id: string;
        name: string;
        speed: number;
        skills: string[];
        rarity: number;
        kind: TravelDogRole | '';
        unlocked: boolean;
        state: number;
        busy: boolean;
        resting: boolean;
        restEndTime: number;
        restRemainingSec: number;
        fatigued: boolean;
        guarding: boolean;
    }>;
    foods: Array<{
        id: string;
        name: string;
        level: number;
        rarity: number;
        owned: number;
        unlocked: boolean;
        shop: {
            goodsId: string;
            price: number;
            currencyId: string;
            currency: string;
            itemCount?: number;
            oneBuyCount?: number;
        } | null;
    }>;
    toys: Array<{
        id: string;
        name: string;
        count: number;
        rarity: number;
    }>;
    invites: {
        sent: Array<{
            uid: string;
            state: number;
            pending: boolean;
            endTime: number;
        }>;
        received: Array<{
            uid: string;
            state: number;
            inviteCode: string;
            durationSec: number;
        }>;
        companions: Array<{ uid: string; nickname?: string }>;
        inviteCode: string;
        inviteOpen: boolean;
        inviteDeadline: number;
    };
    automation: Record<string, any>;
}

export interface TravelDeparturePlan {
    dogId: string;
    foodId: string;
    foodNeedsBuy: boolean;
    toyId: string;
}

export const TIANGONG_RARITY = 4;

export function normalizeIdList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return Array.from(new Set(value
        .map(item => String(item ?? '').trim())
        .filter(item => /^[1-9]\d*$/.test(item))));
}

export function dogRoleOf(rarity: unknown): TravelDogRole | '' {
    const value = Number(rarity) || 0;
    if (value >= TIANGONG_RARITY) return 'tiangong';
    return value > 0 ? 'normal' : '';
}

export function isDogOwnedAndReady(dog: any): boolean {
    if (!dog || dog.unlocked !== true) return false;
    if (dog.busy === true || Number(dog.state) === 2) return false;
    if (dog.resting === true || Number(dog.state) === 3 || Number(dog.restRemainingSec) > 0) return false;
    if (dog.fatigued === true || Number(dog.state) === 4) return false;
    if (dog.guarding === true) return false;
    return Number(dog.state || 0) === 0;
}

function compareDogFallback(a: any, b: any): number {
    return (Number(b.speed) || 0) - (Number(a.speed) || 0)
        || (Array.isArray(b.skills) ? b.skills.length : 0) - (Array.isArray(a.skills) ? a.skills.length : 0)
        || (Number(b.rarity) || 0) - (Number(a.rarity) || 0)
        || String(b.id).localeCompare(String(a.id), 'en');
}

export function rankTravelDogs(dogs: any[], role: TravelDogRole, preferredOrder: unknown = []): any[] {
    const preferences = normalizeIdList(preferredOrder);
    const preferenceIndex = new Map(preferences.map((id, index) => [id, index]));
    return (Array.isArray(dogs) ? dogs : [])
        .filter(dog => dogRoleOf(dog?.rarity) === role)
        .slice()
        .sort((a, b) => {
            const aPreferred = preferenceIndex.has(String(a.id));
            const bPreferred = preferenceIndex.has(String(b.id));
            if (aPreferred !== bPreferred) return aPreferred ? -1 : 1;
            if (aPreferred && bPreferred) return preferenceIndex.get(String(a.id))! - preferenceIndex.get(String(b.id))!;
            return compareDogFallback(a, b);
        });
}

export function selectTravelDog(
    snapshot: TravelLinkageSnapshot,
    role: TravelDogRole,
    preferredOrder: unknown = [],
): { dog: any | null; owned: any[]; waitingMs: number } {
    const owned = rankTravelDogs(snapshot?.dogs || [], role, preferredOrder)
        .filter(dog => dog.unlocked === true);
    const ready = owned.find(isDogOwnedAndReady) || null;
    if (ready) return { dog: ready, owned, waitingMs: 0 };

    const restRemaining = owned
        .map(dog => Number(dog.restRemainingSec) || 0)
        .filter(value => value > 0);
    const waitingMs = restRemaining.length
        ? Math.min(6 * 60 * 60 * 1000, Math.max(60 * 1000, Math.min(...restRemaining) * 1000 + 10 * 1000))
        : 30 * 60 * 1000;
    return { dog: null, owned, waitingMs };
}

export function isTravelFoodAutoBuyAllowed(food: any, automation: Record<string, any> = {}): boolean {
    if (automation.travel_auto_buy_food !== true) return false;
    const shop = food?.shop;
    if (!shop?.goodsId || !shop?.currencyId) return false;
    const currency = String(shop.currencyId);
    if (currency === '1001') return automation.travel_auto_buy_allow_gold === true;
    if (currency === '1002') return automation.travel_auto_buy_allow_coupon === true;
    if (currency === '1004') return automation.travel_auto_buy_allow_diamond === true;
    return false;
}

export function chooseTravelFood(snapshot: TravelLinkageSnapshot): {
    food: any | null;
    needsBuy: boolean;
    reason: string;
} {
    const unlocked = (snapshot?.foods || [])
        .filter(food => food && food.unlocked === true)
        .slice()
        .sort((a, b) => (Number(b.level) || 0) - (Number(a.level) || 0)
            || (Number(b.rarity) || 0) - (Number(a.rarity) || 0)
            || String(b.id).localeCompare(String(a.id), 'en'));
    const owned = unlocked.find(food => Number(food.owned) > 0);
    if (owned) return { food: owned, needsBuy: false, reason: '' };
    const buyable = unlocked.find(food => isTravelFoodAutoBuyAllowed(food, snapshot?.automation || {}));
    if (buyable) return { food: buyable, needsBuy: true, reason: '' };
    return {
        food: null,
        needsBuy: false,
        reason: unlocked.length
            ? '没有可用的旅行食物，且该账号未允许联动按现有设置自动购买'
            : '当前旅行等级没有已解锁的食物',
    };
}

export function chooseTravelToy(snapshot: TravelLinkageSnapshot): any | null {
    return (snapshot?.toys || [])
        .filter(toy => Number(toy?.count) > 0)
        .slice()
        .sort((a, b) => (Number(b.rarity) || 0) - (Number(a.rarity) || 0)
            || String(b.id).localeCompare(String(a.id), 'en'))[0] || null;
}

export function planTravelLinkageDeparture(
    snapshot: TravelLinkageSnapshot,
    role: TravelDogRole,
    preferredDogs: unknown = [],
): { ok: boolean; plan: TravelDeparturePlan | null; reason: string; waitingMs: number } {
    const dogPick = selectTravelDog(snapshot, role, preferredDogs);
    if (!dogPick.dog) {
        const reason = dogPick.owned.length
            ? `没有可出发的${role === 'tiangong' ? '天工狗' : '普通狗'}，等待休息或解除占用`
            : `没有已拥有的${role === 'tiangong' ? '天工狗' : '普通狗'}`;
        return { ok: false, plan: null, reason, waitingMs: dogPick.waitingMs };
    }
    const foodPick = chooseTravelFood(snapshot);
    if (!foodPick.food) {
        return { ok: false, plan: null, reason: foodPick.reason, waitingMs: 30 * 60 * 1000 };
    }
    const toy = chooseTravelToy(snapshot);
    return {
        ok: true,
        plan: {
            dogId: String(dogPick.dog.id),
            foodId: String(foodPick.food.id),
            foodNeedsBuy: foodPick.needsBuy,
            toyId: toy ? String(toy.id) : '',
        },
        reason: '',
        waitingMs: 0,
    };
}

export function snapshotHasActiveTrip(snapshot: TravelLinkageSnapshot): boolean {
    if (!snapshot) return false;
    if ((snapshot.dogs || []).some(dog => dog.busy === true || Number(dog.state) === 2)) return true;
    const begin = Number(snapshot.trip?.beginTime) || 0;
    const end = Number(snapshot.trip?.endTime) || 0;
    if (begin <= 0) return false;
    if (end <= begin) return true;
    return end > (Number(snapshot.serverTime) || Date.now() / 1000);
}

export function snapshotActiveDog(snapshot: TravelLinkageSnapshot): any | null {
    const dogs = snapshot?.dogs || [];
    return dogs.find(dog => dog.busy === true || Number(dog.state) === 2)
        || dogs.find(dog => String(dog.id) === String(snapshot?.trip?.dogId || ''))
        || null;
}

export function snapshotCompanionUids(snapshot: TravelLinkageSnapshot): string[] {
    return Array.from(new Set((snapshot?.invites?.companions || [])
        .map(row => String(row?.uid || ''))
        .filter(uid => uid && uid !== '0')));
}

