import type { EntryRow } from '@/data/types'

/**
 * 基准身份解析：坐标转换单的「源坐标系 / 目标坐标系」是自由文本，
 * 复核确认时必须把它解析到基准定义台账里「实际采用的那一条」：
 * 登记编号 + 生效版本 + 确认状态。
 *
 * 解析优先级：
 * 1. 文本里带登记编号（可带 @版本 / 第N版 限定）→ 按登记编号精确命中；
 * 2. 否则按基准名称匹配；
 * 3. 同名多定义时，只有能被登记编号/版本唯一辨明才放行，否则判为歧义；
 * 4. 只有 status === '已确认' 的定义可以作为转换依据。
 */

export const DATUM_MODULE = 'datum'
export const DATUM_CONFIRMED = '已确认'

export type EndStatus = 'ok' | 'blank' | 'missing' | 'unconfirmed' | 'ambiguous'

export interface DatumCandidate {
  id: number
  name: string
  code: string
  version: string
  status: string
}

export interface DatumEndResolution {
  side: 'source' | 'target'
  sideLabel: string
  raw: string
  status: EndStatus
  /** 可直接展示/落盘的结论信息 */
  message: string
  datumId?: number
  name?: string
  code?: string
  version?: string
  /** 从文本中解析出的登记编号/版本限定 */
  wantedCode?: string
  wantedVersion?: string
  candidates: DatumCandidate[]
}

export interface DatumIndex {
  rows: EntryRow[]
  byCode: Map<string, EntryRow[]>
  byName: Map<string, EntryRow[]>
}

/** 去掉空白，用于名称/编号的稳定比较 */
export function normKey(value: unknown): string {
  return String(value ?? '').trim().replace(/\s+/g, '')
}

const CN_NUM: Record<string, string> = {
  一: '1', 二: '2', 三: '3', 四: '4', 五: '5',
  六: '6', 七: '7', 八: '8', 九: '9', 十: '10',
}

/** 把「第2版 / 第 二 版 / v3 / @9 / 2」归一化成可比较的 vN 形式 */
export function normalizeVersion(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const cn = text.match(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*版/)
  if (cn) {
    const num = /^[0-9]+$/.test(cn[1]) ? cn[1] : (CN_NUM[cn[1]] ?? cn[1])
    return `v${Number(num)}`
  }
  const plain = text.match(/(?:^|[^0-9.])([0-9]+(?:\.[0-9]+)?)/)
  if (plain) return `v${Number(plain[1])}`
  return text.toLowerCase().replace(/\s+/g, '')
}

/**
 * 登记编号形态：DT-N17、DT-N18、DT-MISSING@9、DATU-0001、CP-NB-CTL-02。
 * 允许编号自身带 @版本 后缀（DT-N17@2）。
 */
