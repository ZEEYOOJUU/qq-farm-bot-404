<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

const data = ref<any>(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const busy = ref('')
const buyDiamondCount = ref(10)
const giftTargetGid = ref('')
const giftRuleId = ref(1)
const expandedGroup = ref<number>(1)

function headers() {
  return { 'x-account-id': String(currentAccountId.value || ''), skipErrorToast: true } as any
}

function unwrap(response: any) {
  const body = response?.data
  if (!body || typeof body !== 'object')
    throw new Error('接口返回格式异常，请确认后端服务与前端路径一致')
  if (body?.ok === false) {
    const err = new Error(body.error || body.message || '操作失败') as Error & { code?: string }
    err.code = body.errorCode || body.error_code || body.code
    throw err
  }
  return body?.data !== undefined ? body.data : body
}

function errorText(err: any) {
  if (!err) return '操作失败'
  if (typeof err === 'string') return err
  return String(err.response?.data?.error || err.response?.data?.message || err.message || '操作失败')
}

function formatDateTime(sec: any) {
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const d = new Date(n * 1000)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function load(showNotice = false) {
  if (!currentAccountId.value) {
    data.value = null
    error.value = ''
    return
  }
  loading.value = true
  error.value = ''
  try {
    data.value = unwrap(await api.get('/api/activity-center/rst-battle-pass', { headers: headers() }))
    if (showNotice) notice.value = '已刷新活动数据'
  } catch (err: any) {
    data.value = null
    error.value = errorText(err)
  } finally {
    loading.value = false
  }
}

async function runAction(name: string, path: string, payload: any, successText: string | ((result: any) => string)) {
  if (busy.value) return
  busy.value = name
  notice.value = ''
  error.value = ''
  try {
    const result = unwrap(await api.post(path, payload || {}, { headers: headers() }))
    notice.value = typeof successText === 'function' ? (successText as any)(result) : successText
    await load()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    busy.value = ''
  }
}

function claimAll() {
  runAction('claim', '/api/activity-center/rst-battle-pass/claim', {}, (result: any) => {
    const count = Array.isArray(result?.claimedTierIds) ? result.claimedTierIds.length : 0
    return count > 0 ? `已领取 ${count} 个档位奖励` : '没有可领取的档位'
  })
}

function buyOffer(offer: any) {
  const costs = (offer.unlockCost || []).map((item: any) => `${item.name || item.id}×${item.count}`).join(' + ') || '免费'
  if (!window.confirm(`确认购买档位方案 #${offer.offerId}？消耗：${costs}`)) return
  runAction(`offer-${offer.offerId}`, '/api/activity-center/rst-battle-pass/buy-offer', { offerId: offer.offerId }, `已购买方案 #${offer.offerId}`)
}

function buyExp() {
  const count = Number(buyDiamondCount.value) || 0
  if (count <= 0) {
    error.value = '购买等级数量必须是正整数'
    return
  }
  if (!window.confirm(`确认消耗 ${count} 钻石购买计划等级？`)) return
  runAction('buy-exp', '/api/activity-center/rst-battle-pass/buy-exp', { diamondCount: count }, `已购买 ${count} 钻石等级`)
}

function sendGift() {
  const gid = String(giftTargetGid.value || '').trim()
  if (!/^[1-9]\d{4,19}$/.test(gid)) {
    error.value = '请输入好友 GID（数字）'
    return
  }
  if (!window.confirm(`确认消耗 1 张礼券赠送给好友 ${gid}？`)) return
  runAction('send-gift', '/api/activity-center/rst-battle-pass/send-gift', { targetGid: gid, giftRuleId: Number(giftRuleId.value) || 1 }, '发放/赠送成功')
}

function resolveGift(gift: any, accept: boolean) {
  if (!window.confirm(accept ? '确认接受好友赠送的礼券？' : '确认拒绝好友赠送的礼券？')) return
  runAction(`gift-${gift.giftId}`, '/api/activity-center/rst-battle-pass/resolve-gift', { giftId: gift.giftId, accept }, accept ? '已接受礼券' : '已拒绝礼券')
}

const groups = computed<any[]>(() => data.value?.groups || [])
const freeGroup = computed(() => groups.value.find(group => group.groupId === 1) || groups.value[0] || null)
const score = computed(() => Number(data.value?.score || 0))
const level = computed(() => Number(data.value?.level || 0))
const active = computed(() => !!data.value?.active && data.value?.status !== 2)

const nextTier = computed(() => {
  const tiers = [...(freeGroup.value?.tiers || [])].sort((a, b) => a.tierId - b.tierId)
  return tiers.find((tier: any) => {
    const target = Number(tier.conditions?.[0]?.target || 0)
    return target > score.value
  }) || null
})
const nextTarget = computed(() => Number(nextTier.value?.conditions?.[0]?.target || 0))
const progressPercent = computed(() => {
  if (!nextTarget.value) return 100
  return Math.max(0, Math.min(100, Math.round((score.value / nextTarget.value) * 100)))
})

const claimableCount = computed(() => groups.value.reduce((sum, group) => sum + (group.tiers || []).filter((tier: any) => tier.claimable).length, 0))

function tierLabel(tier: any) {
  if (tier.claimable) return '可领取'
  if (tier.state === 3 || tier.freeClaimed || tier.paidClaimed) return '已领取'
  if (tier.reached) return '已达条件'
  return '未达成'
}

function tierStatusClass(tier: any) {
  if (tier.claimable) return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
  if (tier.state === 3 || tier.freeClaimed || tier.paidClaimed) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
  return 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300'
}

function groupTitle(group: any) {
  if (!group) return ''
  return group.groupId === 1 ? '免费奖励' : group.groupId === 2 ? '进阶奖励' : `奖励组 ${group.groupId}`
}

function groupUnlocked(group: any) {
  return !!group?.unlocked || group?.groupId === 1
}

function rewardsText(rewards: any[]) {
  return (rewards || []).map(item => `${item.name || `#${item.id}`}×${item.count}`).join('、')
}

let timer: ReturnType<typeof window.setInterval> | null = null

onMounted(() => {
  load()
  timer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && !busy.value)
      load()
  }, 60000)
})
onUnmounted(() => {
  if (timer) window.clearInterval(timer)
})
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button class="inline-flex items-center gap-1.5 text-sm text-gray-500 transition hover:text-gray-900 dark:hover:text-white" @click="emit('back')">
        <span class="i-carbon-arrow-left" />返回活动列表
      </button>
      <button
        class="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm transition hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700 dark:hover:bg-gray-700"
        :disabled="loading"
        @click="load(true)"
      >
        <span class="i-carbon-renew" :class="{ 'animate-spin': loading }" />
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </div>

    <div v-if="!currentAccountId" class="rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      请先选择账号，再查看爆单计划活动数据。
    </div>
    <div v-else-if="loading && !data" class="rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      正在加载爆单计划活动数据…
    </div>
    <div v-else-if="error && !data" class="rounded-lg bg-white p-10 text-center text-sm text-rose-500 shadow dark:bg-gray-800">
      <p>{{ error }}</p>
      <button class="mt-3 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300" @click="load()">重试</button>
    </div>
    <template v-else-if="data">
      <p v-if="error" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:bg-rose-950/40 dark:text-rose-300">{{ error }}</p>
      <p v-if="notice" class="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">{{ notice }}</p>

      <section class="overflow-hidden rounded-xl bg-white shadow-sm dark:bg-gray-800">
        <div class="bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-400 p-5 text-white">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="text-xs opacity-85">餐厅成长基金 · 活动 {{ data.activityId }}</div>
              <h1 class="mt-1 text-2xl font-semibold">{{ data.title || '爆单计划' }}</h1>
              <div class="mt-1.5 text-sm opacity-90">
                活动时间：{{ formatDateTime(data.startTime) }} — {{ formatDateTime(data.endTime) }}
              </div>
            </div>
            <div class="rounded-lg bg-white/15 px-3 py-2 text-right text-sm backdrop-blur">
              <div>{{ active ? '进行中' : '未开始 / 已结束' }}</div>
              <div class="text-xs opacity-80">服务器时间 {{ formatDateTime(data.serverTime) }}</div>
            </div>
          </div>
          <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div class="rounded-lg bg-black/15 p-3">
              <div class="text-xs opacity-80">{{ data.scoreItem?.name || '爆单积分' }}</div>
              <div class="mt-1 text-xl font-semibold">{{ score }}</div>
            </div>
            <div class="rounded-lg bg-black/15 p-3">
              <div class="text-xs opacity-80">计划等级</div>
              <div class="mt-1 text-xl font-semibold">{{ level }} / 45</div>
            </div>
            <div class="rounded-lg bg-black/15 p-3">
              <div class="text-xs opacity-80">可领取档位</div>
              <div class="mt-1 text-xl font-semibold">{{ claimableCount }}</div>
            </div>
            <div class="rounded-lg bg-black/15 p-3">
              <div class="text-xs opacity-80">1 钻石可买积分</div>
              <div class="mt-1 text-xl font-semibold">{{ data.expPerDiamond }}</div>
            </div>
          </div>
          <div class="mt-4">
            <div class="flex items-center justify-between text-xs opacity-90">
              <span>当前等级进度</span>
              <span v-if="nextTier">下一档 {{ nextTarget - score }} 积分（目标 {{ nextTarget }}）</span>
              <span v-else>已达最高档位</span>
            </div>
            <div class="mt-1.5 h-2 overflow-hidden rounded-full bg-black/20">
              <div class="h-full rounded-full bg-white transition-all" :style="{ width: `${progressPercent}%` }" />
            </div>
          </div>
          <div class="mt-4 flex flex-wrap items-center gap-2">
            <button
              class="rounded-lg bg-white px-4 py-2 text-sm text-orange-600 font-semibold shadow-sm transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!active || claimableCount <= 0 || !!busy"
              @click="claimAll"
            >
              {{ busy === 'claim' ? '领取中…' : `一键领取${claimableCount > 0 ? ` (${claimableCount})` : ''}` }}
            </button>
            <span class="text-xs opacity-85">自动领取只领可领档位；已购买进阶档会一并领取。进阶档购买、买等级、礼券赠送需手动操作。</span>
          </div>
        </div>
      </section>

      <section v-if="groups.length" class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">奖励档位（45 级）</h2>
          <div class="flex gap-2 text-xs">
            <button
              v-for="group in groups"
              :key="group.groupId"
              class="rounded-full border px-3 py-1 transition"
              :class="expandedGroup === group.groupId ? 'border-orange-400 bg-orange-50 text-orange-600 dark:bg-orange-950/40 dark:text-orange-300' : 'border-gray-200 text-gray-500 dark:border-gray-700'"
              @click="expandedGroup = group.groupId"
            >
              {{ groupTitle(group) }}{{ groupUnlocked(group) ? '' : '（未解锁）' }}
            </button>
          </div>
        </div>
        <div v-for="group in groups.filter(g => g.groupId === expandedGroup || groups.length === 1)" :key="group.groupId" class="mt-3">
          <div class="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span>等级 {{ group.level }}</span>
            <span v-if="group.hasClaimableReward" class="rounded-full bg-amber-100 px-2 py-0.5 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200">有可领奖励</span>
            <span v-if="!groupUnlocked(group)" class="rounded-full bg-gray-100 px-2 py-0.5 dark:bg-gray-700">需购买进阶档解锁</span>
          </div>
          <div class="max-h-[520px] grid gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            <div
              v-for="tier in group.tiers"
              :key="`${group.groupId}-${tier.tierId}`"
              class="rounded-lg border p-2.5 text-xs transition"
              :class="tier.claimable ? 'border-amber-300 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-950/20' : 'border-gray-100 dark:border-gray-700'"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-semibold">Lv.{{ tier.tierId }}</span>
                <span class="rounded-full px-2 py-0.5" :class="tierStatusClass(tier)">{{ tierLabel(tier) }}</span>
              </div>
              <div class="mt-1 text-gray-500 dark:text-gray-400">
                需 {{ tier.conditions?.[0]?.target || 0 }} 积分
              </div>
              <div class="mt-1.5 space-y-1">
                <div v-for="item in (tier.rewards || [])" :key="`${tier.tierId}-${item.id}`" class="flex items-center gap-1.5">
                  <img v-if="item.image" :src="item.image" alt="" class="h-5 w-5 object-contain">
                  <span class="font-medium">{{ item.name || `物品 ${item.id}` }}</span>
                  <span class="text-gray-500 dark:text-gray-400">×{{ item.count }}</span>
                </div>
                <div v-if="!(tier.rewards || []).length" class="text-gray-400">无奖励数据</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="grid gap-3 lg:grid-cols-2">
        <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <h2 class="text-base font-semibold">合作计划 / 进阶档（手工，消耗钻石）</h2>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            购买后会解锁进阶奖励组；礼券可在下方赠送给好友，无法自行兑换。自动化不会执行任何购买动作。
          </p>
          <div class="mt-3 space-y-2">
            <div v-for="offer in data.offers || []" :key="offer.offerId" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 p-2.5 text-sm dark:border-gray-700">
              <div>
                <div class="font-medium">方案 #{{ offer.offerId }} <span v-if="offer.available" class="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">可购买</span></div>
                <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  解锁奖励组：{{ (offer.grantGroupIds || []).map((id: any) => groupTitle(groups.find((g: any) => g.groupId === id) || { groupId: id })).join('、') || '—' }}
                  <span v-if="(offer.giftCoupon || []).length"> · 附赠 {{ rewardsText(offer.giftCoupon) }}</span>
                </div>
                <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">消耗：{{ (offer.unlockCost || []).length ? rewardsText(offer.unlockCost) : '免费' }}</div>
              </div>
              <button
                class="rounded-lg border border-orange-300 px-3 py-1.5 text-xs text-orange-600 transition hover:bg-orange-50 disabled:opacity-50 dark:border-orange-700 dark:text-orange-300"
                :disabled="!active || !offer.available || !!busy"
                @click="buyOffer(offer)"
              >
                {{ busy === `offer-${offer.offerId}` ? '处理中…' : `购买 #${offer.offerId}` }}
              </button>
            </div>
            <div v-if="!(data.offers || []).length" class="text-xs text-gray-400">当前没有可购买方案</div>
          </div>

          <div class="mt-4 border-t border-gray-100 pt-3 dark:border-gray-700">
            <div class="text-sm font-medium">购买等级（手工，消耗钻石）</div>
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <input v-model.number="buyDiamondCount" type="number" min="1" step="1" class="w-28 rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-sm dark:border-gray-700" aria-label="钻石数量">
              <span class="text-xs text-gray-500 dark:text-gray-400">钻石 → +{{ (Number(buyDiamondCount) || 0) * (Number(data.expPerDiamond) || 0) }} 积分</span>
              <button class="rounded-lg border border-orange-300 px-3 py-1.5 text-xs text-orange-600 transition hover:bg-orange-50 disabled:opacity-50 dark:border-orange-700 dark:text-orange-300" :disabled="!active || !!busy" @click="buyExp">
                {{ busy === 'buy-exp' ? '处理中…' : '购买等级' }}
              </button>
            </div>
          </div>
        </section>

        <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
          <h2 class="text-base font-semibold">礼券赠送</h2>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {{ (data.giftRules || []).map((rule: any) => `规则 #${rule.giftRuleId}：消耗 ${rule.couponCost?.name || rule.couponCost?.id || '礼券'}×${rule.couponCost?.count || 1}，解锁奖励组 ${(rule.grantGroupIds || []).join('、') || '—'}`).join('；') || '服务端未返回礼券规则' }}
          </p>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <input v-model="giftTargetGid" placeholder="好友 GID" class="w-40 rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-sm dark:border-gray-700" aria-label="好友 GID">
            <select v-model.number="giftRuleId" class="rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-sm dark:border-gray-700" aria-label="礼券规则">
              <option v-for="rule in data.giftRules || []" :key="rule.giftRuleId" :value="rule.giftRuleId">规则 #{{ rule.giftRuleId }}</option>
              <option v-if="!(data.giftRules || []).length" :value="1">规则 #1</option>
            </select>
            <button class="rounded-lg border border-orange-300 px-3 py-1.5 text-xs text-orange-600 transition hover:bg-orange-50 disabled:opacity-50 dark:border-orange-700 dark:text-orange-300" :disabled="!active || !!busy" @click="sendGift">
              {{ busy === 'send-gift' ? '发送中…' : '赠送礼券' }}
            </button>
          </div>
          <div class="mt-4">
            <div class="text-sm font-medium">收到的礼券</div>
            <div v-if="!(data.pendingGifts || []).length" class="mt-2 text-xs text-gray-400">暂无待处理礼券</div>
            <div v-for="gift in data.pendingGifts || []" :key="gift.giftId" class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 p-2.5 text-xs dark:border-gray-700">
              <div>
                <div class="font-medium">{{ gift.senderName || gift.senderGid || '好友' }} 赠送的礼券</div>
                <div class="mt-0.5 text-gray-500 dark:text-gray-400">礼券 {{ gift.giftId }} · 截止 {{ formatDateTime(Number(gift.confirmDeadlineAt) / 1000) }}</div>
              </div>
              <div class="flex gap-2">
                <button class="rounded-lg border border-emerald-300 px-3 py-1.5 text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-700 dark:text-emerald-300" :disabled="!active || !!busy" @click="resolveGift(gift, true)">接受</button>
                <button class="rounded-lg border border-gray-300 px-3 py-1.5 text-gray-600 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300" :disabled="!active || !!busy" @click="resolveGift(gift, false)">拒绝</button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
