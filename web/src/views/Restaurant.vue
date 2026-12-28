<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

type TabKey = 'warehouse' | 'recipes' | 'work' | 'decor' | 'orders' | 'study' | 'tasks'
type WorkTab = 'employer' | 'employee'
type RecipeSide = 'main' | 'side'

const JOBS = [
  { id: 2, name: '服务员', icon: 'i-carbon-user' },
  { id: 1, name: '厨师', icon: 'i-carbon-restaurant' },
  { id: 3, name: '保安', icon: 'i-carbon-security' },
]
const HIRE_DURATIONS = [
  { tierId: 1, label: '雇佣6小时' },
  { tierId: 2, label: '雇佣12小时' },
  { tierId: 3, label: '雇佣24小时' },
]
const JOB_NAMES: Record<number, string> = { 1: '厨师', 2: '服务员', 3: '保安' }
const COIN_ICON = '/restaurant/items/1034.png'
const EXP_ICON = '/restaurant/items/1104.png'
const VIEW_BY_TAB: Record<TabKey, string> = {
  warehouse: 'warehouse',
  recipes: 'recipes',
  work: 'work',
  decor: 'decor',
  orders: 'orders',
  study: 'study',
  tasks: 'tasks',
}

const data = ref<any>(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const busy = ref('')
const nowMs = ref(Date.now())
const activeTab = ref<TabKey>('recipes')
let tickTimer: any = null
let loadSeq = 0
let accountEpoch = 0

const createForm = ref({ name: '', cuisineId: 2, characterId: 1 })
const acceptForm = ref({ placeId: '' })
const studyForm = ref({ dispatchId: 1, learnerGid: '', hostGid: '', dishId: '' })
const socialForm = ref({ hostGid: '', trashIds: '' })

const recipeSide = ref<RecipeSide>('main')
const selectedCuisineId = ref<number | null>(null)
const selectedSlotId = ref<number | null>(null)

const workTab = ref<WorkTab>('employer')
const marketOpen = ref(false)
const recordsOpen = ref(false)
const staffRecords = ref<any>(null)
const marketFilter = ref<'all' | 'available' | 'employed' | 'cooldown' | 'friend'>('all')
const marketSearch = ref('')
const marketSelection = ref<Record<string, { job: number }>>({})
const hireTierId = ref(3)
const brokenAvatars = ref<Record<string, boolean>>({})

const researchOpen = ref(false)
const researchDishId = ref('')
const researchSelectedIds = ref<string[]>([])
const researchTrial = ref<any>(null)
const researchTrialLoading = ref(false)
const researchHintedIds = ref<string[]>([])
const selectedWarehouseUid = ref('')

const primaryTabs: Array<{ key: TabKey, label: string, icon: string }> = [
  { key: 'warehouse', label: '仓库', icon: 'i-carbon-warehouse' },
  { key: 'recipes', label: '菜谱', icon: 'i-carbon-book' },
  { key: 'work', label: '工作', icon: 'i-carbon-user-multiple' },
  { key: 'decor', label: '装修', icon: 'i-carbon-building' },
]
const secondaryTabs: Array<{ key: TabKey, label: string, icon: string, image?: string }> = [
  { key: 'orders', label: '订单', icon: 'i-carbon-receipt' },
  { key: 'study', label: '学艺与社交', icon: 'i-carbon-study', image: '/restaurant/ui/icon-study.png' },
  { key: 'tasks', label: '任务', icon: 'i-carbon-task' },
]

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

async function load(showNotice = false) {
  const accountId = currentAccountId.value
  if (!accountId) {
    loadSeq += 1
    data.value = null
    error.value = ''
    loading.value = false
    return
  }
  const requestSeq = ++loadSeq
  const epoch = accountEpoch
  const view = VIEW_BY_TAB[activeTab.value] || 'all'
  loading.value = true
  error.value = ''
  try {
    const payload = unwrap(await api.get('/api/restaurant', {
      params: { view },
      headers: headers(),
      skipErrorToast: true,
      timeout: 45000,
    } as any))
    if (requestSeq !== loadSeq || epoch !== accountEpoch || String(currentAccountId.value || '') !== String(accountId)) return
    if (!payload || typeof payload !== 'object')
      throw new Error('接口返回格式异常，请确认后端服务与前端路径一致')
    const previous = data.value && typeof data.value === 'object' ? data.value : {}
    const merged: any = { ...previous, ...payload }
    // 按视图加载时未请求的数据段保持上次缓存，切页时再增量刷新。
    if (!('catalog' in payload) && previous.catalog) merged.catalog = previous.catalog
    if (!('sceneRestored' in payload)) delete merged.sceneRestored
    if (!('refreshRequired' in payload)) delete merged.refreshRequired
    if (!payload.errors) merged.errors = {}
    data.value = merged
    if (payload.sceneRestored === false || payload.refreshRequired) {
      notice.value = ''
      error.value = '餐厅场景恢复未确认，请点击刷新核对数据'
    } else if (showNotice) {
      notice.value = '已刷新餐厅状态'
    }
  } catch (err: any) {
    if (requestSeq !== loadSeq || epoch !== accountEpoch) return
    error.value = errorText(err)
  } finally {
    if (requestSeq === loadSeq) loading.value = false
  }
}

async function operate(action: string, payload: any = {}, successText = '操作成功', refresh = true) {
  if (busy.value) return null
  const epoch = accountEpoch
  const accountId = currentAccountId.value
  busy.value = action
  error.value = ''
  notice.value = ''
  try {
    const result = unwrap(await api.post(`/api/restaurant/${action}`, payload, {
      headers: headers(),
      skipErrorToast: true,
      timeout: 45000,
    } as any))
    if (epoch !== accountEpoch || String(currentAccountId.value || '') !== String(accountId)) return null
    const sceneWarning = !!(result && typeof result === 'object' && (result.sceneRestored === false || result.refreshRequired))
    notice.value = successText
    if (refresh) await load()
    if (sceneWarning && epoch === accountEpoch) {
      notice.value = ''
      error.value = '操作已提交，但餐厅场景恢复未确认，请点击刷新核对结果'
    }
    return result
  } catch (err: any) {
    if (epoch !== accountEpoch) return null
    error.value = errorText(err)
    return null
  } finally {
    if (epoch === accountEpoch && busy.value === action) busy.value = ''
  }
}

const restaurant = computed(() => data.value?.restaurant || null)
const exists = computed(() => !!restaurant.value?.exists)
const restaurantLevel = computed(() => Number(restaurant.value?.profile?.level || 1))
const catalog = computed<any>(() => data.value?.catalog || { cuisines: [], dishes: [], slotUnlockLevels: {}, levels: [] })
const cuisines = computed<any[]>(() => catalog.value.cuisines || [])
const allDishes = computed<any[]>(() => catalog.value.dishes || [])
const dishMap = computed<Map<string, any>>(() => new Map(allDishes.value.map((dish: any) => [String(dish.id), dish])))
const recipeMap = computed<Map<string, any>>(() => new Map((data.value?.recipes?.recipes || []).map((recipe: any) => [String(recipe.dishId), recipe])))
const currentCuisine = computed(() => cuisines.value.find((row: any) => String(row.id) === String(data.value?.recipes?.cuisineId)) || null)
const activeCuisineId = computed(() => selectedCuisineId.value ?? (Number(data.value?.recipes?.cuisineId) || 0))
const staff = computed<any>(() => data.value?.staff || null)
const study = computed<any>(() => data.value?.study || null)
const inventory = computed<any>(() => data.value?.inventory || null)
const openOrders = computed<any[]>(() => restaurant.value?.openOrders || [])
const readyOrders = computed(() => openOrders.value.filter((order: any) => order.ready))
const freeTables = computed(() => {
  const busyPlaces = new Set(openOrders.value.map((order: any) => String(order.placeId)))
  return (restaurant.value?.layout?.tables || []).filter((id: string) => !busyPlaces.has(String(id)))
})

const sectionErrorEntries = computed(() => {
  const labels: Record<string, string> = {
    restaurant: '餐厅基础数据',
    warehouse: '餐厅仓库',
    recipes: '菜谱进度',
    staff: '员工与兼职',
    staffCandidates: '人才市场',
    inventory: '仓库家具',
    tasks: '餐厅任务',
    furnitureLimits: '家具数量限制',
    decorRewards: '装修档位奖励',
    studyDispatches: '学艺记录',
    hostLearners: '学徒列表',
  }
  return Object.entries(data.value?.errors || {})
    .filter(([, message]) => !!message)
    .map(([key, message]) => `${labels[key] || key}：${String(message)}`)
})
const restaurantLoadFailed = computed(() => !!data.value?.errors?.restaurant)

const taskGroups = computed(() => {
  const t = data.value?.tasks
  if (!t) return []
  return [
    { key: 'daily', label: '餐厅每日任务', rows: t.dailyTasks || [] },
    { key: 'growth', label: '餐厅成长任务', rows: t.growthTasks || [] },
    { key: 'tasks', label: '其他任务', rows: t.tasks || [] },
  ].filter(group => group.rows.length)
})
const allTasks = computed(() => taskGroups.value.flatMap(group => group.rows))
const claimableTasks = computed(() => allTasks.value.filter((task: any) => task.isUnlocked && !task.isClaimed && Number(task.totalProgress) > 0 && Number(task.progress) >= Number(task.totalProgress)))

function dishName(dishId: any) {
  return dishMap.value.get(String(dishId))?.name || (Number(dishId) > 0 ? `菜品#${dishId}` : '')
}
function dishIcon(dishId: any) {
  return dishMap.value.get(String(dishId))?.icon || ''
}
function formatTimeMs(ms: any) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const msValue = n < 1e12 ? n * 1000 : n
  const d = new Date(msValue)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
function formatClock(ms: any) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const d = new Date(n)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}
function formatDuration(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}时${m}分${s}秒` : `${m}分${s}秒`
}
const sellOutText = computed(() => {
  const raw = Number(restaurant.value?.businessForecast?.sell_out_at_ms || 0)
  if (!raw) return '—'
  const ms = raw < 1e12 ? raw * 1000 : raw
  const d = new Date(ms)
  const now = new Date(nowMs.value)
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  const tomorrow = new Date(nowMs.value + 86400000)
  const isTomorrow = d.getFullYear() === tomorrow.getFullYear() && d.getMonth() === tomorrow.getMonth() && d.getDate() === tomorrow.getDate()
  if (sameDay) return `今日 ${formatClock(ms)}`
  if (isTomorrow) return `明日 ${formatClock(ms)}`
  return formatTimeMs(ms)
})

// ============ 菜谱 / 槽位 ============
const sideSlotIds = computed(() => (recipeSide.value === 'main' ? [1, 2, 3] : [4, 5, 6]))
const allSlots = computed<any[]>(() => restaurant.value?.dishSlots || [])
const visibleSlots = computed<any[]>(() => sideSlotIds.value.map((slotId) => {
  const found = allSlots.value.find((slot: any) => Number(slot.slotId) === slotId)
  if (found) return found
  return {
    slotId,
    side: recipeSide.value,
    unlocked: false,
    slotType: recipeSide.value === 'side' ? 2 : 1,
    dishId: '0',
    dishName: '',
    dishIcon: '',
    remaining: '0',
    capacity: '0',
    unlockLevel: Number(catalog.value.slotUnlockLevels?.[String(slotId)] || 0),
  }
}))
const firstUnlockedSlotId = computed(() => {
  const unlocked = visibleSlots.value.find((slot: any) => slot.unlocked)
  return unlocked?.slotId || visibleSlots.value[0]?.slotId || 1
})
const effectiveSelectedSlotId = computed(() => {
  const chosen = selectedSlotId.value
  if (chosen && visibleSlots.value.some((slot: any) => Number(slot.slotId) === Number(chosen))) return chosen
  return firstUnlockedSlotId.value
})
const selectedSlot = computed(() => visibleSlots.value.find((slot: any) => Number(slot.slotId) === Number(effectiveSelectedSlotId.value)) || null)
const slotByDish = computed<Map<string, any>>(() => {
  const map = new Map<string, any>()
  for (const slot of allSlots.value) {
    const dishId = String(slot.dishId || '0')
    if (dishId !== '0' && !map.has(dishId)) map.set(dishId, slot)
  }
  return map
})
const visibleDishes = computed(() => {
  let list = allDishes.value.filter((dish: any) => dish.type === recipeSide.value)
  if (recipeSide.value === 'main') {
    const cid = Number(activeCuisineId.value || 0)
    if (cid > 0) list = list.filter((dish: any) => Number(dish.cuisineId) === cid)
  }
  return list.slice().sort((a: any, b: any) => Number(a.requiredLevel) - Number(b.requiredLevel) || Number(a.id) - Number(b.id))
})
const activeDispatches = computed(() => (study.value?.dispatches || []).filter((row: any) => Number(row.state) === 1))

function setRecipeSide(side: RecipeSide) {
  recipeSide.value = side
  selectedSlotId.value = null
}
function selectSlot(slotId: number) {
  selectedSlotId.value = slotId
}
function slotBadge(slot: any) {
  return slot?.side === 'main' ? `主${slot.slotId}` : `配${Number(slot.slotId) - 3}`
}
function assignedSlotLabel(dishId: string) {
  const slot = slotByDish.value.get(String(dishId))
  return slot ? slotBadge(slot) : ''
}
interface DishCardState {
  label: string
  disabled: boolean
  tone: string
  action: string
  sub: string
  slot?: any
  dishId?: any
}

function masteredCardState(dish: any): DishCardState {
  const assigned = slotByDish.value.get(String(dish.id))
  const selected = selectedSlot.value
  if (assigned) {
    if (selected && Number(selected.slotId) === Number(assigned.slotId)) {
      const remaining = Number(assigned.remaining || 0)
      const capacity = Number(assigned.capacity || 0)
      if (!assigned.unlocked || (capacity > 0 && remaining >= capacity))
        return { label: '已满', disabled: true, tone: 'muted', action: '', sub: `${remaining}/${capacity}份` }
      return { label: '补货', disabled: false, tone: 'lime', action: 'restock', slot: assigned, sub: `${remaining}/${capacity}份` }
    }
    if (!selected || !selected.unlocked || selected.side !== dish.type)
      return { label: '已上架', disabled: true, tone: 'muted', action: '', sub: `槽位#${assigned.slotId}` }
    return { label: '替换', disabled: false, tone: 'lime', action: 'replace', slot: selected, sub: `放到槽位#${selected.slotId}` }
  }
  if (!selected || !selected.unlocked || selected.side !== dish.type)
    return { label: '选择槽位', disabled: true, tone: 'muted', action: '', sub: '' }
  return { label: '替换', disabled: false, tone: 'lime', action: 'replace', slot: selected, sub: `放到槽位#${selected.slotId}` }
}

