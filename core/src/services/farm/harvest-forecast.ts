export {};

/**
 * 当前地块单次收获预测。
 *
 * 只使用服务端下发的土地 buff、作物/果实配置、当前变异配置和正常出售价格，
 * 不读取最终结算回包。替换果实、数量变异、售价倍率都按官方配置归一化，
 * 任一输入无法可靠解析时返回 null / 空收入列表，由前端显示为占位符。
 */

export interface HarvestForecastIncome {
    currencyId: number;
    currencyName: string;
    basePrice: number;
    unitPrice: number;
    total: number;
}

export interface HarvestForecast {
    exp: number | null;
    expBase: number | null;
    expBonus: number | null;
    fruitCount: number | null;
    fruitBaseCount: number | null;
    fruitCountAdd: number | null;
    fruitCountMultiplier: number | null;
    fruitLandYieldApplied: boolean | null;
    fruitYieldBonus: number | null;
    effectivePlantId: number | null;
    fruitId: number | null;
    fruitName: string;
    saleMultiplier: number | null;
    incomes: HarvestForecastIncome[];
}

interface ForecastDependencies {
    getPlantById: (id: number) => any;
    getItemById: (id: number) => any;
    getMutantEffectRaw: (id: number | string) => any;
    getMutantDisplayPlantId: (plantId: number | string, mutantIds: Array<number | string>) => number;
}

export interface HarvestForecastInput {
    plantId: number | string;
    mutantConfigIds?: Array<number | string>;
    /** 原始 LandInfo.buff；整个字段缺失表示加成未知，不能当作 0。 */
    buff?: any;
}

const {
    getPlantById: defaultGetPlantById,
    getItemById: defaultGetItemById,
    getMutantEffectRaw: defaultGetMutantEffectRaw,
    getMutantDisplayPlantId: defaultGetMutantDisplayPlantId,
} = require('../../config/gameConfig');

const KNOWN_MUTANT_ACTION_TYPES = new Set([2, 3, 4, 5, 6]);

function toSafeInt(value: any): number | null {
    if (value === null || value === undefined || typeof value === 'boolean')
        return null;
    if (typeof value === 'string' && !value.trim())
        return null;
    const numeric = Number(value);
    return Number.isSafeInteger(numeric) ? numeric : null;
}

function readBonusBp(buff: any, field: string): number | null {
    if (!buff || typeof buff !== 'object')
        return null;
    const raw = buff[field];
    // buff 消息存在时，proto3 省略的标量字段语义就是 0；整个消息缺失才表示未知。
    if (raw === null || raw === undefined)
        return 0;
    const value = toSafeInt(raw);
    return value !== null && value >= 0 ? value : null;
}

function floorRatio(value: number, multiplier: number, divisor: number): number | null {
    try {
        const result = Number((BigInt(value) * BigInt(multiplier)) / BigInt(divisor));
        return Number.isSafeInteger(result) ? result : null;
    } catch {
        return null;
    }
}

function multiplySafe(left: number, right: number): number | null {
    const result = left * right;
    return Number.isSafeInteger(result) ? result : null;
}

function addSafe(left: number, right: number): number | null {
    const result = left + right;
    return Number.isSafeInteger(result) ? result : null;
}

function parseActionParts(rawAction: any): Array<{ type: number; value: number }> | null {
    const text = String(rawAction ?? '').trim();
    if (!text)
        return [];
    const parts: Array<{ type: number; value: number }> = [];
    for (const rawPart of text.split(';')) {
        const part = rawPart.trim();
        if (!part)
            continue;
        const pieces = part.split(':');
        if (pieces.length !== 2)
            return null;
        const type = Number(pieces[0]);
        const value = Number(pieces[1]);
        if (!Number.isSafeInteger(type) || !Number.isSafeInteger(value))
            return null;
        parts.push({ type, value });
    }
    return parts;
}

function parseNormalSellEntries(sells: any): Array<{ currencyId: number; price: number }> | null {
    const text = String(sells ?? '').trim();
    if (!text)
        return [];
    const entries: Array<{ currencyId: number; price: number }> = [];
    for (const rawEntry of text.split(';')) {
        const entry = rawEntry.trim();
        if (!entry)
            continue;
        const pieces = entry.split(':');
        if (pieces.length !== 2)
            return null;
        const currencyId = Number(pieces[0]);
        const price = Number(pieces[1]);
        if (!Number.isSafeInteger(currencyId) || currencyId <= 0
            || !Number.isSafeInteger(price) || price <= 0) {
            return null;
        }
        entries.push({ currencyId, price });
    }
    return entries;
}

function emptyForecast(): HarvestForecast {
    return {
        exp: null,
        expBase: null,
        expBonus: null,
        fruitCount: null,
        fruitBaseCount: null,
        fruitCountAdd: null,
        fruitCountMultiplier: null,
        fruitLandYieldApplied: null,
        fruitYieldBonus: null,
        effectivePlantId: null,
        fruitId: null,
        fruitName: '',
        saleMultiplier: null,
        incomes: [],
    };
}

