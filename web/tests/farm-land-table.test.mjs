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

test('土地列表按需求顺序显示九个只读列', () => {
  const table = read('web/src/components/FarmLandTable.vue')
  const headers = [...table.matchAll(/<th scope="col"[^>]*>\s*([^<]+?)\s*<\/th>/g)]
    .map(match => match[1].trim())
  assert.deepEqual(headers, [
    '地块',
    '名称',
    '季段',
    '阶段',
    '倒计时',
    '变异',
    '预计数量',
    '预计经验',
    '预计收入',
  ])
  assert.match(table, /<caption class="sr-only">\s*土地详情列表/)
  assert.match(table, /<th scope="row"/)
  assert.match(table, /overflow-x-auto/)
  assert.match(table, /min-w-\[940px\] table-fixed/)
  assert.equal([...table.matchAll(/<col style="width:/g)].length, 9)
  // 纯展示，不提供任何操作入口。
  assert.doesNotMatch(table, /@click=/)
  assert.doesNotMatch(table, /<button/)
})

test('土地列表复用有效行、作物名称、季数、阶段、倒计时，并将变异改为紧凑文字标签', () => {
  const table = read('web/src/components/FarmLandTable.vue')
  assert.match(table, /const rows = computed\(\(\) => effectiveFarmLands\(props\.lands\)\)/)
  assert.match(table, /v-for="land in rows"/)
  assert.match(table, /cropName\(land\)/)
  assert.match(table, /showSizeBadge\(land\)/)
  assert.match(table, /seasonText\(land\)/)
  assert.match(table, /stageText\(land\)/)
  assert.match(table, /countdownText\(land\)/)
  assert.match(table, /v-for="effect in mutants\(land\)"/)
  assert.match(table, /:title="mutantTitle\(effect\)"/)
  assert.match(table, /\{\{ effect\.name \|\| '变异' \}\}/)
  assert.match(table, /v-if="mutants\(land\)\.length" class="flex max-w-28 flex-wrap items-center gap-1"/)
  assert.match(table, /border-purple-200/)
  assert.match(table, /rounded bg-purple-50/)
  assert.match(table, /text-\[11px\]/)
  assert.doesNotMatch(table, /mutantIconUrl/)
  assert.doesNotMatch(table, /<img/)
  assert.doesNotMatch(table, /role="img"/)
  // 自家土地不显示偷取标记。
  assert.doesNotMatch(table, /可偷/)
})

test('土地列表展示预计数量、经验与多币种收入，加成提示使用百分比', () => {
  const table = read('web/src/components/FarmLandTable.vue')
  const view = read('web/src/utils/farm-land-view.ts')
  const store = read('web/src/stores/farm.ts')
  assert.match(store, /export interface HarvestForecastIncome/)
  assert.match(store, /export interface HarvestForecast/)
  assert.match(store, /harvestForecast\?: HarvestForecast \| null/)
  assert.match(table, /import type \{ HarvestForecast, HarvestForecastIncome, Land \} from '@\/stores\/farm'/)
  assert.match(table, /land\.harvestForecast/)
  assert.match(table, /function forecastFruitCount\(land: Land\)/)
  assert.match(table, /formatFarmNumber\(forecastOf\(land\)\?\.fruitCount\)/)
  assert.match(table, /forecastFruitCount\(land\)/)
  assert.match(table, /forecastExp\(land\)/)
  assert.match(table, /v-for="income in forecastIncomes\(land\)"/)
  assert.match(table, /:key="income\.currencyId"/)
  assert.match(table, /formatFarmNumber\(income\.total\)/)
  assert.match(table, /income\.currencyName/)
  assert.match(table, /:title="forecastTitle\(land\)"/)
  assert.match(table, /变异售价倍率/)
  assert.match(table, /享受土地产量加成/)
  assert.match(table, /享受土地产量加成 \+\$\{formatBonusPercent\(titleForecast\.fruitYieldBonus\)\}/)
  assert.match(table, /忽略土地产量加成/)
  assert.match(table, /\(1 \+ \$\{formatBonusPercent\(titleForecast\.expBonus\)\}\)/)
  assert.match(view, /export function formatBonusPercent\(value: unknown\)/)
  assert.match(view, /numeric \/ 100/)
  assert.match(view, /toFixed\(2\)/)
  assert.match(view, /return `\$\{Number\(\(numeric \/ 100\)\.toFixed\(2\)\)\}%`/)
  assert.match(table, /按单次收获毛收入估算，不扣种子成本/)
})

test('土地列表每行以等级着色，紫晶为紫色、蓝晶为蓝色并适配深色模式', () => {
  const table = read('web/src/components/FarmLandTable.vue')
  assert.match(table, /:data-level="landLevelIndex\(land\)"/)
  assert.match(table, /:class="\{ 'opacity-60': land\.status === 'locked' \}"/)
  assert.match(table, /\.farm-land-row > th:first-child\s*\{[\s\S]{0,140}inset 4px 0 0 var\(--farm-row-accent/)
  for (let level = 1; level <= 6; level += 1)
    assert.match(table, new RegExp(`\\.farm-land-row\\[data-level='${level}'\\]`))

  assert.match(table, /\.farm-land-row\[data-level='5'\]\s*\{\s*--farm-row-bg: #faf5ff;\s*--farm-row-hover: #f3e8ff;\s*--farm-row-accent: #a855f7;/)
  assert.match(table, /\.farm-land-row\[data-level='6'\]\s*\{\s*--farm-row-bg: #f0f9ff;\s*--farm-row-hover: #e0f2fe;\s*--farm-row-accent: #0ea5e9;/)
  assert.match(table, /\.dark \.farm-land-row\[data-level='5'\]/)
  assert.match(table, /\.dark \.farm-land-row\[data-level='6'\]/)
})

test('共享展示工具为空数据提供占位并格式化多币种数值', () => {
  const view = read('web/src/utils/farm-land-view.ts')
  assert.match(view, /if \(value === null \|\| value === undefined \|\| value === ''\)\s*return '—'/)
  assert.match(view, /Number\.isFinite\(numeric\)/)
  assert.match(view, /numeric\.toLocaleString\('zh-CN'\)/)
  assert.match(view, /if \(status === 'locked'\)\s*return '未解锁'/)
  assert.match(view, /if \(status === 'empty'\)\s*return '空地'/)
  assert.match(view, /if \(status === 'harvestable'[\s\S]{0,180}return '已成熟'[\s\S]{0,180}formatRemain\(/)
  assert.match(view, /return total > 0 \? `\$\{current\} \/ \$\{total\} 季` : `\$\{current\} 季`/)
})
