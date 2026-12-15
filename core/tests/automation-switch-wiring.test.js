const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    DEFAULT_ACCOUNT_CONFIG,
    ALLOWED_AUTOMATION_KEYS,
    normalizeAccountConfig,
} = require('../dist/config/account-config-rules');

const ROOT = path.resolve(__dirname, '../..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

// issue #73：设置页能看到、后端没注册 → 保存被白名单静默丢弃。
const WIRED_KEYS = ['star_solar_claim', 'golden_bug_clear', 'friend_golden_bug'];

test('三个开关都进了自动化白名单，开关值保存后能原样回读', () => {
    for (const key of WIRED_KEYS) {
        assert.ok(ALLOWED_AUTOMATION_KEYS.has(key), `${key} 必须进 ALLOWED_AUTOMATION_KEYS，否则保存会被静默丢弃`);
        assert.equal(
            typeof DEFAULT_ACCOUNT_CONFIG.automation[key],
            'boolean',
            `${key} 必须在 DEFAULT_ACCOUNT_CONFIG.automation 里声明为布尔`,
        );

        const on = normalizeAccountConfig({ automation: { [key]: true } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
        assert.equal(on.automation[key], true, `${key}=true 保存后必须能读回 true`);

        const off = normalizeAccountConfig({ automation: { [key]: false } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
        assert.equal(off.automation[key], false, `${key}=false 保存后必须能读回 false`);
    }
});

test('默认值：清理黄金虫沿用现有行为，放黄金虫与自动领取默认关', () => {
    // 清理黄金虫/足球/乌云本来就在一键务农里做，默认开启不改变现有行为；
    // 放黄金虫会消耗背包道具，自动领取会让每次刷新多一次查询，都交给用户主动开启。
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.golden_bug_clear, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.friend_golden_bug, false);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.star_solar_claim, false);
});

test('golden_bug_clear 只拦自动巡田，手动一键务农照旧清理', () => {
    const farmScheduler = read('core/src/services/farm/scheduler.ts');
    assert.match(
        farmScheduler,
        /const clearInteractionItems = opType !== 'all' \|\| isAutomationOn\('golden_bug_clear'\)/,
        '开关必须只对 opType=all（自动巡田）生效',
    );
    assert.match(farmScheduler, /const interactionCleanupLandIds: number\[\] = clearInteractionItems \? status\.needInteractionCleanup : \[\]/);
    // 摘要与日志都不能再直接引用未过滤的列表，否则会报「道具 2」却一个都没清。
    assert.doesNotMatch(farmScheduler, /parts\.push\(`道具\$\{status\.needInteractionCleanup\.length\}`\)/);
    assert.doesNotMatch(farmScheduler, /\.\.\.status\.needInteractionCleanup,/);
});

test('friend_golden_bug 只在捣乱分支里使用，且走已进入农场的放置通道', () => {
    const visit = read('core/src/services/friend/visit-strategy.ts');
    const badBranch = visit.indexOf('if (badEnabled && !schedulerRef().isBadOperationLimitReached())');
    const goldenUse = visit.indexOf("isAutomationOn('friend_golden_bug')");
    const leaveFarm = visit.lastIndexOf('await leaveFriendFarm(gid);');
    assert.ok(badBranch > 0, '找不到捣乱分支');
    assert.ok(goldenUse > badBranch, '放黄金虫必须挂在「好友捣乱」主开关的分支里，不能在别处新开放虫入口');
    assert.ok(leaveFarm > goldenUse, '放黄金虫必须在离开好友农场之前');
    assert.match(visit, /require\('\.\/golden-bug'\)/);
    assert.match(visit, /placeGoldenBugs\(gid, lands, goldenTargets\)/);
    // 已经放了黄金虫的地块不再叠普通虫。
    assert.match(visit, /toProcess = toProcess\.filter\(\(id: number\) => !done\.has\(id\)\)/);

    const items = read('core/src/services/friend-interaction-items.ts');
    assert.match(items, /function useFriendInteractionItemInEnteredFarm/, '必须有不自己 Enter/Leave 的放置通道');
    assert.match(items, /useFriendInteractionItemInEnteredFarm,/, '新通道要导出给巡查用');
});

test('star_solar_claim 有定时任务，领取与答题都走同一开关', () => {
    const worker = read('core/src/core/worker.ts');
    assert.match(worker, /function isSolarTermClaimEnabled/, '开关判断必须集中一处');
    assert.match(worker, /automation\.star_solar_claim/);
    assert.match(worker, /'solar_term_claim_interval'/);
    assert.match(worker, /'solar_term_claim_first_run'/);
    assert.match(worker, /'solar_term_claim_after_save'/, '刚打开开关要给一次立即执行的机会');
    assert.match(worker, /claimClaimableSolarTerms/);
    assert.match(worker, /节令自动答题/, '答题结果要能在日志里看到');
    assert.match(worker, /solarQuizSkipNotified/, '题库缺失的提示不能每半小时刷一条');

    const stellar = read('core/src/services/activity-center/stellar.ts');
    assert.match(stellar, /async function claimClaimableSolarTerms/);
    assert.match(stellar, /async function answerSolarQuizzes/);
    assert.match(stellar, /pickSolarQuizTargets\(calendar\?\.events\)/);
    // 领取与答题独立：答题失败不能把领取一起丢掉。
    const claimBlock = stellar.slice(stellar.indexOf('async function claimClaimableSolarTerms'));
    assert.match(claimBlock, /stage: 'answer'/);
    assert.match(claimBlock, /filter\(\(term: any\) => term\?\.canClaim === true\)/, '只领明确可领取的节令，不猜状态');

    const quiz = read('core/src/services/activity-center/solar-term-quiz.ts');
    assert.match(quiz, /event\?\.canAnswer !== true/, '服务端说不能答就不答');
    assert.match(quiz, /wrongOptions\.includes\(answerIndex\)/, '答案被标成错项时必须跳过');
});

test('活动中心把自动领取暴露到服务层，worker 才能调用', () => {
    const center = read('core/src/services/activity-center.ts');
    assert.match(center, /claimClaimableSolarTerms,/);
    const service = require('../dist/services/activity-center');
    assert.equal(typeof service.claimClaimableSolarTerms, 'function');
});

test('商城刷新提醒拆分到各自卡片，旧钻石与自动刷新开关不再进入账号配置白名单', () => {
    for (const key of ['mystery_shop_arrival_notify', 'rare_shop_refresh_notify', 'rare_shop_auto_buy']) {
        assert.ok(ALLOWED_AUTOMATION_KEYS.has(key), `${key} 必须允许按账号保存`);
        assert.equal(DEFAULT_ACCOUNT_CONFIG.automation[key], false, `${key} 默认应关闭`);
        const on = normalizeAccountConfig({ automation: { [key]: true } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
        assert.equal(on.automation[key], true, `${key}=true 必须能回读`);
    }

    for (const removed of ['mystery_shop_allow_diamond', 'rare_shop_allow_diamond', 'rare_shop_auto_refresh']) {
        assert.equal(ALLOWED_AUTOMATION_KEYS.has(removed), false, `${removed} 必须已从账号配置白名单移除`);
        assert.equal(DEFAULT_ACCOUNT_CONFIG.automation[removed], undefined, `${removed} 默认值应已移除`);
        const dropped = normalizeAccountConfig({ automation: { [removed]: true } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
        assert.equal(dropped.automation[removed], undefined, `${removed} 旧值不得重新生效`);
    }

    const accountSettings = read('web/src/components/settings/AccountFeatureSettings.vue');
    assert.doesNotMatch(accountSettings, /shop-notifications/, '独立商城提醒卡片应已拆分删除');
    assert.doesNotMatch(accountSettings, /mystery_shop_allow_diamond|rare_shop_allow_diamond|rare_shop_auto_refresh/);
    assert.match(accountSettings, /mystery_shop_arrival_notify/);
    assert.match(accountSettings, /rare_shop_refresh_notify/);
    assert.match(accountSettings, /rare_shop_auto_buy/);
    assert.match(accountSettings, /钻石定价商品不会自动购买/);
    assert.match(accountSettings, /钻石定价的种子不会自动购买/);
    assert.match(accountSettings, /不会尝试看广告/);

    // 到货提醒必须落在神秘商人卡片内，刷新提醒必须落在稀有商店卡片内，不能互相串卡。
    const merchantStart = accountSettings.indexOf("activeModule === 'merchant'");
    const rareStart = accountSettings.indexOf("activeModule === 'rare-shop'");
    const rareEnd = accountSettings.indexOf("activeModule === 'ranch'");
    assert.ok(merchantStart >= 0 && rareStart > merchantStart && rareEnd > rareStart);
    const merchantCard = accountSettings.slice(merchantStart, rareStart);
    const rareCard = accountSettings.slice(rareStart, rareEnd);
    assert.match(merchantCard, /mystery_shop_arrival_notify/);
    assert.doesNotMatch(merchantCard, /rare_shop_refresh_notify/);
    assert.match(rareCard, /rare_shop_refresh_notify/);
    assert.doesNotMatch(rareCard, /mystery_shop_arrival_notify/);

    const legacySettings = read('web/src/components/settings/AutomationSettingsTab.vue');
    assert.match(legacySettings, /mystery_shop_arrival_notify/);
    assert.match(legacySettings, /rare_shop_refresh_notify/);
    assert.match(legacySettings, /rare_shop_auto_buy/);
    assert.doesNotMatch(legacySettings, /mystery_shop_allow_diamond|rare_shop_allow_diamond|rare_shop_auto_refresh/);
});
