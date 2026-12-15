import type {
    TravelDogRole,
    TravelLinkageSnapshot,
} from './travel-linkage-policy';

export {};

const { CONFIG } = require('../config/config');
const { getItemById } = require('../config/gameConfig');
const { getAutomation } = require('../models/store');
const { getUserState } = require('../utils/network');
const {
    dogRoleOf,
    planTravelLinkageDeparture,
    snapshotActiveDog,
    snapshotHasActiveTrip,
    snapshotCompanionUids,
} = require('./travel-linkage-policy');

function activityCenter() {
    return require('./activity-center');
}

function stringId(value: unknown): string {
    return String(value == null ? '' : value).trim();
}

function number(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function classifyDogs(state: any): any[] {
    return (Array.isArray(state?.dogs) ? state.dogs : []).map((dog: any) => {
        const id = stringId(dog?.id);
        const item: any = getItemById(Number(id)) || {};
        const rarity = number(item.rarity) || number(dog?.rarity);
        return {
            ...dog,
            id,
            speed: number(dog?.speed),
            skills: Array.isArray(dog?.skills) ? dog.skills.map(String) : [],
            rarity,
            kind: dogRoleOf(rarity),
            unlocked: dog?.unlocked === true,
            state: number(dog?.state),
            busy: dog?.busy === true || number(dog?.state) === 2,
            resting: dog?.resting === true || number(dog?.state) === 3,
            restEndTime: number(dog?.restEndTime),
            restRemainingSec: Math.max(0, number(dog?.restRemainingSec)),
            fatigued: dog?.fatigued === true || number(dog?.state) === 4,
            guarding: dog?.guarding === true,
        };
    });
}

function normalizeSnapshot(state: any, automation: Record<string, any>): TravelLinkageSnapshot {
    const user = getUserState() || {};
    const uid = stringId(user.gid);
    const foods = (Array.isArray(state?.foods) ? state.foods : []).map((food: any) => ({
        id: stringId(food?.id),
        name: String(food?.name || ''),
        level: number(food?.level),
        rarity: number(food?.rarity),
        owned: Math.max(0, number(food?.owned ?? food?.count)),
        unlocked: food?.unlocked === true,
        shop: food?.shop ? {
            goodsId: stringId(food.shop.goodsId ?? food.shop.goods_id),
            price: number(food.shop.price),
            currencyId: stringId(food.shop.currencyId ?? food.shop.currency_id),
            currency: String(food.shop.currency || ''),
            itemCount: number(food.shop.itemCount ?? food.shop.item_count),
            oneBuyCount: number(food.shop.oneBuyCount ?? food.shop.one_buy_count),
        } : null,
    }));
    const toys = (Array.isArray(state?.toys) ? state.toys : []).map((toy: any) => ({
        id: stringId(toy?.id),
        name: String(toy?.name || ''),
        count: Math.max(0, number(toy?.count)),
        rarity: number(toy?.rarity),
    }));
    const sent = (Array.isArray(state?.invites?.sent) ? state.invites.sent : []).map((row: any) => ({
        uid: stringId(row?.uid),
        state: number(row?.state),
        pending: row?.pending === true,
        endTime: number(row?.endTime),
    }));
    const received = (Array.isArray(state?.invites?.received) ? state.invites.received : []).map((row: any) => ({
        uid: stringId(row?.uid),
        state: number(row?.state),
        inviteCode: stringId(row?.inviteCode),
        durationSec: number(row?.durationSec),
    }));
    const companions = (Array.isArray(state?.invites?.companions) ? state.invites.companions : []).map((row: any) => ({
        uid: stringId(row?.uid),
        nickname: String(row?.nickname || ''),
    }));
    return {
        identity: {
            uid,
            name: String(user.name || ''),
            platform: String(CONFIG.platform || 'qq'),
        },
        active: state?.active === true,
        serverTime: Math.floor(number(state?.serverTime) || Date.now() / 1000),
        trip: {
            dogId: stringId(state?.trip?.dogId),
            beginTime: number(state?.trip?.beginTime),
            endTime: number(state?.trip?.endTime),
            remainingSec: Math.max(0, number(state?.trip?.remainingSec)),
            settlePending: state?.trip?.settlePending === true || state?.settlePending === true,
        },
        dogs: classifyDogs(state),
        foods,
        toys,
        invites: {
            sent,
            received,
            companions,
            inviteCode: stringId(state?.invites?.inviteCode),
            inviteOpen: state?.invites?.inviteOpen === true,
            inviteDeadline: number(state?.invites?.inviteDeadline),
        },
        automation: { ...(automation || {}) },
    };
}

async function getTravelLinkageSnapshot(): Promise<TravelLinkageSnapshot> {
    const state = await activityCenter().getTravelTrip();
    return normalizeSnapshot(state, getAutomation() || {});
}

function choosePurchaseGoods(food: any): { goodsId: string; count: number } {
    const goodsId = stringId(food?.shop?.goodsId);
    if (!goodsId) throw Object.assign(new Error('所选食物没有可购买的商店条目'), { code: 'TRAVEL_LINKAGE_SUPPLY_UNAVAILABLE' });
    return { goodsId, count: 1 };
}

function activeDogFor(snapshot: TravelLinkageSnapshot): any | null {
    // tripDto 在空闲时也会用“最后一只已拥有狗”填充 trip.dogId，不能只看 dogId 就认为正在旅行。
    if (!snapshotHasActiveTrip(snapshot)) return null;
    return snapshotActiveDog(snapshot);
}

function samePeerCompanion(snapshot: TravelLinkageSnapshot, peerUid: string): boolean {
    const uids = snapshotCompanionUids(snapshot);
    return uids.length === 1 && uids[0] === peerUid;
}

async function departTravelLinkage(input: any): Promise<any> {
    const role: TravelDogRole = input?.role === 'normal' ? 'normal' : 'tiangong';
    const preferredDogs = Array.isArray(input?.preferredDogs) ? input.preferredDogs : [];
    const companionUid = stringId(input?.companionUid);
    const inviteCode = stringId(input?.inviteCode);
    const service = activityCenter();

    let snapshot = await getTravelLinkageSnapshot();
    const currentDog = activeDogFor(snapshot);
    if (currentDog) {
        const companions = snapshotCompanionUids(snapshot);
        const alreadyExpected = role === 'tiangong'
            ? currentDog.kind === 'tiangong' && companions.length === 0
            : currentDog.kind === 'normal' && !!companionUid && samePeerCompanion(snapshot, companionUid);
        if (alreadyExpected) {
            return {
                alreadyActive: true,
                dogId: String(currentDog.id),
                snapshot,
            };
        }
        throw Object.assign(new Error('当前账号已有其他行程，联动不会覆盖或取消它'), {
            code: 'TRAVEL_LINKAGE_TRIP_CONFLICT',
        });
    }
    if (snapshot.trip.settlePending) {
        throw Object.assign(new Error('上一趟游历结算尚未领取，暂不能开始联动行程'), {
            code: 'TRAVEL_LINKAGE_SETTLE_PENDING',
        });
    }

    if (role === 'normal') {
        if (!companionUid || !inviteCode) {
            throw Object.assign(new Error('同行出发缺少邀请人或邀请码'), { code: 'TRAVEL_LINKAGE_INVITE_INVALID' });
        }
        const invite = snapshot.invites.received.find(row => (
            row.uid === companionUid && row.inviteCode === inviteCode && Number(row.state) === 1
        ));
        if (!invite) {
            throw Object.assign(new Error('服务器未返回匹配的同行邀请，未执行出发'), {
                code: 'TRAVEL_LINKAGE_INVITE_MISSING',
            });
        }
    }

    let planPick = planTravelLinkageDeparture(snapshot, role, preferredDogs);
    if (!planPick.ok || !planPick.plan) {
        throw Object.assign(new Error(planPick.reason || '当前没有满足条件的联动出发方案'), {
            code: 'TRAVEL_LINKAGE_NOT_READY',
        });
    }

    if (planPick.plan.foodNeedsBuy) {
        const food = snapshot.foods.find(item => item.id === planPick.plan!.foodId);
        const order = choosePurchaseGoods(food);
        await service.buyTravelFood(undefined, order.goodsId, order.count);
        snapshot = await getTravelLinkageSnapshot();
        if (!snapshot.foods.some(food => food.id === planPick.plan!.foodId && Number(food.owned) > 0)) {
            throw Object.assign(new Error('食物购买后仍未进入行囊，联动已停止本次出发'), {
                code: 'TRAVEL_LINKAGE_SUPPLY_UNAVAILABLE',
            });
        }
        planPick = planTravelLinkageDeparture(snapshot, role, preferredDogs);
        if (!planPick.ok || !planPick.plan || planPick.plan.foodNeedsBuy) {
            throw Object.assign(new Error(planPick.reason || '行囊补给后仍不满足出发条件'), {
                code: 'TRAVEL_LINKAGE_SUPPLY_UNAVAILABLE',
            });
        }
    }

    const plan = planPick.plan!;
    await service.placeTravelItem(undefined, {
        dogId: plan.dogId,
        foodId: plan.foodId,
        foodCount: 1,
        toyId: plan.toyId || '',
        toyCount: plan.toyId ? 1 : 0,
        companionUid: role === 'normal' ? companionUid : '',
        inviteCode: role === 'normal' ? inviteCode : '',
    });

    snapshot = await getTravelLinkageSnapshot();
    const departed = activeDogFor(snapshot);
    if (!departed) {
        throw Object.assign(new Error('出发回包后未读到旅行中的狗，停止后续联动动作'), {
            code: 'TRAVEL_LINKAGE_DEPARTURE_UNCONFIRMED',
        });
    }
    return {
        alreadyActive: false,
        dogId: String(departed.id),
        foodId: plan.foodId,
        toyId: plan.toyId,
        snapshot,
    };
}

module.exports = {
    getTravelLinkageSnapshot,
    departTravelLinkage,
    activeDogFor,
};
