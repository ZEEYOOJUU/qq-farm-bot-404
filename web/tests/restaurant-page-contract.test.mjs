import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const read = rel => readFileSync(resolve(here, rel), 'utf8')

const SOURCE = {
  'web/src/views/Restaurant.vue': read('../src/views/Restaurant.vue'),
  'web/src/views/activity-center/RstBattlePassPage.vue': read('../src/views/activity-center/RstBattlePassPage.vue'),
  'core/src/controllers/admin/restaurant-routes.ts': read('../../core/src/controllers/admin/restaurant-routes.ts'),
  'core/src/controllers/admin/activity-center/rst-battle-pass-routes.ts': read('../../core/src/controllers/admin/activity-center/rst-battle-pass-routes.ts'),
}

test('餐厅页请求必须带 /api 前缀，与后端路由一致', () => {
  const view = SOURCE['web/src/views/Restaurant.vue']
  const routes = SOURCE['core/src/controllers/admin/restaurant-routes.ts']
  assert.match(view, /api\.get\('\/api\/restaurant'/)
  assert.match(view, /params: { view }/)
  assert.match(view, /api\.post\(`\/api\/restaurant\/\$\{action\}`/)
  assert.doesNotMatch(view, /api\.(?:get|post)\('\/restaurant/)
  assert.match(routes, /app\.get\('\/api\/restaurant'/) 
  assert.match(routes, /req\.query\.view/)
  assert.match(SOURCE['core/src/controllers/admin/restaurant-routes.ts'], /getRestaurantState\(accountId, String\(req\.query\.view/)
  assert.match(routes, /app\.post\('\/api\/restaurant\/:action'/)
})

test('爆单计划页请求必须带 /api 前缀，与后端路由一致', () => {
  const view = SOURCE['web/src/views/activity-center/RstBattlePassPage.vue']
  const routes = SOURCE['core/src/controllers/admin/activity-center/rst-battle-pass-routes.ts']
  assert.match(view, /api\.get\('\/api\/activity-center\/rst-battle-pass'/)
  assert.match(view, /'\/api\/activity-center\/rst-battle-pass\/claim'/)
  assert.match(view, /'\/api\/activity-center\/rst-battle-pass\/buy-offer'/)
  assert.match(view, /'\/api\/activity-center\/rst-battle-pass\/buy-exp'/)
  assert.match(view, /'\/api\/activity-center\/rst-battle-pass\/send-gift'/)
  assert.match(view, /'\/api\/activity-center\/rst-battle-pass\/resolve-gift'/)
  assert.doesNotMatch(view, /['`]\/activity-center\/rst-battle-pass/)
  assert.match(routes, /\/api\/activity-center\/rst-battle-pass/)
})

test('餐厅与爆单计划接口返回非对象（如 SPA index.html）时直接报错，不伪装成未创建餐厅', () => {
  for (const name of ['web/src/views/Restaurant.vue', 'web/src/views/activity-center/RstBattlePassPage.vue']) {
    const source = SOURCE[name]
    assert.match(source, /if \(!body \|\| typeof body !== 'object'\)/, `${name} 缺少非对象回包保护`)
    assert.match(source, /接口返回格式异常/)
  }
})
