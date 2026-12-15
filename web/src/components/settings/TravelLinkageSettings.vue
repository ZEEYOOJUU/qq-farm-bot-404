<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'

interface LinkageAccount {
  id: string
  name: string
  platform: string
  online: boolean
}

interface LinkageMember {
  accountId: string
  tiangongDogOrder: string[]
  normalDogOrder: string[]
}

interface LinkagePair {
  id: string
  name: string
  enabled: boolean
  members: LinkageMember[]
  nextLeaderAccountId: string
  startLeaderAccountId: string
  status: {
    code: string
    label: string
    message: string
    leaderAccountId?: string
    lastCheckedAt?: number
    nextCheckAt?: number
    selectedDogs?: Record<string, string>
    memberUids?: Record<string, string>
  }
}

interface LinkageDog {
  id: string
  name: string
  speed: number
  kind: 'tiangong' | 'normal' | ''
}

const loading = ref(false)
const saving = ref(false)
const busyPairId = ref('')
const error = ref('')
const notice = ref('')
const active = ref(false)
const beginTime = ref(0)
const endTime = ref(0)
const accounts = ref<LinkageAccount[]>([])
const pairs = ref<LinkagePair[]>([])
const dogCatalog = ref<LinkageDog[]>([])
const editingId = ref('')
const selectedTiangong = reactive<Record<string, string>>({})
const selectedNormal = reactive<Record<string, string>>({})
const form = reactive({
  name: '',
  memberA: '',
  memberB: '',
  startLeaderAccountId: '',
})
let refreshTimer: ReturnType<typeof setInterval> | null = null

const tiangongDogs = computed(() => dogCatalog.value.filter(dog => dog.kind === 'tiangong'))
const normalDogs = computed(() => dogCatalog.value.filter(dog => dog.kind === 'normal'))
const accountById = computed(() => new Map(accounts.value.map(account => [account.id, account])))
const dogById = computed(() => new Map(dogCatalog.value.map(dog => [dog.id, dog])))
const canSubmit = computed(() => (
  form.memberA && form.memberB && form.memberA !== form.memberB
  && [form.memberA, form.memberB].includes(form.startLeaderAccountId)
  && !saving.value
))

function accountName(accountId: string): string {
  return accountById.value.get(accountId)?.name || `账号 ${accountId}`
}

function dogName(dogId: string): string {
  if (!dogId)
    return '自动选择'
  return dogById.value.get(dogId)?.name || `狗 #${dogId}`
}

function formatDateTime(timestampMs: number): string {
  if (!timestampMs)
    return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(timestampMs)).replace(/\//g, '/')
}

function statusClass(code: string): string {
  if (code === 'traveling' || code === 'waiting-invite')
    return 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
  if (code === 'blocked')
    return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
  if (code === 'idle')
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
  return 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
}

function setPreferredOrdersFromPair(pair?: LinkagePair): void {
  for (const account of accounts.value) {
    selectedTiangong[account.id] = ''
    selectedNormal[account.id] = ''
  }
  for (const member of pair?.members || []) {
    selectedTiangong[member.accountId] = member.tiangongDogOrder?.[0] || ''
    selectedNormal[member.accountId] = member.normalDogOrder?.[0] || ''
  }
}

function resetForm(): void {
  editingId.value = ''
  form.name = ''
  form.memberA = accounts.value[0]?.id || ''
  form.memberB = accounts.value[1]?.id || ''
  form.startLeaderAccountId = form.memberA
  setPreferredOrdersFromPair()
}

function editPair(pair: LinkagePair): void {
  if (pair.enabled) {
    error.value = '请先停用联动，再修改账号或优先狗'
    return
  }
  error.value = ''
  editingId.value = pair.id
  form.name = pair.name
  form.memberA = pair.members[0]?.accountId || ''
  form.memberB = pair.members[1]?.accountId || ''
  form.startLeaderAccountId = pair.nextLeaderAccountId || pair.startLeaderAccountId
  setPreferredOrdersFromPair(pair)
}

