<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  lands: any[]
}>()

const STATUS_LABEL: Record<string, string> = {
  harvestable: '可收获',
  stealable: '可采摘',
  harvested: '已成熟',
  growing: '生长中',
  dead: '已枯萎',
  empty: '空地',
  locked: '未解锁',
}

const STATUS_CLASS: Record<string, string> = {
  harvestable: 'bg-orange-50 text-orange-600 dark:bg-orange-950/40 dark:text-orange-300',
  stealable: 'bg-purple-50 text-purple-600 dark:bg-purple-950/40 dark:text-purple-300',
  harvested: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300',
  growing: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300',
  dead: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
  empty: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
  locked: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300',
}

/** 土地等级名称与官方 LandLevel.json 对齐（1..6）。 */
const LAND_LEVEL_NAMES = ['普通土地', '红土地', '黑土地', '金土地', '紫晶土地', '蓝晶土地']

const PROGRESS_GRADIENT = 'linear-gradient(90deg,#fb7185,#fb923c,#facc15,#4ade80,#38bdf8,#c084fc)'

// 2x2 作物在协议里占 4 个地块条目，只保留主地块，避免同一作物出现四张卡。
// 地块按编号 1..N 排，对应游戏里 4 列 × 6 行的土地布局。
const rows = computed(() => (Array.isArray(props.lands) ? props.lands : [])
  .filter(land => land && !land.occupiedByMaster)
  .slice()
  .sort((a, b) => Number(a.id) - Number(b.id)))

function statusLabel(land: any) {
  return STATUS_LABEL[String(land?.status || '')] || '未知'
}

function statusClass(land: any) {
  return STATUS_CLASS[String(land?.status || '')] || STATUS_CLASS.empty
}

function imageUrl(land: any) {
  return String(land?.plantImage || land?.seedImage || '').trim()
}

