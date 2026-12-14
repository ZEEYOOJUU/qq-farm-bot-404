import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const exists = relative => fs.existsSync(path.join(ROOT, relative))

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

test('设置页提供稀有商店自动刷新、金币/钻石与购买提醒开关', () => {
    const settings = read('web/src/components/settings/AutomationSettingsTab.vue')
    assert.match(settings, /rare_shop_auto_refresh/)
    assert.match(settings, /rare_shop_allow_gold/)
    assert.match(settings, /rare_shop_allow_diamond/)
    assert.match(settings, /rare_shop_purchase_notify/)
    const defaults = read('web/src/composables/settings/useAutomationSettings.ts')
    assert.match(defaults, /rare_shop_auto_refresh: false/)
    assert.match(defaults, /rare_shop_allow_gold: true/)
    assert.match(defaults, /rare_shop_allow_diamond: false/)
    const settingStore = read('web/src/stores/setting.ts')
    assert.match(settingStore, /rare_shop_auto_refresh\?: boolean/)
    assert.match(settingStore, /rare_shop_allow_diamond\?: boolean/)
    const dashboard = read('web/src/views/Dashboard.vue')
    assert.match(dashboard, /稀有商店自动购买/)
});

test('账号设置提供神秘商人和稀有商店刷新推送开关', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue')
    assert.match(settings, /shop-notifications/)
    assert.match(settings, /mystery_shop_arrival_notify/)
    assert.match(settings, /rare_shop_refresh_notify/)
    assert.match(settings, /通知与离线/)
    assert.match(settings, /不会自动购买/)

    const defaults = read('web/src/composables/settings/useAutomationSettings.ts')
    assert.match(defaults, /mystery_shop_arrival_notify: false/)
    assert.match(defaults, /rare_shop_refresh_notify: false/)

    const settingStore = read('web/src/stores/setting.ts')
    assert.match(settingStore, /mystery_shop_arrival_notify\?: boolean/)
    assert.match(settingStore, /rare_shop_refresh_notify\?: boolean/)

    const legacy = read('web/src/components/settings/AutomationSettingsTab.vue')
    assert.match(legacy, /神秘商人刷新推送提醒/)
    assert.match(legacy, /稀有商店刷新推送提醒/)
});

test('商城相关开关全部落在可达的账号设置页，不再只存在于未挂载组件', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue')
    // 这四个字段此前只在 AutomationSettingsTab.vue 里有绑定，而那个组件没有任何 import。
    for (const key of [
        'mystery_shop_allow_diamond',
        'mystery_shop_purchase_notify',
        'rare_shop_auto_refresh',
        'rare_shop_purchase_notify',
    ]) {
        assert.match(
            settings,
            new RegExp(`v-model="automation\\.automation\\.${key}"`),
            `${key} 必须在可达的账号设置页有绑定`,
        )
    }
    // 钻石默认关闭这条承诺要能在卡片上被看到。
    assert.match(settings, /钻石默认关闭/)
});

test('设置页明确说明广告换架不可用，并警告换架会连带自动购买', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue')
    // 纯协议客户端拿不到广告平台回执，不能暗示"能自动换架"。
    assert.match(settings, /无法自动看广告换架/, '必须明说广告换架不可用')
    assert.match(settings, /换架后自动购买/, '开关真实语义是换架后自动购买')
    assert.match(settings, /不要开启/, '必须对金币敏感用户给出明确劝阻')
    assert.match(settings, /手动(购买|挑选)/, '必须给出替代路径：推送后手动购买')

    // 卡片摘要也要如实反映，不能继续把广告换架当卖点。
    assert.match(settings, /仅手动购买/)
    assert.match(settings, /rare_shop_auto_refresh \? '换架后自动购买' : '仅手动购买'/)
});
