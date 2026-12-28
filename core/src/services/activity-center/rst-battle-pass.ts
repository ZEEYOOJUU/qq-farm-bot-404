export {};

/**
 * 爆单计划 · 餐厅成长基金（2026123000 / 2026123001，type 23 GROWTH_FUND，client_id 222）。
 *
 * 协议来源：2026-12-28 微信 1.19.0.2 抓包 + 官方 activitypb 生成代码。
 * - ActivityService.List(game_scene_id=3) 返回活动组与 growth_fund 全量结构；
 * - ActivityService.Operate cmd 76 = GROWTH_FUND_CLAIM（tier_id=0 一次领取全部可领档）；
 * - cmd 101 = GROWTH_FUND_MARK_ANIM_PLAYED（每档动画已播标记，仅表现层状态）；
 * - cmd 100 = BUY_EXP，102 = BUY_OFFER，103 = SEND_GIFT，104 = RESOLVE_GIFT（手工入口）。
 */

const { RST_BATTLE_PASS_ACTIVITY_ID, RST_BATTLE_PASS_GROUP_ID, RST_BATTLE_PASS_BEGIN_SEC, RST_BATTLE_PASS_END_SEC, isRstBattlePassActive } = require('../../config/rst-battle-pass-window');

const OPERATE_TYPES = {
    GROWTH_FUND_CLAIM: 76,
    GROWTH_FUND_BUY_EXP: 100,
    GROWTH_FUND_MARK_ANIM_PLAYED: 101,
    GROWTH_FUND_BUY_OFFER: 102,
    GROWTH_FUND_SEND_GIFT: 103,
    GROWTH_FUND_RESOLVE_GIFT: 104,
};

