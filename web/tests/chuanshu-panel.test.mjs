import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('旅行 store 在 P1 只发只读请求', () => {
  const source = readFileSync(path.join(root, 'web/src/stores/travel.ts'), 'utf8')
  assert.match(source, /\/api\/activity-center\/travel'/)
  assert.match(source, /\/api\/activity-center\/travel\/pass'/)
  // 写操作必须等 P2，store 里不得出现 POST。
  assert.doesNotMatch(source, /api\.post\(/)
})

test('川蜀面板只读展示并声明未开放写操作', () => {
  const source = readFileSync(path.join(root, 'web/src/components/activity/ChuanshuActivityPanel.vue'), 'utf8')
  assert.match(source, /只读/)
  assert.match(source, /useTravelStore/)
  assert.match(source, /P2 开放/)
  assert.doesNotMatch(source, /api\.post\(/)
})

test('活动页把 chuanshu 指向川蜀面板', () => {
  const source = readFileSync(path.join(root, 'web/src/views/Activity.vue'), 'utf8')
  assert.match(source, /chuanshu: 'chuanshu'/)
  assert.match(source, /ChuanshuActivityPanel/)
})
