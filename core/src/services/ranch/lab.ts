export {};

const { rpc } = require('./transport');
const { animalMap, facilityMap, itemMap, itemDto, quantity, error, levelInfo } = require('./model');
const { RANCH_LAB_PERFECT_SCORE, RANCH_LAB_MAX_TIER } = require('../../config/ranch-automation');
const LAB_REQUIRED_LEVEL = 26;
const LAB_REFRESH_WEEKDAYS = [1, 5];
const SHINE_COLOR_IDS = [1, 2, 3, 4, 5];

function normalizeTimeMs(value: any): number {
    const time = Number(value || 0);
    if (!Number.isFinite(time) || time <= 0) return 0;
    return time < 100_000_000_000 ? time * 1000 : time;
}

function parseLabInfo(rawInfo: any): any {
    // 2026-12-18 抓包：field1=已用松果次数，field2=松果次数上限，
    // field3=已用点券次数，field4=点券次数上限，field5=点券单价（30）。
    const freeTotal = Math.max(0, Number(rawInfo?.field_2 || 0));
    const freeUsed = Math.max(0, Number(rawInfo?.field_1 || 0));
    const paidTotal = Math.max(0, Number(rawInfo?.field_4 || 0));
    const paidUsed = Math.max(0, Number(rawInfo?.field_3 || 0));
    const paidPrice = Math.max(0, Number(rawInfo?.field_5 || 0)) || 30;
    const freeRemaining = Math.max(0, freeTotal - freeUsed);
    const paidRemaining = Math.max(0, paidTotal - paidUsed);
    return {
        remaining: freeRemaining + paidRemaining,
        freeTotal,
        freeUsed,
        freeRemaining,
        paidTotal,
        paidUsed,
        paidRemaining,
        paidPrice,
        resetTimeMs: normalizeTimeMs(rawInfo?.reset_time_ms),
        levelCode: Number(rawInfo?.field_9 || 0),
    };
}

function labFacility(raw: any): any {
    return raw?.cells?.facilities?.find((entry: any) => entry.module_type === 10 && entry.facility_id === 8001001);
}

/** 读取物品以金券（1007）计价的价格；缺少或非法时返回 null，不能把未知价格当成 0 收益。 */
function voucherSale(itemId: number): number | null {
    const sells = String(itemMap.get(itemId)?.sells || '');
    const part = sells.split(';').map((row: string) => row.split(':')).find(([id]: string[]) => Number(id) === 1007);
    const sale = Number(part?.[1] || 0);
    return Number.isFinite(sale) && sale > 0 ? sale : null;
}

/** 单次培育的金券消耗：成体产物售价（1007）× 1/2（抓包：鸭 1080、鹅 2712、兔 4068、火鸡 5640）。 */
function voucherCost(animal: any): number {
    const productId = Number(animal?.product_item?.id || 0);
    const adultSale = voucherSale(productId);
    if (!Number.isFinite(adultSale) || adultSale <= 0) throw error('RANCH_CONFIG_UNKNOWN', '培育金券费用尚未确认');
    return Math.floor(Number(adultSale) / 2);
}

/**
 * 方案 3 的单次净收益：直接卖幼崽与养成体卖产物二选一，取较高者；
 * 两条路线都只扣同一笔培育金券成本，不把幼崽与成体成本重复扣两次。
 */
function profitInfo(animal: any): any | null {
    try {
        const breedCost = voucherCost(animal);
        const cubRevenue = voucherSale(Number(animal?.shine_item_id || 0));
        const adultRevenue = voucherSale(Number(animal?.product_item?.id || 0));
        if (cubRevenue === null || adultRevenue === null) return null;
        const cubNet = cubRevenue - breedCost;
        const adultNet = adultRevenue - breedCost;
        return { breedCost, cubRevenue, adultRevenue, cubNet, adultNet, net: Math.max(cubNet, adultNet) };
    } catch {
        return null;
    }
}

function researchCostItems(animal: any, info: any): any[] {
    if (info.remaining <= 0) return [];
    const items = [];
    if (info.freeRemaining > 0) items.push(itemDto({ id: 1008, count: 1000 }));
    else if (info.paidRemaining > 0) items.push(itemDto({ id: 1002, count: info.paidPrice || 30 }));
    else return [];
    items.push(itemDto({ id: 1007, count: voucherCost(animal) }));
    return items;
}