function dishCardState(dish: any): DishCardState {
  const required = Number(dish.requiredLevel || 1)
  if (restaurantLevel.value < required)
    return { label: `需餐厅${required}级`, disabled: true, tone: 'muted', action: '', sub: '' }
  const recipe = recipeMap.value.get(String(dish.id))
  const state = recipe ? Number(recipe.recipeState) : 0
  if (state === 3)
    return { label: `需餐厅${required}级`, disabled: true, tone: 'muted', action: '', sub: '' }
  if (state === 4) {
    const end = Number(recipe?.researchProgress?.endAtMs || 0)
    const remain = end - nowMs.value
    if (remain > 0) return { label: '加速', disabled: false, tone: 'amber', action: 'speedup', sub: `研发中 ${formatDuration(remain)}`, dishId: dish.id }
    return { label: '研发完成', disabled: true, tone: 'lime', action: '', sub: '' }
  }
  if (dish.type === 'side') {
    // 配餐按餐厅等级解锁，不参与菜谱研发。
    return masteredCardState(dish)
  }
  const currentCuisineId = Number(data.value?.recipes?.cuisineId || 0)
  const isCurrentCuisine = Number(dish.cuisineId) === currentCuisineId
  if (state === 2)
    return masteredCardState(dish)
  if (!isCurrentCuisine)
    return { label: '非当前菜系', disabled: true, tone: 'muted', action: '', sub: '仅当前主菜系可研发' }
  if (state !== 1)
    return { label: '暂不可研发', disabled: true, tone: 'muted', action: '', sub: '' }
  return {
    label: '研发',
    disabled: false,
    tone: 'lime',
    action: 'research',
    sub: dish.researchCost != null ? `消耗 ${dish.researchCost} 美食金币` : '',
  }
}
function handleDishAction(dish: any) {
  const state = dishCardState(dish)
  if (state.disabled || !state.action) return
  if (state.action === 'restock') {
    const slot = state.slot
    const count = Math.max(1, Number(slot.capacity || 0) - Number(slot.remaining || 0))
    const cost = Number(dish.buyPrice || 0) * count
    if (!window.confirm(`为槽位#${slot.slotId}补货《${dish.name}》${count}份${cost > 0 ? `，预计消耗 ${cost} 美食金币` : ''}？`)) return
    operate('RestockDish', { slot: { slotId: slot.slotId, dishId: dish.id, count } }, `已为《${dish.name}》补货`)
  } else if (state.action === 'replace') {
    const slot = state.slot
    if (!window.confirm(`将槽位#${slot.slotId}替换为《${dish.name}》？`)) return
    operate('ReplaceDish', { slotId: slot.slotId, dishId: dish.id }, `槽位#${slot.slotId}已替换为《${dish.name}》`)
  } else if (state.action === 'research') {
    openResearchModal(dish)
  } else if (state.action === 'speedup') {
    const recipe = recipeMap.value.get(String(dish.id))
    const remainMs = Number(recipe?.researchProgress?.endAtMs || 0) - Date.now()
    if (remainMs <= 0) return
    const count = Math.max(1, Math.ceil(remainMs / 1000))
    if (!window.confirm(`使用 ${count} 个时钟加速《${dish.name}》研发？`)) return
    operate('SpeedUpRecipeResearch', { dishId: dish.id, count }, `《${dish.name}》研发已加速`)
  }
}
function restockAll() {
  if (!window.confirm('一键补货会按当前库存自动补满所有菜品槽位并消耗美食金币，确认继续？')) return
  operate('RestockDish', { all: true }, '一键补货完成')
}

// ============ 仓库 ============
const warehouse = computed<any>(() => data.value?.warehouse || null)
const warehouseItems = computed<any[]>(() => warehouse.value?.items || [])
const warehouseMaxGrid = computed(() => Number(warehouse.value?.maxGridNum || 0))
const warehouseCurrGrid = computed(() => Number(warehouse.value?.currGridNum || 0))
const warehouseSellableCount = computed(() => allSlots.value.reduce((sum: number, slot: any) => (
  slot.unlocked && Number(slot.dishId) > 0 ? sum + Number(slot.remaining || 0) : sum
), 0))
const selectedWarehouseItem = computed<any>(() => (
  warehouseItems.value.find((item: any) => String(item.uid) === String(selectedWarehouseUid.value))
  || warehouseItems.value[0]
  || null
))
const warehouseEmptyCells = computed(() => Math.max(0, 25 - warehouseItems.value.length))
watch(warehouseItems, (items) => {
  if (items.length && !items.some((item: any) => String(item.uid) === String(selectedWarehouseUid.value)))
    selectedWarehouseUid.value = String(items[0].uid || items[0].id)
}, { immediate: true })
function selectWarehouseItem(item: any) {
  selectedWarehouseUid.value = String(item.uid || item.id)
}
function isTakeoutWarehouseItem(item: any) {
  return String(item?.id) === '80041' || String(item?.id) === '80042' || String(item?.id) === '80043'
}
async function useWarehouseItem() {
  const item = selectedWarehouseItem.value
  if (!item || !item.canUse || busy.value) return
  if (!window.confirm(`确认使用「${item.name}」×1？`)) return
  await operate('UseRestaurantItem', { itemId: item.id, count: 1, uid: item.uid }, `已使用「${item.name}」`)
}

// 装修内的家具/皮肤库存（从旧仓库页移入）
const inventoryFurnitures = computed<any[]>(() => inventory.value?.furnitures || [])
const inventorySkins = computed<any[]>(() => inventory.value?.skins || [])
const furnitureGoods = computed<any[]>(() => inventory.value?.furnitureGoods || [])
const skinGoods = computed<any[]>(() => inventory.value?.skinGoods || [])
const ownedFurnitureTotal = computed(() => Object.values(inventory.value?.ownedByType || {}).reduce((sum: number, value: any) => sum + Number(value || 0), 0))
function goodsLevelText(goods: any) {
  const cond = (goods.conds || []).find((row: any) => Number(row.type) === 7)
  return cond?.param ? `餐厅等级 ${cond.param}` : '无等级要求'
}

// ============ 菜品研发（试菜 + 研发） ============
const researchDish = computed<any>(() => dishMap.value.get(String(researchDishId.value)) || null)
const researchRecipe = computed<any>(() => recipeMap.value.get(String(researchDishId.value)) || null)
const researchIngredientCount = computed(() => Math.max(0, Number(researchDish.value?.ingredientCount || 0)))
const researchIngredients = computed<any[]>(() => {
  const map = new Map((catalog.value.ingredients || []).map((row: any) => [Number(row.id), row]))
  return (researchDish.value?.candidateIngredientIds || []).map((id: number) => (
    map.get(Number(id)) || { id: Number(id), name: `食材${id}`, icon: '' }
  ))
})
const researchSlots = computed(() => Array.from({ length: researchIngredientCount.value }, (_, index) => {
  const id = researchSelectedIds.value[index] || ''
  const meta = researchIngredients.value.find((row: any) => String(row.id) === String(id)) || null
  let status = ''
  if (researchTrial.value && id) {
    status = researchTrial.value.matched || researchTrial.value.slotMatches?.[String(id)] === true ? 'correct' : 'wrong'
  }
  return { index, id, meta, status }
}))
const researchCanSubmit = computed(() => !!researchTrial.value?.matched && !researchTrialLoading.value && !busy.value)
const researchProficiencyText = computed(() => {
  const cap = researchDish.value?.proficiencyCap ?? 0
  return cap > 0 ? `${researchRecipe.value?.proficiency || 0}/${cap}` : '—'
})
const researchDurationText = computed(() => {
  const ms = Number(researchDish.value?.studyTimeMs || 0)
  if (!(ms > 0)) return '—'
  const minutes = Math.round(ms / 60000)
  return minutes > 0 ? `${minutes}分钟` : `${Math.round(ms / 1000)}秒`
})
function openResearchModal(dish: any) {
  researchDishId.value = String(dish.id)
  researchSelectedIds.value = []
  researchTrial.value = null
  researchHintedIds.value = []
  researchTrialLoading.value = false
  researchOpen.value = true
}
function closeResearchModal() {
  researchOpen.value = false
  researchTrialLoading.value = false
}
function toggleResearchIngredient(ingredient: any) {
  if (researchTrialLoading.value || busy.value) return
  const count = researchIngredientCount.value
  if (count <= 0) return
  const id = String(ingredient.id)
  const existingIndex = researchSelectedIds.value.findIndex(value => String(value) === id)
  if (existingIndex >= 0) {
    researchSelectedIds.value.splice(existingIndex, 1)
    researchTrial.value = null
    return
  }
  if (researchSelectedIds.value.length >= count) {
    error.value = '配方食材已选满，请先点击已选食材移除后再更换'
    return
  }
  error.value = ''
  researchSelectedIds.value.push(id)
  researchTrial.value = null
  if (researchSelectedIds.value.length === count) runTrial()
}
async function runTrial() {
  const dish = researchDish.value
  if (!dish) return
  if (researchSelectedIds.value.length !== researchIngredientCount.value) return
  researchTrialLoading.value = true
  error.value = ''
  try {
    const body = await api.post('/api/restaurant/TrialRecipe', {
      dishId: dish.id,
      ingredientIds: researchSelectedIds.value.map(id => Number(id)),
    }, { headers: headers() })
    const reply = unwrap(body)
    const slotMatches: Record<string, boolean> = {}
    for (const slot of reply?.slots || [])
      slotMatches[String(slot.ingredient_id)] = !!slot.match
    researchTrial.value = { matched: !!reply?.matched, slotMatches }
    if (reply?.matched)
      notice.value = `《${dish.name}》配方正确，可以开始研发`
  } catch (err: any) {
    researchTrial.value = null
    error.value = errorText(err)
  } finally {
    researchTrialLoading.value = false
  }
}
async function revealRecipeHint() {
  const dish = researchDish.value
  if (!dish || busy.value) return
  const cost = Number(dish.hintCost ?? 0)
  if (!window.confirm(`消耗 ${cost} 美食金币获取「${dish.name}」配方提示？`)) return
  busy.value = 'RevealRecipe'
  error.value = ''
  notice.value = ''
  try {
    const reply = unwrap(await api.post('/api/restaurant/RevealRecipe', { dishId: dish.id }, { headers: headers() }))
    researchHintedIds.value = (reply?.ingredient_ids || []).map((id: any) => String(id))
    const names = researchIngredients.value.filter((row: any) => researchHintedIds.value.includes(String(row.id))).map((row: any) => row.name)
    notice.value = names.length ? `提示食材：${names.join('、')}` : '已获取配方提示'
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    busy.value = ''
  }
}
async function submitResearch() {
  const dish = researchDish.value
  if (!dish || !researchCanSubmit.value) return
  const costText = dish.researchCost != null ? `，消耗 ${dish.researchCost} 美食金币` : ''
  if (!window.confirm(`开始研发《${dish.name}》${costText}？`)) return
  const result = await operate('ResearchRecipe', { dishId: dish.id }, `已开始研发《${dish.name}》`)
  if (result) closeResearchModal()
}

