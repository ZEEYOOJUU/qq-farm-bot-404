import { CookieJar, httpRequest } from './channels/http';
import { getChannel, isChannelAvailable } from './channels/registry';
import type { ChannelCredential, ChannelId, ScanChannel } from './channels/types';
import { ChannelExchangeError } from './channels/types';
import { requestLoginBuffer } from './channels/appstore';
import { SYZS_CHECK_LOGIN_URL, SYZS_REFRESH_URL, YYB_REFRESH_TOKEN_URL, requestTokenRefresh } from './channels/credentials';
import { getNativeWxLoginCode } from './native-protocol';
import type { WxCredentialCheckpoint, WxCredentialRefreshOptions, WxCredentialRefreshResult, WxCredentialSnapshot } from './types';

const { credentialResponseError } = require('./credential-errors');

const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
const QR_POLL_URL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
const AUTH_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS = 7200;

export type ScanStatus = 'waiting' | 'scanned' | 'authorized' | 'cancelled' | 'expired';

/**
 * 一次扫码会话。channel/state/jar 由渠道层使用；
 * 其余字段沿用项目原有命名，供 /code 接口直接写回账号。
 */
export interface WxLoginSession {
    channel: ChannelId;
    /** OAuth state，各渠道要求不同（手游助手必须是数字）。 */
    state: string;
    jar: CookieJar;
    uuid: string;
    oauthCode?: string;
    openid?: string;
    nickname?: string;
    loginBuffer?: string;
    refreshToken?: string;
    accessToken?: string;
    loginType?: string;
    expiresAt?: number;
    expiresIn?: number;
    observedAt?: number;
    providerData?: Record<string, any>;
}

export class WxCredentialRefreshError extends Error {
    rotatedCredential?: WxCredentialCheckpoint;

    constructor(message: string, rotatedCredential?: WxCredentialCheckpoint) {
        super(message);
        this.name = 'WxCredentialRefreshError';
        this.rotatedCredential = rotatedCredential;
    }
}

