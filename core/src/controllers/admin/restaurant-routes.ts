import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { getAccId } = require('./middleware');

const ERROR_MESSAGES: Record<string, string> = {
    RESTAURANT_ACTION_UNKNOWN: '不支持的餐厅操作',
    RESTAURANT_UNAVAILABLE: '餐厅服务暂不可用，请稍后重试',
    RESTAURANT_PROTOCOL_MISSING: '餐厅协议定义缺失，请更新后端',
    RESTAURANT_TASK_REJECTED: '餐厅任务操作被服务端拒绝',
    RESTAURANT_ITEM_INVALID: '物品参数无效',
    RESTAURANT_ITEM_REJECTED: '使用物品被服务端拒绝',
    RST_BATTLE_PASS_UNAVAILABLE: '爆单计划暂不可用',
    RST_BATTLE_PASS_INACTIVE: '爆单计划活动未开始或已结束',
    RST_BATTLE_PASS_REJECTED: '爆单计划操作被服务端拒绝',
    RST_BATTLE_PASS_NOT_FOUND: '服务端未返回爆单计划活动',
    RST_BATTLE_PASS_PROTOCOL_MISSING: '爆单计划协议定义缺失，请更新后端',
    RST_BATTLE_PASS_INVALID: '爆单计划参数无效',
};

function friendlyError(error: any): { code: string; message: string } {
    const raw = String(error?.message || error || '操作失败');
    const code = String(error?.code || raw.match(/\bcode=(\d+)\b/)?.[1] || 'RESTAURANT_OPERATION_FAILED');
    if (ERROR_MESSAGES[code]) return { code, message: ERROR_MESSAGES[code] };
    const protocolMessage = String(error?.errorMessage || '').trim()
        || raw.match(/\bcode=\d+\b(.*)$/)?.[1]?.trim();
    if (protocolMessage) return { code, message: protocolMessage };
    if (raw.includes('账号未运行') || raw.includes('账号已离线') || raw.includes('连接未打开') || raw.includes('账号尚未登录')) {
        return { code: 'ACCOUNT_OFFLINE', message: '当前账号尚未运行，请启动账号后重试' };
    }
    if (raw.includes('请求超时') || raw === 'API Timeout') {
        return { code: 'RESTAURANT_TIMEOUT', message: '游戏服务响应超时，请稍后重试' };
    }
    return { code, message: raw || '操作失败，请刷新后重试' };
}

function mountRestaurantRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = (handler: (accountId: string, req: Request) => Promise<any>) => {
        return async (req: Request, res: Response) => {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
            try {
                const data = await handler(accountId, req);
                return res.json({ ok: true, data });
            } catch (error: any) {
                const result = friendlyError(error);
                return res.json({ ok: false, error: result.message, errorMessage: result.message, errorCode: result.code });
            }
        };
    };

    app.get('/api/restaurant', withAccount((accountId: string, req: Request) => ctx.provider.getRestaurantState(accountId, String(req.query.view || 'all'))));
    app.post('/api/restaurant/:action', withAccount((accountId: string, req: Request) => {
        const payload = req.body && typeof req.body === 'object' && req.body.payload !== undefined
            ? req.body.payload
            : (req.body || {});
        return ctx.provider.operateRestaurant(accountId, String(req.params.action), payload);
    }));
}

module.exports = { mountRestaurantRoutes };
