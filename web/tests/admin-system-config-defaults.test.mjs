import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('系统配置表单不再硬编码过期客户端版本', () => {
  const files = [
    'web/src/composables/useAdminSystemConfig.ts',
    'web/src/components/admin/AdminSystemPanel.vue',
  ]
  for (const file of files) {
    const source = readFileSync(path.join(root, file), 'utf8')
    // 前端写死版本会与后端默认值漂移，页面出现「默认版本 1.18.x / 输入框 1.13.x」。
    assert.doesNotMatch(source, /\d+\.\d+\.\d+\.\d+_\d{8}/, `${file} 不应硬编码客户端版本`)
  }
  assert.match(readFileSync(path.join(root, files[0]), 'utf8'), /clientVersion: ''/)
})

test('系统配置加载后无保存值时用后端默认值回填', () => {
  const source = readFileSync(path.join(root, 'web/src/composables/useAdminSystemConfig.ts'), 'utf8')

  assert.match(source, /data\.data\.default/)
  assert.match(source, /data\.data\.saved\s*\n?\s*\?/)
})
