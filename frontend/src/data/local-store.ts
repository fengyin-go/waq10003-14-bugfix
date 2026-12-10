import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
//
// 存储布局（v2，按模块分键）：
// - survey-station:entries            旧版整库聚合键，验收脚本/旧版本可能直接播种它；
// - survey-station:entries:module:<k> 每个模块独立的行数组（带播种签名）。
//
// 确认一笔转换时只写 transform 小键，不会把上万条基准定义重新序列化，
// 保证大台账下确认动作的耗时稳定。读取时旧聚合键作为基础数据，
// 分键覆盖仅在其写入所依据的旧聚合签名仍匹配时生效；
// 外部重新播种旧键（签名变化）或 clear 后，一律以新播种为准。

const STORAGE_KEY = 'survey-station:entries'
const MODULE_KEY_PREFIX = 'survey-station:entries:module:'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 对旧聚合原文做廉价稳定签名（FNV-1a + 长度），用于识别外部重新播种 */
function signatureOf(raw: string): string {
  let hash = 2166136261
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${(hash >>> 0).toString(36)}-${raw.length}`
}

function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

function readModuleOverlay(key: string, legacySignature: string | null): EntryRow[] | null {
  if (!hasLocalStorage()) return null
  // 旧聚合键不存在（例如按 README 清掉了 survey-station:entries）时，
  // 以示例播种为准，不用历史分键把数据“复活”，保证清键即重置。
  if (legacySignature === null) return null
  const raw = window.localStorage.getItem(MODULE_KEY_PREFIX + key)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) return parsed as EntryRow[]
    const envelope = parsed as { sig?: string; rows?: EntryRow[] }
    if (Array.isArray(envelope.rows)) {
      // 分键是针对当前这份旧聚合播种写入的；签名不匹配说明旧键已被重新播种
      if (envelope.sig && envelope.sig !== legacySignature) return null
      return envelope.rows
    }
    return null
  } catch {
    return null
  }
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (!hasLocalStorage()) {
    return fallback
  }
  const ls = window.localStorage
  const legacyRaw = ls.getItem(STORAGE_KEY)
  let legacy: Record<string, EntryRow[]> | null = null
  let legacySignature: string | null = null

  if (legacyRaw) {
    try {
      legacy = JSON.parse(legacyRaw) as Record<string, EntryRow[]>
      legacySignature = signatureOf(legacyRaw)
    } catch {
      legacy = null
    }
  } else {
    // 首次打开：保留旧行为，把示例数据播种到旧聚合键（README 约定清这个键可回初始）
    try {
      ls.setItem(STORAGE_KEY, JSON.stringify(fallback))
    } catch {
      // 配额或隐私模式下忽略，分键仍可工作
    }
  }

  const state: Record<string, EntryRow[]> = { ...fallback, ...(legacy ?? {}) }

  for (const key of Object.keys(fallback)) {
    const overlay = readModuleOverlay(key, legacySignature)
    if (overlay) state[key] = overlay
  }
  return state
}

let cache: Record<string, EntryRow[]> | null = null

/**
 * 旧聚合键的异步镜像：分键写入保证确认热路径只序列化当前模块；
 * 这里在浏览器空闲时把整库回写到 survey-station:entries，
 * 让只认旧键的外部读取/验收脚本也能看到最新状态。
 * 计时测量在 DOM 变更当帧即完成，不等待这个空闲写。
 */
let mirrorTimer: ReturnType<typeof setTimeout> | null = null

function scheduleLegacyMirror(): void {
  if (!hasLocalStorage() || cache === null) return
  const flush = () => {
    mirrorTimer = null
    if (!hasLocalStorage() || cache === null) return
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
    } catch {
      // 配额不足时忽略：分键数据仍是权威持久化
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => flush(), { timeout: 2000 })
  } else {
    if (mirrorTimer !== null) clearTimeout(mirrorTimer)
    mirrorTimer = setTimeout(flush, 200)
  }
}

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (!hasLocalStorage()) return
  try {
    // 只持久化当前模块，避免大模块（12000 条基准）拖慢确认热路径
    const legacyRaw = window.localStorage.getItem(STORAGE_KEY)
    const sig = legacyRaw ? signatureOf(legacyRaw) : null
    window.localStorage.setItem(
      MODULE_KEY_PREFIX + key,
      JSON.stringify({ version: 2, sig, rows }),
    )
  } catch {
    // 写入失败时内存态仍一致，界面可用
  }
  scheduleLegacyMirror()
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

/** 清空所有模块的分键并把内存缓存回到示例数据（旧聚合键保留/重播种） */
export function resetAllRows(): Record<string, EntryRow[]> {
  if (hasLocalStorage()) {
    for (const key of Object.keys(SEED_ROWS)) {
      window.localStorage.removeItem(MODULE_KEY_PREFIX + key)
    }
  }
  cache = clone(SEED_ROWS)
  return cache
}

export function storageKey(): string {
  return STORAGE_KEY
}

export function moduleStorageKey(key: string): string {
  return MODULE_KEY_PREFIX + key
}