// ============ 工作 / 人才市场 ============
const employer = computed<any>(() => staff.value?.employer || { staffs: [], quotas: [], maxStaffs: '0' })
const staffList = computed<any[]>(() => employer.value.staffs || [])
const quotas = computed<any[]>(() => employer.value.quotas || [])
const maxStaffs = computed(() => Number(employer.value.maxStaffs || 0))
const activeEmployments = computed<any[]>(() => staff.value?.employee?.active || [])
const historyEmployments = computed<any[]>(() => staff.value?.employee?.history || [])
const candidates = computed<any[]>(() => data.value?.staffCandidates?.candidates || [])
const canHireCount = computed(() => {
  if (maxStaffs.value <= 0) return 0
  return Math.max(0, maxStaffs.value - staffList.value.length)
})
const filteredCandidates = computed(() => candidates.value.filter((candidate: any) => {
  const keyword = marketSearch.value.trim().toLowerCase()
  if (keyword && !String(candidate.target?.name || '').toLowerCase().includes(keyword)) return false
  if (marketFilter.value === 'available') return candidate.state === 1
  if (marketFilter.value === 'employed') return candidate.state === 2
  if (marketFilter.value === 'cooldown') return candidate.state === 3
  if (marketFilter.value === 'friend') return candidate.isFriend
  return true
}))
const selectedHireCount = computed(() => Object.keys(marketSelection.value).length)
const totalHireCost = computed(() => Object.keys(marketSelection.value).reduce((sum, key) => {
  const candidate = candidates.value.find((row: any) => candidateKey(row) === key)
  return sum + (candidate ? Number(candidateCost(candidate)?.wage || 0) : 0)
}, 0))
const selectedHireTier = computed(() => HIRE_DURATIONS.find(row => row.tierId === hireTierId.value) || { tierId: 3, label: '雇佣24小时' })

function jobDef(job: number) {
  return JOBS.find(row => row.id === Number(job)) || { id: Number(job) || 0, name: JOB_NAMES[Number(job)] || `岗位${job}`, icon: 'i-carbon-user' }
}
function jobName(job: number) {
  return jobDef(job).name
}
function staffCountForJob(job: number) {
  return staffList.value.filter((row: any) => Number(row.job) === Number(job)).length
}
function quotaFor(job: number) {
  return quotas.value.find((row: any) => Number(row.job) === Number(job)) || null
}
function quotaMax(job: number) {
  return Number(quotaFor(job)?.max || 0)
}
function quotaText(job: number) {
  const max = quotaMax(job)
  const count = staffCountForJob(job)
  return max > 0 ? `${count}/${max}` : `${count}`
}
function jobFull(job: number) {
  const max = quotaMax(job)
  return max > 0 && staffCountForJob(job) >= max
}
function candidateKey(candidate: any) {
  if (candidate.gid && candidate.gid !== '0') return `g:${candidate.gid}`
  if (candidate.cfgId && candidate.cfgId !== '0') return `cfg:${candidate.cfgId}`
  return `name:${candidate.target?.name || ''}`
}
function candidateCost(candidate: any, tierId = hireTierId.value) {
  const costs = candidate?.hireCosts || []
  return costs.find((cost: any) => Number(cost.tierId) === Number(tierId)) || costs[costs.length - 1] || null
}
function candidateStateText(candidate: any) {
  if (candidate.state === 1) return '待雇佣'
  if (candidate.state === 2) return candidate.employerShop?.name ? `已受雇于「${candidate.employerShop.name}」` : '已受雇'
  if (candidate.state === 3) return candidate.endAt && Number(candidate.endAt) > 0 ? `冷却至 ${formatTimeMs(Number(candidate.endAt))}` : '冷却中'
  return '状态未知'
}
function candidateBuffsText(candidate: any) {
  const names = (candidate.buffs || []).map((buff: any) => buff.name).filter(Boolean)
  return names.length ? names.join('、') : '无特殊加成'
}
function selectedJobFor(candidate: any) {
  return marketSelection.value[candidateKey(candidate)]?.job || 0
}
function isCandidateSelected(candidate: any) {
  return !!marketSelection.value[candidateKey(candidate)]
}
function chooseCandidateJob(candidate: any, job: number) {
  if (!candidate.available || jobFull(job) || busy.value) return
  const key = candidateKey(candidate)
  if (marketSelection.value[key]?.job === job) delete marketSelection.value[key]
  else marketSelection.value[key] = { job }
  marketSelection.value = { ...marketSelection.value }
}
function openMarket() {
  marketOpen.value = true
  marketSelection.value = {}
  marketFilter.value = 'all'
  marketSearch.value = ''
  if (!data.value?.staffCandidates) load()
}
async function hireSelected() {
  const keys = Object.keys(marketSelection.value)
  if (!keys.length) {
    error.value = '请先选择候选人和岗位'
    return
  }
  if (canHireCount.value <= 0) {
    error.value = '当前没有可雇佣名额'
    return
  }
  const targets: any[] = []
  let total = 0
  for (const key of keys) {
    const candidate = candidates.value.find((row: any) => candidateKey(row) === key)
    if (!candidate || !candidate.available) {
      error.value = '候选状态已变化，请刷新后重试'
      return
    }
    const cost = candidateCost(candidate)
    if (!cost) {
      error.value = `${candidate.target?.name || '候选人'} 缺少雇佣费用信息`
      return
    }
    const choice = marketSelection.value[key]
    if (!choice) continue
    const target: any = { source: candidate.source, tierId: Number(cost.tierId), job: choice.job }
    if (Number(candidate.source) === 2) target.targetId = candidate.gid
    else target.cfgId = candidate.cfgId
    targets.push(target)
    total += Number(cost.wage || 0)
  }
  if (!window.confirm(`确认雇佣 ${targets.length} 名员工（${selectedHireTier.value.label}）？合计消耗 ${total} 美食金币。`)) return
  const result = await operate('HireStaff', { targets }, `已雇佣 ${targets.length} 名员工`)
  if (result) {
    marketOpen.value = false
    marketSelection.value = {}
  }
}
async function openEmploymentRecords() {
  const result = await operate('GetEmploymentRecords', {}, '', false)
  if (result) {
    staffRecords.value = result
    recordsOpen.value = true
  }
}
async function claimWages() {
  const ids = activeEmployments.value.map((row: any) => row.employmentId).filter(Boolean)
  if (!ids.length) {
    error.value = '当前没有可领取工资的兼职'
    return
  }
  if (!window.confirm(`确认领取 ${ids.length} 份兼职工资？`)) return
  operate('ClaimWage', { employmentIds: ids }, '工资已领取')
}
async function resignEmployment(row: any) {
  if (!row?.employmentId) return
  if (!window.confirm(`确认从「${row.shop?.name || '好友餐厅'}」离职？`)) return
  operate('ResignEmployment', { employmentId: row.employmentId }, '已确认离职')
}
async function dismissStaffRow(row: any) {
  if (!row?.employmentId || row.employmentId === '0') return
  const preview = await operate('PreviewDismissStaff', { employmentId: row.employmentId }, '', false)
  const refund = preview?.refund?.count ? `，预计返还 ${preview.refund.count} 美食金币` : ''
  if (!window.confirm(`确认辞退员工「${row.profile?.name || row.staffId}」${refund}？`)) return
  operate('DismissStaff', { employmentId: row.employmentId }, '已辞退员工')
}
function avatarUrl(profile: any, key: string) {
  const url = String(profile?.avatarUrl || '')
  if (!url || brokenAvatars.value[key]) return ''
  return url
}
function markAvatarBroken(key: string) {
  brokenAvatars.value = { ...brokenAvatars.value, [key]: true }
}
function staffBuffsText(row: any) {
  const names = (row.buffs || []).map((buff: any) => buff.name).filter(Boolean)
  return names.length ? names.join('、') : '无特殊加成'
}
function staffAvatarKey(row: any) {
  return `staff:${row.staffId}:${row.profile?.gid || row.profile?.name || ''}`
}
function candidateAvatarKey(candidate: any) {
  return `candidate:${candidateKey(candidate)}`
}
function statusDotClass(state: number) {
  return state === 1 ? 'bg-emerald-500' : state === 2 ? 'bg-amber-500' : 'bg-gray-400'
}

// ============ 学艺 / 社交 ============
function recallStudy(dispatchId: any) {
  if (!dispatchId) return
  operate('RecallStudy', { dispatchId }, '已召回学艺')
}
function evictLearner(confirmStep: boolean) {
  const { learnerGid, dispatchId } = studyForm.value
  if (!learnerGid || !dispatchId) {
    error.value = '请填写学徒 GID 与派遣 ID'
    return
  }
  if (!confirmStep) {
    operate('PreviewEvictLearner', { learnerGid, dispatchId }, '已读取驱逐预览', false)
    return
  }
  if (!window.confirm(`确认驱逐学徒 ${learnerGid}？`)) return
  operate('EvictLearner', { learnerGid, dispatchId, previewToken: String((study.value?.dispatches || []).find((row: any) => String(row.dispatchId) === String(dispatchId))?.previewToken || '') }, '已驱逐学徒')
}
function moochDish() {
  const hostGid = socialForm.value.hostGid.trim()
  if (!hostGid) {
    error.value = '请填写好友餐厅 GID'
    return
  }
  operate('MoochDish', { hostGid }, '已发起偷师')
}
function cleanTrash() {
  const ids = String(socialForm.value.trashIds || '').split(/[,\s]+/).filter(Boolean)
  const fallback = (restaurant.value?.social?.trashes || []).map((row: any) => String(row.trashId))
  const trashIds = ids.length ? ids : fallback
  if (!trashIds.length) {
    error.value = '没有可清理的垃圾'
    return
  }
  operate('CleanTrash', { hostGid: 0, trashIds }, '已清理垃圾')
}

// ============ 订单 / 任务 ============
function checkout(orderIds: string[]) {
  if (!orderIds.length) return
  operate('ProcessOrders', { checkoutOrderIds: orderIds, timestamp: Date.now() }, `已结算 ${orderIds.length} 个订单`)
}
function acceptOrder() {
  const placeId = String(acceptForm.value.placeId || freeTables.value[0] || '').trim()
  if (!placeId) {
    error.value = '当前没有空闲桌椅可接单'
    return
  }
  operate('ProcessOrders', {
    orders: [{ placeId, clientOrderId: (Date.now() % 100_000_000) * 2 + 1 }],
    timestamp: Date.now(),
  }, '已发送接单请求')
}
function claimTasks() {
  operate('ClaimRestaurantTasks', {}, '已领取餐厅任务奖励')
}
function createRestaurant() {
  const name = createForm.value.name.trim()
  if (!name) {
    error.value = '请输入餐厅名称'
    return
  }
  operate('CreateRestaurant', {
    name,
    cuisineId: createForm.value.cuisineId,
    characterId: createForm.value.characterId,
  }, '餐厅创建成功')
}