export function calculateHarvestForecast(
    input: HarvestForecastInput,
    overrides: Partial<ForecastDependencies> = {},
): HarvestForecast {
    const deps: ForecastDependencies = {
        getPlantById: overrides.getPlantById || defaultGetPlantById,
        getItemById: overrides.getItemById || defaultGetItemById,
        getMutantEffectRaw: overrides.getMutantEffectRaw || defaultGetMutantEffectRaw,
        getMutantDisplayPlantId: overrides.getMutantDisplayPlantId || defaultGetMutantDisplayPlantId,
    };
    const result = emptyForecast();
    const plantId = toSafeInt(input?.plantId) ?? 0;
    const basePlant = plantId > 0 ? deps.getPlantById(plantId) : null;
    const baseExp = toSafeInt(basePlant?.exp);
    result.expBase = baseExp !== null && baseExp >= 0 ? baseExp : null;
    result.expBonus = readBonusBp(input?.buff, 'plant_exp_bonus');
    if (result.expBase !== null && result.expBonus !== null) {
        const factor = addSafe(10000, result.expBonus);
        result.exp = factor === null ? null : floorRatio(result.expBase, factor, 10000);
    }

    const activeIds: number[] = [];
    const seenIds = new Set<number>();
    const rawIds = Array.isArray(input?.mutantConfigIds) ? input.mutantConfigIds : [];
    for (const rawId of rawIds) {
        const id = toSafeInt(rawId);
        if (id === null || id <= 0)
            return result;
        if (!seenIds.has(id)) {
            seenIds.add(id);
            activeIds.push(id);
        }
    }

    let fruitCountAdd = 0;
    let fruitCountMultiplier = 1;
    let saleMultiplier = 1;
    let hasReplacement = false;
    let ignoreLandYield = false;
    for (const id of activeIds) {
        const effect = deps.getMutantEffectRaw(id);
        if (!effect)
            return result;
        if (effect.ignore_land_yield_bonus === true)
            ignoreLandYield = true;
        const actions = parseActionParts(effect.actions);
        if (!actions)
            return result;
        for (const action of actions) {
            if (!KNOWN_MUTANT_ACTION_TYPES.has(action.type))
                return result;
            if (action.type === 2 || action.type === 3 || action.type === 5) {
                if (action.value <= 0)
                    return result;
                if (action.type === 2) {
                    const next = multiplySafe(fruitCountMultiplier, action.value);
                    if (next === null)
                        return result;
                    fruitCountMultiplier = next;
                }
                else if (action.type === 3) {
                    const next = multiplySafe(saleMultiplier, action.value);
                    if (next === null)
                        return result;
                    saleMultiplier = next;
                }
                else {
                    const next = addSafe(fruitCountAdd, action.value);
                    if (next === null)
                        return result;
                    fruitCountAdd = next;
                }
            }
            else if (action.type === 4) {
                hasReplacement = true;
            }
        }
    }
    result.fruitCountAdd = fruitCountAdd;
    result.fruitCountMultiplier = fruitCountMultiplier;
    result.saleMultiplier = saleMultiplier;

    let fruitPlant = basePlant;
    let effectivePlantId = plantId;
    if (hasReplacement) {
        const mappedId = toSafeInt(deps.getMutantDisplayPlantId(plantId, activeIds));
        if (mappedId === null || mappedId <= 0 || mappedId === plantId)
            return result;
        effectivePlantId = mappedId;
        fruitPlant = deps.getPlantById(mappedId);
        if (!fruitPlant)
            return result;
    }
    result.effectivePlantId = effectivePlantId > 0 ? effectivePlantId : null;

    const fruitBaseCount = toSafeInt(fruitPlant?.fruit?.count);
    const fruitId = toSafeInt(fruitPlant?.fruit?.id);
    if (fruitBaseCount === null || fruitBaseCount < 0 || fruitId === null || fruitId <= 0)
        return result;
    result.fruitBaseCount = fruitBaseCount;
    result.fruitId = fruitId;
    result.fruitName = String(deps.getItemById(fruitId)?.name || '');

    const withAdd = addSafe(fruitBaseCount, fruitCountAdd);
    const mutatedCount = withAdd === null ? null : multiplySafe(withAdd, fruitCountMultiplier);
    if (mutatedCount === null)
        return result;
    result.fruitYieldBonus = readBonusBp(input?.buff, 'plant_yield_bonus');
    if (ignoreLandYield) {
        result.fruitCount = mutatedCount;
        result.fruitLandYieldApplied = false;
    }
    else {
        if (result.fruitYieldBonus === null)
            return result;
        const factor = addSafe(10000, result.fruitYieldBonus);
        const adjustedCount = factor === null ? null : floorRatio(mutatedCount, factor, 10000);
        if (adjustedCount === null)
            return result;
        result.fruitCount = adjustedCount;
        result.fruitLandYieldApplied = true;
    }

    const fruitItem = deps.getItemById(fruitId);
    const sellEntries = parseNormalSellEntries(fruitItem?.sells);
    if (!sellEntries || sellEntries.length === 0)
        return result;

    // 同币种的多个正常出售项合并；不同币种分别展示，不做汇率换算。
    const mergedPrices = new Map<number, number>();
    for (const entry of sellEntries) {
        const nextPrice = addSafe(mergedPrices.get(entry.currencyId) || 0, entry.price);
        if (nextPrice === null)
            return result;
        mergedPrices.set(entry.currencyId, nextPrice);
    }
    const incomes: HarvestForecastIncome[] = [];
    for (const [currencyId, basePrice] of mergedPrices) {
        const unitPrice = multiplySafe(basePrice, saleMultiplier);
        const total = unitPrice === null ? null : multiplySafe(unitPrice, result.fruitCount);
        if (unitPrice === null || total === null)
            return result;
        const currencyName = String(deps.getItemById(currencyId)?.name || '').trim() || `货币 #${currencyId}`;
        incomes.push({ currencyId, currencyName, basePrice, unitPrice, total });
    }
    result.incomes = incomes;
    return result;
}
