import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'

/** 川蜀纪行（宠物旅行）只读状态。P1 只拉取，不提供任何写操作。 */

export interface TravelItemDto {
  id: string
  count: string
  name: string
  image: string
  rarity: number
}

export interface TravelCardDto {
  id: string
  name: string
  rarity: number
  rarityColor: string
  city: string
  owned: boolean
  image: string
}

export interface TravelTripDto {
  status: number
  dogId: string
  dogName: string
  beginTime: number
  endTime: number
  remainingSec: number
  travelMinutes: number
  inviteCode: string
  food: TravelItemDto | null
  toy: TravelItemDto | null
  remaining: TravelItemDto[]
}

export interface TravelFoodDto extends TravelItemDto {
  level: number
  placeMax: number
  travelMinutes: number
  tag: string
  effects: string
  unlocked: boolean
  owned: number
}

export interface TravelDogDto {
  id: string
  speed: number
  skills: string[]
}

export interface TravelCityDto {
  id: string
  name: string
  desc: string
  hidden: boolean
  discovered: boolean
  cards: TravelCardDto[]
  position: { x: number, y: number }
}

export interface TravelInviteDto {
  uid: string
  nickname: string
  avatar: string
  level: number
  state: number
  invitedAt: number
  gifts: TravelItemDto[]
}

export interface TravelLetterDto {
  state: number
  letterId: string
  createdAt: number
  beginTime: number
  dogId: string
  dogName: string
  rewards: Array<{ id: string, count: number, name: string }>
}

export interface TravelCollectionDto {
  id: string
  name: string
  desc: string
  effectDesc: string
  rarity: number
  rarityColor: string
  series: string
  image: string
  owned: boolean
  count: number
}

export interface TravelActivityDto {
  activityId: string
  groupId: string
  title: string
  serverTime: number
  beginTime: number
  endTime: number
  active: boolean
  level: number
  exp: number
  nextLevelExp: number
  trip: TravelTripDto
  dogs: TravelDogDto[]
  foods: TravelFoodDto[]
  toys: Array<TravelItemDto & { type: string, desc: string }>
  cities: TravelCityDto[]
  collection: {
    total: number
    owned: number
    cards: TravelCardDto[]
    rewards: Array<{ target: number, item: TravelItemDto, state: 'claimable' | 'locked' }>
  }
  letters: TravelLetterDto[]
  collections: TravelCollectionDto[]
  cardChip: { id: string, name: string, desc: string, image: string, count: number }
  diaries: Array<{ id: string, content: string, rewards: string }>
  invites: {
    sent: TravelInviteDto[]
    received: TravelInviteDto[]
    companions: Array<{ uid: string, nickname: string, avatar: string }>
    inviteCode: string
  }
}

export interface TravelPassTierDto {
  id: number
  state: number
  rewards: TravelItemDto[]
  conditions: Array<{ type: string, current: number, target: number, reached: boolean }>
}

export interface TravelPassDto {
  activityId: string
  title: string
  endTime: number
  unlocked: boolean
  costs: TravelItemDto[]
  progress: number
  tiers: TravelPassTierDto[]
  claimable: number[]
}

function payload<T>(response: any): T {
  if (!response?.data?.ok)
    throw new Error(response?.data?.error || '请求失败')
  return response.data.data as T
}

function failMessage(error: any): string {
  return String(error?.response?.data?.error || error?.message || '请求失败')
}

export const useTravelStore = defineStore('travel', () => {
  const activity = ref<TravelActivityDto | null>(null)
  const pass = ref<TravelPassDto | null>(null)
  const loading = ref(false)
  const passLoading = ref(false)
  const error = ref('')
  const loadedAccountId = ref('')
  let sequence = 0

  const tripRunning = computed(() => activity.value?.trip.status === 1)
  const collectionPercent = computed(() => {
    const collection = activity.value?.collection
    if (!collection || !collection.total)
      return 0
    return Math.round((collection.owned / collection.total) * 100)
  })

  async function load(accountId: string, force = false) {
    const id = String(accountId || '').trim()
    if (!id)
      return false
    if (!force && loadedAccountId.value === id && activity.value)
      return true
    const version = ++sequence
    loading.value = true
    error.value = ''
    try {
      const response = await api.get('/api/activity-center/travel', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (version !== sequence)
        return false
      activity.value = payload<TravelActivityDto>(response)
      loadedAccountId.value = id
      return true
    }
    catch (loadError) {
      if (version === sequence)
        error.value = failMessage(loadError)
      return false
    }
    finally {
      if (version === sequence)
        loading.value = false
    }
  }

  async function loadPass(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id)
      return false
    passLoading.value = true
    try {
      const response = await api.get('/api/activity-center/travel/pass', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      pass.value = payload<TravelPassDto>(response)
      return true
    }
    catch {
      return false
    }
    finally {
      passLoading.value = false
    }
  }

  function reset() {
    activity.value = null
    pass.value = null
    error.value = ''
    loadedAccountId.value = ''
    sequence += 1
  }

  return {
    activity,
    pass,
    loading,
    passLoading,
    error,
    loadedAccountId,
    tripRunning,
    collectionPercent,
    load,
    loadPass,
    reset,
  }
})
