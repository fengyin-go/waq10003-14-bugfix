import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import { recordIssuance } from '@/data/issuance-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import { reviewTransformRow, TRANSFORM_EXTRA_COLUMNS, transformExtraCells } from '@/domain/review/transform-review'
import { DATAPACK_EXTRA_COLUMNS, datapackExtraCells, reviewDatapackRow } from '@/domain/review/delivery-review'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

/** 补核更正：复核员在原单上修改字段（坐标转换补核面板用），不改变单据状态 */
export function updateEntry(key: string, id: number, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const updated: EntryRow = { ...rows[index] }
  for (const field of meta.fields) {
    updated[field] = values[field]?.trim() ?? ''
  }
  if (key === 'transform') {
    updated['核验状态'] = '待补核'
    updated['核验说明'] = '复核员已在原单补核更正，请重新执行确认记录'
    updated['核验时间'] = new Date().toISOString()
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}原单补核内容已保存，可重新确认` }
}

function nowStamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 坐标转换确认：基准身份 + 方向 + 参数的强制复核 */
function confirmTransform(id: number, options: { evidenceKey?: string }): ActionResult {
  const all = allRows()
  const rows = all['transform'] ?? []
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的坐标转换` }
  }
  const row = rows[index]
  const review = reviewTransformRow(row, all, { evidenceKey: options.evidenceKey })

  if (!review.ok) {
    // 不放行：原单留在待确认队列待补核，并把阻塞原因落盘，重开仍可核对
    const blocked: EntryRow = {
      ...row,
      status: row.status === '已撤回' ? String(row.status) : '待确认',
      pending: true,
      abnormal: false,
      核验状态: '待补核',
      核验说明: review.errors.join('；'),
      核验时间: nowStamp(),
    }
    const next = [...rows]
    next[index] = blocked
    saveRows('transform', next)
    return { ok: false, message: review.errors.join('；') }
  }

  const updated: EntryRow = {
    ...row,
    ...review.snapshot,
    status: '已确认',
    pending: false,
    abnormal: false,
    确认时间: nowStamp(),
  }
  const next = [...rows]
  next[index] = updated
  saveRows('transform', next)

  // 签发台账幂等：同一签发重复确认只记一次
  const evidence = review.chosenEvidence
  const issuance = {
    issueKey: review.snapshot.签发编号,
    transformId: Number(updated.id),
    transformCode: String(updated['登记编号'] ?? ''),
    sourceCode: review.source.code ?? '',
    sourceVersion: review.source.version ?? '',
    targetCode: review.target.code ?? '',
    targetVersion: review.target.version ?? '',
    direction: review.directionLabel,
    parameter: review.snapshot.参数核验,
    evidenceKind: (evidence?.kind ?? 'none') as 'control' | 'field' | 'generic' | 'none',
    evidenceLabel: review.snapshot.实际签发用件,
    evidenceCode: evidence?.code,
    certifiedValue: evidence?.certifiedValue,
    issuedAt: new Date().toISOString(),
  }
  const { duplicated } = recordIssuance(issuance)
  projectIssuanceToDatapacks(updated, review.snapshot.签发编号)

  const message = duplicated
    ? `坐标转换同一签发已记录，重复提交只记一次：${review.directionLabel}`
    : `坐标转换已确认：${review.directionLabel}；${review.snapshot.参数核验}；实际签发用件：${review.snapshot.实际签发用件}`
  return { ok: true, message }
}

/**
 * 把转换确认的实际签发用件投影到明确关联的数据交付原单，
 * 使数据交付清单直接反映「实际用件」。只写与本转换单显式关联的交付单，
 * 用途核验仍由 datapack 确认时的规则引擎把关。
 */
