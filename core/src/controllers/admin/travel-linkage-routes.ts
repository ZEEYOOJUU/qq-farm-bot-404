import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

function travelLinkageProvider(ctx: AdminContext): any {
    return ctx.provider.travelLinkageController;
}

function sendError(res: Response, error: any): void {
    const status = Number(error?.statusCode) || 400;
    res.status(status).json({ ok: false, error: String(error?.message || error || '操作失败') });
}

function mountTravelLinkageRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/travel-linkages', (_req: Request, res: Response) => {
        try {
            const provider = travelLinkageProvider(ctx);
            if (!provider) throw new Error('旅行联动服务尚未就绪');
            return res.json({ ok: true, data: provider.getOverview() });
        } catch (error: any) {
            return sendError(res, error);
        }
    });

    app.post('/api/travel-linkages', (req: Request, res: Response) => {
        try {
            const provider = travelLinkageProvider(ctx);
            if (!provider) throw new Error('旅行联动服务尚未就绪');
            return res.json({ ok: true, data: provider.savePair(req.body || {}) });
        } catch (error: any) {
            return sendError(res, error);
        }
    });

    app.post('/api/travel-linkages/:id/enable', async (req: Request, res: Response) => {
        try {
            const provider = travelLinkageProvider(ctx);
            if (!provider) throw new Error('旅行联动服务尚未就绪');
            const data = await provider.enablePair(String(req.params.id || ''));
            return res.json({ ok: true, data });
        } catch (error: any) {
            return sendError(res, error);
        }
    });

    app.post('/api/travel-linkages/:id/disable', async (req: Request, res: Response) => {
        try {
            const provider = travelLinkageProvider(ctx);
            if (!provider) throw new Error('旅行联动服务尚未就绪');
            const data = await provider.disablePair(String(req.params.id || ''));
            return res.json({ ok: true, data });
        } catch (error: any) {
            return sendError(res, error);
        }
    });

    app.post('/api/travel-linkages/:id/check', async (req: Request, res: Response) => {
        try {
            const provider = travelLinkageProvider(ctx);
            if (!provider) throw new Error('旅行联动服务尚未就绪');
            const data = await provider.checkNow(String(req.params.id || ''));
            return res.json({ ok: true, data });
        } catch (error: any) {
            return sendError(res, error);
        }
    });

    app.delete('/api/travel-linkages/:id', async (req: Request, res: Response) => {
        try {
            const provider = travelLinkageProvider(ctx);
            if (!provider) throw new Error('旅行联动服务尚未就绪');
            await provider.removePair(String(req.params.id || ''));
            return res.json({ ok: true, data: provider.getOverview() });
        } catch (error: any) {
            return sendError(res, error);
        }
    });
}

module.exports = { mountTravelLinkageRoutes };

