import type { ActivityRouteContext } from './types';

/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501）。
 * 字段与动作来源见 docs/travel-protocols.md。
 *
 * P1 只开放只读接口。出发、邀请、领奖等写操作等前端接完再放开，
 * 避免在页面没有前置校验时误发消耗型请求。
 */
export function mountTravelActivityRoutes({ mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/travel', 'getTravelActivity');
    mountGet('/api/activity-center/travel/map', 'getTravelMap');
    mountGet('/api/activity-center/travel/diaries', 'getTravelDiaries');
    mountGet('/api/activity-center/travel/pass', 'getTravelPass');
}
