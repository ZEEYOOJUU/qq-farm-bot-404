export {};

/**
 * 爆单计划 · 餐厅成长基金（活动组 2026123000 / 子活动 2026123001，type 23 GROWTH_FUND）。
 * 活动窗口：UTC+8 2026-12-28 00:00:00 ~ 2027-01-10 23:59:59（服务端时间戳，抓包核对）。
 */
export const RST_BATTLE_PASS_ACTIVITY_ID = '2026123001';
export const RST_BATTLE_PASS_GROUP_ID = '2026123000';
export const RST_BATTLE_PASS_BEGIN_SEC = 1798387200;
export const RST_BATTLE_PASS_END_SEC = 1799596799;

export function isRstBattlePassActive(nowSec = Date.now() / 1000): boolean {
    return nowSec >= RST_BATTLE_PASS_BEGIN_SEC && nowSec <= RST_BATTLE_PASS_END_SEC;
}

const RST_BATTLE_PASS_SWITCHES = [
    'restaurant_pass_auto_claim',
] as const;

/** 活动结束后把持久化开关归一化为关闭，防止历史配置再次拉起定时任务。 */
export function normalizeRstBattlePassSwitches(automation: Record<string, any>, nowSec = Date.now() / 1000): void {
    if (isRstBattlePassActive(nowSec)) return;
    for (const key of RST_BATTLE_PASS_SWITCHES) {
        if (automation[key] !== undefined) automation[key] = false;
    }
}