function labAnimals(info?: any, level = 0): any[] {
    return [...animalMap.values()]
        .filter((animal: any) => Number(animal?.shine_item_id) > 0)
        .map((animal: any) => {
            const shineId = Number(animal.shine_item_id);
            const shine = itemDto({ id: shineId, count: 1 });
            const layer = Number(itemMap.get(shineId)?.layer) || null;
            const requiredLevel = Number(itemMap.get(shineId)?.level) || 1;
            return {
                id: Number(animal.id),
                animalId: Number(animal.id),
                name: animal.name || `动物${animal.id}`,
                shineItemId: shineId,
                shineName: shine.name,
                cub: shine,
                layer,
                image: shine.image,
                description: `可培育出${shine.name}，${shine.name}必定发生闪耀变异。`,
                requiredLevel,
                available: level >= requiredLevel,
                costItems: info ? researchCostItems(animal, info) : [],
                profit: profitInfo(animal),
            };
        });
}

/** 静态配置中所有可培育的闪耀动物 ID，供目标判据与配置签名共用。 */
function labCatalogIds(): number[] {
    return [...animalMap.values()]
        .filter((animal: any) => Number(animal?.shine_item_id) > 0)
        .map((animal: any) => Number(animal.id))
        .sort((a: number, b: number) => a - b);
}

function normalizeShineColors(entry: any): any[] {
    const rawColors = Array.isArray(entry?.colors) ? entry.colors : [];
    return SHINE_COLOR_IDS.map((colorId: number) => {
        const found = rawColors.find((row: any) => Number(row?.colorId ?? row?.color) === colorId);
        const count = Number(found?.count || 0);
        return {
            colorId,
            count,
            collected: found?.collected === true || count > 0,
            tier: Number(found?.tier || 0),
            score: Number(found?.score || 0),
        };
    });
}

function bookColorsForAnimal(book: any, animalId: number): any[] {
    const entry = (Array.isArray(book?.animals) ? book.animals : [])
        .find((row: any) => Number(row?.animalId) === Number(animalId));
    return normalizeShineColors(entry);
}

function isAnimalBookComplete(colors: any[], target: string): boolean {
    return SHINE_COLOR_IDS.every((colorId: number) => {
        const color = colors.find((row: any) => row.colorId === colorId) || { collected: false, tier: 0, score: 0 };
        if (target === 'simple') return color.collected === true;
        if (target === 'advanced') return Number(color.tier || 0) >= RANCH_LAB_MAX_TIER;
        if (target === 'perfect') return Number(color.score || 0) >= RANCH_LAB_PERFECT_SCORE;
        return false;
    });
}

/**
 * 方案 1 完成判据。范围 single 只看指定动物的五格；all 看静态配置全部闪耀动物 20 格。
 * 简单＝每格均收集；高级＝每格 tier=5（极曜）；完美＝每格 score>=10000。
 */
function isLabBookTargetComplete(auto: any, book: any, catalogIds: number[] = labCatalogIds()): boolean {
    const target = String(auto?.ranch_lab_book_target || 'simple');
    const scope = String(auto?.ranch_lab_book_scope || 'all');
    let ids = [...catalogIds];
    if (scope === 'single') {
        const animalId = Number(auto?.ranch_lab_animal || 0);
        if (!catalogIds.includes(animalId)) return false;
        ids = [animalId];
    }
    if (!ids.length) return false;
    return ids.every((animalId: number) => isAnimalBookComplete(bookColorsForAnimal(book, animalId), target));
}

function sortExistingRule(a: any, b: any): number {
    return (Number(b.layer || 0) - Number(a.layer || 0))
        || (Number(b.requiredLevel || 0) - Number(a.requiredLevel || 0))
        || (Number(b.id || 0) - Number(a.id || 0));
}

/**
 * 每次培育后调用：根据最新图鉴与培育所动物清单重新选下一只。
 * 方案 1 的范围 all 会跳过已单独达标的动物；single 仅允许 auto.ranch_lab_animal。
 * 目标已完成时返回 goalComplete=true，调用方必须停止培育并进入休眠。
 */