watch(currentAccountId, () => {
  accountEpoch += 1
  loadSeq += 1
  busy.value = ''
  loading.value = false
  error.value = ''
  notice.value = ''
  data.value = null
  selectedCuisineId.value = null
  selectedSlotId.value = null
  marketOpen.value = false
  recordsOpen.value = false
  marketSelection.value = {}
  activeTab.value = 'recipes'
  load()
})
watch(activeTab, (tab, previous) => {
  if (tab === previous) return
  if (!currentAccountId.value || !data.value) return
  marketOpen.value = false
  load()
})
watch([() => data.value?.recipes?.cuisineId, () => data.value?.staffCandidates], () => undefined)

onMounted(() => {
  load()
  tickTimer = setInterval(() => { nowMs.value = Date.now() }, 1000)
})
onUnmounted(() => {
  if (tickTimer) clearInterval(tickTimer)
})
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h1 class="text-xl font-semibold">餐厅</h1>
        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">长期玩法：仓库、菜谱、工作与餐厅经营</p>
      </div>
      <button
        class="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm transition hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700 dark:hover:bg-gray-700"
        :disabled="loading || !currentAccountId"
        @click="load(true)"
      >
        <span class="i-carbon-renew" :class="{ 'animate-spin': loading }" />
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </div>

    <div v-if="!currentAccountId" class="rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      请先在右上角选择账号，再查看餐厅数据。
    </div>
    <div v-else-if="loading && !data" class="rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      正在加载餐厅数据…
    </div>
    <div v-else-if="error && !data" class="rounded-lg bg-white p-10 text-center text-sm text-rose-500 shadow dark:bg-gray-800">
      <p>{{ error }}</p>
      <button class="mt-3 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300" @click="load()">重试</button>
    </div>
    <template v-else-if="data">
      <p v-if="error" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:bg-rose-950/40 dark:text-rose-300">{{ error }}</p>
      <p v-if="notice" class="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">{{ notice }}</p>
      <div v-if="sectionErrorEntries.length" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600 space-y-1 dark:bg-rose-950/40 dark:text-rose-300">
        <div class="font-medium">部分餐厅数据读取失败：</div>
        <div v-for="line in sectionErrorEntries" :key="line">{{ line }}</div>
      </div>

      <section v-if="!exists && !restaurantLoadFailed" class="rounded-xl bg-white p-5 shadow-sm dark:bg-gray-800">
        <h2 class="text-base font-semibold">创建餐厅</h2>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">尚未检测到餐厅，请先创建：选择名称、菜系和餐厅形象。</p>
        <div class="mt-3 flex flex-wrap items-end gap-2">
          <label class="text-xs text-gray-500 dark:text-gray-400">
            餐厅名称
            <input v-model="createForm.name" maxlength="20" class="mt-1 block w-40 rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-sm text-gray-800 dark:border-gray-700 dark:text-gray-100" placeholder="请输入名称">
          </label>
          <label class="text-xs text-gray-500 dark:text-gray-400">
            菜系
            <select v-model.number="createForm.cuisineId" class="mt-1 block w-28 rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-sm text-gray-800 dark:border-gray-700 dark:text-gray-100">
              <option v-for="cuisine in cuisines" :key="cuisine.id" :value="cuisine.id">{{ cuisine.name }}</option>
            </select>
          </label>
          <label class="text-xs text-gray-500 dark:text-gray-400">
            形象
            <input v-model.number="createForm.characterId" type="number" min="1" class="mt-1 block w-20 rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-sm text-gray-800 dark:border-gray-700 dark:text-gray-100">
          </label>
          <button class="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white transition hover:bg-emerald-700 disabled:opacity-60" :disabled="!!busy" @click="createRestaurant">
            {{ busy === 'CreateRestaurant' ? '创建中…' : '创建餐厅' }}
          </button>
        </div>
      </section>

      <section v-if="restaurantLoadFailed" class="rounded-xl bg-white p-5 text-sm text-gray-500 shadow-sm dark:bg-gray-800 dark:text-gray-400">
        餐厅数据读取失败，请点击右上角「刷新」重试；若持续失败请检查账号是否在线以及是否已在游戏中开启餐厅。
      </section>

      <template v-if="exists">
        <section class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="text-xs text-gray-500 dark:text-gray-400">餐厅</div>
            <div class="mt-1 truncate text-lg font-semibold">{{ restaurant?.profile?.name }}</div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">等级 {{ restaurant?.profile?.level }} · 经验 {{ restaurant?.profile?.exp }} · {{ currentCuisine?.name || '菜系—' }}</div>
          </div>
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="text-xs text-gray-500 dark:text-gray-400">装修评分 / 档次</div>
            <div class="mt-1 text-lg font-semibold">{{ restaurant?.score?.total_score || 0 }} · {{ restaurant?.score?.decor_level || 0 }} 档</div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">家具 {{ restaurant?.score?.furniture_score || 0 }} · 皮肤 {{ restaurant?.score?.skin_score || 0 }} · 下档 {{ restaurant?.score?.next_decor_level_score || 0 }}</div>
          </div>
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="text-xs text-gray-500 dark:text-gray-400">预估收益</div>
            <div class="mt-1 text-lg font-semibold">{{ restaurant?.businessForecast?.coin_per_hour || 0 }} 金币/时</div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">{{ restaurant?.businessForecast?.exp_per_hour || 0 }} 经验/时 · {{ restaurant?.businessForecast?.orders_per_hour || 0 }} 单/时</div>
          </div>
          <div class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="text-xs text-gray-500 dark:text-gray-400">扩张 / 空闲桌椅</div>
            <div class="mt-1 text-lg font-semibold">{{ restaurant?.expansion?.x || 0 }}×{{ restaurant?.expansion?.y || 0 }}</div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">桌椅 {{ restaurant?.layout?.tables?.length || 0 }} · 空闲 {{ freeTables.length }} · 进行中订单 {{ openOrders.length }}</div>
          </div>
        </section>

        <!-- 游戏风格主入口：仓库 / 菜谱 / 工作 / 装修 -->
        <div class="grid grid-cols-4 gap-2">
          <button
            v-for="tab in primaryTabs"
            :key="tab.key"
            type="button"
            class="flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-sm font-semibold transition sm:flex-row sm:gap-2"
            :class="activeTab === tab.key ? 'border-amber-400 bg-amber-50 text-amber-800 shadow-sm dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-200' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
            @click="activeTab = tab.key"
          >
            <span :class="tab.icon" class="text-lg" />
            <span>{{ tab.label }}</span>
          </button>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="tab in secondaryTabs"
            :key="tab.key"
            type="button"
            class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition"
            :class="activeTab === tab.key ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300' : 'border-gray-200 text-gray-500 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700'"
            @click="activeTab = tab.key"
          >
            <img v-if="tab.image" :src="tab.image" alt="" class="h-3.5 w-3.5 object-contain">
            <span v-else :class="tab.icon" />{{ tab.label }}
          </button>
        </div>

        <!-- 仓库（餐厅道具） -->
        <div v-if="activeTab === 'warehouse'" class="space-y-3">
          <section class="rounded-xl bg-gradient-to-b from-amber-50 to-orange-50/60 p-4 shadow-sm dark:from-amber-950/30 dark:to-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-semibold">仓库</h2>
              <span class="rounded-full bg-white/70 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-gray-800 dark:text-amber-200">格子上限：{{ warehouseCurrGrid }}/{{ warehouseMaxGrid }}</span>
            </div>
            <div class="mt-3 grid grid-cols-5 gap-2">
              <button
                v-for="item in warehouseItems"
                :key="item.uid || item.id"
                type="button"
                class="group rounded-xl border-2 bg-white/70 p-1.5 text-left transition dark:bg-gray-800/80"
                :class="String(selectedWarehouseItem?.uid) === String(item.uid) ? 'border-lime-500 shadow-md' : 'border-amber-200/70 hover:border-amber-300 dark:border-gray-700'"
                :title="`${item.name} ×${item.count}`"
                @click="selectWarehouseItem(item)"
              >
                <div class="relative aspect-square rounded-lg bg-amber-50/80 dark:bg-gray-700/40">
                  <img v-if="item.image" :src="item.image" :alt="item.name" class="h-full w-full object-contain p-1">
                  <span v-else class="flex h-full items-center justify-center text-lg font-semibold text-amber-700 dark:text-amber-200">{{ (item.name || '?').slice(0, 1) }}</span>
                  <span class="absolute bottom-0 right-0 rounded-tl-md bg-amber-900/55 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white">{{ item.count }}</span>
                </div>
              </button>
              <div v-for="n in warehouseEmptyCells" :key="`empty-${n}`" class="aspect-square rounded-xl border border-amber-200/50 bg-amber-50/40 opacity-70 dark:border-gray-700 dark:bg-gray-900/20" />
            </div>
            <div v-if="!warehouseItems.length" class="mt-3 rounded-lg border border-dashed border-amber-200 p-5 text-center text-xs text-gray-400 dark:border-gray-700">仓库里暂时没有餐厅道具</div>
          </section>

          <section v-if="selectedWarehouseItem" class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="flex items-start gap-4">
              <div class="relative flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-amber-50/80 dark:bg-gray-700/50">
                <img v-if="selectedWarehouseItem.image" :src="selectedWarehouseItem.image" :alt="selectedWarehouseItem.name" class="h-16 w-16 object-contain">
                <span v-else class="text-2xl font-semibold text-amber-700 dark:text-amber-200">{{ (selectedWarehouseItem.name || '?').slice(0, 1) }}</span>
                <span class="absolute bottom-1 right-1 rounded bg-amber-900/60 px-1.5 py-0.5 text-[10px] leading-none text-white">×{{ selectedWarehouseItem.count }}</span>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h3 class="text-base font-semibold">{{ selectedWarehouseItem.name }}</h3>
                  <span v-if="isTakeoutWarehouseItem(selectedWarehouseItem)" class="text-xs text-gray-500 dark:text-gray-400">
                    当前可售卖份数：<span class="font-semibold text-emerald-600 dark:text-emerald-400">{{ warehouseSellableCount }}</span>
                  </span>
                </div>
                <p class="mt-2 text-xs leading-5 text-gray-600 dark:text-gray-300">{{ selectedWarehouseItem.description || selectedWarehouseItem.effectDesc || '暂无说明' }}</p>
              </div>
            </div>
            <div class="mt-4 flex flex-col items-center">
              <button
                type="button"
                class="rounded-full bg-lime-500 px-12 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-lime-600 disabled:cursor-not-allowed disabled:opacity-45"
                :disabled="!!busy || !selectedWarehouseItem.canUse"
                @click="useWarehouseItem"
              >
                {{ busy === 'UseRestaurantItem' ? '使用中…' : '使用' }}
              </button>
              <span v-if="!selectedWarehouseItem.canUse" class="mt-1 text-[11px] text-gray-400">该物品不可直接使用</span>
            </div>
          </section>
        </div>

        <!-- 菜谱 -->
        <div v-else-if="activeTab === 'recipes'" class="space-y-3">
          <section class="relative overflow-hidden rounded-xl bg-gradient-to-b from-amber-50 to-orange-50/60 p-4 shadow-sm dark:from-amber-950/30 dark:to-gray-800">
            <img src="/restaurant/ui/recipe-pattern.png" alt="" aria-hidden="true" class="pointer-events-none absolute right-0 top-0 h-28 w-28 opacity-10">
            <div class="relative flex flex-wrap items-center justify-between gap-2">
              <div>
                <div class="text-xs text-gray-500 dark:text-gray-400">主菜系</div>
                <div class="mt-0.5 flex flex-wrap items-baseline gap-2">
                  <span class="text-lg font-semibold">{{ currentCuisine?.name || '—' }}</span>
                  <span class="text-[11px] text-gray-500 dark:text-gray-400">仅当前菜系可研发</span>
                </div>
              </div>
              <div class="text-xs text-gray-500 dark:text-gray-400">
                <div>预估售罄时间：<span class="font-medium text-gray-700 dark:text-gray-200">{{ sellOutText }}</span></div>
                <button class="mt-1 rounded-lg border border-amber-300 px-2.5 py-1 text-xs text-amber-700 transition hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-950/30" :disabled="!!busy" @click="restockAll">
                  一键补货（消耗美食金币）
                </button>
              </div>
            </div>

            <div class="mt-3 grid grid-cols-2 gap-2">
              <button type="button" class="flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition" :class="recipeSide === 'main' ? 'border-amber-400 bg-amber-100/80 text-amber-900 dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-100' : 'border-transparent bg-white/60 text-gray-600 dark:bg-gray-800/60 dark:text-gray-300'" @click="setRecipeSide('main')">
                <img src="/restaurant/ui/tab-main.png" alt="" class="h-5 w-5 object-contain">主菜
              </button>
              <button type="button" class="flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition" :class="recipeSide === 'side' ? 'border-amber-400 bg-amber-100/80 text-amber-900 dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-100' : 'border-transparent bg-white/60 text-gray-600 dark:bg-gray-800/60 dark:text-gray-300'" @click="setRecipeSide('side')">
                <img src="/restaurant/ui/tab-side.png" alt="" class="h-5 w-5 object-contain">配餐
              </button>
            </div>

            <div class="mt-3 grid grid-cols-3 gap-2">
              <button
                v-for="slot in visibleSlots"
                :key="slot.slotId"
                type="button"
                class="relative flex flex-col items-center rounded-xl border p-2 text-center transition"
                :class="[
                  slot.unlocked ? 'bg-white/75 hover:border-amber-300 dark:bg-gray-800/80' : 'bg-stone-100/70 dark:bg-gray-900/40',
                  Number(effectiveSelectedSlotId) === Number(slot.slotId) && slot.unlocked ? 'border-amber-400 ring-1 ring-amber-300 dark:border-amber-500' : 'border-amber-200/70 dark:border-gray-700',
                ]"
                :title="slot.unlocked ? `槽位 #${slot.slotId}` : `需餐厅${slot.unlockLevel}级`"
                @click="slot.unlocked && selectSlot(slot.slotId)"
              >
                <template v-if="slot.unlocked">
                  <div class="relative">
                    <img v-if="slot.dishIcon" :src="slot.dishIcon" :alt="slot.dishName" class="h-16 w-16 object-contain">
                    <span v-else class="i-carbon-add-alt flex h-16 w-16 items-center justify-center text-2xl text-amber-400" />
                    <span v-if="Number(slot.remaining) <= 0 && Number(slot.dishId) > 0" class="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 text-[10px] text-white">空</span>
                  </div>
                  <div class="mt-1 w-full truncate text-xs font-medium">{{ slot.dishName || '未上架' }}</div>
                  <div class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">{{ slot.remaining }}份<span v-if="Number(slot.capacity) > 0"> / {{ slot.capacity }}</span></div>
                </template>
                <template v-else>
                  <span class="i-carbon-locked flex h-16 items-center justify-center text-2xl text-stone-400" />
                  <div class="mt-1 text-[11px] text-stone-500 dark:text-stone-400">需餐厅{{ slot.unlockLevel }}级</div>
                </template>
              </button>
            </div>

            <div v-if="recipeSide === 'main'" class="mt-3 flex gap-1.5 overflow-x-auto pb-1">
              <button type="button" class="shrink-0 rounded-full border px-3 py-1 text-xs transition" :class="Number(activeCuisineId) === 0 ? 'border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100' : 'border-amber-200/70 bg-white/60 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'" @click="selectedCuisineId = 0">全部</button>
              <button v-for="cuisine in cuisines" :key="cuisine.id" type="button" class="shrink-0 rounded-full border px-3 py-1 text-xs transition" :class="Number(activeCuisineId) === Number(cuisine.id) ? 'border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100' : 'border-amber-200/70 bg-white/60 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'" @click="selectedCuisineId = cuisine.id">{{ cuisine.name }}</button>
            </div>
          </section>

          <section class="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            <div v-for="dish in visibleDishes" :key="dish.id" class="rounded-xl border bg-white p-2.5 shadow-sm transition dark:bg-gray-800" :class="dishCardState(dish).disabled ? 'border-gray-200/70 opacity-80 dark:border-gray-700' : 'border-amber-200/80 hover:border-amber-300 dark:border-gray-700 dark:hover:border-amber-700'">
              <div class="flex items-start gap-2">
                <div class="relative shrink-0 rounded-lg bg-amber-50/80 p-1 dark:bg-gray-700/50">
                  <img :src="dish.icon" :alt="dish.name" class="h-16 w-16 object-contain">
                  <span v-if="assignedSlotLabel(dish.id)" class="absolute -left-1 -top-1 rounded bg-lime-600 px-1 py-0.5 text-[10px] leading-none text-white">{{ assignedSlotLabel(dish.id) }}</span>
                  <span class="absolute bottom-0 right-0 rounded-tl bg-black/55 px-1 text-[10px] leading-4 text-white">{{ dish.requiredLevel }}级</span>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-start justify-between gap-1">
                    <div class="truncate text-sm font-semibold" :title="dish.name">{{ dish.name }}</div>
                    <span class="shrink-0 rounded px-1 py-0.5 text-[10px] leading-none" :class="dish.type === 'side' ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200' : 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-200'">{{ dish.type === 'side' ? '配' : (dish.cuisineName || '').slice(0, 1) }}</span>
                  </div>
                  <div class="mt-1.5 space-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                    <div class="flex items-center gap-1">利润 <img :src="COIN_ICON" alt="" class="h-3.5 w-3.5"><span class="font-medium text-gray-700 dark:text-gray-200">{{ dish.profit }}</span></div>
                    <div class="flex items-center gap-1">经验 <img :src="EXP_ICON" alt="" class="h-3.5 w-3.5"><span class="font-medium text-gray-700 dark:text-gray-200">{{ dish.exp }}</span></div>
                  </div>
                </div>
              </div>
              <div class="mt-2">
                <button
                  type="button"
                  class="w-full rounded-full px-2 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed"
                  :class="dishCardState(dish).disabled ? 'bg-stone-200 text-stone-500 dark:bg-gray-700 dark:text-gray-400' : dishCardState(dish).tone === 'amber' ? 'bg-amber-500 text-white hover:bg-amber-600' : 'bg-lime-500 text-white hover:bg-lime-600'"
                  :disabled="dishCardState(dish).disabled || !!busy"
                  @click="handleDishAction(dish)"
                >
                  {{ busy === 'ResearchRecipe' || busy === 'RestockDish' || busy === 'ReplaceDish' || busy === 'SpeedUpRecipeResearch' ? '处理中…' : dishCardState(dish).label }}
                </button>
                <div v-if="dishCardState(dish).sub" class="mt-1 text-center text-[10px] text-gray-400">{{ dishCardState(dish).sub }}</div>
              </div>
            </div>
            <div v-if="!visibleDishes.length" class="col-span-full rounded-xl bg-white p-6 text-center text-xs text-gray-400 shadow-sm dark:bg-gray-800">暂无可显示的菜品</div>
          </section>

          <section v-if="activeDispatches.length" class="space-y-2">
            <div v-for="dispatch in activeDispatches" :key="dispatch.dispatchId" class="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3 shadow-sm dark:bg-gray-800">
              <img v-if="dishIcon(dispatch.dishId)" :src="dishIcon(dispatch.dishId)" :alt="dishName(dispatch.dishId)" class="h-12 w-12 rounded-lg object-contain">
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium">在好友餐厅偷师 · {{ dishName(dispatch.dishId) }}</div>
                <div class="mt-1 h-2 overflow-hidden rounded-full bg-sky-100 dark:bg-sky-950/50">
                  <div class="h-full rounded-full bg-sky-400" :style="{ width: `${Math.min(100, Math.round((Number(dispatch.learnedSec || 0) / Math.max(1, Number(dispatch.planStudySec || 1))) * 100))}%` }" />
                </div>
                <div class="mt-1 text-[11px] text-gray-500 dark:text-gray-400">剩余 {{ formatDuration(Math.max(0, Number(dispatch.planStudySec || 0) - Number(dispatch.learnedSec || 0)) * 1000) }} · 已获得熟练度 {{ dispatch.gainedProficiency || 0 }}/{{ dispatch.pendingProficiency || 0 }}</div>
              </div>
              <div class="flex gap-2">
                <button type="button" class="rounded-full border border-amber-300 px-3 py-1 text-xs text-amber-700 transition hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:text-amber-300" :disabled="!!busy" @click="recallStudy(dispatch.dispatchId)">召回</button>
                <button type="button" class="rounded-full bg-lime-500 px-3 py-1 text-xs font-medium text-white transition hover:bg-lime-600" @click="activeTab = 'study'">查看</button>
              </div>
            </div>
          </section>
        </div>

        <!-- 工作 -->
        <div v-else-if="activeTab === 'work'" class="space-y-3">
          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-semibold">工作管理</h2>
              <div class="flex gap-2">
                <button type="button" class="rounded-lg border px-3 py-1.5 text-xs font-medium transition" :class="workTab === 'employer' ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-200' : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700'" @click="workTab = 'employer'">店铺员工</button>
                <button type="button" class="rounded-lg border px-3 py-1.5 text-xs font-medium transition" :class="workTab === 'employee' ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-200' : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700'" @click="workTab = 'employee'">我的兼职</button>
              </div>
            </div>

            <template v-if="workTab === 'employer'">
              <div class="mt-3 rounded-xl border border-amber-200/70 bg-amber-50/60 p-3 dark:border-gray-700 dark:bg-gray-900/30">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="text-sm font-semibold">已雇佣：{{ staffList.length }}/{{ maxStaffs }} <span class="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">增益</span></div>
                  <button type="button" class="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white/70 px-2.5 py-1 text-xs text-amber-800 transition hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:bg-gray-800 dark:text-amber-200" :disabled="!!busy" @click="openEmploymentRecords">
                    <span class="i-carbon-diagram" />日志
                  </button>
                </div>
                <div class="mt-3 grid grid-cols-3 gap-2">
                  <div v-for="job in JOBS" :key="job.id" class="rounded-lg bg-white/70 p-2 text-center dark:bg-gray-800/70">
                    <span :class="job.icon" class="mx-auto block text-xl text-amber-600 dark:text-amber-300" />
                    <div class="mt-1 text-xs text-gray-600 dark:text-gray-300">{{ job.name }}：{{ quotaText(job.id) }}</div>
                  </div>
                </div>
              </div>

              <div class="mt-3 space-y-2">
                <div v-for="row in staffList" :key="row.staffId" class="flex items-center gap-3 rounded-xl border border-amber-200/60 bg-amber-50/30 p-3 dark:border-gray-700 dark:bg-gray-900/20">
                  <div class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-amber-100 text-base font-semibold text-amber-700 dark:bg-amber-900/50 dark:text-amber-200">
                    <img v-if="avatarUrl(row.profile, staffAvatarKey(row))" :src="avatarUrl(row.profile, staffAvatarKey(row))" :alt="row.profile?.name" class="h-full w-full object-cover" referrerpolicy="no-referrer" @error="markAvatarBroken(staffAvatarKey(row))">
                    <span v-else>{{ (row.profile?.name || '员').slice(0, 1) }}</span>
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-sm font-semibold">{{ row.profile?.name || `员工 ${row.staffId}` }}</span>
                      <span class="inline-flex items-center gap-1 rounded-full bg-amber-100/80 px-2 py-0.5 text-[10px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                        <span :class="jobDef(row.job).icon" />{{ jobName(row.job) }}
                      </span>
                      <span class="rounded-full bg-white/80 px-2 py-0.5 text-[10px] text-gray-500 dark:bg-gray-800 dark:text-gray-300">
                        {{ !row.employmentId || row.employmentId === '0' ? '长期员工' : `至 ${formatTimeMs(Number(row.endAt))}` }}
                      </span>
                    </div>
                    <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">{{ staffBuffsText(row) }}</div>
                  </div>
                  <button v-if="row.employmentId && row.employmentId !== '0'" type="button" class="rounded-lg border border-rose-200 px-2 py-1 text-[11px] text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300" :disabled="!!busy" @click="dismissStaffRow(row)">辞退</button>
                </div>
                <div v-if="!staffList.length" class="rounded-xl border border-dashed border-gray-200 p-5 text-center text-xs text-gray-400 dark:border-gray-700">暂无员工</div>
              </div>

              <div class="mt-3 flex flex-col items-center gap-2 rounded-xl border border-dashed border-amber-300/80 bg-amber-50/30 p-4 dark:border-gray-700 dark:bg-gray-900/20">
                <div class="text-xs text-gray-500 dark:text-gray-400">还可雇佣{{ canHireCount }}人</div>
                <button type="button" class="rounded-full bg-lime-500 px-8 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-lime-600 disabled:opacity-50" :disabled="!!busy" @click="openMarket">人才市场</button>
              </div>
            </template>

            <template v-else>
              <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div class="text-sm font-semibold">我的兼职（进行中 {{ activeEmployments.length }} · 历史 {{ historyEmployments.length }}）</div>
                <div class="flex gap-2">
                  <button type="button" class="rounded-lg border border-emerald-300 px-3 py-1 text-xs text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-700 dark:text-emerald-300" :disabled="!!busy || !activeEmployments.length" @click="claimWages">领取工资</button>
                  <button type="button" class="rounded-lg border border-amber-300 px-3 py-1 text-xs text-amber-700 transition hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:text-amber-300" :disabled="!!busy" @click="openEmploymentRecords">日志</button>
                </div>
              </div>
              <div class="mt-3 grid gap-2 sm:grid-cols-2">
                <div v-for="row in activeEmployments" :key="row.employmentId" class="rounded-xl border border-amber-200/60 p-3 text-xs dark:border-gray-700">
                  <div class="flex items-center justify-between gap-2">
                    <div class="text-sm font-semibold">{{ row.shop?.name || '好友餐厅' }} <span class="text-[11px] font-normal text-gray-400">#{{ row.employmentId }}</span></div>
                    <span class="rounded-full bg-amber-100/80 px-2 py-0.5 text-[10px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{{ jobName(row.job) }}</span>
                  </div>
                  <div class="mt-1.5 space-y-0.5 text-gray-500 dark:text-gray-400">
                    <div>预计工资 {{ row.expectWage || '—' }} · 已工作 {{ row.workSec || '0' }} 秒</div>
                    <div>开始 {{ formatTimeMs(Number(row.startAt)) }} · 到期 {{ formatTimeMs(Number(row.endAt)) }}</div>
                    <div v-if="(row.buffs || []).length">加成：{{ (row.buffs || []).map((buff: any) => buff.name).filter(Boolean).join('、') }}</div>
                    <div v-if="(row.trustChecks || []).length" class="text-amber-600 dark:text-amber-300">信任检查 {{ row.trustChecks.length }} 条</div>
                  </div>
                  <div class="mt-2 flex gap-2">
                    <button type="button" class="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300" :disabled="!!busy" @click="resignEmployment(row)">离职</button>
                  </div>
                </div>
                <div v-if="!activeEmployments.length" class="col-span-full rounded-xl border border-dashed border-gray-200 p-5 text-center text-xs text-gray-400 dark:border-gray-700">当前没有进行中的兼职</div>
              </div>
              <details v-if="historyEmployments.length" class="mt-3 text-xs text-gray-500 dark:text-gray-400">
                <summary class="cursor-pointer">历史兼职记录（{{ historyEmployments.length }}）</summary>
                <div class="mt-2 space-y-1">
                  <div v-for="row in historyEmployments" :key="row.employmentId" class="rounded-lg border border-gray-100 p-2 dark:border-gray-700">
                    <div class="font-medium text-gray-700 dark:text-gray-200">{{ row.shop?.name || '好友餐厅' }} · {{ jobName(row.job) }}</div>
                    <div class="mt-0.5">结束 {{ formatTimeMs(Number(row.endAt)) }} · 原因 {{ row.reason }} · 工资 {{ row.actualWage || row.expectWage || '—' }}</div>
                  </div>
                </div>
              </details>
            </template>
          </section>
        </div>

        <!-- 装修（当前仅展示布局与家具皮肤库存） -->
        <div v-else-if="activeTab === 'decor'" class="space-y-3">
          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-semibold">餐厅布局概览</h2>
              <span class="text-xs text-gray-500 dark:text-gray-400">{{ restaurant?.layout?.furnitures?.length || 0 }} 件家具 · 方案 #{{ restaurant?.layout?.layoutId }} · {{ restaurant?.layout?.name || '默认方案' }}</span>
            </div>
            <p class="mt-2 rounded-lg bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/20 dark:text-amber-200">
              装修页面（布局编辑、皮肤切换、扩建与家具升级）将在下次补充；当前展示已保存布局及已有家具、皮肤。
            </p>
            <div class="mt-3 max-h-72 grid gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              <div v-for="item in restaurant?.layout?.furnitures || []" :key="item.instanceId" class="flex items-center gap-2 rounded-lg border border-gray-100 p-2.5 text-xs dark:border-gray-700">
                <img v-if="item.image" :src="item.image" :alt="item.name" class="h-10 w-10 shrink-0 rounded-lg object-contain">
                <div class="min-w-0">
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate text-sm font-medium">{{ item.name || `家具 ${item.itemId}` }}</span>
                    <span class="shrink-0 text-gray-500 dark:text-gray-400">Lv.{{ item.level }}</span>
                  </div>
                  <div class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">区域 {{ item.placement?.zone_id }} · 坐标 ({{ item.placement?.position_x }},{{ item.placement?.position_y }}) · 朝向 {{ item.placement?.direction }}</div>
                </div>
              </div>
              <div v-if="!(restaurant?.layout?.furnitures || []).length" class="col-span-full text-xs text-gray-400">暂无家具</div>
            </div>
          </section>

          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h3 class="text-sm font-semibold">未摆放家具（{{ inventoryFurnitures.length }} · 已拥有 {{ ownedFurnitureTotal }} 件）</h3>
            <div v-if="inventoryFurnitures.length" class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <div v-for="item in inventoryFurnitures" :key="item.instanceId" class="flex items-center gap-2 rounded-lg border border-gray-100 p-2 dark:border-gray-700">
                <img v-if="item.image" :src="item.image" :alt="item.name" class="h-12 w-12 shrink-0 rounded-lg object-contain">
                <div class="min-w-0">
                  <div class="truncate text-sm font-medium">{{ item.name || `物品 ${item.itemId}` }}</div>
                  <div class="text-[11px] text-gray-500 dark:text-gray-400">Lv.{{ item.level }} · #{{ item.instanceId }}</div>
                </div>
              </div>
            </div>
            <div v-else class="mt-2 text-xs text-gray-400">没有未摆放的家具</div>
          </section>

          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h3 class="text-sm font-semibold">已拥有皮肤（{{ inventorySkins.length }}）</h3>
            <div v-if="inventorySkins.length" class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              <div v-for="skin in inventorySkins" :key="skin.id" class="rounded-lg border border-gray-100 p-2 text-center dark:border-gray-700">
                <img v-if="skin.image" :src="skin.image" :alt="skin.name" class="mx-auto h-14 w-14 object-contain">
                <div class="mt-1 truncate text-xs" :title="skin.name">{{ skin.name || skin.id }}</div>
              </div>
            </div>
            <div v-else class="mt-2 text-xs text-gray-400">暂无皮肤</div>
          </section>

          <details class="rounded-xl bg-white p-4 text-sm shadow-sm dark:bg-gray-800">
            <summary class="cursor-pointer font-semibold">可购买家具与皮肤（只读：{{ furnitureGoods.length }} / {{ skinGoods.length }}）</summary>
            <div class="mt-3 space-y-4">
              <div>
                <h4 class="text-xs font-medium text-gray-500 dark:text-gray-400">家具商店</h4>
                <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  <div v-for="goods in furnitureGoods" :key="goods.goodsId" class="flex items-center gap-2 rounded-lg border border-gray-100 p-2 dark:border-gray-700">
                    <img v-if="goods.image" :src="goods.image" :alt="goods.name" class="h-10 w-10 shrink-0 object-contain">
                    <div class="min-w-0">
                      <div class="truncate text-xs font-medium">{{ goods.name || `物品 ${goods.itemId}` }}</div>
                      <div class="mt-0.5 flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
                        <img :src="COIN_ICON" alt="" class="h-3.5 w-3.5"><span>{{ goods.price }}</span>
                        <span>· {{ goodsLevelText(goods) }}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div>
                <h4 class="text-xs font-medium text-gray-500 dark:text-gray-400">皮肤商店</h4>
                <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  <div v-for="goods in skinGoods" :key="goods.goodsId" class="flex items-center gap-2 rounded-lg border border-gray-100 p-2 dark:border-gray-700">
                    <img v-if="goods.image" :src="goods.image" :alt="goods.name" class="h-10 w-10 shrink-0 object-contain">
                    <div class="min-w-0">
                      <div class="truncate text-xs font-medium">{{ goods.name || `物品 ${goods.itemId}` }}</div>
                      <div class="mt-0.5 flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
                        <img :src="COIN_ICON" alt="" class="h-3.5 w-3.5"><span>{{ goods.price }}</span>
                        <span>· {{ goodsLevelText(goods) }}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </details>
        </div>

        <!-- 订单 -->
        <div v-else-if="activeTab === 'orders'" class="space-y-3">
          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-semibold">进行中的订单（{{ openOrders.length }}）</h2>
              <div class="flex flex-wrap gap-2">
                <button class="rounded-lg border border-emerald-300 px-3 py-1.5 text-xs text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-700 dark:text-emerald-300" :disabled="!!busy || !readyOrders.length" @click="checkout(readyOrders.map((order: any) => order.orderId))">
                  结算已就绪（{{ readyOrders.length }}）
                </button>
                <select v-model="acceptForm.placeId" class="rounded-lg border border-gray-200 bg-transparent px-2 py-1.5 text-xs dark:border-gray-700" aria-label="空闲桌椅">
                  <option value="">选择空闲桌椅</option>
                  <option v-for="table in freeTables" :key="table" :value="table">桌椅 #{{ table }}</option>
                </select>
                <button class="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-600 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300" :disabled="!!busy" @click="acceptOrder">接单</button>
              </div>
            </div>
            <div class="mt-3 overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="text-gray-500 dark:text-gray-400">
                  <tr>
                    <th class="py-1.5 pr-3">订单</th>
                    <th class="py-1.5 pr-3">桌椅</th>
                    <th class="py-1.5 pr-3">主菜 / 配餐</th>
                    <th class="py-1.5 pr-3">下单 / 可结算</th>
                    <th class="py-1.5 pr-3">状态</th>
                    <th class="py-1.5">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="order in openOrders" :key="order.orderId" class="border-t border-gray-100 dark:border-gray-700">
                    <td class="py-1.5 pr-3">#{{ order.orderId }}</td>
                    <td class="py-1.5 pr-3">{{ order.placeId }}</td>
                    <td class="py-1.5 pr-3">
                      <div class="flex items-center gap-1.5">
                        <img v-if="order.mainDishIcon" :src="order.mainDishIcon" class="h-7 w-7 object-contain" alt="">
                        <span>{{ order.mainDishName || order.mainDishId }}</span>
                        <span class="text-gray-400">/</span>
                        <img v-if="order.sideDishIcon" :src="order.sideDishIcon" class="h-7 w-7 object-contain" alt="">
                        <span>{{ order.sideDishName || order.sideDishId }}</span>
                      </div>
                    </td>
                    <td class="py-1.5 pr-3">{{ formatTimeMs(Number(order.createdAtMs)) }} / {{ formatTimeMs(Number(order.checkoutAtMs)) }}</td>
                    <td class="py-1.5 pr-3">
                      <span class="rounded-full px-2 py-0.5" :class="order.ready ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300'">{{ order.ready ? '可结算' : '等待中' }}</span>
                    </td>
                    <td class="py-1.5">
                      <button class="rounded border border-gray-200 px-2 py-1 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600" :disabled="!!busy" @click="checkout([order.orderId])">结算</button>
                    </td>
                  </tr>
                  <tr v-if="!openOrders.length"><td colspan="6" class="py-4 text-center text-gray-400">暂无订单</td></tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <!-- 学艺与社交 -->
        <div v-else-if="activeTab === 'study'" class="space-y-3">
          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h2 class="text-base font-semibold">学艺</h2>
            <div class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              学艺记录 {{ study?.dispatches?.length || 0 }} · 自家学徒 {{ study?.hostLearners?.length || 0 }} · 今日学费 {{ study?.dailyTuitionEarned?.count || 0 }} / {{ study?.dailyTuitionCap?.count || 0 }}
            </div>
            <div v-for="row in study?.dispatches || []" :key="row.dispatchId" class="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 p-2.5 text-xs dark:border-gray-700">
              <div class="flex items-center gap-2">
                <img v-if="dishIcon(row.dishId)" :src="dishIcon(row.dishId)" class="h-9 w-9 object-contain" alt="">
                <div>
                  <div class="font-medium">派遣 #{{ row.dispatchId }} · {{ dishName(row.dishId) }} · 好友 {{ row.hostGid }}</div>
                  <div class="mt-1 text-gray-500 dark:text-gray-400">状态 {{ row.state }} · 已学 {{ row.learnedSec }}/{{ row.planStudySec }} 秒 · 待结算熟练度 {{ row.pendingProficiency }} · 学费 {{ row.tuition?.name || row.tuition?.id }}×{{ row.tuition?.count }}</div>
                </div>
              </div>
              <button type="button" class="rounded-lg border border-amber-300 px-2.5 py-1 text-[11px] text-amber-700 transition hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:text-amber-300" :disabled="!!busy" @click="recallStudy(row.dispatchId)">召回</button>
            </div>
            <div v-for="row in study?.hostLearners || []" :key="row.learner?.dispatchId" class="mt-1.5 rounded-lg border border-gray-100 p-2.5 text-xs dark:border-gray-700">
              <div class="font-medium">学徒 {{ row.learner?.profile?.name || '好友' }} · {{ dishName(row.learner?.dishId) }} · 派遣 #{{ row.learner?.dispatchId }}</div>
              <div class="mt-1 text-gray-500 dark:text-gray-400">已学 {{ row.learner?.learnedSec }}/{{ row.learner?.planStudySec }} 秒 · 可收学费 {{ row.payableTuition?.count || 0 }}</div>
            </div>
            <div class="mt-3 flex flex-wrap items-end gap-2 text-xs">
              <label>派遣 ID<input v-model.number="studyForm.dispatchId" type="number" min="1" class="ml-1 w-16 rounded-lg border border-gray-200 bg-transparent px-2 py-1 text-sm dark:border-gray-700"></label>
              <label>学徒 GID<input v-model="studyForm.learnerGid" class="ml-1 w-32 rounded-lg border border-gray-200 bg-transparent px-2 py-1 text-sm dark:border-gray-700"></label>
              <button class="rounded-lg border border-gray-300 px-3 py-1.5 text-gray-600 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300" :disabled="!!busy" @click="recallStudy(studyForm.dispatchId)">召回学艺</button>
              <button class="rounded-lg border border-gray-300 px-3 py-1.5 text-gray-600 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300" :disabled="!!busy" @click="evictLearner(false)">驱逐预览</button>
              <button class="rounded-lg border border-rose-300 px-3 py-1.5 text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-700 dark:text-rose-300" :disabled="!!busy" @click="evictLearner(true)">确认驱逐</button>
            </div>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">支付学费、展示学徒尚未在客户端抓包验证，暂不提供手工按钮（后端 action 已保留）。</p>
          </section>
          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <h2 class="text-base font-semibold">社交</h2>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              垃圾 {{ restaurant?.social?.trashes?.length || 0 }} · 社交物品 {{ restaurant?.social?.socialItems?.length || 0 }} · 可清理垃圾 {{ restaurant?.social?.canCleanTrash ? '是' : '否' }}
            </div>
            <div class="mt-2 flex flex-wrap items-end gap-2 text-xs">
              <label>好友餐厅 GID<input v-model="socialForm.hostGid" class="ml-1 w-32 rounded-lg border border-gray-200 bg-transparent px-2 py-1 text-sm dark:border-gray-700"></label>
              <button class="rounded-lg border border-gray-300 px-3 py-1.5 text-gray-600 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300" :disabled="!!busy" @click="moochDish">偷师</button>
              <button class="rounded-lg border border-gray-300 px-3 py-1.5 text-gray-600 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300" :disabled="!!busy" @click="cleanTrash">清理垃圾</button>
            </div>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">清理社交物品与信任检查尚未在客户端抓包验证，暂不提供手工按钮（后端 action 已保留）。</p>
            <div v-if="(restaurant?.social?.trashes || []).length" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              垃圾列表：<span v-for="trash in restaurant.social.trashes" :key="trash.trashId" class="mr-2">#{{ trash.trashId }} {{ trash.item?.name || trash.item?.id }}</span>
            </div>
            <div v-if="(restaurant?.social?.socialItems || []).length" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              社交物品：<span v-for="entry in restaurant.social.socialItems" :key="entry.instanceId" class="mr-2">#{{ entry.instanceId }} {{ entry.name || entry.itemId }}</span>
            </div>
          </section>
        </div>

        <!-- 任务 -->
        <div v-else-if="activeTab === 'tasks'" class="space-y-3">
          <section class="rounded-xl bg-white p-4 shadow-sm dark:bg-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-semibold">餐厅任务</h2>
              <button class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs text-white transition hover:bg-emerald-700 disabled:opacity-60" :disabled="!!busy || !claimableTasks.length" @click="claimTasks">
                {{ busy === 'ClaimRestaurantTasks' ? '领取中…' : `领取可领奖励（${claimableTasks.length}）` }}
              </button>
            </div>
            <div v-for="group in taskGroups" :key="group.key" class="mt-3">
              <div class="text-xs text-gray-500 dark:text-gray-400">{{ group.label }}（{{ group.rows.length }}）</div>
              <div class="mt-1.5 space-y-1.5">
                <div v-for="task in group.rows" :key="task.id" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 px-2.5 py-1.5 text-xs dark:border-gray-700">
                  <div>
                    <span class="font-medium">{{ task.desc || `任务 ${task.id}` }}</span>
                    <span class="ml-2 text-gray-500 dark:text-gray-400">{{ task.progress }}/{{ task.totalProgress }}</span>
                    <span v-if="!task.isUnlocked" class="ml-1 rounded-full bg-gray-100 px-1.5 py-0.5 text-gray-500 dark:bg-gray-700 dark:text-gray-300">未解锁</span>
                    <span v-if="task.isClaimed" class="ml-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">已领取</span>
                  </div>
                  <div class="flex flex-wrap items-center gap-1 text-gray-500 dark:text-gray-400">
                    奖励
                    <span v-for="item in task.rewards || []" :key="item.id" class="inline-flex items-center gap-0.5">
                      <img v-if="item.image" :src="item.image" class="h-4 w-4 object-contain" alt=""><span>{{ item.name || item.id }}×{{ item.count }}</span>
                    </span>
                    <span v-if="!(task.rewards || []).length">—</span>
                    <span v-if="(task.activityRewards || []).length">· 活动 {{ (task.activityRewards || []).map((item: any) => `${item.name || item.id}×${item.count}`).join('、') }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div v-if="!taskGroups.length" class="mt-2 text-xs text-gray-400">暂无餐厅任务数据</div>
          </section>
        </div>
      </template>
    </template>

    <!-- 菜品研发（选食材试菜） -->
    <div v-if="researchOpen && researchDish" class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2 sm:p-4" @click.self="closeResearchModal">
      <div class="max-h-[94vh] w-full max-w-md overflow-y-auto rounded-2xl bg-[#fff5e3] shadow-2xl dark:bg-gray-900">
        <div class="flex items-center justify-between border-b border-amber-200/70 bg-gradient-to-b from-amber-200/80 to-amber-100/50 px-4 py-3 dark:border-gray-700 dark:from-amber-950/50 dark:to-gray-900">
          <span class="w-8" />
          <h3 class="text-base font-semibold text-amber-900 dark:text-amber-100">菜品研发</h3>
          <button type="button" class="flex h-8 w-8 items-center justify-center rounded-full bg-white/80 text-lg text-amber-900 shadow-sm dark:bg-gray-800 dark:text-amber-100" aria-label="关闭菜品研发" @click="closeResearchModal">×</button>
        </div>
        <div class="p-3">
          <div class="rounded-xl bg-amber-100/70 p-3 dark:bg-gray-800/70">
            <div class="flex items-start gap-3">
              <img :src="researchDish.icon" :alt="researchDish.name" class="h-20 w-20 shrink-0 rounded-xl bg-white/70 object-contain p-1 dark:bg-gray-700/60">
              <div class="min-w-0">
                <h4 class="text-base font-semibold">{{ researchDish.name }}</h4>
                <p class="mt-1 text-xs leading-5 text-gray-600 dark:text-gray-300">{{ researchDish.description }}</p>
              </div>
            </div>

            <div class="relative mt-4 flex items-center justify-center">
              <div class="h-px flex-1 bg-amber-200/80 dark:bg-gray-700" />
              <span class="px-3 text-xs font-medium text-amber-800 dark:text-amber-200">配方</span>
              <div class="h-px flex-1 bg-amber-200/80 dark:bg-gray-700" />
              <button
                type="button"
                class="absolute right-0 -top-1.5 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white/80 px-2 py-0.5 text-[10px] text-amber-800 transition hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:bg-gray-800 dark:text-amber-200"
                :disabled="!!busy"
                @click="revealRecipeHint"
              >
                提示 <img :src="COIN_ICON" alt="" class="h-3 w-3"><span>{{ researchDish.hintCost ?? 10 }}</span>
              </button>
            </div>

            <div class="mt-4 flex items-start justify-center gap-5">
              <div v-for="slot in researchSlots" :key="slot.index" class="w-20 text-center">
                <button
                  type="button"
                  class="relative mx-auto flex h-[72px] w-[72px] items-center justify-center rounded-full border-2 bg-white/70 transition dark:bg-gray-700/60"
                  :class="slot.status === 'correct' ? 'border-emerald-500' : slot.status === 'wrong' ? 'border-rose-500' : slot.meta ? 'border-amber-300' : 'border-dashed border-amber-300/80'"
                  :title="slot.meta ? '点击移除' : '从下方选择食材'"
                  :disabled="!slot.meta || researchTrialLoading || !!busy"
                  @click="slot.meta && toggleResearchIngredient(slot.meta)"
                >
                  <img v-if="slot.meta?.icon" :src="slot.meta.icon" :alt="slot.meta.name" class="h-12 w-12 object-contain">
                  <span v-else-if="slot.meta" class="text-xs font-medium text-amber-800 dark:text-amber-200">{{ slot.meta.name }}</span>
                  <span v-else class="text-[11px] text-amber-500">食材{{ slot.index + 1 }}</span>
                  <span v-if="slot.status === 'wrong'" class="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[10px] leading-none text-white">−</span>
                </button>
                <div v-if="slot.meta" class="mt-1 truncate text-[11px] font-medium" :class="slot.status === 'correct' ? 'text-emerald-600 dark:text-emerald-400' : slot.status === 'wrong' ? 'text-rose-600 dark:text-rose-400' : 'text-gray-500 dark:text-gray-300'">
                  {{ slot.status === 'correct' ? '正确配方' : slot.status === 'wrong' ? '错误配方' : slot.meta.name }}
                </div>
                <div v-else class="mt-1 text-[11px] text-gray-400">待添加</div>
              </div>
            </div>

            <div class="mt-4 flex items-center gap-2 text-xs">
              <span class="shrink-0 text-gray-600 dark:text-gray-300">熟练度</span>
              <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/70 text-[10px] text-gray-500 dark:bg-gray-700" title="熟练度达到上限后菜品满级">?</span>
              <div class="h-3 flex-1 overflow-hidden rounded-full bg-amber-200/70 dark:bg-gray-700">
                <div class="h-full rounded-full bg-lime-500" :style="{ width: `${researchDish.proficiencyCap ? Math.min(100, Math.round((Number(researchRecipe?.proficiency || 0) / Number(researchDish.proficiencyCap || 1)) * 100)) : 0}%` }" />
              </div>
              <span class="shrink-0 font-medium text-emerald-700 dark:text-emerald-300">{{ researchProficiencyText }}</span>
            </div>
          </div>

          <div class="mt-3 grid grid-cols-5 gap-2">
            <button
              v-for="ingredient in researchIngredients"
              :key="ingredient.id"
              type="button"
              class="relative rounded-lg border bg-white p-1.5 text-center transition dark:bg-gray-800"
              :class="researchSelectedIds.includes(String(ingredient.id)) ? 'border-lime-500 ring-1 ring-lime-300' : 'border-amber-200/70 hover:border-amber-300 dark:border-gray-700'"
              :disabled="researchTrialLoading || !!busy"
              :title="ingredient.name"
              @click="toggleResearchIngredient(ingredient)"
            >
              <span v-if="researchSelectedIds.includes(String(ingredient.id))" class="absolute left-0 top-0 rounded-br-lg rounded-tl-lg bg-lime-500 px-1 py-0.5 text-[9px] leading-none text-white">食材{{ researchSelectedIds.indexOf(String(ingredient.id)) + 1 }}</span>
              <span v-if="researchHintedIds.includes(String(ingredient.id))" class="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500" title="提示食材" />
              <div class="mx-auto flex h-11 w-11 items-center justify-center">
                <img v-if="ingredient.icon" :src="ingredient.icon" :alt="ingredient.name" class="h-10 w-10 object-contain">
                <span v-else class="text-sm font-semibold text-amber-700 dark:text-amber-200">{{ (ingredient.name || '?').slice(0, 1) }}</span>
              </div>
              <div class="mt-1 truncate text-[10px] text-gray-600 dark:text-gray-300">{{ ingredient.name }}</div>
            </button>
          </div>

          <div class="mt-3 flex items-center justify-center gap-5 rounded-xl bg-amber-100/60 px-3 py-2 text-xs dark:bg-gray-800/70">
            <span class="inline-flex items-center gap-1"><span class="i-carbon-time text-sm text-amber-600 dark:text-amber-300" />{{ researchDurationText }}</span>
            <span class="inline-flex items-center gap-1"><img :src="COIN_ICON" alt="" class="h-4 w-4"><span>{{ researchDish.researchCost ?? 0 }}</span></span>
          </div>

          <button
            type="button"
            class="mt-3 w-full rounded-full px-4 py-2 text-sm font-semibold transition"
            :class="researchCanSubmit ? 'bg-lime-500 text-white shadow-sm hover:bg-lime-600' : 'bg-stone-300 text-stone-500 dark:bg-gray-700 dark:text-gray-400'"
            :disabled="!researchCanSubmit"
            @click="submitResearch"
          >
            {{ researchTrialLoading ? '试菜中…' : busy === 'ResearchRecipe' ? '研发中…' : '研发' }}
          </button>
          <p v-if="!researchTrial.value" class="mt-1.5 text-center text-[11px] text-gray-400">选择 {{ researchIngredientCount }} 种食材试菜；全部正确后即可研发</p>
          <p v-else-if="!researchTrial.value.matched" class="mt-1.5 text-center text-[11px] text-amber-600 dark:text-amber-300">配方错误，点击已选食材移除后可重新尝试</p>
        </div>
      </div>
    </div>

    <!-- 人才市场 -->
    <div v-if="marketOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2 sm:p-4" @click.self="marketOpen = false">
      <div class="max-h-[92vh] w-full max-w-2xl flex flex-col overflow-hidden rounded-2xl bg-[#fff8ea] shadow-2xl dark:bg-gray-900">
        <div class="flex items-center justify-between border-b border-amber-200/70 bg-gradient-to-b from-amber-200/80 to-amber-100/50 px-4 py-3 dark:border-gray-700 dark:from-amber-950/50 dark:to-gray-900">
          <button type="button" class="invisible w-7 text-lg" aria-hidden="true">×</button>
          <h3 class="text-base font-semibold text-amber-900 dark:text-amber-100">人才市场</h3>
          <button type="button" class="flex h-8 w-8 items-center justify-center rounded-full bg-white/80 text-lg text-amber-900 shadow-sm dark:bg-gray-800 dark:text-amber-100" aria-label="关闭人才市场" @click="marketOpen = false">×</button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/70 bg-white/70 px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-800/70">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-medium text-amber-900 dark:text-amber-100">现有员工：</span>
              <span v-for="job in JOBS" :key="job.id" class="inline-flex items-center gap-1 text-gray-600 dark:text-gray-300">
                <span :class="job.icon" />{{ job.name }} {{ quotaText(job.id) }}
              </span>
            </div>
            <div class="font-medium text-amber-900 dark:text-amber-100">还可雇佣：{{ canHireCount }} 人</div>
          </div>

          <div class="mt-3 flex flex-wrap items-center gap-2">
            <select v-model="marketFilter" class="rounded-lg border border-amber-200/80 bg-white/80 px-2 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800" aria-label="受雇状态筛选">
              <option value="all">全部状态</option>
              <option value="available">待雇佣</option>
              <option value="employed">已受雇</option>
              <option value="cooldown">冷却中</option>
              <option value="friend">仅好友</option>
            </select>
            <input v-model="marketSearch" placeholder="搜索昵称" class="min-w-0 flex-1 rounded-lg border border-amber-200/80 bg-white/80 px-2 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800">
          </div>

          <div class="mt-3 space-y-2">
            <div
              v-for="candidate in filteredCandidates"
              :key="candidateKey(candidate)"
              class="rounded-xl border p-2.5 transition"
              :class="[
                isCandidateSelected(candidate) ? 'border-lime-500 bg-lime-50/70 dark:border-lime-600 dark:bg-lime-950/20' : 'border-amber-200/70 bg-white/75 dark:border-gray-700 dark:bg-gray-800/70',
                !candidate.available ? 'opacity-70' : '',
              ]"
            >
              <div class="flex flex-wrap items-center gap-2">
                <div class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-amber-100 text-sm font-semibold text-amber-700 dark:bg-amber-900/50 dark:text-amber-200">
                  <img v-if="avatarUrl(candidate.target, candidateAvatarKey(candidate))" :src="avatarUrl(candidate.target, candidateAvatarKey(candidate))" :alt="candidate.target?.name" class="h-full w-full object-cover" referrerpolicy="no-referrer" @error="markAvatarBroken(candidateAvatarKey(candidate))">
                  <span v-else>{{ (candidate.target?.name || '?').slice(0, 1) }}</span>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-sm font-semibold">{{ candidate.target?.name || '未命名' }}</span>
                    <span class="inline-flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400">
                      <span class="h-1.5 w-1.5 rounded-full" :class="statusDotClass(candidate.state)" />{{ candidateStateText(candidate) }}
                    </span>
                  </div>
                  <div class="mt-0.5 flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                    <img :src="COIN_ICON" alt="" class="h-4 w-4"><span class="font-medium text-amber-800 dark:text-amber-200">{{ candidateCost(candidate)?.wage || '—' }}</span>
                  </div>
                  <div v-if="candidate.workingJob || candidate.shop?.name" class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                    <template v-if="candidate.workingJob">擅长岗位：{{ JOB_NAMES[Number(candidate.workingJob)] || `岗位${candidate.workingJob}` }}</template>
                    <template v-if="candidate.shop?.name"> · 店铺：{{ candidate.shop.name }}<template v-if="Number(candidate.shop?.level) > 0"> Lv.{{ candidate.shop.level }}</template></template>
                  </div>
                  <div class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">{{ candidateBuffsText(candidate) }}</div>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <button
                    v-for="job in JOBS"
                    :key="job.id"
                    type="button"
                    class="flex h-11 w-11 flex-col items-center justify-center rounded-full border text-[9px] transition disabled:cursor-not-allowed disabled:opacity-35"
                    :class="selectedJobFor(candidate) === job.id ? 'border-lime-500 bg-lime-500 text-white' : 'border-amber-200 bg-white/80 text-amber-900 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100'"
                    :title="job.name"
                    :disabled="!candidate.available || jobFull(job.id) || !!busy"
                    @click="chooseCandidateJob(candidate, job.id)"
                  >
                    <span :class="job.icon" class="text-base" />
                    <span>{{ job.name }}</span>
                  </button>
                </div>
              </div>
            </div>
            <div v-if="!filteredCandidates.length" class="rounded-xl border border-dashed border-amber-200 p-6 text-center text-xs text-gray-400 dark:border-gray-700">没有符合条件的候选人</div>
          </div>
        </div>
        <div class="border-t border-amber-200/70 bg-white/85 px-3 py-3 dark:border-gray-700 dark:bg-gray-900/90 sm:px-4">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="text-gray-600 dark:text-gray-300">已选：{{ selectedHireCount }} 人</div>
            <div class="flex flex-wrap items-center gap-2">
              <button
                v-for="duration in HIRE_DURATIONS"
                :key="duration.tierId"
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 transition"
                :class="hireTierId === duration.tierId ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-100' : 'border-amber-200/70 text-gray-600 dark:border-gray-700 dark:text-gray-300'"
                @click="hireTierId = duration.tierId"
              >
                <span class="inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm border" :class="hireTierId === duration.tierId ? 'border-lime-600 bg-lime-500 text-white' : 'border-gray-300'">
                  <span v-if="hireTierId === duration.tierId" class="text-[9px] leading-none">✓</span>
                </span>
                {{ duration.label }}
              </button>
            </div>
          </div>
          <div class="mt-2 flex items-center justify-center gap-1 text-sm font-semibold text-amber-900 dark:text-amber-100">
            <img :src="COIN_ICON" alt="" class="h-5 w-5"><span>{{ totalHireCost }}</span>
          </div>
          <button
            type="button"
            class="mx-auto mt-2 block w-40 rounded-full bg-lime-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-lime-600 disabled:cursor-not-allowed disabled:opacity-45"
            :disabled="!selectedHireCount || !!busy || canHireCount <= 0"
            @click="hireSelected"
          >
            {{ busy === 'HireStaff' ? '雇佣中…' : '雇佣' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 兼职日志 -->
    <div v-if="recordsOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2 sm:p-4" @click.self="recordsOpen = false">
      <div class="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl dark:bg-gray-900">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-semibold">兼职日志</h3>
          <button type="button" class="h-8 w-8 rounded-full bg-gray-100 text-lg dark:bg-gray-800" aria-label="关闭兼职日志" @click="recordsOpen = false">×</button>
        </div>
        <div v-if="(staffRecords?.records || []).length" class="mt-3 space-y-1.5 text-xs">
          <div v-for="record in staffRecords.records" :key="record.employment_id" class="rounded-lg border border-gray-100 p-2.5 dark:border-gray-700">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-medium">{{ record.profile?.name || '员工' }} · {{ jobName(Number(record.job)) }}</span>
              <span class="text-gray-500 dark:text-gray-400">#{{ record.employment_id }}</span>
            </div>
            <div class="mt-1 text-gray-500 dark:text-gray-400">工作 {{ record.work_sec }} 秒 · 实得 {{ record.employee_final }} · 原因 {{ record.reason }}</div>
            <div v-if="(record.claimable_rewards || []).length" class="mt-1 text-emerald-600 dark:text-emerald-300">可领奖励 {{ (record.claimable_rewards || []).map((item: any) => `${item.name || item.id}×${item.count}`).join('、') }}</div>
          </div>
        </div>
        <div v-else class="mt-3 text-xs text-gray-400">暂无兼职记录</div>
      </div>
    </div>
  </div>
</template>
