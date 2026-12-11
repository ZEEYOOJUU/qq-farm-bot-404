<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

/**
 * 川蜀纪行 · 宠物旅行（只读）。
 * P1 只展示服务端状态，不提供出发/邀请/领奖等写操作。
 */
const emit = defineEmits<{ back: [] }>()

const accounts = useAccountStore()
const travel = useTravelStore()
const now = ref(Math.floor(Date.now() / 1000))
let timer: ReturnType<typeof setInterval> | null = null

const activity = computed(() => travel.activity)
const trip = computed(() => activity.value?.trip)
const running = computed(() => travel.tripRunning)
const remainSec = computed(() => Math.max(0, (trip.value?.endTime || 0) - now.value))
const ownedCards = computed(() => (activity.value?.collection.cards || []).filter(card => card.owned))
const lockedCards = computed(() => (activity.value?.collection.cards || []).filter(card => !card.owned))
const cities = computed(() => activity.value?.cities || [])
const diaries = computed(() => (activity.value?.diaries || []).slice(-5).reverse())
const pendingLetters = computed(() => (activity.value?.letters || []).filter(letter => letter.state === 1))
const companions = computed(() => activity.value?.invites?.companions || [])
const levelPercent = computed(() => {
  const current = activity.value
  if (!current?.nextLevelExp)
    return 0
  return Math.min(100, Math.round((current.exp / current.nextLevelExp) * 100))
})