function selectLabAutoAnimal(auto: any, animals: any[], book: any = null): any {
    const list = Array.isArray(animals) ? animals : [];
    const catalogIds = labCatalogIds();
    const plan = String(auto?.ranch_lab_plan || 'illustrated');
    const available = list.filter((animal: any) => animal?.available === true);
    if (plan === 'illustrated') {
        const target = String(auto?.ranch_lab_book_target || 'simple');
        if (isLabBookTargetComplete(auto, book, catalogIds)) return { goalComplete: true, target: null, reason: 'goal_complete' };
        const scope = String(auto?.ranch_lab_book_scope || 'all');
        let candidates = available;
        if (scope === 'single') {
            const animalId = Number(auto?.ranch_lab_animal || 0);
            if (!animalId) return { goalComplete: false, target: null, reason: '未选择要单独培育的闪耀动物' };
            if (!catalogIds.includes(animalId)) return { goalComplete: false, target: null, reason: '所选动物不在可培育的闪耀动物清单中' };
            if (!available.some((animal: any) => Number(animal.id) === animalId)) return { goalComplete: false, target: null, reason: '所选动物尚未解锁，请提升牧场等级' };
            candidates = available.filter((animal: any) => Number(animal.id) === animalId);
        } else {
            candidates = available.filter((animal: any) => !isAnimalBookComplete(bookColorsForAnimal(book, Number(animal.id)), target));
        }
        if (!candidates.length) return { goalComplete: false, target: null, reason: '当前没有已解锁且仍需培育的闪耀动物' };
        const decorated = candidates.map((animal: any) => {
            const colors = bookColorsForAnimal(book, Number(animal.id));
            const missing = colors.filter((color: any) => !color.collected).length;
            const tiers = colors.map((color: any) => Math.max(0, Math.min(RANCH_LAB_MAX_TIER, Number(color.tier || 0))));
            const scores = colors.map((color: any) => Number(color.score || 0));
            return { ...animal, missingColors: missing, minTier: Math.min(...tiers), tierGap: tiers.reduce((sum: number, tier: number) => sum + (RANCH_LAB_MAX_TIER - tier), 0), minScore: Math.min(...scores) };
        });
        if (target === 'simple') {
            decorated.sort((a: any, b: any) => (Number(b.layer || 0) - Number(a.layer || 0))
                || (b.missingColors - a.missingColors)
                || (Number(b.requiredLevel || 0) - Number(a.requiredLevel || 0))
                || (Number(b.id || 0) - Number(a.id || 0)));
        } else if (target === 'advanced') {
            decorated.sort((a: any, b: any) => (a.minTier - b.minTier)
                || (b.tierGap - a.tierGap)
                || (Number(b.layer || 0) - Number(a.layer || 0))
                || (Number(b.requiredLevel || 0) - Number(a.requiredLevel || 0))
                || (Number(b.id || 0) - Number(a.id || 0)));
        } else if (target === 'perfect') {
            decorated.sort((a: any, b: any) => (a.minScore - b.minScore)
                || (Number(b.layer || 0) - Number(a.layer || 0))
                || (Number(b.requiredLevel || 0) - Number(a.requiredLevel || 0))
                || (Number(b.id || 0) - Number(a.id || 0)));
        } else {
            return { goalComplete: false, target: null, reason: '图鉴培育目标无效' };
        }
        return { goalComplete: false, target: decorated[0], reason: '' };
    }
    if (plan === 'fixed') {
        const animalId = Number(auto?.ranch_lab_animal || 0);
        if (!animalId) return { goalComplete: false, target: null, reason: '未选择固定培育的闪耀动物' };
        if (!catalogIds.includes(animalId)) return { goalComplete: false, target: null, reason: '所选动物不在可培育的闪耀动物清单中' };
        const target = available.find((animal: any) => Number(animal.id) === animalId);
        return target ? { goalComplete: false, target, reason: '' } : { goalComplete: false, target: null, reason: '所选固定培育动物尚未解锁，请提升牧场等级' };
    }
    if (plan === 'profit') {
        const candidates = available
            .filter((animal: any) => animal?.profit && Number.isFinite(Number(animal.profit.net)))
            .sort((a: any, b: any) => (Number(b.profit.net) - Number(a.profit.net)) || sortExistingRule(a, b));
        if (!candidates.length) return { goalComplete: false, target: null, reason: '当前没有已解锁且收益可计算的闪耀动物' };
        return { goalComplete: false, target: candidates[0], reason: '' };
    }
    return { goalComplete: false, target: null, reason: '自动培育方案无效' };
}

