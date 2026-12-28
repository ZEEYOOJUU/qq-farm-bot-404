import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const read = rel => readFileSync(resolve(here, rel), 'utf8')

const SOURCES = {
  'web/src/views/Restaurant.vue': read('../src/views/Restaurant.vue'),
  'web/src/components/settings/AccountFeatureSettings.vue': read('../src/components/settings/AccountFeatureSettings.vue'),
  'web/src/composables/settings/useAutomationSettings.ts': read('../src/composables/settings/useAutomationSettings.ts'),
  'web/src/stores/setting.ts': read('../src/stores/setting.ts'),
  'core/src/services/restaurant/index.ts': read('../../core/src/services/restaurant/index.ts'),
  'core/src/services/restaurant/automation.ts': read('../../core/src/services/restaurant/automation.ts'),
  'core/src/config/account-config-rules.ts': read('../../core/src/config/account-config-rules.ts'),
  'core/src/types/config.ts': read('../../core/src/types/config.ts'),
}

test('餐厅主入口提供仓库、菜谱、工作、装修，仓库/菜谱/工作已实现', () => {
  const view = SOURCES['web/src/views/Restaurant.vue']
  for (const label of ['仓库', '菜谱', '工作', '装修']) {
    assert.match(view, new RegExp(`label: '${label}'`), `缺少主入口 ${label}`)
  }
  assert.match(view, /activeTab === 'warehouse'/)
  assert.match(view, /activeTab === 'recipes'/)
  assert.match(view, /activeTab === 'work'/)
  assert.match(view, /装修页面（布局编辑、皮肤切换、扩建与家具升级）将在下次补充/)
})

test('菜谱页展示真实菜品名称与图标，并提供补货/替换/研发/加速按钮', () => {
  const view = SOURCES['web/src/views/Restaurant.vue']
  assert.match(view, /dishName\(dispatch\.dishId\)/)
  assert.match(view, /slot\.dishName \|\| '未上架'/)
  assert.match(view, /:src="dish\.icon"/)
  assert.match(view, /dish\.cuisineName/)
  assert.match(view, /label: '补货'/)
  assert.match(view, /label: '替换'/)
  assert.match(view, /label: '研发'/)
  assert.match(view, /researchCost != null \? `消耗 \$\{dish\.researchCost\} 美食金币`/)
  assert.match(view, /预估售罄时间/)
  assert.match(view, /主菜系/)
  assert.match(view, /setRecipeSide\('main'\)/)
  assert.match(view, /setRecipeSide\('side'\)/)
  assert.match(view, /RestockDish/)
  assert.match(view, /ReplaceDish/)
  assert.match(view, /ResearchRecipe/)
  assert.match(view, /SpeedUpRecipeResearch/)
  assert.match(view, /非当前菜系/)
  assert.match(view, /仅当前主菜系可研发/)
  assert.match(view, /dish\.type === 'side'/)
  assert.match(view, /Number\(dish\.cuisineId\) === currentCuisineId/)
  assert.doesNotMatch(view, /菜品 \{\{ recipe\.dishId \}\}/, '菜谱列表不能只显示菜品 ID')
})

test('工作页包含店铺员工、我的兼职和人才市场，支持好友雇佣', () => {
  const view = SOURCES['web/src/views/Restaurant.vue']
  for (const text of ['工作管理', '店铺员工', '我的兼职', '人才市场', '已雇佣', '还可雇佣', '日志', '搜索昵称', '受雇状态']) {
    assert.match(view, new RegExp(text), `工作页缺少 ${text}`)
  }
  assert.match(view, /HireStaff/)
  assert.match(view, /target\.cfgId = candidate\.cfgId/)
  assert.match(view, /candidate\.isFriend/)
  assert.match(view, /selectedJobFor\(candidate\)/)
  assert.match(view, /jobFull\(job\.id\)/)
  assert.match(view, /HIRE_DURATIONS/)
})