function createRstBattlePassService(deps: any) {
    const { types, sendMsgAsync, getServerTimeSec, int64String, int64Number, itemDto, businessError, serializeMutation } = deps;

    function plain(value: any): any {
        if (value == null) return value;
        if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
        if (typeof value === 'object' && typeof value.low === 'number' && typeof value.high === 'number') return int64String(value);
        if (Array.isArray(value)) return value.map(plain);
        if (typeof value === 'object') {
            const out: Record<string, any> = {};
            for (const key of Object.keys(value)) {
                if (value[key] === undefined) continue;
                out[key] = plain(value[key]);
            }
            return out;
        }
        return value;
    }

    const withRestaurantScene: <T>(operation: () => Promise<T>) => Promise<T> = typeof deps.withRestaurantScene === 'function'
        ? deps.withRestaurantScene
        : (operation) => require('../restaurant').withRestaurantScene(operation);

    function fail(message: string, code = 'RST_BATTLE_PASS_UNAVAILABLE'): never {
        throw businessError(code, message);
    }

    function findActivityEntry(reply: any): any {
        const groups: any[] = Array.isArray(reply?.activities) ? reply.activities : [];
        for (const group of groups) {
            const candidates = [group, ...(Array.isArray(group?.children) ? group.children : [])];
            for (const entry of candidates) {
                if (int64String(entry?.activity?.activity_id) === RST_BATTLE_PASS_ACTIVITY_ID) return entry;
            }
        }
        return null;
    }

    async function readActivityEntry(): Promise<any> {
        return withRestaurantScene(() => readActivityEntryInner());
    }

    async function readActivityEntryInner(): Promise<any> {
        const Req = types.ActivityListRequest;
        const Resp = types.ActivityListReply;
        if (!Req || !Resp) fail('缺少活动列表协议类型', 'RST_BATTLE_PASS_PROTOCOL_MISSING');
        const body = Req.encode(Req.fromObject({ game_scene_id: 3 })).finish();
        const { body: replyBody, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', Buffer.from(body), { timeoutMs: 20000 });
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) fail(`爆单计划活动列表读取失败（code=${errorCode}）`, 'RST_BATTLE_PASS_REJECTED');
        const reply = Resp.decode(replyBody);
        const entry = findActivityEntry(reply);
        if (!entry) {
            // 场景 3 未命中时兜底尝试 GetGroup(group_id=2026123000)。
            try {
                const groupReply = await readGroup();
                if (groupReply) return groupReply;
            } catch {}
            fail('服务端未返回爆单计划活动数据', 'RST_BATTLE_PASS_NOT_FOUND');
        }
        return entry;
    }

    async function readGroup(): Promise<any> {
        const Req = types.GetGroupRequest;
        const Resp = types.GetGroupReply;
        if (!Req || !Resp) return null;
        const body = Req.encode(Req.fromObject({ group_id: RST_BATTLE_PASS_GROUP_ID })).finish();
        const { body: replyBody, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', Buffer.from(body), { timeoutMs: 20000 });
        if (Number(meta?.error_code ?? 0) !== 0) return null;
        const reply = Resp.decode(replyBody);
        const group = reply?.group;
        const children = Array.isArray(group?.children) ? group.children : [];
        return children.find((c: any) => int64String(c?.activity?.activity_id) === RST_BATTLE_PASS_ACTIVITY_ID) || null;
    }

    function normalizeTier(tier: any, fallbackGroupId = 0) {
        return {
            tierId: Number(tier?.tier_id) || 0,
            groupId: Number(tier?.group_id) || fallbackGroupId,
            state: Number(tier?.state) || 0,
            reached: !!tier?.reached,
            claimable: !!tier?.claimable,
            freeClaimed: !!tier?.free_claimed,
            paidClaimed: !!tier?.paid_claimed,
            conditions: (tier?.conditions || []).map((condition: any) => ({
                type: String(condition?.type || ''),
                current: int64String(condition?.current_value),
                target: int64String(condition?.target_value),
                reached: !!condition?.reached,
            })),
            rewards: (tier?.reward || []).map(itemDto),
            freeReward: (tier?.free_reward || []).map(itemDto),
        };
    }

    function normalizeGrowthFund(fund: any) {
        const source = fund || {};
        const groups = (source.groups || []).map((group: any, index: number) => ({
            groupId: Number(group?.group_id) || index + 1,
            unlocked: !!group?.unlocked,
            level: Number(group?.level) || 0,
            hasClaimableReward: !!group?.has_claimable_reward,
            tiers: (group?.tiers || []).map((tier: any) => normalizeTier(tier, Number(group?.group_id) || index + 1)),
        }));
        const legacyTiers = (source.tiers || []).map((tier: any) => normalizeTier(tier, 1));
        const offers = (source.offers || []).map((offer: any) => ({
            offerId: Number(offer?.offer_id) || 0,
            unlockCost: (offer?.unlock_cost || []).map(itemDto),
            grantGroupIds: (offer?.grant_group_ids || []).map((id: any) => Number(id) || 0),
            giftCoupon: (offer?.gift_coupon || []).map(itemDto),
            available: !!offer?.available,
        }));
        const giftRules = (source.gift_rules || []).map((rule: any) => ({
            giftRuleId: Number(rule?.gift_rule_id) || 0,
            grantGroupIds: (rule?.grant_group_ids || []).map((id: any) => Number(id) || 0),
            couponCost: itemDto(rule?.coupon_cost),
        }));
        const pendingGifts = (source.pending_gifts || []).map((gift: any) => ({
            giftId: String(gift?.gift_id || ''),
            senderGid: int64String(gift?.sender_gid),
            senderName: String(gift?.sender_name || ''),
            senderAvatarUrl: String(gift?.sender_avatar_url || ''),
            confirmDeadlineAt: int64String(gift?.confirm_deadline_at),
            grantGroupIds: (gift?.grant_group_ids || []).map((id: any) => Number(id) || 0),
            giftRuleId: Number(gift?.gift_rule_id) || 0,
            state: Number(gift?.state) || 0,
            receiverGid: int64String(gift?.receiver_gid),
        }));
        const animPlayedTiers: Record<string, number> = {};
        for (const [key, value] of Object.entries(source.anim_played_tiers || {})) {
            animPlayedTiers[String(key)] = Number(value) || 0;
        }
        const allTiers = [
            ...groups.flatMap((group: any) => group.tiers),
            ...legacyTiers,
        ];
        const claimableTiers = allTiers.filter((tier: any) => tier.claimable);
        const fallbackClaimable = groups.some((group: any) => group.unlocked && group.tiers.some((tier: any) => tier.state === 2));
        const score = int64String(source.score);
        const freeGroup = groups.find((group: any) => group.groupId === 1) || groups[0];
        // 餐厅成长基金回包顶层 level 常为 0，实际计划等级在 group(免费档).level 上。
        const level = Number(freeGroup?.level) || Number(source.level) || 0;
        return {
            unlocked: !!source.unlocked,
            score,
            level,
            passType: Number(source.pass_type) || 0,
            expPerDiamond: int64String(source.exp_per_diamond),
            scoreItemId: int64String(source.score_item_id),
            unlockCosts: (source.unlock_cost || []).map(itemDto),
            groups,
            legacyTiers,
            offers,
            giftRules,
            pendingGifts,
            animPlayedTiers,
            claimableTierIds: claimableTiers.map((tier: any) => tier.tierId),
            canClaimAny: claimableTiers.length > 0 || fallbackClaimable,
        };
    }

    async function getRstBattlePassActivity(): Promise<any> {
        const entry = await readActivityEntry();
        const head = entry?.activity || {};
        const growth = normalizeGrowthFund(entry?.growth_fund);
        const serverTime = getServerTimeSec();
        const startTime = int64Number(head.begin_time) || RST_BATTLE_PASS_BEGIN_SEC;
        const endTime = int64Number(head.end_time) || RST_BATTLE_PASS_END_SEC;
        const status = Number(head.status ?? head.field_20) || 0;
        const active = isRstBattlePassActive(serverTime) && serverTime >= startTime && serverTime <= endTime && status !== 2;
        return {
            activityId: RST_BATTLE_PASS_ACTIVITY_ID,
            groupId: RST_BATTLE_PASS_GROUP_ID,
            title: String(head.name || '爆单计划'),
            startTime,
            endTime,
            serverTime,
            active,
            status,
            ...growth,
            scoreItem: itemDto({ id: growth.scoreItemId, count: '1' }),
        };
    }

    async function operate(cmd: number, subFields: Record<string, any>): Promise<any> {
        return withRestaurantScene(() => operateInner(cmd, subFields));
    }

    async function operateInner(cmd: number, subFields: Record<string, any>): Promise<any> {
        const Req = types.RstBattlePassOperateRequest;
        const Resp = types.ActivityOperateReply;
        if (!Req || !Resp) fail('缺少爆单计划操作协议类型', 'RST_BATTLE_PASS_PROTOCOL_MISSING');
        const payload = { id: RST_BATTLE_PASS_ACTIVITY_ID, cmd, ...subFields };
        const body = Req.encode(Req.fromObject(payload)).finish();
        const { body: replyBody, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(body), { timeoutMs: 20000 });
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`爆单计划操作被拒绝（cmd=${cmd}, code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'RST_BATTLE_PASS_REJECTED');
        }
        return { reply: Resp.decode(replyBody), rawBody: Buffer.from(replyBody) };
    }

    function replyToDto(reply: any) {
        const growth = reply?.data?.growth_fund ? normalizeGrowthFund(reply.data.growth_fund) : null;
        return {
            activityId: int64String(reply?.activity_id),
            operateType: int64String(reply?.operate_type),
            rewards: (reply?.rewards || []).map(itemDto),
            growth,
            raw: plain(reply),
        };
    }

    function replyAnimPlayedTiers(reply: any): Record<string, number> {
        const source = reply?.data?.growth_fund?.anim_played_tiers || {};
        const out: Record<string, number> = {};
        for (const [key, value] of Object.entries(source)) out[String(key)] = Number(value) || 0;
        return out;
    }

    async function markAnimPlayedTiers(tiers: Record<string, number>): Promise<any> {
        const clean: Record<string, number> = {};
        for (const [key, value] of Object.entries(tiers || {})) {
            const n = Number(value) || 0;
            if (n > 0) clean[String(key)] = n;
        }
        if (!Object.keys(clean).length) return null;
        try {
            return await operate(OPERATE_TYPES.GROWTH_FUND_MARK_ANIM_PLAYED, { growth_fund_mark_anim_played: { anim_played_tiers: clean } });
        } catch {
            return null; // 动画标记属于表现层状态，失败不影响领奖结果。
        }
    }

    /** 领取成长基金可领档位（cmd 76 tier_id=0），并自动上报本次领到档位的动画标记（cmd 101）。 */
    async function claimRstBattlePass(_accountId?: any): Promise<any> {
        return serializeMutation(async () => {
            const { reply } = await operate(OPERATE_TYPES.GROWTH_FUND_CLAIM, { growth_fund_claim: { tier_id: 0 } });
            const dto = replyToDto(reply);
            const claim = reply?.growth_fund_claim || {};
            const claimedTiers = (claim.claimed_tiers || []).map((row: any) => ({
                groupId: Number(row?.group_id) || 0,
                tierId: Number(row?.tier_id) || 0,
            }));
            const maxByGroup: Record<string, number> = {};
            for (const row of claimedTiers) {
                if (!row.groupId || !row.tierId) continue;
                maxByGroup[String(row.groupId)] = Math.max(maxByGroup[String(row.groupId)] || 0, row.tierId);
            }
            const existingAnim = replyAnimPlayedTiers(reply);
            const animToReport: Record<string, number> = {};
            for (const [groupKey, maxTier] of Object.entries(maxByGroup)) {
                if (maxTier > (existingAnim[groupKey] || 0)) animToReport[groupKey] = maxTier;
            }
            if (Object.keys(animToReport).length) await markAnimPlayedTiers(animToReport);
            return {
                ...dto,
                claimedTierIds: (claim.claimed_tier_ids || []).map((id: any) => Number(id) || 0),
                claimedTiers,
                awards: (claim.awards || []).map(itemDto),
                animReported: animToReport,
            };
        });
    }

    /**
     * 自动化入口：只读检查是否有可领档位；有则调用 claimRstBattlePass。
     * 已购买进阶档时服务端会一并返回已解锁组的可领档位（tier_id=0 由服务端按解锁组判定）。
     */
    async function autoClaimRstBattlePass(_accountId?: any): Promise<any> {
        if (!isRstBattlePassActive(getServerTimeSec())) return { skipped: 'inactive', claimed: false };
        const activity = await getRstBattlePassActivity();
        if (!activity.active) return { skipped: 'inactive', claimed: false };
        const claimableFree = activity.groups.some((group: any) => group.unlocked && group.tiers.some((tier: any) => tier.claimable || tier.state === 2));
        const claimablePaid = activity.groups.some((group: any) => !group.unlocked && false); // 未解锁组不主动尝试，服务端按已购状态返回
        if (!claimableFree && !claimablePaid) return { skipped: 'none', claimed: false };
        const result = await claimRstBattlePass();
        return { claimed: true, ...result };
    }

    /** 手工购买进阶档 / 合作计划（cmd 102，消耗钻石，不自动调用）。 */
    async function buyRstBattlePassOffer(_accountId: any, offerId: unknown): Promise<any> {
        const id = Number(offerId) || 0;
        if (id <= 0) fail('offerId 无效', 'RST_BATTLE_PASS_INVALID');
        return serializeMutation(async () => {
            const { reply } = await operate(OPERATE_TYPES.GROWTH_FUND_BUY_OFFER, { growth_fund_buy_offer: { offer_id: id } });
            return { ...replyToDto(reply), offerId: Number(reply?.growth_fund_buy_offer?.offer_id) || 0 };
        });
    }

    /** 手工购买等级（cmd 100，消耗钻石，不自动调用）。 */
    async function buyRstBattlePassExp(_accountId: any, diamondCount: unknown): Promise<any> {
        const count = Number(diamondCount) || 0;
        if (!Number.isInteger(count) || count <= 0) fail('diamondCount 必须是正整数', 'RST_BATTLE_PASS_INVALID');
        return serializeMutation(async () => {
            const { reply } = await operate(OPERATE_TYPES.GROWTH_FUND_BUY_EXP, { growth_fund_buy_exp: { diamond_count: count } });
            const rsp = reply?.growth_fund_buy_exp || {};
            return { ...replyToDto(reply), addedScore: int64String(rsp.added_score), score: int64String(rsp.score), level: Number(rsp.level) || 0 };
        });
    }

    /** 手工赠送礼券给好友（cmd 103）。 */
    async function sendRstBattlePassGift(_accountId: any, targetGid: unknown, giftRuleId: unknown): Promise<any> {
        const gid = int64Number(targetGid);
        const ruleId = Number(giftRuleId) || 0;
        if (gid <= 0) fail('targetGid 无效', 'RST_BATTLE_PASS_INVALID');
        if (ruleId <= 0) fail('giftRuleId 无效', 'RST_BATTLE_PASS_INVALID');
        return serializeMutation(async () => {
            const { reply } = await operate(OPERATE_TYPES.GROWTH_FUND_SEND_GIFT, { growth_fund_send_gift: { target_gid: int64String(gid), gift_rule_id: ruleId } });
            return { ...replyToDto(reply), giftId: String(reply?.growth_fund_send_gift?.gift_id || '') };
        });
    }

    /** 手工接受/拒绝好友礼券（cmd 104）。 */
    async function resolveRstBattlePassGift(_accountId: any, giftId: unknown, accept: unknown): Promise<any> {
        const id = String(giftId || '').trim();
        if (!id) fail('giftId 无效', 'RST_BATTLE_PASS_INVALID');
        return serializeMutation(async () => {
            const { reply } = await operate(OPERATE_TYPES.GROWTH_FUND_RESOLVE_GIFT, { growth_fund_resolve_gift: { gift_id: id, accept: !!accept } });
            return replyToDto(reply);
        });
    }

    async function markRstBattlePassAnimPlayed(_accountId: any, tiers: unknown): Promise<any> {
        const input = (tiers && typeof tiers === 'object') ? tiers as Record<string, number> : {};
        return serializeMutation(async () => {
            const result = await markAnimPlayedTiers(input);
            return { reported: input, ok: !!result };
        });
    }

    return {
        getRstBattlePassActivity,
        claimRstBattlePass,
        autoClaimRstBattlePass,
        buyRstBattlePassOffer,
        buyRstBattlePassExp,
        sendRstBattlePassGift,
        resolveRstBattlePassGift,
        markRstBattlePassAnimPlayed,
    };
}

module.exports = { createRstBattlePassService, OPERATE_TYPES };