function bagItemTotal(raw: any, id: number): number {
    const items = [...(raw?.bag?.physical_items || []), ...(raw?.bag?.virtual_items || [])];
    return items.filter((item: any) => Number(item.id) === id)
        .reduce((sum: number, item: any) => sum + Number(quantity(item.count)), 0);
}

async function getLabInfo(raw: any): Promise<any> {
    const facility = labFacility(raw);
    const metadata = facilityMap.get(8001001);
    const active = !!facility && facility.state === 1;
    const level = levelInfo(bagItemTotal(raw, 1102)).level;
    let info: any = parseLabInfo(null);
    if (active) {
        const reply = await rpc('lab', {});
        info = parseLabInfo(Array.isArray(reply?.info) ? reply.info[0] : null);
    }
    const quota = {
        refreshWeekdays: LAB_REFRESH_WEEKDAYS,
        freeLeft: info.freeRemaining,
        paidLeft: info.paidRemaining,
        freeLimit: info.freeTotal,
        paidLimit: info.paidTotal,
        paid: info.freeRemaining <= 0 && info.paidRemaining > 0,
        resetAtMs: info.resetTimeMs,
        nextPrice: info.paidPrice,
    };
    return {
        available: !!facility,
        active,
        facilityId: facility ? quantity(facility.instance_id) : '',
        facilityName: metadata?.name || '动物培育所',
        description: metadata?.description || '',
        canActivate: !!facility && !active && facility.state === 3 && level >= LAB_REQUIRED_LEVEL,
        requiredLevel: LAB_REQUIRED_LEVEL,
        level,
        remaining: info.remaining,
        freeTotal: info.freeTotal,
        freeUsed: info.freeUsed,
        freeRemaining: info.freeRemaining,
        paidTotal: info.paidTotal,
        paidUsed: info.paidUsed,
        paidRemaining: info.paidRemaining,
        paidPrice: info.paidPrice,
        resetTimeMs: info.resetTimeMs,
        levelCode: info.levelCode,
        quota,
        animals: labAnimals(info, level),
    };
}

async function prepareResearch(raw: any, animalIdInput: any): Promise<any> {
    const animalId = Number(animalIdInput);
    const animal = [...animalMap.values()].find((row: any) => Number(row.id) === animalId && Number(row.shine_item_id) > 0);
    if (!animal) throw error('INVALID_ARGUMENT', '请选择可培育的闪耀动物');
    const facility = labFacility(raw);
    if (!facility || facility.state !== 1) throw error('RANCH_LAB_LOCKED', '动物培育所尚未解锁或未就绪');
    const reply = await rpc('lab', {});
    const info = parseLabInfo(Array.isArray(reply?.info) ? reply.info[0] : null);
    if (info.remaining <= 0) throw error('RANCH_LAB_EXHAUSTED', '本周培育次数已用完');
    const costItems = researchCostItems(animal, info);
    if (!costItems.length) throw error('RANCH_LAB_EXHAUSTED', '本周培育次数已用完');
    const shineId = Number(animal.shine_item_id);
    const shine = itemDto({ id: shineId, count: 1 });
    return {
        animalId,
        animalName: String(animal.name || ''),
        shineId,
        shineName: shine.name,
        label: `培育${animal.name}（获得${shine.name}×1）`,
        payload: { animal_id: animalId },
        costItems,
        expectedRewards: [itemDto({ id: shineId, count: 1 })],
        marker: { animalId, shineId, remaining: info.remaining },
    };
}

module.exports = {
    getLabInfo, prepareResearch, parseLabInfo, labFacility, labAnimals, researchCostItems,
    labCatalogIds, normalizeShineColors, bookColorsForAnimal, isAnimalBookComplete, isLabBookTargetComplete,
    selectLabAutoAnimal, profitInfo, voucherSale, voucherCost,
    LAB_REQUIRED_LEVEL, LAB_REFRESH_WEEKDAYS, SHINE_COLOR_IDS,
};