const CODE_TOKEN_RE = /[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+(?:@[A-Za-z0-9._-]+)?/g
const CN_VERSION_RE = /第\s*[0-9一二三四五六七八九十]+\s*版/g
const AT_VERSION_RE = /@\s*v?\s*([0-9]+(?:\.[0-9]+)?)/i

export function extractCodeTokens(text: string): string[] {
  return Array.from(new Set(text.match(CODE_TOKEN_RE) ?? []))
}

export function extractWantedVersion(text: string): string | undefined {
  const cn = text.match(CN_VERSION_RE)
  if (cn) return normalizeVersion(cn[0])
  const at = text.match(AT_VERSION_RE)
  if (at) return `v${Number(at[1])}`
  return undefined
}

export function buildDatumIndex(rows: EntryRow[]): DatumIndex {
  const byCode = new Map<string, EntryRow[]>()
  const byName = new Map<string, EntryRow[]>()
  for (const row of rows) {
    const code = normKey(row['登记编号'])
    if (code) {
      const list = byCode.get(code) ?? []
      list.push(row)
      byCode.set(code, list)
    }
    const name = normKey(row['基准名称'])
    if (name) {
      const list = byName.get(name) ?? []
      list.push(row)
      byName.set(name, list)
    }
  }
  return { rows, byCode, byName }
}

/** 同一台账数组引用复用索引（保存 datum 时会产生新数组，缓存自动失效） */
const indexCache = new WeakMap<EntryRow[], DatumIndex>()

export function datumIndexFor(rows: EntryRow[]): DatumIndex {
  const cached = indexCache.get(rows)
  if (cached) return cached
  const index = buildDatumIndex(rows)
  indexCache.set(rows, index)
  return index
}

function toCandidate(row: EntryRow): DatumCandidate {
  return {
    id: Number(row.id),
    name: String(row['基准名称'] ?? ''),
    code: String(row['登记编号'] ?? ''),
    version: String(row['生效版本'] ?? ''),
    status: String(row.status ?? ''),
  }
}

function candidateSummary(list: DatumCandidate[]): string {
  return list.map((c) => `${c.code || '（无编号）'}${c.version ? ` ${c.version}` : ''}（${c.name || '未命名'}·${c.status}）`).join('、')
}

function sideLabelOf(side: 'source' | 'target'): string {
  return side === 'source' ? '源端' : '目标端'
}

/** 在编号命中的行里按版本限定筛选；返回 (选中行, 版本限定是否落空) */
function filterByVersion(rows: EntryRow[], wantedVersion?: string): { rows: EntryRow[]; versionMissing: boolean } {
  if (!wantedVersion || rows.length === 0) return { rows, versionMissing: false }
  const matched = rows.filter((row) => normalizeVersion(row['生效版本']) === wantedVersion)
  if (matched.length > 0) return { rows: matched, versionMissing: false }
  return { rows, versionMissing: true }
}

function resolveMatched(
  side: 'source' | 'target',
  raw: string,
  matchedRows: EntryRow[],
  wantedCode: string,
  wantedVersion: string | undefined,
  versionMissing: boolean,
): DatumEndResolution {
  const sideLabel = sideLabelOf(side)
  const candidates = matchedRows.map(toCandidate)

  if (versionMissing && wantedVersion) {
    return {
      side, sideLabel, raw, status: 'missing',
      wantedCode, wantedVersion, candidates,
      message: `${sideLabel}坐标系填写的基准编号 ${wantedCode} 在基准定义台账中存在，但没有生效版本 ${wantedVersion} 对应的定义，不能采用`,
    }
  }

  const confirmed = matchedRows.filter((row) => String(row.status) === DATUM_CONFIRMED)
  if (confirmed.length === 1) {
    const row = confirmed[0]
    return {
      side, sideLabel, raw, status: 'ok', datumId: Number(row.id),
      name: String(row['基准名称'] ?? ''), code: String(row['登记编号'] ?? ''),
      version: String(row['生效版本'] ?? ''), wantedCode, wantedVersion, candidates,
      message: `${sideLabel}实际采用 ${row['登记编号']}${row['生效版本'] ? `（${row['生效版本']}）` : ''}`,
    }
  }
  if (confirmed.length > 1) {
    return {
      side, sideLabel, raw, status: 'ambiguous',
      wantedCode, wantedVersion, candidates,
      message: `${sideLabel}坐标系命中 ${confirmed.length} 条均已确认且编号/版本相同的基准定义（${candidateSummary(confirmed.map(toCandidate))}），构成同名歧义，无法辨明实际采用哪一条，须补核`,
    }
  }
  // 没有已确认定义
  const statuses = Array.from(new Set(matchedRows.map((r) => String(r.status ?? '未知'))))
  return {
    side, sideLabel, raw, status: 'unconfirmed',
    wantedCode, wantedVersion, candidates,
    message: `${sideLabel}坐标系对应的基准 ${wantedCode}${wantedVersion ? ` ${wantedVersion}` : ''} 在基准定义台账中为「${statuses.join('、')}」，尚未确认，不能作为转换依据`,
  }
}

/** 按登记编号令牌尝试命中；支持整令牌与去掉 @版本 后缀两种写法 */
function matchCodeToken(token: string, index: DatumIndex): EntryRow[] {
  const direct = index.byCode.get(normKey(token))
  if (direct && direct.length) return direct
  const at = token.indexOf('@')
  if (at > 0) {
    const codePart = token.slice(0, at)
    const hit = index.byCode.get(normKey(codePart))
    if (hit && hit.length) return hit
  }
  return []
}

function resolveByName(
  side: 'source' | 'target',
  text: string,
  index: DatumIndex,
  wantedVersion: string | undefined,
): DatumEndResolution {
  const sideLabel = sideLabelOf(side)
  let matched = index.byName.get(normKey(text)) ?? []
  // 名称做包含兜底（例如「北岸基准（现场用）」），但只在精确名缺失时启用
  if (matched.length === 0) {
    const key = normKey(text)
    matched = index.rows.filter((row) => {
      const name = normKey(row['基准名称'])
      return !!name && (name.includes(key) || key.includes(name))
    })
  }
  const versioned = filterByVersion(matched, wantedVersion)
  if (versioned.versionMissing) {
    return {
      side, sideLabel, raw: text, status: 'missing', wantedVersion,
      candidates: matched.map(toCandidate),
      message: `${sideLabel}坐标系填写的基准名称「${text}」下没有生效版本 ${wantedVersion} 的定义`,
    }
  }
  matched = versioned.rows
  if (matched.length === 0) {
    return {
      side, sideLabel, raw: text, status: 'missing', wantedVersion, candidates: [],
      message: `${sideLabel}坐标系填写的「${text}」在基准定义台账中找不到对应基准定义，不得改用同名或其他版本`,
    }
  }
  const confirmed = matched.filter((row) => String(row.status) === DATUM_CONFIRMED)
  if (confirmed.length === 1) {
    const row = confirmed[0]
    return {
      side, sideLabel, raw: text, status: 'ok', datumId: Number(row.id),
      name: String(row['基准名称'] ?? ''), code: String(row['登记编号'] ?? ''),
      version: String(row['生效版本'] ?? ''), wantedVersion,
      candidates: matched.map(toCandidate),
      message: `${sideLabel}实际采用 ${row['登记编号']}${row['生效版本'] ? `（${row['生效版本']}）` : ''}`,
    }
  }
  if (confirmed.length > 1) {
    return {
      side, sideLabel, raw: text, status: 'ambiguous', wantedVersion,
      candidates: matched.map(toCandidate),
      message: `${sideLabel}坐标系名称「${text}」存在同名歧义：对应 ${confirmed.length} 条名称相同但登记编号/版本不同的已确认定义：${candidateSummary(confirmed.map(toCandidate))}；无法从同名定义辨明实际采用的编号与版本，请在坐标系中填写登记编号（可带生效版本）后补核，不得改用同名或其他版本`,
    }
  }
  const statuses = Array.from(new Set(matched.map((r) => String(r.status ?? '未知'))))
  return {
    side, sideLabel, raw: text, status: 'unconfirmed', wantedVersion,
    candidates: matched.map(toCandidate),
    message: `${sideLabel}坐标系名称「${text}」对应的基准定义当前状态为「${statuses.join('、')}」，还未确认，不能办理转换`,
  }
}

/** 解析转换单的一端到具体基准定义 */
export function resolveDatumEnd(
  side: 'source' | 'target',
  rawValue: unknown,
  index: DatumIndex,
): DatumEndResolution {
  const text = String(rawValue ?? '').trim()
  const sideLabel = sideLabelOf(side)
  if (!text) {
    return {
      side, sideLabel, raw: '', status: 'blank', candidates: [],
      message: `${sideLabel}坐标系未填写基准依据，属于缺项，须补核`,
    }
  }
  const wantedVersion = extractWantedVersion(text)
  const tokens = extractCodeTokens(text)

  for (const token of tokens) {
    const matched = matchCodeToken(token, index)
    if (matched.length > 0) {
      const wantedCode = token
      const { rows, versionMissing } = filterByVersion(matched, wantedVersion)
      return resolveMatched(side, text, rows, wantedCode, wantedVersion, versionMissing)
    }
  }
  return resolveByName(side, text, index, wantedVersion)
}

/** 便捷方法：直接给台账行构建索引并解析两端 */
export function resolveTransformEnds(
  row: EntryRow,
  datumRows: EntryRow[],
): { source: DatumEndResolution; target: DatumEndResolution; index: DatumIndex } {
  const index = buildDatumIndex(datumRows)
  return {
    index,
    source: resolveDatumEnd('source', row['源坐标系'], index),
    target: resolveDatumEnd('target', row['目标坐标系'], index),
  }
}

/** 两端依据的稳定方向键（登记编号+版本），用于匹配同一方向的已核成果 */
export function pairKeyOf(source: DatumEndResolution, target: DatumEndResolution): string {
  const s = source.code ? `${normKey(source.code)}@${normalizeVersion(source.version) || '?'}` : normKey(source.raw)
  const t = target.code ? `${normKey(target.code)}@${normalizeVersion(target.version) || '?'}` : normKey(target.raw)
  return `${s}->${t}`
}

/** 只按登记编号的方向键（版本缺失/多版本时的宽松匹配） */
export function codePairKeyOf(source: DatumEndResolution, target: DatumEndResolution): string | undefined {
  if (!source.code || !target.code) return undefined
  return `${normKey(source.code)}->${normKey(target.code)}`
}

export function directionLabelOf(source: DatumEndResolution, target: DatumEndResolution): string {
  const s = source.code ? `${source.code}${source.version ? `（${source.version}）` : ''}` : source.raw
  const t = target.code ? `${target.code}${target.version ? `（${target.version}）` : ''}` : target.raw
  return `${s} → ${t}`
}