function formatDuration(seconds: number) {
  if (!seconds || seconds <= 0)
    return '已结束'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`
}

function formatTime(value?: number) {
  return value ? new Date(value * 1000).toLocaleString('zh-CN', { hour12: false }) : '-'
}

async function refresh(force = false) {
  const accountId = accounts.currentAccountId
  if (!accountId)
    return
  await travel.load(accountId, force)
  await travel.loadPass(accountId)
}

onMounted(() => {
  refresh(true)
  timer = setInterval(() => { now.value = Math.floor(Date.now() / 1000) }, 1000)
})

onBeforeUnmount(() => {
  if (timer)
    clearInterval(timer)
  travel.reset()
})

watch(() => accounts.currentAccountId, () => {
  travel.reset()
  refresh(true)
})
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button class="inline-flex items-center gap-1.5 text-sm text-gray-500 transition hover:text-gray-900 dark:hover:text-white" @click="emit('back')">
        <span class="i-carbon-arrow-left" />
        返回活动列表
      </button>
      <div class="flex items-center gap-2 text-xs text-gray-500">
        <span v-if="activity">活动至 {{ formatTime(activity.endTime) }}</span>
        <button class="rounded-md bg-white px-2.5 py-1 shadow-sm transition hover:bg-gray-50 dark:bg-gray-800 dark:hover:bg-gray-700" :disabled="travel.loading" @click="refresh(true)">
          {{ travel.loading ? '刷新中…' : '刷新' }}
        </button>
      </div>
    </div>

    <div v-if="travel.error" class="rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
      {{ travel.error }}
    </div>

    <div v-else-if="!activity" class="rounded-xl bg-white p-8 text-center text-sm text-gray-500 shadow-sm dark:bg-gray-800">
      {{ travel.loading ? '正在读取旅行状态…' : '暂无旅行数据' }}
    </div>

    <template v-else>
      <section class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-gray-900 font-semibold dark:text-white">
              {{ activity.title || '川蜀纪行' }}
            </h3>
            <p class="mt-1 text-xs text-gray-500">
              {{ running ? '宠物正在旅行' : '宠物在家休息' }}
            </p>
          </div>
          <span class="rounded-full px-3 py-1 text-xs font-medium" :class="running ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'">
            {{ running ? `剩余 ${formatDuration(remainSec)}` : '空闲' }}
          </span>
        </div>

        <div class="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
            <div class="text-xs text-gray-500">游历等级</div>
            <div class="mt-1 text-sm text-gray-900 font-medium dark:text-white">
              Lv.{{ activity.level }}
            </div>
            <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
              <div class="h-full rounded-full bg-amber-500" :style="{ width: `${levelPercent}%` }" />
            </div>
            <div class="mt-1 text-[10px] text-gray-400">{{ activity.exp }}/{{ activity.nextLevelExp }}</div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
            <div class="text-xs text-gray-500">伙伴</div>
            <div class="mt-1 min-w-0 truncate text-sm text-gray-900 font-medium dark:text-white">
              {{ trip?.dogName || '未出发' }}
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
            <div class="text-xs text-gray-500">食物</div>
            <div class="mt-1 min-w-0 truncate text-sm text-gray-900 font-medium dark:text-white">
              {{ trip?.food?.name || '-' }}
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
            <div class="text-xs text-gray-500">玩具</div>
            <div class="mt-1 min-w-0 truncate text-sm text-gray-900 font-medium dark:text-white">
              {{ trip?.toy?.name || '-' }}
            </div>
          </div>
          <div class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
            <div class="text-xs text-gray-500">出发时间</div>
            <div class="mt-1 text-sm text-gray-900 font-medium dark:text-white">
              {{ trip?.beginTime ? formatTime(trip.beginTime) : '-' }}
            </div>
          </div>
        </div>

        <p v-if="trip?.inviteCode" class="mt-3 text-xs text-gray-500">
          同游邀请码：<span class="font-mono text-gray-700 dark:text-gray-300">{{ trip.inviteCode }}</span>
        </p>
      </section>

      <section v-if="companions.length || pendingLetters.length" class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <div class="flex items-center justify-between">
          <h3 class="text-gray-900 font-semibold dark:text-white">
            同游与来信
          </h3>
          <span class="text-xs text-gray-500">只读</span>
        </div>
        <div v-if="companions.length" class="mt-3 flex flex-wrap gap-2">
          <span v-for="mate in companions" :key="mate.uid" class="rounded-full bg-violet-50 px-2.5 py-1 text-xs text-violet-700 dark:bg-violet-900/30 dark:text-violet-300">
            同游 · {{ mate.nickname || mate.uid }}
          </span>
        </div>
        <ul v-if="pendingLetters.length" class="mt-3 space-y-2">
          <li v-for="letter in pendingLetters" :key="letter.letterId + letter.createdAt" class="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-xs dark:bg-amber-900/20">
            <span class="text-amber-800 dark:text-amber-300">{{ letter.dogName || '宠物' }} 寄来的信</span>
            <span class="text-gray-600 dark:text-gray-300">{{ letter.rewards.map(item => `${item.name || item.id}×${item.count}`).join('、') || '—' }}</span>
          </li>
        </ul>
      </section>

      <section class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <div class="flex items-center justify-between">
          <h3 class="text-gray-900 font-semibold dark:text-white">
            明信片收藏
          </h3>
          <span class="text-xs text-gray-500">{{ activity.collection.owned }}/{{ activity.collection.total }} · {{ travel.collectionPercent }}%</span>
        </div>
        <div class="mt-3 h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
          <div class="h-full rounded-full bg-emerald-500" :style="{ width: `${travel.collectionPercent}%` }" />
        </div>
        <div class="mt-4 grid grid-cols-3 gap-2 md:grid-cols-6">
          <div v-for="card in ownedCards" :key="card.id" class="rounded-lg bg-emerald-50 p-2 text-center dark:bg-emerald-900/20">
            <img v-if="card.image" :src="card.image" alt="" class="mx-auto h-10 w-10 object-contain">
            <div class="mt-1 truncate text-xs text-emerald-800 dark:text-emerald-300">
              {{ card.name }}
            </div>
            <div class="text-[10px] text-emerald-600/70 dark:text-emerald-400/70">
              {{ card.city }}
            </div>
          </div>
        </div>
        <p v-if="lockedCards.length" class="mt-3 text-xs text-gray-400">
          还有 {{ lockedCards.length }} 张未收集
        </p>
      </section>

      <section class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <h3 class="text-gray-900 font-semibold dark:text-white">
          城市
        </h3>
        <div class="mt-3 flex flex-wrap gap-2">
          <span v-for="city in cities" :key="city.id" class="rounded-full px-2.5 py-1 text-xs" :class="city.discovered ? 'bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300' : 'bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500'">
            {{ city.hidden && !city.discovered ? '未知城市' : city.name }}
          </span>
        </div>
      </section>

      <section class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <div class="flex items-center justify-between">
          <h3 class="text-gray-900 font-semibold dark:text-white">
            成长基金
          </h3>
          <span class="text-xs text-gray-500">进度 {{ travel.pass?.progress ?? 0 }}</span>
        </div>
        <div v-if="!travel.pass" class="mt-3 text-xs text-gray-500">
          {{ travel.passLoading ? '读取中…' : '暂无成长基金数据' }}
        </div>
        <div v-else class="mt-3 space-y-2">
          <div v-for="tier in travel.pass.tiers.slice(0, 6)" :key="tier.id" class="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-xs dark:bg-gray-900/40">
            <span class="text-gray-600 dark:text-gray-300">档位 {{ tier.id }}</span>
            <span class="text-gray-500">{{ tier.rewards.map(item => `${item.name}×${item.count}`).join('、') || '—' }}</span>
            <span class="rounded px-2 py-0.5" :class="travel.pass.claimable.includes(tier.id) ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400'">
              {{ travel.pass.claimable.includes(tier.id) ? '可领取' : '未达成' }}
            </span>
          </div>
        </div>
        <p class="mt-3 text-xs text-gray-400">
          只读视图：领取入口等 P2 开放。
        </p>
      </section>

      <section class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <h3 class="text-gray-900 font-semibold dark:text-white">
          旅行日记
        </h3>
        <div v-if="!diaries.length" class="mt-3 text-xs text-gray-500">
          还没有日记
        </div>
        <ul v-else class="mt-3 space-y-2">
          <li v-for="diary in diaries" :key="diary.id" class="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-900/40 dark:text-gray-300">
            {{ diary.content }}
            <span v-if="diary.rewards" class="ml-1 text-emerald-600 dark:text-emerald-400">（{{ diary.rewards }}）</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
