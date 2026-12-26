import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'
import { mapRanchState, RANCH_LAB_BOOK_SCOPE_OPTIONS, RANCH_LAB_BOOK_TARGET_OPTIONS, RANCH_LAB_PLAN_OPTIONS } from '../src/utils/ranch.ts'

function baseState(overrides = {}) {
  return {
    unlocked: true,
    sceneId: 2,
    serverTime: 1_800_000_000_000,
    level: 30,
    currentExp: '0',
    neededExp: null,
    reason: '',
    currencies: [],
    buckets: [],
    grass: '0',
    facilities: [],
    pendingOperations: [],
    ...overrides,
  }
}

test('培育所自动状态随 lab.auto 下发归一化，页面显示目标已完成/休眠与等待刷新', () => {
  const goal = mapRanchState(baseState({
    lab: {
      available: true,
      active: true,
      remaining: 0,
      freeRemaining: 0,
      paidRemaining: 0,
      resetTimeMs: 1_800_010_000_000,
      auto: {
        configured: true,
        enabled: true,
        paused: true,
        status: 'goal_complete',
        label: '目标已完成/休眠',
        pausedUntilMs: null,
        resetAtMs: null,
        plan: 'illustrated',
        bookTarget: 'perfect',
        bookScope: 'all',
        animalId: 0,
        allowCoupon: false,
      },
      animals: [],
    },
  }))
  assert.ok(goal)
  assert.equal(goal.lab.auto.configured, true)
  assert.equal(goal.lab.auto.enabled, true)
  assert.equal(goal.lab.auto.paused, true)
  assert.equal(goal.lab.auto.status, 'goal_complete')
  assert.equal(goal.lab.auto.label, '目标已完成/休眠')
  assert.equal(goal.lab.auto.pausedUntilMs, null)
  assert.equal(goal.lab.auto.plan, 'illustrated')
  assert.equal(goal.lab.auto.bookTarget, 'perfect')
  assert.equal(goal.lab.auto.bookScope, 'all')
  assert.equal(goal.lab.auto.allowCoupon, false)

  const waiting = mapRanchState(baseState({
    lab: {
      auto: {
        configured: true, enabled: true, paused: true, status: 'waiting_reset',
        label: '本轮培育已暂停 · 等待刷新', pausedUntilMs: 1_800_020_000_000, resetAtMs: 1_800_019_000_000,
        plan: 'fixed', bookTarget: 'simple', bookScope: 'single', animalId: 60004, allowCoupon: true,
      },
    },
  }))
  assert.equal(waiting.lab.auto.status, 'waiting_reset')
  assert.equal(waiting.lab.auto.pausedUntilMs, 1_800_020_000_000)
  assert.equal(waiting.lab.auto.animalId, 60004)
  assert.equal(waiting.lab.auto.allowCoupon, true)

  const oldBackend = mapRanchState(baseState({ lab: { remaining: 1 } }))
  assert.equal(oldBackend.lab.auto, null)
})

test('培育方案、目标与范围三组选项完整且默认文案可读', () => {
  assert.deepEqual(RANCH_LAB_PLAN_OPTIONS.map(item => item.value), ['illustrated', 'fixed', 'profit'])
  assert.deepEqual(RANCH_LAB_BOOK_TARGET_OPTIONS.map(item => item.value), ['simple', 'advanced', 'perfect'])
  assert.deepEqual(RANCH_LAB_BOOK_SCOPE_OPTIONS.map(item => item.value), ['all', 'single'])
  assert.ok(RANCH_LAB_PLAN_OPTIONS.every(item => item.label && item.desc))
  assert.ok(RANCH_LAB_BOOK_TARGET_OPTIONS.every(item => item.label && item.desc))
  assert.ok(RANCH_LAB_BOOK_SCOPE_OPTIONS.every(item => item.label && item.desc))
  assert.match(RANCH_LAB_PLAN_OPTIONS.find(item => item.value === 'profit').desc, /单次净金券收益/)
  assert.match(RANCH_LAB_BOOK_TARGET_OPTIONS.find(item => item.value === 'perfect').desc, /10000/)
  assert.match(RANCH_LAB_BOOK_SCOPE_OPTIONS.find(item => item.value === 'single').desc, /只培育指定动物/)
})
