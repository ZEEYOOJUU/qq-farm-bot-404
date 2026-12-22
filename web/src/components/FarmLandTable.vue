<script setup lang="ts">
import type { HarvestForecast, HarvestForecastIncome, Land } from '@/stores/farm'
import { computed } from 'vue'
import {
  countdownText,
  cropName,
  effectiveFarmLands,
  formatBonusPercent,
  formatFarmNumber,
  landLevelIndex,
  levelName,
  levelShortName,
  mutants,
  mutantTitle,
  seasonText,
  stageText,
} from '@/utils/farm-land-view'

const props = defineProps<{
  lands: Land[]
}>()

const rows = computed(() => effectiveFarmLands(props.lands))

function forecastOf(land: Land): HarvestForecast | null {
  return land?.harvestForecast && typeof land.harvestForecast === 'object'
    ? land.harvestForecast
    : null
}

function forecastExp(land: Land) {
  return formatFarmNumber(forecastOf(land)?.exp)
}

function forecastFruitCount(land: Land) {
  return formatFarmNumber(forecastOf(land)?.fruitCount)
}

function forecastIncomes(land: Land): HarvestForecastIncome[] {
  const incomes = forecastOf(land)?.incomes
  return Array.isArray(incomes) ? incomes : []
}

function showSizeBadge(land: Land) {
  const name = cropName(land)
  return Number(land?.plantSize) > 1 && name !== '空地' && name !== '未解锁'
}

function forecastTitle(land: Land) {
  const titleForecast = forecastOf(land)
  if (!titleForecast)
    return '仅生长中或可收获的作物提供预测'

  const lines: string[] = []
  if (titleForecast.exp !== null) {
    lines.push(`单次经验：基础 ${formatFarmNumber(titleForecast.expBase)} × (1 + ${formatBonusPercent(titleForecast.expBonus)}) = ${formatFarmNumber(titleForecast.exp)}`)
  }
  else {
    lines.push('单次经验：缺少当前土地经验加成或作物配置')
  }

  if (titleForecast.fruitCount !== null) {
    const fruitName = titleForecast.fruitName ? `（${titleForecast.fruitName}）` : ''
    const landPart = titleForecast.fruitLandYieldApplied
      ? `享受土地产量加成 +${formatBonusPercent(titleForecast.fruitYieldBonus)}`
      : '忽略土地产量加成'
    lines.push(`单次果实：基础 ${formatFarmNumber(titleForecast.fruitBaseCount)} + ${formatFarmNumber(titleForecast.fruitCountAdd)}，× ${formatFarmNumber(titleForecast.fruitCountMultiplier)}，${landPart} → ${formatFarmNumber(titleForecast.fruitCount)} 个${fruitName}`)
  }
  else {
    lines.push('单次果实：缺少产量、变异或替换果实数据')
  }

  if (titleForecast.saleMultiplier !== null)
    lines.push(`变异售价倍率：× ${formatFarmNumber(titleForecast.saleMultiplier)}`)

  for (const income of titleForecast.incomes)
    lines.push(`预计${income.currencyName}：${formatFarmNumber(income.total)}（${formatFarmNumber(titleForecast.fruitCount)} × ${formatFarmNumber(income.basePrice)} × ${formatFarmNumber(titleForecast.saleMultiplier)}）`)

  lines.push('按单次收获毛收入估算，不扣种子成本；不含条件售价、偷取损耗及其他系统额外收益。')
  return lines.join('\n')
}
</script>

