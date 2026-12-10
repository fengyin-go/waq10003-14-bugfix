import type { EntryRow } from '@/data/types'
import {
  datumIndexFor,
  codePairKeyOf,
  directionLabelOf,
  pairKeyOf,
  resolveDatumEnd,
  type DatumEndResolution,
  type DatumIndex,
} from './datum-resolve'
import {
  checkDirectionApplicability,
  checkInternalArithmetic,
  classifyResultKind,
  parseParameterText,
  parameterTextOf,
  type DirectionReference,
  type ParameterParse,
} from './parameter-check'

/**
 * 坐标转换确认复核：把一张转换单放到基准台账与已验收成果链里核验，
 * 产出可落盘的「实际两端依据 / 方向 / 参数 / 签发用件」快照。
 *
 * 任何一端缺项、找不到、未确认或同名无法辨明，或参数与方向不符，
 * 都返回 ok:false，由服务层阻止状态流转，原单留在待补核。
 */

export type EvidenceKind = 'control' | 'field' | 'generic'

export interface EvidenceCandidate {
  key: string
  kind: EvidenceKind
  /** 展示名称：控制点复核件 / 现场联测件 / 已确认转换成果 */
  label: string
  code?: string
  certifiedValue?: string
  sourceModule: string
  sourceId?: number
  accepted: boolean
  text: string
}

export interface TransformBasisSnapshot {
  源基准名称: string
  源基准登记编号: string
  源基准生效版本: string
  目标基准名称: string
  目标基准登记编号: string
  目标基准生效版本: string
  转换方向: string
  参数核验: string
  实际签发用件: string
  签发编号: string
  核验状态: string
  核验说明: string
}

export interface TransformReview {
  ok: boolean
  source: DatumEndResolution
  target: DatumEndResolution
  directionLabel: string
  pairKey: string
  codePair?: string
  parse: ParameterParse
  parameterMessages: string[]
  evidence: EvidenceCandidate[]
  references: DirectionReference[]
  chosenEvidence?: EvidenceCandidate
  errors: string[]
  snapshot: TransformBasisSnapshot
}

export interface ReviewOptions {
  /** 复核员在补核面板里显式选定的成果 key */
  evidenceKey?: string
}

const DATUM_MODULE_KEY = 'datum'

const EVIDENCE_MODULES = ['transform', 'qacheck', 'cpoint', 'tsreading', 'gnss', 'benchmark', 'traverse_st', 'networkadj', 'adjustment', 'observset', 'projection', 'sketchbook', 'errorbudget', 'calibration', 'leveling', 'monument']

function normText(v: string): string {
  return v.trim().replace(/\s+/g, '')
}

function rowText(row: EntryRow): string {
  return Object.values(row)
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map((v) => String(v))
    .join('；')
}

function evidenceLabel(kind: EvidenceKind, row: EntryRow, moduleKey: string): string {
  if (kind === 'control') return '控制点复核件'
  if (kind === 'field') return '现场联测件'
  const nameFields = ['检查项', '点名', '交付内容', '测站编号', '起点站名', '标石编号', '计算方案', '网名']
  for (const f of nameFields) {
    const v = String(row[f] ?? '').trim()
    if (v && !/样例/.test(v)) return v
  }
  return moduleKey === 'transform' ? '已确认反向转换成果' : '已验收成果'
}

