import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8')
}

test('土地详情提供场景、卡片、列表三视图并沿用旧偏好值', () => {
  const panel = read('web/src/components/FarmPanel.vue')
  assert.match(panel, /import FarmLandList from '@\/components\/FarmLandList\.vue'/)
  assert.match(panel, /import FarmLandTable from '@\/components\/FarmLandTable\.vue'/)
  assert.match(panel, /import SegmentedTabs from '@\/components\/ui\/SegmentedTabs\.vue'/)
  assert.match(panel, /<SegmentedTabs[\s\S]{0,180}v-model="selectedView"/)
  assert.match(panel, /\{ value: 'scene', label: '场景'/)
  assert.match(panel, /\{ value: 'list', label: '卡片'/)
  assert.match(panel, /\{ value: 'table', label: '列表'/)
  assert.match(panel, /type FarmViewMode = 'scene' \| 'list' \| 'table'/)
  assert.match(panel, /stored === 'list' \|\| stored === 'table' \? stored : 'scene'/)
  // 原场景视图必须保留，切换只是增加分支。
  assert.match(panel, /<FarmScene[\s\S]{0,200}@fertilize="handleLandFertilize"/)
  assert.match(panel, /v-if="viewMode === 'scene'"/)
  assert.match(panel, /<FarmLandList v-else-if="viewMode === 'list'" :lands="lands" \/>/)
  assert.match(panel, /<FarmLandTable v-else :lands="lands" \/>/)
  assert.doesNotMatch(panel, /toggleViewMode/)
  assert.doesNotMatch(panel, /farm_land_card_size/)
  assert.match(panel, /const FARM_VIEW_STORAGE_KEY = 'farm_land_view'/)
  assert.match(panel, /localStorage\.setItem\(FARM_VIEW_STORAGE_KEY, value\)/)
  // 非场景视图下 farmViewport 为 null，切回场景必须重新量宽。
  assert.match(panel, /watch\(viewMode,[\s\S]{0,120}nextTick\(updateFarmStageSize\)/)
})

test('共享展示工具合并 2x2 从地块并按编号排序', () => {
  const view = read('web/src/utils/farm-land-view.ts')
  assert.match(view, /filter\(land => land && !land\.occupiedByMaster\)/)
  assert.match(view, /sort\(\(a, b\) => Number\(a\.id\) - Number\(b\.id\)\)/)
  const list = read('web/src/components/FarmLandList.vue')
  assert.match(list, /effectiveFarmLands\(props\.lands\)/)
})

test('土地详情固定使用自适应平铺卡片', () => {
  const list = read('web/src/components/FarmLandList.vue')
  assert.doesNotMatch(list, /const groups = computed/)
  assert.doesNotMatch(list, /group\.level/)
  assert.match(list, /repeat\(auto-fill,minmax\(190px,1fr\)\)/)
  assert.doesNotMatch(list, /repeat\(4,minmax\(0,300px\)\)/)
  // 纯展示，不提供任何操作入口。
  assert.doesNotMatch(list, /@click=/)
})

test('土地卡片继续展示作物图片、状态、阶段、倒计时与缺失需求', () => {
  const list = read('web/src/components/FarmLandList.vue')
  const view = read('web/src/utils/farm-land-view.ts')
  assert.match(list, /land\.plantName/)
  assert.match(list, /land\?\.plantImage \|\| land\?\.seedImage/)
  assert.match(view, /export function statusLabel/)
  assert.match(view, /land\?\.phaseName/)
  assert.match(view, /export function formatRemain/)
  assert.match(list, /formatRemain\(land\.matureInSec\)/)
  // 需求标签按游戏内说法：需要浇水 / 需要除草 / 需要除虫。
  assert.match(list, /需要浇水/)
  assert.match(list, /需要除草/)
  assert.match(list, /需要除虫/)
  assert.doesNotMatch(list, /缺水|缺草|缺虫/)
  // 变异图标地址和名称在共享工具中统一处理，列表与卡片共用。
  assert.match(view, /export function mutants[\s\S]{0,140}land\?\.mutantEffects/)
  assert.match(view, /export function mutantTitle/)
  assert.match(view, /export function mutantIconUrl/)
  assert.match(view, /seed_images_named\/mutant\/\$\{icon\}\.png/)
  assert.match(list, /v-for="effect in mutants\(land\)"/)
  assert.match(list, /:title="mutantTitle\(effect\)"/)
  assert.match(list, /v-if="mutantIconUrl\(effect\)"/)
  // 自家地块不显示「可偷」，成熟只标可收获。
  assert.doesNotMatch(list, /可偷/)
  assert.doesNotMatch(list, /stealableNow/)
  // 卡片样式：48px 作物图 + 估算进度条，底色跟随土地等级。
  assert.match(list, /LAND_LEVEL_CARD_CLASS/)
  assert.match(list, /<MutantAnimationOverlay[\s\S]{0,150}class="h-12 w-12"/)
  assert.match(list, /progressPercent\(land\)/)
  assert.match(list, /PROGRESS_GRADIENT/)
  assert.match(list, /border-gray-300\/80/)
  assert.match(list, /hover:shadow-md/)
  assert.match(list, /:class="cardClass\(land\)"/)
  assert.doesNotMatch(list, /@click=/)
})

test('卡片视图的变异作物继续复用场景动画层', () => {
  const list = read('web/src/components/FarmLandList.vue')
  assert.match(list, /import MutantAnimationOverlay from '@\/components\/MutantAnimationOverlay\.vue'/)
  assert.match(list, /<MutantAnimationOverlay[\s\S]{0,120}:effects="mutants\(land\)"/)

  const overlay = read('web/src/components/MutantAnimationOverlay.vue')
  assert.match(overlay, /has\(5, 'golden'\)/)
  assert.match(overlay, /has\(1, 'frozen'\)/)
  assert.match(overlay, /has\(4, 'moist'\)/)
  assert.match(overlay, /has\(12, 'lightning'\)/)
  assert.match(overlay, /OfficialCrystalMutation/)
  assert.match(overlay, /@keyframes mv-golden-glow/)
  assert.match(overlay, /@keyframes mv-drop-fall/)
  assert.match(overlay, /prefers-reduced-motion/)
})

test('没有状态需求时不渲染状态组与分隔竖线', () => {
  const list = read('web/src/components/FarmLandList.vue')
  assert.match(list, /function hasNeeds\(land: any\)/)
  assert.match(list, /Boolean\(land\?\.needWater \|\| land\?\.needBug \|\| land\?\.needWeed\)/)
  assert.match(list, /<div v-if="hasNeeds\(land\)" class="flex min-w-0 items-center justify-end gap-1">/)
  assert.match(list, /v-if="hasNeeds\(land\) && mutants\(land\)\.length"/)
  assert.doesNotMatch(list, /v-if="mutants\(land\)\.length" class="h-5 border-l/)
})
