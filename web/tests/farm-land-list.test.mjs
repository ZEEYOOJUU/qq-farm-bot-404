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

test('土地详情保留场景视图并新增可记忆的列表切换', () => {
  const panel = read('web/src/components/FarmPanel.vue')
  assert.match(panel, /import FarmLandList from '@\/components\/FarmLandList\.vue'/)
  // 原方案（FarmScene）必须仍在，切换只是加分支。
  assert.match(panel, /<FarmScene[\s\S]{0,200}@fertilize="handleLandFertilize"/)
  assert.match(panel, /v-if="viewMode === 'scene'"/)
  assert.match(panel, /<FarmLandList v-else :lands="lands" \/>/)
  // 偏好落到 localStorage，键名固定，避免以后改名导致用户选择丢失。
  assert.match(panel, /const FARM_VIEW_STORAGE_KEY = 'farm_land_view'/)
  assert.match(panel, /localStorage\.setItem\(FARM_VIEW_STORAGE_KEY, viewMode\.value\)/)
  // 列表视图下 farmViewport 为 null，切回场景必须重新量宽。
  assert.match(panel, /watch\(viewMode,[\s\S]{0,120}nextTick\(updateFarmStageSize\)/)
})

test('土地列表按地块号排序并合并 2x2 从地块', () => {
  const list = read('web/src/components/FarmLandList.vue')
  assert.match(list, /filter\(land => land && !land\.occupiedByMaster\)/)
  assert.match(list, /sort\(\(a, b\) => Number\(a\.id\) - Number\(b\.id\)\)/)
})

test('土地列表按 4 列布局、按地块编号 1..N 排列，不做等级分组', () => {
  const list = read('web/src/components/FarmLandList.vue')
  assert.doesNotMatch(list, /const groups = computed/)
  assert.doesNotMatch(list, /group\.level/)
  assert.match(list, /grid grid-cols-2 gap-2 sm:grid-cols-4/)
  // 纯展示，不提供任何操作入口。
  assert.doesNotMatch(list, /@click=/)
})

test('土地列表展示作物名称、图片、状态、阶段与剩余成熟', () => {
  const list = read('web/src/components/FarmLandList.vue')
  assert.match(list, /land\.plantName/)
  assert.match(list, /land\?\.plantImage \|\| land\?\.seedImage/)
  assert.match(list, /statusLabel\(land\)/)
  assert.match(list, /land\?\.phaseName/)
  assert.match(list, /formatRemain\(land\.matureInSec\)/)
  // 需求标签按游戏内说法：需要浇水 / 需要除草 / 需要除虫。
  assert.match(list, /需要浇水/)
  assert.match(list, /需要除草/)
  assert.match(list, /需要除虫/)
  assert.doesNotMatch(list, /缺水|缺草|缺虫/)
  // 变异要跟着作物名一起展示，不能只剩纯文本名称；用文字标签而不是图片。
  assert.match(list, /v-for="effect in mutants\(land\)"/)
  assert.match(list, /land\?\.mutantEffects/)
  assert.match(list, /\{\{ effect\.name \}\}/)
  assert.doesNotMatch(list, /:src="effect\.image"/)
  // stealable 是作物属性，不是「现在可偷」，生长中不能显示。
  assert.match(list, /function stealableNow/)
  assert.match(list, /v-if="stealableNow\(land\)"/)
  // 卡片样式：土地等级徽标 + 48px 作物图 + 估算进度条。
  assert.match(list, /LAND_LEVEL_NAMES/)
  assert.match(list, /Lv\.\{\{ Number\(land\.level\) \|\| 1 \}\}/)
  assert.match(list, /h-12 w-12 object-contain/)
  assert.match(list, /progressPercent\(land\)/)
  assert.match(list, /PROGRESS_GRADIENT/)
  // 只看信息，不暴露操作入口。
  assert.doesNotMatch(list, /@click=/)
})