/** 从业务模块里收集与本次方向相关、且已通过验收的反向成果/复核件 */
function gatherEvidence(
  row: EntryRow,
  all: Record<string, EntryRow[]>,
  source: DatumEndResolution,
  target: DatumEndResolution,
  index: DatumIndex,
): { evidence: EvidenceCandidate[]; references: DirectionReference[] } {
  const evidence: EvidenceCandidate[] = []
  const references: DirectionReference[] = []
  const seenKeys = new Set<string>()

  const codePair = codePairKeyOf(source, target)
  const pair = pairKeyOf(source, target)
  const endpointCodes = [source.code, target.code].filter(Boolean) as string[]
  const selfCode = String(row['登记编号'] ?? '').trim()
  const selfId = Number(row.id)

  /** 非转换类验收件（质检/控制点复核等）：按本单源→目标先后提到两个编号算同向 */
  const orderedPairInText = (text: string): boolean => {
    if (!source.code || !target.code) return false
    const i = text.indexOf(source.code)
    const j = text.indexOf(target.code)
    return i >= 0 && j >= 0 && i < j
  }
  const mentionsBothEndpoints = (text: string): boolean =>
    endpointCodes.length === 2 && endpointCodes.every((code) => text.includes(code))

  const addFromRow = (moduleKey: string, candidate: EntryRow) => {
    if (Number(candidate.id) === selfId && moduleKey === 'transform') return
    const text = rowText(candidate)
    const kind = classifyResultKind(text)
    const confirmed = String(candidate.status ?? '') === '已确认'

    // 方向相关性必须严格：转换成果只认同一有序两端方向；
    // 验收类单据（质检/控制点复核/联测记录）允许用编号共现或显式引用本单来关联。
    let directionRelated = false
    if (moduleKey === 'transform') {
      const cs = resolveDatumEnd('source', candidate['源坐标系'], index)
      const ct = resolveDatumEnd('target', candidate['目标坐标系'], index)
      const refPairKey = pairKeyOf(cs, ct)
      const refCodePair = codePairKeyOf(cs, ct)
      directionRelated = refPairKey === pair || (!!codePair && !!refCodePair && refCodePair === codePair)
    } else {
      directionRelated = orderedPairInText(text) || mentionsBothEndpoints(text)
    }
    const mentionsSelf = !!selfCode && text.includes(selfCode)
    if (!directionRelated && !mentionsSelf) {
      return
    }

    const parse = moduleKey === 'transform'
      ? parseParameterText(parameterTextOf(candidate))
      : parseParameterText(text)

    const code = String(candidate['登记编号'] ?? '').trim() || undefined
    const key = `${moduleKey}:${Number(candidate.id)}:${code ?? ''}:${kind}`
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      evidence.push({
        key, kind,
        label: evidenceLabel(kind, candidate, moduleKey),
        code,
        certifiedValue: parse.certifiedTexts[0],
        sourceModule: moduleKey,
        sourceId: Number(candidate.id),
        accepted: confirmed,
        text,
      })
    }

    if (confirmed && (parse.shiftEast !== undefined || parse.checks.length > 0)) {
      references.push({
        source: evidenceLabel(kind, candidate, moduleKey) + (code ? `（${code}）` : ''),
        sourceId: Number(candidate.id),
        shiftEast: parse.shiftEast,
        checks: parse.checks,
        certifiedValues: parse.certifiedValues,
        certifiedTexts: parse.certifiedTexts,
        text,
        kind,
      })
    }
  }

  for (const moduleKey of EVIDENCE_MODULES) {
    const rows = all[moduleKey] ?? []
    for (const candidate of rows) addFromRow(moduleKey, candidate)
  }

  // 证据只保留已验收（已确认）的作为可签发依据；未确认的仅用于提示
  return { evidence, references }
}

/** 从同方向已确认转换成果里额外推断「正向 -> 反向取反」参照（应对调换后文本仍带正向映射） */
function inferReverseReference(
  row: EntryRow,
  all: Record<string, EntryRow[]>,
  source: DatumEndResolution,
  target: DatumEndResolution,
  index: DatumIndex,
): DirectionReference | undefined {
  const sCode = source.code ? normText(source.code) : undefined
  const tCode = target.code ? normText(target.code) : undefined
  if (!sCode || !tCode) return undefined
  // 当前单的有序方向是 S -> T；若台账里存在反方向 T -> S 的已确认成果
  // （例如调换前核过的正向单），其平移量与复核映射取反就是本方向的适用参数。
  const oppositePair = `${tCode}->${sCode}`

  for (const candidate of all['transform'] ?? []) {
    if (Number(candidate.id) === Number(row.id)) continue
    if (String(candidate.status) !== '已确认') continue
    const cs = resolveDatumEnd('source', candidate['源坐标系'], index)
    const ct = resolveDatumEnd('target', candidate['目标坐标系'], index)
    const cp = codePairKeyOf(cs, ct)
    if (cp !== oppositePair) continue
    const parse = parseParameterText(parameterTextOf(candidate))
    if (parse.shiftEast === undefined) continue
    // 正向成果给出 +25 / 1000->1025，则当前反向方向应使用 -25 / 1025->1000
    const forwardCheck = parse.checks.find((c) => Math.abs(c.to - (c.from + parse.shiftEast!)) <= 0.01) ?? parse.checks[0]
    const checks = forwardCheck ? [{ from: forwardCheck.to, to: forwardCheck.from, raw: `${forwardCheck.to}->${forwardCheck.from}` }] : []
    return {
      source: `原正向核验成果 ${String(candidate['登记编号'] ?? `#${candidate.id}`)}`,
      sourceId: Number(candidate.id),
      shiftEast: -parse.shiftEast,
      checks,
      certifiedValues: [],
      certifiedTexts: [],
      text: parameterTextOf(candidate),
      kind: 'generic',
    }
  }
  return undefined
}