function chooseLeader(accountId: string): void {
  form.startLeaderAccountId = accountId
}

function onMemberChanged(changed: 'memberA' | 'memberB'): void {
  if (![form.memberA, form.memberB].includes(form.startLeaderAccountId))
    form.startLeaderAccountId = form[changed]
}

async function loadOverview(quiet = false): Promise<void> {
  if (!quiet)
    loading.value = true
  try {
    const { data } = await api.get('/api/travel-linkages', { timeout: 60000 })
    if (!data?.ok)
      throw new Error(data?.error || '读取出游联动失败')
    const overview = data.data || {}
    active.value = overview.active === true
    beginTime.value = Number(overview.beginTime) || 0
    endTime.value = Number(overview.endTime) || 0
    accounts.value = Array.isArray(overview.accounts) ? overview.accounts : []
    pairs.value = Array.isArray(overview.pairs) ? overview.pairs : []
    dogCatalog.value = Array.isArray(overview.dogCatalog) ? overview.dogCatalog : []
    if (!editingId.value && !form.memberA)
      resetForm()
    if (form.memberA && !accounts.value.some(account => account.id === form.memberA))
      resetForm()
  }
  catch (cause: any) {
    if (!quiet)
      error.value = cause?.response?.data?.error || cause?.message || '读取出游联动失败'
  }
  finally {
    loading.value = false
  }
}

async function submitPair(): Promise<void> {
  if (!canSubmit.value || saving.value)
    return
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const members = [form.memberA, form.memberB].map(accountId => ({
      accountId,
      tiangongDogOrder: selectedTiangong[accountId] ? [selectedTiangong[accountId]] : [],
      normalDogOrder: selectedNormal[accountId] ? [selectedNormal[accountId]] : [],
    }))
    const { data } = await api.post('/api/travel-linkages', {
      id: editingId.value || undefined,
      name: form.name.trim(),
      members,
      startLeaderAccountId: form.startLeaderAccountId,
    }, { timeout: 60000 })
    if (!data?.ok)
      throw new Error(data?.error || '保存出游联动失败')
    accounts.value = Array.isArray(data.data?.accounts) ? data.data.accounts : accounts.value
    pairs.value = Array.isArray(data.data?.pairs) ? data.data.pairs : []
    notice.value = editingId.value ? '配对已更新，启用后生效' : '配对已保存，请检查后手动启用'
    resetForm()
  }
  catch (cause: any) {
    error.value = cause?.response?.data?.error || cause?.message || '保存出游联动失败'
  }
  finally {
    saving.value = false
  }
}

async function setEnabled(pair: LinkagePair, enabled: boolean): Promise<void> {
  if (busyPairId.value)
    return
  busyPairId.value = pair.id
  error.value = ''
  notice.value = ''
  try {
    const action = enabled ? 'enable' : 'disable'
    const { data } = await api.post(`/api/travel-linkages/${encodeURIComponent(pair.id)}/${action}`, {}, { timeout: 90000 })
    if (!data?.ok)
      throw new Error(data?.error || '更新联动状态失败')
    notice.value = enabled ? '联动已启用，将先回读双方服务器状态' : '联动已停用，普通旅行自动化恢复原设置'
    await loadOverview(true)
    if (enabled)
      void checkPair(pair, true)
  }
  catch (cause: any) {
    error.value = cause?.response?.data?.error || cause?.message || '更新联动状态失败'
  }
  finally {
    busyPairId.value = ''
  }
}

async function checkPair(pair: LinkagePair, quiet = false): Promise<void> {
  if (!pair.enabled)
    return
  if (!quiet)
    busyPairId.value = pair.id
  error.value = ''
  try {
    const { data } = await api.post(`/api/travel-linkages/${encodeURIComponent(pair.id)}/check`, {}, { timeout: 120000 })
    if (!data?.ok)
      throw new Error(data?.error || '核对联动失败')
    if (!quiet)
      notice.value = '已按服务器最新状态核对一次'
    await loadOverview(true)
  }
  catch (cause: any) {
    error.value = cause?.response?.data?.error || cause?.message || '核对联动失败'
  }
  finally {
    if (!quiet)
      busyPairId.value = ''
  }
}