// 只看信息，不追求精确：直接消费服务端给的剩余秒数，随父组件每秒递减。
function formatRemain(sec: number) {
  const total = Math.max(0, Math.floor(Number(sec) || 0))
  if (!total)
    return '—'
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h > 0 ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 与牧场卡片的「阶段 · 倒计时」对齐，一行说清当前阶段。 */
function stageText(land: any) {
  const status = String(land?.status || '')
  if (status === 'locked' || status === 'empty')
    return statusLabel(land)
  if (status === 'harvestable')
    return '可收获'
  if (status === 'dead')
    return '已枯萎'
  return String(land?.phaseName || '').trim() || statusLabel(land)
}

/**
 * 生长进度：用「剩余成熟 / 总生长时长」反推。
 * 土地 buff、浇水施肥会加速，所以这是估算值，只用于呈现条形进度。
 */
function progressPercent(land: any) {
  const status = String(land?.status || '')
  if (status === 'harvestable' || status === 'stealable')
    return 100
  if (status !== 'growing')
    return 0
  const total = Number(land?.totalGrowTime) || 0
  const remain = Math.max(0, Number(land?.matureInSec) || 0)
  if (total <= 0)
    return 0
  return Math.max(3, Math.min(100, Math.round((1 - remain / total) * 100)))
}

function showProgress(land: any) {
  const status = String(land?.status || '')
  return status === 'growing' || status === 'harvestable' || status === 'stealable'
}

function levelName(land: any) {
  const level = Math.max(1, Number(land?.level) || 1)
  return LAND_LEVEL_NAMES[level - 1] || `Lv.${level} 土地`
}

/** 变异效果由后端按 mutant_config_ids 解析，名称与 tag 都在 effect 里。 */
function mutants(land: any) {
  return Array.isArray(land?.mutantEffects) ? land.mutantEffects : []
}

function mutantTitle(effect: any) {
  const name = String(effect?.name || '变异')
  const tag = String(effect?.tag || '')
  return tag && tag !== '无' ? `${name} · ${tag}` : name
}

function isGrowing(land: any) {
  return String(land?.status || '') === 'growing'
}

/**
 * 协议里的 `stealable` 是作物本身的属性（这种作物能不能被偷），不是「现在可偷」。
 * 只有进入成熟状态后才有偷取含义，生长中显示会误导。
 */
function stealableNow(land: any) {
  const status = String(land?.status || '')
  return !!land?.stealable && (status === 'harvestable' || status === 'stealable')
}

function seasonText(land: any) {
  const total = Number(land?.totalSeason) || 1
  if (total <= 1)
    return '季 1/1'
  return `季 ${Number(land?.currentSeason) || 1}/${total}`
}
</script>

<template>
  <div class="space-y-3">
    <div v-if="!rows.length" class="rounded-lg bg-gray-50 px-6 py-10 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
      暂无土地数据
    </div>

    <div v-else class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div
        v-for="land in rows"
        :key="land.id"
        class="flex flex-col border rounded-xl p-2.5"
        :class="land.status === 'locked'
          ? 'border-gray-200 bg-white opacity-70 dark:border-gray-700 dark:bg-gray-800'
          : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'"
      >
        <!-- 顶部：地块编号 + 土地等级徽标 -->
        <div class="flex items-start justify-between gap-1">
          <span class="flex items-center gap-1 text-xs text-gray-400 font-mono">
            <span class="i-carbon-grid text-[13px]" />
            {{ land.id }}
          </span>
          <span class="flex-none border border-emerald-200 rounded bg-emerald-50 px-1 py-0.5 text-[10px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
            Lv.{{ Number(land.level) || 1 }}
          </span>
        </div>

        <!-- 作物图 -->
        <div class="mt-1.5 h-12 flex items-center justify-center">
          <img
            v-if="imageUrl(land)"
            :src="imageUrl(land)"
            alt=""
            class="h-12 w-12 object-contain"
            loading="lazy"
            referrerpolicy="no-referrer"
          >
          <div v-else class="i-carbon-sprout text-3xl text-gray-300" />
        </div>

        <!-- 名称 -->
        <p
          class="mt-1 flex items-center justify-center gap-1 text-sm text-gray-900 font-medium dark:text-gray-100"
          :title="stageText(land)"
        >
          <span class="truncate">{{ land.plantName || '空地' }}</span>
          <span
            v-if="Number(land.plantSize) > 1"
            class="flex-none rounded bg-amber-100 px-1 text-[10px] text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
          >2x2</span>
        </p>

        <!-- 剩余成熟倒计时 -->
        <p
          class="mt-0.5 flex items-center justify-center gap-1 text-xs"
          :class="Number(land.matureInSec) > 0 ? 'text-orange-600 dark:text-orange-300' : 'text-gray-400'"
        >
          <span class="i-carbon-time text-[12px]" />
          <span class="font-mono">{{ Number(land.matureInSec) > 0 ? formatRemain(land.matureInSec) : '—' }}</span>
        </p>

        <!-- 彩虹进度条：估算值，见 progressPercent -->
        <div
          v-if="showProgress(land)"
          class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700"
          :title="`生长进度约 ${progressPercent(land)}%（按剩余成熟时间估算）`"
        >
          <div
            class="h-full rounded-full transition-[width] duration-500"
            :style="{ width: `${progressPercent(land)}%`, backgroundImage: PROGRESS_GRADIENT }"
          />
        </div>

        <!-- 土地等级 + 季 -->
        <p class="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-300">
          <span class="rounded bg-amber-50 px-1 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">{{ levelName(land) }}</span>
          <span class="text-gray-400">{{ seasonText(land) }}</span>
        </p>

        <!-- 标签：需求 / 变异 / 状态 / 可偷 -->
        <div class="mt-1.5 min-h-9 flex flex-wrap content-start items-start justify-center gap-1 text-[10px]">
          <span v-if="land.needWater" class="rounded-full bg-sky-50 px-1.5 py-0.5 text-sky-600 dark:bg-sky-950/40 dark:text-sky-300">需要浇水</span>
          <span v-if="land.needWeed" class="rounded-full bg-emerald-50 px-1.5 py-0.5 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300">需要除草</span>
          <span v-if="land.needBug" class="rounded-full bg-rose-50 px-1.5 py-0.5 text-rose-600 dark:bg-rose-950/40 dark:text-rose-300">需要除虫</span>
          <span
            v-for="effect in mutants(land)"
            :key="`${land.id}-${effect.id}`"
            :title="mutantTitle(effect)"
            class="rounded-full bg-purple-50 px-1.5 py-0.5 text-purple-600 dark:bg-purple-950/40 dark:text-purple-300"
          >{{ effect.name }}</span>
          <span
            v-if="!isGrowing(land)"
            class="rounded-full px-1.5 py-0.5"
            :class="statusClass(land)"
          >{{ statusLabel(land) }}</span>
          <span v-if="stealableNow(land)" class="rounded-full bg-fuchsia-50 px-1.5 py-0.5 text-fuchsia-600 dark:bg-fuchsia-950/40 dark:text-fuchsia-300">可偷</span>
        </div>
      </div>
    </div>
  </div>
</template>