function chooseEvidence(
  evidence: EvidenceCandidate[],
  optionKey?: string,
): { chosen?: EvidenceCandidate; choiceError?: string } {
  const accepted = evidence.filter((e) => e.accepted)
  if (optionKey) {
    const hit = evidence.find((e) => e.key === optionKey)
    if (!hit) return { choiceError: '选定的补核成果不存在或已被移除' }
    if (!hit.accepted) return { choiceError: `选定的成果「${hit.label}」尚未通过验收，不能作为签发依据` }
    return { chosen: hit }
  }
  if (accepted.length === 0) return {}
  // 北岸规则：任一已核成果都可先签；默认优先工程控制依据（控制点复核件），
  // 其次现场联测件，其余按台账顺序。
  const priority: Record<EvidenceKind, number> = { control: 0, field: 1, generic: 2 }
  return { chosen: [...accepted].sort((a, b) => priority[a.kind] - priority[b.kind] || a.key.localeCompare(b.key))[0] }
}

function issueKeyOf(
  row: EntryRow,
  source: DatumEndResolution,
  target: DatumEndResolution,
  parse: ParameterParse,
  chosen?: EvidenceCandidate,
): string {
  const basis = [
    String(row['登记编号'] ?? row.id),
    source.code ?? source.raw,
    source.version ?? '',
    target.code ?? target.raw,
    target.version ?? '',
    parse.shiftEast === undefined ? parse.raw.slice(0, 40) : String(parse.shiftEast),
    chosen?.code ?? chosen?.key ?? 'none',
  ].join('|')
  // 简单稳定哈希，避免签发编号里出现特殊字符
  let h = 2166136261
  for (let i = 0; i < basis.length; i += 1) {
    h ^= basis.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `ISS-${Number(row.id)}-${(h >>> 0).toString(36).toUpperCase()}`
}

/** 复核一张转换单（纯计算，不写存储） */
export function reviewTransformRow(
  row: EntryRow,
  all: Record<string, EntryRow[]>,
  options: ReviewOptions = {},
): TransformReview {
  const datumRows = all[DATUM_MODULE_KEY] ?? []
  const index = datumIndexFor(datumRows)
  const source = resolveDatumEnd('source', row['源坐标系'], index)
  const target = resolveDatumEnd('target', row['目标坐标系'], index)
  const directionLabel = directionLabelOf(source, target)
  const pairKey = pairKeyOf(source, target)
  const codePair = codePairKeyOf(source, target)

  const parse = parseParameterText(parameterTextOf(row))
  const errors: string[] = []

  // 1) 两端身份核验
  if (source.status !== 'ok') errors.push(source.message)
  if (target.status !== 'ok') errors.push(target.message)

  // 2) 参数算术 + 方向适用性（仅在两端身份可辨时做方向比对）
  const parameterMessages = checkInternalArithmetic(parse)
  errors.push(...parameterMessages)

  const { evidence, references } = gatherEvidence(row, all, source, target, index)
  const inferred = source.status === 'ok' && target.status === 'ok'
    ? inferReverseReference(row, all, source, target, index)
    : undefined
  const allReferences = inferred ? [...references, inferred] : references

  if (source.status === 'ok' && target.status === 'ok') {
    const dirErrors = checkDirectionApplicability(parse, allReferences, directionLabel)
    errors.push(...dirErrors)
    parameterMessages.push(...dirErrors)
  }

  // 3) 补核成果选择（参数/方向已经成立时才有意义）
  const identityOk = source.status === 'ok' && target.status === 'ok'
  const parameterOk = parameterMessages.length === 0
  let chosen: EvidenceCandidate | undefined
  let choiceError: string | undefined
  if (identityOk && parameterOk) {
    const choice = chooseEvidence(evidence, options.evidenceKey)
    chosen = choice.chosen
    choiceError = choice.choiceError
    if (choiceError) errors.push(choiceError)
  }

  const ok = errors.length === 0
  const issueKey = issueKeyOf(row, source, target, parse, chosen)

  const basisText = (end: DatumEndResolution): string =>
    end.status === 'ok'
      ? `${end.code ?? ''}${end.version ? `·${end.version}` : ''}`
      : end.message

  const parameterSummary = parse.shiftEast !== undefined
    ? `${parse.shiftText || `平移 ${parse.shiftEast} m`}${parse.checks.length ? `；复核 ${parse.checks.map((c) => `${c.from}→${c.to}`).join('、')}` : ''}`
    : (String(row['转换参数'] ?? '').trim() || '（未解析出数值参数）')

  const issueText = chosen
    ? `${chosen.label}${chosen.code ? `（${chosen.code}）` : ''}${chosen.certifiedValue !== undefined ? `，核定 ${chosen.certifiedValue} m` : ''}`
    : '本单核验通过'

  const snapshot: TransformBasisSnapshot = {
    源基准名称: source.name ?? '',
    源基准登记编号: source.code ?? (source.status === 'ok' ? '' : String(row['源坐标系'] ?? '')),
    源基准生效版本: source.version ?? '',
    目标基准名称: target.name ?? '',
    目标基准登记编号: target.code ?? (target.status === 'ok' ? '' : String(row['目标坐标系'] ?? '')),
    目标基准生效版本: target.version ?? '',
    转换方向: directionLabel,
    参数核验: parameterSummary,
    实际签发用件: issueText,
    签发编号: ok ? issueKey : '',
    核验状态: ok ? '已核验确认' : '待补核',
    核验说明: ok
      ? `源、目标基准登记编号与生效版本已分别核对；方向与参数适用；${issueText}`
      : errors.join('；'),
  }

  return {
    ok, source, target, directionLabel, pairKey, codePair,
    parse, parameterMessages, evidence, references: allReferences,
    chosenEvidence: chosen, errors, snapshot,
  }
}

/** 转换清单（台账表格 / CSV）需要额外展示的「实际依据」列 */
export const TRANSFORM_EXTRA_COLUMNS = [
  '源基准登记编号',
  '源基准生效版本',
  '目标基准登记编号',
  '目标基准生效版本',
  '转换方向',
  '参数核验',
  '实际签发用件',
] as const

/**
 * 导出/表格共用的额外单元格：
 * 已办理的单优先读落盘快照（保证台账与清单完全一致、重开不变）；
 * 未办理的单实时复核，展示当前解析结论或阻塞原因。
 */
export function transformExtraCells(
  row: EntryRow,
  all: Record<string, EntryRow[]>,
): string[] {
  // 历史已确认成果（旧单没有本次快照）按原样可查：额外列回退为原单文本，
  // 不用当前台账重新判其对错，也不在清单里给旧成果打阻塞标记。
  const isLegacyConfirmed = String(row.status) === '已确认' && !row['签发编号']
  if (isLegacyConfirmed) {
    return [
      String(row['源坐标系'] ?? ''),
      '',
      String(row['目标坐标系'] ?? ''),
      '',
      `${String(row['源坐标系'] ?? '')} → ${String(row['目标坐标系'] ?? '')}`,
      String(row['转换参数'] ?? ''),
      '历史已确认成果（按原样保留）',
    ]
  }
  const review = reviewTransformRow(row, all)
  return TRANSFORM_EXTRA_COLUMNS.map((column) => {
    const persisted = row[column]
    if (persisted !== undefined && persisted !== null && String(persisted).trim() !== '') {
      return String(persisted)
    }
    switch (column) {
      case '源基准登记编号':
        return review.source.code ?? (review.source.status === 'ok' ? '' : `✗ ${review.source.message}`)
      case '源基准生效版本':
        return review.source.version ?? ''
      case '目标基准登记编号':
        return review.target.code ?? (review.target.status === 'ok' ? '' : `✗ ${review.target.message}`)
      case '目标基准生效版本':
        return review.target.version ?? ''
      case '转换方向':
        return review.directionLabel
      case '参数核验':
        return review.parameterMessages.length ? `✗ ${review.parameterMessages.join('；')}` : review.snapshot.参数核验
      case '实际签发用件':
        return review.chosenEvidence ? review.snapshot.实际签发用件 : (review.ok ? '本单核验通过' : '待补核')
      default:
        return ''
    }
  })
}

/** 行内简短的两端依据徽标文本（表格单元格用） */
export function endBasisCell(end: DatumEndResolution): { text: string; blocked: boolean } {
  if (end.status === 'ok') {
    return { text: `${end.code ?? ''}${end.version ? ` · ${end.version}` : ''} · 已确认`, blocked: false }
  }
  return { text: end.message, blocked: true }
}