test('仓库页展示餐厅道具并支持使用，家具与皮肤移至装修页', () => {
  const view = SOURCES['web/src/views/Restaurant.vue']
  assert.match(view, /格子上限/)
  assert.match(view, /selectedWarehouseItem/)
  assert.match(view, /当前可售卖份数/)
  assert.match(view, /UseRestaurantItem/)
  assert.match(view, /warehouseItems/)
  // 仓库不再展示家具、皮肤名称列表；家具/皮肤在装修面板
  const warehouseStart = view.indexOf('<!-- 仓库')
  const recipeStart = view.indexOf('<!-- 菜谱 -->')
  const warehouseSection = view.slice(warehouseStart, recipeStart)
  assert.doesNotMatch(warehouseSection, /已拥有皮肤/)
  assert.doesNotMatch(warehouseSection, /家具商店/)
  assert.match(view, /未摆放家具/)
  assert.match(view, /已拥有皮肤/)
  const backend = SOURCES['core/src/services/restaurant/index.ts']
  assert.match(backend, /GetBagTab/)
  assert.match(backend, /GetBag/)
  assert.match(backend, /normalizeWarehouse/)
  assert.match(backend, /UseRestaurantItem/)
  assert.match(backend, /GetBuildInventory/)
  assert.match(backend, /normalizeInventory/)
  assert.match(backend, /GetStaffCandidates/)
  assert.match(backend, /normalizeStaffCandidates/)
})

test('菜谱菜品研发弹窗：选食材自动试菜提示对错，配方正确后才可研发', () => {
  const view = SOURCES['web/src/views/Restaurant.vue']
  assert.match(view, /菜品研发/)
  assert.match(view, /toggleResearchIngredient/)
  assert.match(view, /TrialRecipe/)
  assert.match(view, /researchTrial/)
  assert.match(view, /正确配方/)
  assert.match(view, /错误配方/)
  assert.match(view, /researchCanSubmit/)
  assert.match(view, /RevealRecipe/)
  assert.match(view, /提示/)
  assert.match(view, /研究|研发/)
  assert.match(view, /ingredientCount/)
  assert.match(view, /researchIngredients/)
})

test('餐厅页按视图分片加载并合并缓存，带账号代际与场景恢复提示', () => {
  const view = SOURCES['web/src/views/Restaurant.vue']
  assert.match(view, /const VIEW_BY_TAB: Record<TabKey, string> = \{/)
  assert.match(view, /params: \{ view \}/)
  assert.match(view, /let loadSeq = 0/)
  assert.match(view, /let accountEpoch = 0/)
  assert.match(view, /requestSeq !== loadSeq \|\| epoch !== accountEpoch/)
  assert.match(view, /const merged: any = \{ \.\.\.previous, \.\.\.payload \}/)
  assert.match(view, /sceneRestored === false \|\| payload\.refreshRequired/)
  assert.match(view, /sceneRestored === false \|\| result\.refreshRequired/)
  assert.match(view, /watch\(activeTab,/)
  assert.match(view, /\/restaurant\/ui\/tab-main\.png/)
  assert.match(view, /\/restaurant\/ui\/recipe-pattern\.png/)
  assert.match(view, /candidate\.workingJob/)
})

test('自动雇佣好友默认关闭并受允许消耗总控约束', () => {
  const comp = SOURCES['web/src/composables/settings/useAutomationSettings.ts']
  const store = SOURCES['web/src/stores/setting.ts']
  const ui = SOURCES['web/src/components/settings/AccountFeatureSettings.vue']
  const rules = SOURCES['core/src/config/account-config-rules.ts']
  const types = SOURCES['core/src/types/config.ts']
  const automation = SOURCES['core/src/services/restaurant/automation.ts']
  for (const source of [comp, rules]) {
    assert.match(source, /restaurant_auto_hire_friend: false/)
  }
  assert.match(store, /restaurant_auto_hire_friend\?: boolean/)
  assert.match(types, /restaurant_auto_hire_friend: boolean/)
  assert.match(ui, /automation\.restaurant_auto_hire_friend/)
  assert.match(ui, /自动雇佣好友/)
  assert.match(automation, /restaurant_auto_hire_friend/)
  assert.match(automation, /selectFriendCandidate/)
  assert.match(automation, /MAX_HIRE_FRIENDS_PER_TICK/)
})