function projectIssuanceToDatapacks(transformRow: EntryRow, issueKey: string): void {
  const all = allRows()
  const packs = all['datapack'] ?? []
  const transformCode = String(transformRow['登记编号'] ?? '').trim()
  const transformId = String(transformRow.id)
  let changed = false
  const nextPacks = packs.map((pack) => {
    const blob = Object.values(pack).map((v) => String(v ?? '')).join('；')
    const linkedByCode = !!transformCode && blob.includes(transformCode)
    const linkedById = new RegExp(`(?:转换单?|原单|来源)[:：#\\s]*${transformId}\\b`).test(blob)
    const explicitIssue = Object.entries(pack).some(
      ([key, value]) => /签发编号|转换签发/.test(key) && String(value ?? '') === issueKey,
    )
    if (!linkedByCode && !linkedById && !explicitIssue) return pack
    if (pack.status === '已确认') return pack
    const projected: EntryRow = {
      ...pack,
      实际用件类别: String(transformRow['实际签发用件'] ?? '').includes('控制点复核件')
        ? '控制点复核件'
        : String(transformRow['实际签发用件'] ?? '').includes('现场联测件')
          ? '现场联测件'
          : String(pack['实际用件类别'] ?? ''),
      实际用件编号: String(transformRow['签发编号'] ?? issueKey) || String(pack['实际用件编号'] ?? ''),
      '核定值(m)': String(transformRow['实际签发用件'] ?? '').match(/核定\s*([0-9]+(?:\.[0-9]+)?)/)?.[1]
        ?? String(pack['核定值(m)'] ?? ''),
      关联转换单: transformCode || transformId,
    }
    changed = true
    return projected
  })
  if (changed) saveRows('datapack', nextPacks)
}

/** 数据交付确认：实际用件与交付用途（工程包/现场预放样）核对 */
function confirmDatapack(id: number): ActionResult {
  const all = allRows()
  const rows = all['datapack'] ?? []
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的数据交付` }
  }
  const row = rows[index]
  const review = reviewDatapackRow(row, all)

  if (review.purpose === 'generic') {
    return applyGenericAction('datapack', id, '确认记录')
  }

  if (!review.ok) {
    const blocked: EntryRow = {
      ...row,
      status: row.status === '已撤回' ? String(row.status) : '待确认',
      pending: true,
      ...review.snapshot,
      核验状态: '待补核',
      核验时间: nowStamp(),
    }
    const next = [...rows]
    next[index] = blocked
    saveRows('datapack', next)
    return { ok: false, message: review.errors.join('；') }
  }

  const updated: EntryRow = {
    ...row,
    ...review.snapshot,
    status: '已确认',
    pending: false,
    abnormal: false,
    确认时间: nowStamp(),
  }
  const next = [...rows]
  next[index] = updated
  saveRows('datapack', next)
  return {
    ok: true,
    message: `数据交付已确认：${review.snapshot['交付用途核验'] ?? '实际用件核对通过'}`,
  }
}

/** 通用状态流转（保留原有 hold / 异常标记语义） */
function applyGenericAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some((row) => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function runAction(
  key: string,
  id: number,
  action: string,
  options: { evidenceKey?: string } = {},
): ActionResult {
  const meta = moduleMeta(key)
  if (!domainFor(key).actionTarget(action)) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const existing = rows.find((row) => Number(row.id) === id)
  if (!existing) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }

  // 已确认单重复执行「确认记录」：幂等成功，不重复办理、不重复签发
  if (action === '确认记录' && String(existing.status) === '已确认') {
    return { ok: true, message: `${meta.entity}已确认；重复提交同一次签发只记一次` }
  }

  if (key === 'transform' && action === '确认记录') {
    return confirmTransform(id, options)
  }
  if (key === 'datapack' && action === '确认记录') {
    return confirmDatapack(id)
  }
  return applyGenericAction(key, id, action)
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

interface ExportEnricher {
  columns: readonly string[]
  cells: (row: EntryRow, all: Record<string, EntryRow[]>) => string[]
}

const EXPORT_ENRICHERS: Record<string, ExportEnricher> = {
  transform: { columns: TRANSFORM_EXTRA_COLUMNS, cells: transformExtraCells },
  datapack: { columns: DATAPACK_EXTRA_COLUMNS, cells: datapackExtraCells },
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const all = allRows()
  const enricher = EXPORT_ENRICHERS[key]
  const extraColumns = enricher ? [...enricher.columns] : []
  const header = ['id', ...meta.fields, ...extraColumns, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    const extra = enricher ? enricher.cells(row, all) : []
    lines.push(
      [row.id, ...meta.fields.map((field) => row[field] ?? ''), ...extra, row.status]
        .map(csvCell)
        .join(','),
    )
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}


export function getOverview() {
  const all = allRows()
  const cpoints = all['cpoint'] || []
  const levelings = all['leveling'] || []
  const adjustments = all['adjustment'] || []
  const datapacks = all['datapack'] || []
  return {
    totalControlPoints: cpoints.length,
    confirmedControlPoints: cpoints.filter(c => c.status === '已确认').length,
    pendingLevelings: levelings.filter(l => l.pending).length,
    completedAdjustments: adjustments.filter(a => a.status === '已确认').length,
    pendingDeliveries: datapacks.filter(d => d.pending).length,
  }
}