function positiveSeconds(value: unknown, fallback = DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS): number {
    const parsed = Number.parseInt(String(value || ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const STAGE_LABELS: Record<string, string> = {
    oauth_callback: '微信授权回调',
    login_buffer: '换取登录票据',
    refresh_token: '刷新登录凭据',
};

/** 渠道错误转成面板可读文案；保留阶段但不回显服务端原文与凭据。 */
function describeChannelError(channel: ScanChannel, error: unknown): string {
    if (error instanceof ChannelExchangeError) {
        const stage = STAGE_LABELS[error.stage] || error.stage;
        const suffix = error.code === null ? '' : `（代码 ${error.code}）`;
        if (error.provider === 'appstore' && error.stage === 'oauth_callback') {
            return '应用宝扫码授权入口已停用，请改用腾讯手游助手或雷电模拟器';
        }
        if (error.stage === 'oauth_callback' && error.code === -107) {
            return `${channel.label}微信授权被拒绝，请确认扫码的微信已授权该渠道`;
        }
        return `${channel.label}${stage}失败${suffix}`;
    }
    const message = String((error as any)?.message || error || '').trim();
    return message.slice(0, 200) || '微信扫码登录失败';
}

/**
 * 续期时解析渠道。历史凭据没有 provider，它们全部由应用宝签发，
 * 必须按 appstore 端点续期，不能落到新建扫码任务的默认渠道。
 */
function resolveProvider(input: any): ChannelId {
    const explicit = String(input?.provider || '').trim().toLowerCase();
    if (explicit === 'gameassist' || explicit === 'ldplayer' || explicit === 'appstore') return explicit;
    return 'appstore';
}

export function getWxCredentialSnapshot(session: WxLoginSession): WxCredentialSnapshot {
    const openid = String(session?.openid || '').trim();
    const loginBuffer = String(session?.loginBuffer || '').trim();
    if (!openid || !loginBuffer) throw new Error('WeChat login credential is incomplete');
    const expiresIn = positiveSeconds(session.expiresIn);
    return {
        provider: String(session.channel || '').trim(),
        openid,
        loginBuffer,
        refreshToken: String(session.refreshToken || '').trim(),
        accessToken: String(session.accessToken || '').trim(),
        loginType: String(session.loginType || 'WX').trim() || 'WX',
        expiresAt: Number(session.expiresAt) || Date.now() + expiresIn * 1000,
        expiresIn,
        observedAt: Number(session.observedAt) || Date.now(),
    };
}

export class WxLoginService {
    /** 按渠道创建二维码会话；不传渠道时用注册表默认项（腾讯手游助手）。 */
    async createQrSession(channelId?: ChannelId | string): Promise<{ session: WxLoginSession; qr: Buffer }> {
        const channel = getChannel(channelId);
        if (!isChannelAvailable(channel.id)) {
            throw new Error(`${channel.label}扫码渠道已停用，请改用腾讯手游助手或雷电模拟器`);
        }
        const jar = new CookieJar();
        const spec = channel.buildOAuth();
        const page = await httpRequest(spec.url, jar);
        if (page.status < 200 || page.status >= 300) throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (!uuid) throw new Error('Unable to parse the WeChat QR session');
        const qr = await httpRequest(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, jar);
        if (qr.status < 200 || qr.status >= 300) throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
        return { session: { channel: channel.id, state: spec.state, jar, uuid }, qr: qr.body };
    }

    async poll(session: WxLoginSession): Promise<ScanStatus> {
        if (session.oauthCode) return 'authorized';
        const params = new URLSearchParams({ uuid: session.uuid, _: String(Date.now()) });
        const response = await httpRequest(`${QR_POLL_URL}?${params}`, session.jar, { timeout: 35_000 });
        if (response.status < 200 || response.status >= 300) throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
        const body = response.body.toString('utf8');
        const errcode = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1];
        if (errcode === '408') return 'waiting';
        if (errcode === '404') return 'scanned';
        if (errcode === '403') return 'cancelled';
        if (errcode === '402') return 'expired';
        if (errcode === '405') {
            const code = /wx_code\s*=\s*'([^']+)'/.exec(body)?.[1];
            if (!code) throw new Error('WeChat authorization response did not include a code');
            session.oauthCode = code;
            return 'authorized';
        }
        throw new Error('Unrecognized WeChat QR polling response');
    }

    /** 用渠道把扫码 Code 换成 loginBuffer；成功后才把字段写回 session。 */
    async confirm(session: WxLoginSession): Promise<{ openid: string; loginBuffer: string; credential: WxCredentialSnapshot }> {
        if (!session.oauthCode) throw new Error('Waiting for scan authorization');
        const channel = getChannel(session.channel);
        let credential: ChannelCredential;
        try {
            credential = await channel.exchange(session.oauthCode, { jar: session.jar, state: session.state });
        } catch (error: any) {
            throw new Error(describeChannelError(channel, error));
        }
        const expiresIn = positiveSeconds(credential.expiresIn);
        const expiresAt = Number(credential.expiresAt) || Date.now() + expiresIn * 1000;
        // 授权完成后 cookie 不再需要，避免长期持有。
        session.jar.clear();
        session.openid = credential.openid;
        session.nickname = credential.nickname || '';
        session.loginBuffer = credential.loginBuffer;
        session.refreshToken = credential.refreshToken;
        session.accessToken = credential.accessToken;
        session.loginType = credential.loginType || 'WX';
        session.expiresIn = expiresIn;
        session.expiresAt = expiresAt;
        session.observedAt = Date.now();
        session.providerData = credential.providerData;
        return { openid: credential.openid, loginBuffer: credential.loginBuffer, credential: getWxCredentialSnapshot(session) };
    }

    /**
     * 只滚 OAuth token，不取 loginBuffer。刷新端点按凭据记录的渠道分派：
     * 手游助手走 syzs，应用宝（含历史凭据）走 pc_yyb_auth，雷电没有刷新能力。
     */
    async refreshOAuthToken(input: {
        openid?: string;
        refreshToken?: string;
        accessToken?: string;
        provider?: string;
    }): Promise<{ openid: string; refreshToken: string; accessToken: string; expiresIn: number; expiresAt: number; observedAt: number }> {
        const openid = String(input?.openid || '').trim();
        const refreshToken = String(input?.refreshToken || '').trim();
        const accessToken = String(input?.accessToken || '').trim();
        if (!openid || !refreshToken) throw new Error('缺少刷新凭证（refreshtoken），请重新扫码登录');
        const provider = resolveProvider(input);
        const channel = getChannel(provider);
        if (!channel.canRefresh) {
            throw new Error(`${channel.label}渠道是一次性票据，不支持自动连回，请重新扫码登录`);
        }
        const tokens = provider === 'gameassist'
            ? await this.refreshSyzsToken(openid, accessToken, refreshToken)
            : await requestTokenRefresh(
                { openid, accessToken, refreshToken, loginType: 'WX' },
                YYB_REFRESH_TOKEN_URL, 'pc_yyb_auth', AUTH_ACCESS_KEY, 35_000,
            );
        if (tokens.code !== 0) throw credentialResponseError('refresh_token', { code: tokens.code });
        const nextAccessToken = tokens.accessToken || accessToken;
        if (!nextAccessToken) throw new Error('WeChat refresh_token failed: response missing access_token');
        const expiresIn = positiveSeconds(tokens.expiresIn);
        const now = Date.now();
        return {
            openid,
            refreshToken: tokens.refreshToken || refreshToken,
            accessToken: nextAccessToken,
            expiresIn,
            expiresAt: now + expiresIn * 1000,
            observedAt: now,
        };
    }

    /** 手游助手：syzs 端点，-109 只是外层包装，还要问 check_login 的真实结论。 */
    private async refreshSyzsToken(openid: string, accessToken: string, refreshToken: string) {
        const base = { openid, accessToken, refreshToken, loginType: 'WX' };
        let tokens = await requestTokenRefresh(base, SYZS_REFRESH_URL, 'syzslogin', '', 35_000);
        if (tokens.code === -109) {
            tokens = await requestTokenRefresh(base, SYZS_CHECK_LOGIN_URL, 'syzslogin', '', 35_000);
        }
        return tokens;
    }

    /**
     * 用 refresh token 滚动长凭据。上游轮换成功后，即使随后换 loginBuffer 失败，
     * 调用方也必须通过 onCredentialsRefreshed 或 rotatedCredential 保存新 token。
     */
    async refreshLoginBuffer(credential: WxCredentialSnapshot, options: WxCredentialRefreshOptions = {}): Promise<WxCredentialRefreshResult> {
        const openid = String(credential?.openid || '').trim();
        const refreshToken = String(credential?.refreshToken || '').trim();
        if (!openid || !refreshToken) throw new Error('缺少刷新凭证（refreshtoken），请重新扫码登录');
        const loginType = String(credential?.loginType || 'WX').trim() || 'WX';
        const oauth = await this.refreshOAuthToken({
            openid,
            refreshToken,
            accessToken: String(credential?.accessToken || '').trim(),
            provider: credential?.provider,
        });
        const checkpoint: WxCredentialCheckpoint = {
            provider: String(credential?.provider || '').trim(),
            openid,
            loginBuffer: String(credential.loginBuffer || ''),
            refreshToken: oauth.refreshToken,
            accessToken: oauth.accessToken,
            loginType,
            expiresAt: oauth.expiresAt,
            expiresIn: oauth.expiresIn,
            observedAt: oauth.observedAt,
            rotated: oauth.refreshToken !== refreshToken || oauth.accessToken !== String(credential.accessToken || '').trim(),
        };
        if (typeof options.onCredentialsRefreshed === 'function') {
            await options.onCredentialsRefreshed(checkpoint);
        }
        if (typeof options.shouldContinue === 'function' && !options.shouldContinue()) {
            throw new WxCredentialRefreshError('微信凭证刷新已取消', checkpoint);
        }
        try {
            const { loginBuffer } = await requestLoginBuffer(
                { openid: oauth.openid, accessToken: oauth.accessToken, refreshToken: oauth.refreshToken },
                35_000,
            );
            if (!loginBuffer) throw new Error('Unable to obtain WeChat login buffer');
            return { ...checkpoint, loginBuffer, rotated: checkpoint.rotated };
        } catch (error: any) {
            // 沿用既有登录票据阶段的错误措辞：轮换已成功、仅此阶段失败时按可重试处理。
            const message = error instanceof ChannelExchangeError && error.stage === 'login_buffer'
                ? String(credentialResponseError('login_buffer', { code: error.code }).message)
                : String(error?.message || 'Unable to refresh WeChat login buffer');
            throw new WxCredentialRefreshError(message, checkpoint);
        }
    }

    async issueCode(session: WxLoginSession | Pick<WxCredentialSnapshot, 'loginBuffer'>, appId: string): Promise<string> {
        if (!session.loginBuffer) throw new Error('WeChat login session has not been confirmed');
        return getNativeWxLoginCode(session.loginBuffer, appId);
    }

    destroy(session: WxLoginSession): void {
        session.jar?.clear();
        session.oauthCode = undefined;
        session.openid = undefined;
        session.nickname = undefined;
        session.loginBuffer = undefined;
        session.refreshToken = undefined;
        session.accessToken = undefined;
        session.loginType = undefined;
        session.expiresAt = undefined;
        session.expiresIn = undefined;
        session.observedAt = undefined;
        session.providerData = undefined;
    }
}

export { describeChannelError, resolveProvider };
