import type { Request } from 'express';
import type { ActivityRouteContext } from './types';
export {};

/**
 * 爆单计划 · 餐厅成长基金（活动组 2026123000 / 子活动 2026123001）。
 * 字段与动作来源见 docs/restaurant-protocols.md。
 */
export function mountRstBattlePassRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/rst-battle-pass', 'getRstBattlePass');
    // 领取可领档位（cmd 76 tier_id=0，一键领取全部可领档；已购进阶档会一并领取）。
    app.post('/api/activity-center/rst-battle-pass/claim', withAccount((accountId: string) => (
        ctx.provider.claimRstBattlePass(accountId)
    )));
    // 手工购买进阶档/合作计划（cmd 102，消耗钻石，不自动调用）。
    app.post('/api/activity-center/rst-battle-pass/buy-offer', withAccount((accountId: string, req: Request) => (
        ctx.provider.buyRstBattlePassOffer(accountId, req.body?.offerId ?? req.body?.offer_id)
    )));
    // 手工购买等级（cmd 100，消耗钻石，不自动调用）。
    app.post('/api/activity-center/rst-battle-pass/buy-exp', withAccount((accountId: string, req: Request) => (
        ctx.provider.buyRstBattlePassExp(accountId, req.body?.diamondCount ?? req.body?.diamond_count)
    )));
    // 手工赠送礼券给好友（cmd 103）。
    app.post('/api/activity-center/rst-battle-pass/send-gift', withAccount((accountId: string, req: Request) => (
        ctx.provider.sendRstBattlePassGift(
            accountId,
            req.body?.targetGid ?? req.body?.target_gid,
            req.body?.giftRuleId ?? req.body?.gift_rule_id,
        )
    )));
    // 手工接受/拒绝好友礼券（cmd 104）。
    app.post('/api/activity-center/rst-battle-pass/resolve-gift', withAccount((accountId: string, req: Request) => (
        ctx.provider.resolveRstBattlePassGift(
            accountId,
            req.body?.giftId ?? req.body?.gift_id,
            req.body?.accept,
        )
    )));
    // 手工/自动化上报已播放解锁动画的最高档位（cmd 101，仅表现层状态）。
    app.post('/api/activity-center/rst-battle-pass/mark-anim', withAccount((accountId: string, req: Request) => (
        ctx.provider.markRstBattlePassAnimPlayed(accountId, req.body?.animPlayedTiers ?? req.body?.tiers ?? {})
    )));
}