async function removePair(pair: LinkagePair): Promise<void> {
  if (busyPairId.value)
    return
  if (!window.confirm(`删除「${pair.name || '未命名联动'}」？已经出发的行程不会在游戏中取消。`))
    return
  busyPairId.value = pair.id
  error.value = ''
  try {
    const { data } = await api.delete(`/api/travel-linkages/${encodeURIComponent(pair.id)}`, { timeout: 60000 })
    if (!data?.ok)
      throw new Error(data?.error || '删除联动失败')
    if (editingId.value === pair.id)
      resetForm()
    await loadOverview(true)
    notice.value = '联动已删除'
  }
  catch (cause: any) {
    error.value = cause?.response?.data?.error || cause?.message || '删除联动失败'
  }
  finally {
    busyPairId.value = ''
  }
}

function selectedDogsText(pair: LinkagePair): string {
  const selected = pair.status?.selectedDogs || {}
  return pair.members
    .map(member => `${accountName(member.accountId)}：${dogName(selected[member.accountId] || '')}`)
    .join(' · ')
}

onMounted(() => {
  void loadOverview()
  refreshTimer = setInterval(() => {
    if (active.value && document.visibilityState === 'visible' && !document.hidden)
      void loadOverview(true)
  }, 15000)
})

onBeforeUnmount(() => {
  if (refreshTimer)
    clearInterval(refreshTimer)
})
</script>