<template>
  <div class="space-y-3">
    <div v-if="!rows.length" class="rounded-lg bg-gray-50 px-6 py-10 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
      暂无土地数据
    </div>

    <div v-else class="overflow-x-auto border border-gray-200 rounded-lg bg-white dark:border-gray-700 dark:bg-gray-800">
      <table class="w-full min-w-[940px] table-fixed border-collapse text-left text-sm">
        <caption class="sr-only">
          土地详情列表
        </caption>
        <colgroup>
          <col style="width: 84px">
          <col style="width: 150px">
          <col style="width: 72px">
          <col style="width: 84px">
          <col style="width: 88px">
          <col style="width: 112px">
          <col style="width: 82px">
          <col style="width: 84px">
          <col style="width: 170px">
        </colgroup>
        <thead class="bg-gray-50 text-xs text-gray-500 dark:bg-gray-900/70 dark:text-gray-400">
          <tr>
            <th scope="col" class="whitespace-nowrap px-3 py-2.5 font-semibold">
              地块
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 font-semibold">
              名称
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 font-semibold">
              季段
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 font-semibold">
              阶段
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 font-semibold">
              倒计时
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 font-semibold">
              变异
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold">
              预计数量
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold">
              预计经验
            </th>
            <th scope="col" class="whitespace-nowrap px-3 py-2.5 text-right font-semibold">
              预计收入
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="land in rows"
            :key="land.id"
            class="farm-land-row border-t border-gray-200/70 transition-colors dark:border-gray-700/70"
            :class="{ 'opacity-60': land.status === 'locked' }"
            :data-level="landLevelIndex(land)"
          >
            <th scope="row" class="whitespace-nowrap px-3 py-2 align-middle font-normal">
              <div class="flex items-center gap-2">
                <span class="font-mono text-gray-900 font-semibold dark:text-gray-100">#{{ land.id }}</span>
                <span
                  class="rounded-full border border-current px-1.5 py-0.5 text-[10px] text-gray-500 font-medium dark:text-gray-400"
                  :title="levelName(land)"
                >
                  {{ levelShortName(land) }}
                </span>
              </div>
            </th>
            <td class="px-2.5 py-2 align-middle">
              <div class="flex min-w-0 items-center gap-1">
                <span class="min-w-0 flex-1 truncate text-gray-900 font-medium dark:text-gray-100" :title="cropName(land)">
                  {{ cropName(land) }}
                </span>
                <span
                  v-if="showSizeBadge(land)"
                  class="flex-none rounded bg-amber-100 px-1 text-[11px] text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                >2x2</span>
              </div>
            </td>
            <td class="whitespace-nowrap px-2.5 py-2 align-middle text-gray-600 tabular-nums dark:text-gray-300">
              {{ seasonText(land) }}
            </td>
            <td class="px-2.5 py-2 align-middle">
              <span class="inline-block max-w-28 whitespace-normal break-words leading-5 text-gray-600 dark:text-gray-300" :title="stageText(land)">
                {{ stageText(land) }}
              </span>
            </td>
            <td class="whitespace-nowrap px-2.5 py-2 align-middle font-mono text-gray-600 tabular-nums dark:text-gray-300">
              {{ countdownText(land) }}
            </td>
            <td class="px-2.5 py-2 align-middle">
              <div v-if="mutants(land).length" class="flex max-w-28 flex-wrap items-center gap-1">
                <span
                  v-for="effect in mutants(land)"
                  :key="`${land.id}-${effect.id}`"
                  :title="mutantTitle(effect)"
                  class="inline-flex max-w-full items-center truncate border border-purple-200 rounded bg-purple-50 px-1.5 py-0.5 text-[11px] text-purple-700 font-medium leading-4 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-300"
                >
                  {{ effect.name || '变异' }}
                </span>
              </div>
              <span v-else class="text-gray-400">—</span>
            </td>
            <td class="whitespace-nowrap px-2.5 py-2 text-right align-middle" :title="forecastTitle(land)">
              <span class="font-mono text-sky-700 font-semibold tabular-nums dark:text-sky-300">
                {{ forecastFruitCount(land) }}
              </span>
            </td>
            <td class="whitespace-nowrap px-2.5 py-2 text-right align-middle" :title="forecastTitle(land)">
              <span class="font-mono text-purple-700 font-semibold tabular-nums dark:text-purple-300">
                {{ forecastExp(land) }}
              </span>
            </td>
            <td class="whitespace-nowrap px-3 py-2 text-right align-middle" :title="forecastTitle(land)">
              <div v-if="forecastIncomes(land).length" class="flex flex-col items-end gap-0.5">
                <span
                  v-for="income in forecastIncomes(land)"
                  :key="income.currencyId"
                  class="font-mono text-xs text-amber-700 font-semibold tabular-nums dark:text-amber-300"
                >
                  {{ formatFarmNumber(income.total) }}
                  <span class="text-[11px] font-normal">{{ income.currencyName }}</span>
                </span>
              </div>
              <span v-else class="text-gray-400">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.farm-land-row {
  background-color: var(--farm-row-bg, transparent);
}

.farm-land-row:hover {
  background-color: var(--farm-row-hover, transparent);
}

.farm-land-row > th:first-child {
  box-shadow: inset 4px 0 0 var(--farm-row-accent, transparent);
}

.farm-land-row[data-level='1'] {
  --farm-row-bg: #fafaf9;
  --farm-row-hover: #f5f5f4;
  --farm-row-accent: #a8a29e;
}

.farm-land-row[data-level='2'] {
  --farm-row-bg: #fef2f2;
  --farm-row-hover: #fee2e2;
  --farm-row-accent: #ef4444;
}

.farm-land-row[data-level='3'] {
  --farm-row-bg: #e7e5e4;
  --farm-row-hover: #d6d3d1;
  --farm-row-accent: #78716c;
}

.farm-land-row[data-level='4'] {
  --farm-row-bg: #fffbeb;
  --farm-row-hover: #fef3c7;
  --farm-row-accent: #f59e0b;
}

.farm-land-row[data-level='5'] {
  --farm-row-bg: #faf5ff;
  --farm-row-hover: #f3e8ff;
  --farm-row-accent: #a855f7;
}

.farm-land-row[data-level='6'] {
  --farm-row-bg: #f0f9ff;
  --farm-row-hover: #e0f2fe;
  --farm-row-accent: #0ea5e9;
}

.dark .farm-land-row[data-level='1'] {
  --farm-row-bg: rgb(41 37 36 / 42%);
  --farm-row-hover: rgb(68 64 60 / 55%);
  --farm-row-accent: #d6d3d1;
}

.dark .farm-land-row[data-level='2'] {
  --farm-row-bg: rgb(69 10 10 / 34%);
  --farm-row-hover: rgb(127 29 29 / 38%);
  --farm-row-accent: #f87171;
}

.dark .farm-land-row[data-level='3'] {
  --farm-row-bg: rgb(41 37 36 / 80%);
  --farm-row-hover: rgb(68 64 60 / 85%);
  --farm-row-accent: #d6d3d1;
}

.dark .farm-land-row[data-level='4'] {
  --farm-row-bg: rgb(69 26 3 / 35%);
  --farm-row-hover: rgb(120 53 15 / 42%);
  --farm-row-accent: #fbbf24;
}

.dark .farm-land-row[data-level='5'] {
  --farm-row-bg: rgb(59 7 100 / 38%);
  --farm-row-hover: rgb(88 28 135 / 45%);
  --farm-row-accent: #c084fc;
}

.dark .farm-land-row[data-level='6'] {
  --farm-row-bg: rgb(8 47 73 / 38%);
  --farm-row-hover: rgb(12 74 110 / 45%);
  --farm-row-accent: #38bdf8;
}
</style>
