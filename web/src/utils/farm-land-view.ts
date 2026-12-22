export const FARM_STATUS_LABEL: Record<string, string> = {
  harvestable: '可收获',
  stealable: '可采摘',
  harvested: '已成熟',
  growing: '生长中',
  dead: '已枯萎',
  empty: '空地',
  locked: '未解锁',
}

/** 土地等级名称与官方 LandLevel.json 对齐（1..6）。 */
export const LAND_LEVEL_SHORT_NAMES = ['普土', '红土', '黑土', '金土', '紫晶', '蓝晶']
export const LAND_LEVEL_NAMES = ['普通土地', '红土地', '黑土地', '金土地', '紫晶土地', '蓝晶土地']

export function effectiveFarmLands(lands: any[]) {
  return (Array.isArray(lands) ? lands : [])
    .filter(land => land && !land.occupiedByMaster)
    .slice()
    .sort((a, b) => Number(a.id) - Number(b.id))
}

export function statusLabel(land: any) {
  return FARM_STATUS_LABEL[String(land?.status || '')] || '未知'
}

export function formatRemain(sec: number) {
  const total = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h > 0 ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function stageText(land: any) {
  const status = String(land?.status || '')
  if (status === 'locked' || status === 'empty')
    return statusLabel(land)
  return String(land?.phaseName || '').trim() || statusLabel(land)
}

export function cropName(land: any) {
  const status = String(land?.status || '')
  if (status === 'locked')
    return '未解锁'
  if (status === 'empty')
    return '空地'
  return String(land?.plantName || '').trim() || '—'
}

export function seasonText(land: any) {
  const status = String(land?.status || '')
  if (status === 'locked' || status === 'empty')
    return '—'
  const current = Math.floor(Number(land?.currentSeason) || 0)
  const total = Math.floor(Number(land?.totalSeason) || 0)
  if (current <= 0)
    return '—'
  return total > 0 ? `${current} / ${total} 季` : `${current} 季`
}

export function countdownText(land: any) {
  const status = String(land?.status || '')
  if (status === 'harvestable' || status === 'harvested' || status === 'stealable')
    return '已成熟'
  if (status === 'growing')
    return formatRemain(Number(land?.matureInSec) || 0)
  return '—'
}

export function landLevelIndex(land: any) {
  return Math.min(LAND_LEVEL_SHORT_NAMES.length, Math.max(1, Math.floor(Number(land?.level) || 1)))
}

export function levelShortName(land: any) {
  return LAND_LEVEL_SHORT_NAMES[landLevelIndex(land) - 1]
}

export function levelName(land: any) {
  const level = Math.floor(Number(land?.level) || 1)
  return LAND_LEVEL_NAMES[level - 1] || `${level}级土地`
}

/** 变异效果由后端按 mutant_config_ids 解析，名称与 tag 都在 effect 里。 */
export function mutants(land: any) {
  return Array.isArray(land?.mutantEffects) ? land.mutantEffects : []
}

export function mutantTitle(effect: any) {
  const name = String(effect?.name || '变异')
  const tag = String(effect?.tag || '')
  return tag && tag !== '无' ? `${name} · ${tag}` : name
}

/**
 * 后端 mutantEffects 只下发 `icon`（Cocos 资源名去掉路径），没有现成图片 URL，
 * 与场景视图 LandCard 保持同一套拼接规则。
 */
export function mutantIconUrl(effect: any) {
  const icon = String(effect?.icon || '').trim()
  if (!icon)
    return ''
  return icon === 'lightning'
    ? '/activity/rain-poem/lightning-sense.png?v=2'
    : `/game-config/seed_images_named/mutant/${icon}.png`
}

export function formatFarmNumber(value: unknown) {
  if (value === null || value === undefined || value === '')
    return '—'
  const numeric = Number(value)
  if (!Number.isFinite(numeric))
    return '—'
  return numeric.toLocaleString('zh-CN')
}

/** 土地加成统一以万分之一存储；展示时换算为百分比，最多保留两位小数。 */
export function formatBonusPercent(value: unknown) {
  if (value === null || value === undefined || value === '')
    return '—'
  const numeric = Number(value)
  if (!Number.isFinite(numeric))
    return '—'
  return `${Number((numeric / 100).toFixed(2))}%`
}