<template>
  <div class="space-y-4">
    <section class="rounded-xl border border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800/70">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-base text-gray-800 font-semibold dark:text-gray-100">
            川蜀纪行 · 出游联动
          </h2>
          <p class="mt-1 max-w-3xl text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            两个本地账号轮流由一方带天工狗、另一方带普通狗同行。只有两端服务器都确认行程正确结束才交换领队；
            账号离线、狗未就绪或资源不足时只暂停该配对。
          </p>
        </div>
        <div
          class="rounded-full px-3 py-1 text-xs font-medium"
          :class="active ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'"
        >
          {{ active ? '活动进行中' : '活动未开始或已结束' }}
        </div>
      </div>
      <div class="mt-3 text-xs text-gray-500 dark:text-gray-400">
        活动时间（Asia/Shanghai）：{{ formatDateTime(beginTime * 1000) }} 至 {{ formatDateTime(endTime * 1000) }}
      </div>
      <div v-if="error" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
        {{ error }}
      </div>
      <div v-if="notice" class="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
        {{ notice }}
      </div>
    </section>

    <section class="rounded-xl border border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800/70">
      <div class="flex items-center justify-between gap-3">
        <div>
          <h3 class="text-sm text-gray-800 font-semibold dark:text-gray-100">
            {{ editingId ? '编辑联动' : '新建联动' }}
          </h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            保存时不会自动启用。每个账号同一时间只能参与一个启用中的配对。
          </p>
        </div>
        <BaseButton v-if="editingId" size="sm" variant="secondary" @click="resetForm">
          取消编辑
        </BaseButton>
      </div>

      <div v-if="accounts.length < 2" class="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
        至少需要两个本地账号才能创建联动。
      </div>
      <form v-else class="mt-4 space-y-4" @submit.prevent="submitPair">
        <div class="grid gap-3 md:grid-cols-2">
          <label class="space-y-1 text-xs text-gray-600 dark:text-gray-300">
            <span>联动名称（可选）</span>
            <input
              v-model="form.name"
              class="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-400 dark:border-gray-600 dark:bg-gray-900"
              maxlength="60"
              placeholder="例如：A ↔ B 天工轮换"
            >
          </label>
          <label class="space-y-1 text-xs text-gray-600 dark:text-gray-300">
            <span>第一轮起始领队</span>
            <select
              v-model="form.startLeaderAccountId"
              class="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-400 dark:border-gray-600 dark:bg-gray-900"
            >
              <option v-if="form.memberA" :value="form.memberA">{{ accountName(form.memberA) }}</option>
              <option v-if="form.memberB" :value="form.memberB">{{ accountName(form.memberB) }}</option>
            </select>
          </label>
        </div>

        <div class="grid gap-3 lg:grid-cols-2">
          <div class="rounded-lg border border-gray-100 p-3 dark:border-gray-700">
            <label class="space-y-1 text-xs text-gray-600 dark:text-gray-300">
              <span>账号 A</span>
              <select
                v-model="form.memberA"
                class="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none dark:border-gray-600 dark:bg-gray-900"
                @change="onMemberChanged('memberA')"
              >
                <option value="">请选择账号</option>
                <option v-for="account in accounts" :key="account.id" :value="account.id">
                  {{ account.name }} · {{ account.platform.toUpperCase() }} · {{ account.online ? '在线' : '离线' }}
                </option>
              </select>
            </label>
            <button
              v-if="form.memberA"
              type="button"
              class="mt-2 text-xs text-blue-600 dark:text-blue-400"
              @click="chooseLeader(form.memberA)"
            >
              选为起始领队
            </button>
            <div v-if="form.memberA" class="mt-3 grid gap-2 sm:grid-cols-2">
              <label class="space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                <span>优先天工狗</span>
                <select v-model="selectedTiangong[form.memberA]" class="w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-xs dark:border-gray-600 dark:bg-gray-900">
                  <option value="">自动选最高速度</option>
                  <option v-for="dog in tiangongDogs" :key="dog.id" :value="dog.id">{{ dog.name }}</option>
                </select>
              </label>
              <label class="space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                <span>优先普通狗</span>
                <select v-model="selectedNormal[form.memberA]" class="w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-xs dark:border-gray-600 dark:bg-gray-900">
                  <option value="">自动选最高速度</option>
                  <option v-for="dog in normalDogs" :key="dog.id" :value="dog.id">{{ dog.name }}</option>
                </select>
              </label>
            </div>
          </div>

          <div class="rounded-lg border border-gray-100 p-3 dark:border-gray-700">
            <label class="space-y-1 text-xs text-gray-600 dark:text-gray-300">
              <span>账号 B</span>
              <select
                v-model="form.memberB"
                class="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none dark:border-gray-600 dark:bg-gray-900"
                @change="onMemberChanged('memberB')"
              >
                <option value="">请选择账号</option>
                <option v-for="account in accounts" :key="account.id" :value="account.id">
                  {{ account.name }} · {{ account.platform.toUpperCase() }} · {{ account.online ? '在线' : '离线' }}
                </option>
              </select>
            </label>
            <button
              v-if="form.memberB"
              type="button"
              class="mt-2 text-xs text-blue-600 dark:text-blue-400"
              @click="chooseLeader(form.memberB)"
            >
              选为起始领队
            </button>
            <div v-if="form.memberB" class="mt-3 grid gap-2 sm:grid-cols-2">
              <label class="space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                <span>优先天工狗</span>
                <select v-model="selectedTiangong[form.memberB]" class="w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-xs dark:border-gray-600 dark:bg-gray-900">
                  <option value="">自动选最高速度</option>
                  <option v-for="dog in tiangongDogs" :key="dog.id" :value="dog.id">{{ dog.name }}</option>
                </select>
              </label>
              <label class="space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                <span>优先普通狗</span>
                <select v-model="selectedNormal[form.memberB]" class="w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-xs dark:border-gray-600 dark:bg-gray-900">
                  <option value="">自动选最高速度</option>
                  <option v-for="dog in normalDogs" :key="dog.id" :value="dog.id">{{ dog.name }}</option>
                </select>
              </label>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="text-xs text-gray-500 dark:text-gray-400">
            未设置优先狗时按游历速度从高到低选择当前服务器允许出发的同类狗。
          </div>
          <BaseButton type="submit" :loading="saving" :disabled="!canSubmit">
            {{ editingId ? '保存修改' : '保存配对' }}
          </BaseButton>
        </div>
      </form>
    </section>

    <section class="space-y-3">
      <div class="flex items-center justify-between gap-3">
        <h3 class="text-sm text-gray-800 font-semibold dark:text-gray-100">
          已保存的配对
        </h3>
        <BaseButton size="sm" variant="secondary" :loading="loading" @click="loadOverview()">
          刷新
        </BaseButton>
      </div>

      <div v-if="!pairs.length && !loading" class="rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">
        暂无配对。先在上方选择两个账号并保存。
      </div>

      <article
        v-for="pair in pairs"
        :key="pair.id"
        class="rounded-xl border border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800/70"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h4 class="truncate text-sm text-gray-800 font-semibold dark:text-gray-100">
                {{ pair.name || '未命名联动' }}
              </h4>
              <span class="rounded-full px-2 py-0.5 text-[11px] font-medium" :class="statusClass(pair.status.code)">
                {{ pair.status.label }}
              </span>
            </div>
            <p class="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              {{ pair.status.message }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <BaseButton
              v-if="!pair.enabled"
              size="sm"
              :loading="busyPairId === pair.id"
              :disabled="!!busyPairId || !active"
              @click="setEnabled(pair, true)"
            >
              启用
            </BaseButton>
            <BaseButton
              v-else
              size="sm"
              variant="secondary"
              :loading="busyPairId === pair.id"
              :disabled="!!busyPairId"
              @click="setEnabled(pair, false)"
            >
              停用
            </BaseButton>
            <BaseButton
              v-if="pair.enabled"
              size="sm"
              variant="secondary"
              :loading="busyPairId === pair.id"
              :disabled="!!busyPairId"
              @click="checkPair(pair)"
            >
              立即核对
            </BaseButton>
            <BaseButton
              v-if="!pair.enabled"
              size="sm"
              variant="secondary"
              :disabled="!!busyPairId"
              @click="editPair(pair)"
            >
              编辑
            </BaseButton>
            <BaseButton
              size="sm"
              variant="danger"
              :disabled="!!busyPairId"
              @click="removePair(pair)"
            >
              删除
            </BaseButton>
          </div>
        </div>

        <div class="mt-4 grid gap-3 md:grid-cols-2">
          <div
            v-for="member in pair.members"
            :key="member.accountId"
            class="rounded-lg bg-gray-50 p-3 text-xs dark:bg-gray-900/40"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-gray-800 font-medium dark:text-gray-200">{{ accountName(member.accountId) }}</span>
              <span
                v-if="(pair.status.leaderAccountId || pair.nextLeaderAccountId) === member.accountId"
                class="rounded bg-blue-50 px-2 py-0.5 text-[10px] text-blue-700 dark:bg-blue-950/50 dark:text-blue-300"
              >
                {{ pair.status.code === 'traveling' || pair.status.code === 'waiting-invite' ? '本轮领队' : '下一轮领队' }}
              </span>
            </div>
            <div class="mt-2 text-gray-500 dark:text-gray-400">
              UID：{{ pair.status.memberUids?.[member.accountId] || '启用后确认' }}
            </div>
            <div class="mt-1 text-gray-500 dark:text-gray-400">
              {{ (pair.status.leaderAccountId || pair.nextLeaderAccountId) === member.accountId ? '本轮天工狗' : '本轮普通狗' }}：
              {{ dogName(pair.status.selectedDogs?.[member.accountId] || ((pair.status.leaderAccountId || pair.nextLeaderAccountId) === member.accountId ? member.tiangongDogOrder?.[0] || '' : member.normalDogOrder?.[0] || '')) }}
            </div>
          </div>
        </div>

        <div class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-gray-400 dark:text-gray-500">
          <span>最近核对：{{ formatDateTime(pair.status.lastCheckedAt || 0) }}</span>
          <span v-if="pair.enabled">下次检查：{{ formatDateTime(pair.status.nextCheckAt || 0) }}</span>
          <span v-if="Object.keys(pair.status.selectedDogs || {}).length">本轮安排：{{ selectedDogsText(pair) }}</span>
        </div>
      </article>
    </section>
  </div>
</template>
