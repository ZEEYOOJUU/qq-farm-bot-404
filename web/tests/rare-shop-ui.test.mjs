import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const exists = relative => fs.existsSync(path.join(ROOT, relative))

function cardSlices(settings) {
    const merchantStart = settings.indexOf("activeModule === 'merchant'")
    const rareStart = settings.indexOf("activeModule === 'rare-shop'")
    const rareEnd = settings.indexOf("activeModule === 'ranch'")
    assert.ok(merchantStart >= 0 && rareStart > merchantStart && rareEnd > rareStart, '找不到神秘商人或稀有商店卡片边界')
    return {
        merchant: settings.slice(merchantStart, rareStart),
        rare: settings.slice(rareStart, rareEnd),
    }
}

test('稀有商店沿用本项目组件体系，不使用参考仓库的 Naive 弹窗', () => {
    const panel = read('web/src/components/shop/RareShopPanel.vue')
    assert.ok(exists('web/src/components/shop/RareShopPanel.vue'))
    assert.match(panel, /BaseButton/)
    assert.match(panel, /PurchaseQuantityModal/)
    assert.match(panel, /ShopEmptyState/)
    assert.doesNotMatch(panel, /from 'naive-ui/)
    assert.doesNotMatch(panel, /NCard|NModal/)
});

test('看广告刷新改为禁用按钮加提示条，不再弹确认框', () => {
    const panel = read('web/src/components/shop/RareShopPanel.vue')
    // 纯协议客户端拿不到广告平台回执，刷新必然是确定性失败：按钮禁用并直接说明原因。
    assert.match(panel, /看广告刷新暂不可用/)
    assert.match(panel, /disabled/)
    assert.match(panel, /游戏内看完广告/)
    assert.doesNotMatch(panel, /ConfirmModal/)
    assert.doesNotMatch(panel, /confirmRefresh/)
});

test('商城页签接入稀有商店并复用现有工具栏', () => {
    const view = read('web/src/views/Shop.vue')
    assert.match(view, /import RareShopPanel/)
    assert.match(view, /tab === 'rare'/)
    assert.match(view, /<RareShopPanel \/>/)
    const toolbar = read('web/src/components/shop/ShopTabToolbar.vue')
    assert.match(toolbar, /'rare'/)
    assert.match(toolbar, /rare:/)
    assert.match(toolbar, /value: 'rare'/)
});

test('商城 store 的稀有接口带账号隔离、价格漂移复核与购买上限', () => {
    const store = read('web/src/stores/shop.ts')
    assert.match(store, /fetchRareShop/)
    assert.match(store, /\/api\/rare-shop/)
    assert.match(store, /\/api\/rare-shop\/refresh/)
    assert.match(store, /\/api\/rare-shop\/purchase/)
    assert.match(store, /expected:\s*\{[\s\S]*?itemId: slot\.reward\.id[\s\S]*?priceId: slot\.price\.id[\s\S]*?price: slot\.price\.count/)
    assert.match(store, /rarePurchasingIndex/)
});

test('设置页提供稀有商店自动购买、金币与购买提醒开关，钻石和自动刷新开关已移除', () => {
    const settings = read('web/src/components/settings/AutomationSettingsTab.vue')
    assert.match(settings, /rare_shop_auto_buy/)
    assert.match(settings, /rare_shop_allow_gold/)
    assert.match(settings, /rare_shop_purchase_notify/)
    assert.doesNotMatch(settings, /mystery_shop_allow_diamond|rare_shop_allow_diamond|rare_shop_auto_refresh/)
    assert.match(settings, /钻石定价的种子不会自动购买/)
    const defaults = read('web/src/composables/settings/useAutomationSettings.ts')
    assert.match(defaults, /rare_shop_auto_buy: false/)
    assert.match(defaults, /rare_shop_allow_gold: true/)
    assert.doesNotMatch(defaults, /mystery_shop_allow_diamond|rare_shop_allow_diamond|rare_shop_auto_refresh/)
    const settingStore = read('web/src/stores/setting.ts')
    assert.match(settingStore, /rare_shop_auto_buy\?: boolean/)
    assert.match(settingStore, /rare_shop_refresh_notify\?: boolean/)
    assert.doesNotMatch(settingStore, /mystery_shop_allow_diamond|rare_shop_allow_diamond|rare_shop_auto_refresh/)
    const dashboard = read('web/src/views/Dashboard.vue')
    assert.match(dashboard, /稀有商店自动购买/)
});

test('账号设置把刷新推送拆分到神秘商人和稀有商店各自卡片', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue')
    assert.doesNotMatch(settings, /shop-notifications/)
    assert.doesNotMatch(settings, /activeModule === 'shop-notifications'/)
    assert.match(settings, /mystery_shop_arrival_notify/)
    assert.match(settings, /rare_shop_refresh_notify/)
    assert.match(settings, /通知与离线/)
    assert.match(settings, /只提醒，不会自动购买/)
    assert.match(settings, /右上角总开关只控制自动购买/)
    assert.match(settings, /到货提醒可单独开启/)
    assert.match(settings, /刷新提醒可单独开启/)

    const { merchant, rare } = cardSlices(settings)
    assert.match(merchant, /mystery_shop_arrival_notify/)
    assert.doesNotMatch(merchant, /rare_shop_refresh_notify/)
    assert.match(rare, /rare_shop_refresh_notify/)
    assert.doesNotMatch(rare, /mystery_shop_arrival_notify/)
    // 钻石只能手动购买的说明分别落在两张卡片内。
    assert.match(merchant, /钻石定价商品不会自动购买/)
    assert.match(rare, /钻石定价的种子不会自动购买/)

    const defaults = read('web/src/composables/settings/useAutomationSettings.ts')
    assert.match(defaults, /mystery_shop_arrival_notify: false/)
    assert.match(defaults, /rare_shop_refresh_notify: false/)

    const settingStore = read('web/src/stores/setting.ts')
    assert.match(settingStore, /mystery_shop_arrival_notify\?: boolean/)
    assert.match(settingStore, /rare_shop_refresh_notify\?: boolean/)
    assert.doesNotMatch(settingStore, /mystery_shop_allow_diamond|rare_shop_allow_diamond|rare_shop_auto_refresh/)

    const legacy = read('web/src/components/settings/AutomationSettingsTab.vue')
    assert.match(legacy, /神秘商人刷新推送提醒/)
    assert.match(legacy, /稀有商店刷新推送提醒/)
});

test('商城开关全部落在可达的账号设置页，旧钻石和自动刷新绑定已删除', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue')
    for (const key of [
        'mystery_shop_arrival_notify',
        'mystery_shop_purchase_notify',
        'rare_shop_refresh_notify',
        'rare_shop_purchase_notify',
    ]) {
        assert.match(
            settings,
            new RegExp(`v-model="automation\\.automation\\.${key}"`),
            `${key} 必须在可达的账号设置页有绑定`,
        )
    }
    // 卡片总开关控制自动购买，开关绑定通过 moduleEnabled / setModuleEnabled 完成。
    assert.match(settings, /automation\.value\.automation\.rare_shop_auto_buy/)
    assert.match(settings, /automation\.value\.automation\.mystery_shop_auto_buy/)
    for (const removed of ['mystery_shop_allow_diamond', 'rare_shop_allow_diamond', 'rare_shop_auto_refresh']) {
        assert.doesNotMatch(settings, new RegExp(removed), `${removed} 不应再出现在设置页`)
    }
    assert.doesNotMatch(settings, /钻石默认关闭/, '旧的钻石默认关闭文案应被手动购买说明替代')
});

test('设置页说明不会尝试看广告，稀有商店不再有自动刷新承诺', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue')
    assert.match(settings, /无法自动看广告换架/, '必须明说广告换架不可用')
    assert.match(settings, /不会尝试看广告或自动刷新货架/, '必须说明不会尝试看广告')
    assert.match(settings, /货架只由官方每周一、周五轮换/)
    assert.doesNotMatch(settings, /每天只会尝试一次/)
    assert.doesNotMatch(settings, /换架后自动购买/)
    assert.doesNotMatch(settings, /rare_shop_auto_refresh/)
    assert.doesNotMatch(settings, /仅手动购买/)
    // 卡片摘要反映提醒状态，不再展示已退役的换架后自动购买。
    assert.match(settings, /mystery_shop_arrival_notify \? '到货提醒' : '到货提醒关闭'/)
    assert.match(settings, /rare_shop_refresh_notify \? '刷新提醒' : '刷新提醒关闭'/)
    assert.match(settings, /moduleHasActivity/)
    assert.match(settings, /仅提醒/)
});
