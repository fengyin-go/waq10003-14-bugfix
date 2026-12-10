import type { EntryRow } from '@/data/types'
import { listIssuances, type IssuanceRecord } from '@/data/issuance-store'
import { type EvidenceKind } from './transform-review'
import { classifyResultKind } from './parameter-check'

/**
 * 数据交付复核：交付原单必须拿到「实际签发成果」，且成果用途不可互用：
 * - 工程包：只接受控制点复核件（核定 1000.000 m，工程控制依据）；
 * - 现场预放样：只接受现场联测件（核定 1000.020 m，联测允许差内，仅预放样）；
 * - 两类成果不能互用；工程包在控制件到位前保持待确认。
 */

export type DeliveryPurpose = 'package' | 'field' | 'generic'

export interface DeliveryArtifact {
  kind: EvidenceKind
  label: string
  code?: string
  value?: string
  accepted: boolean
  via: string
  issueKey?: string
}

export interface DeliveryReview {
  purpose: DeliveryPurpose
  ok: boolean
  errors: string[]
  artifact?: DeliveryArtifact
  snapshot: Record<string, string>
}

export const DATAPACK_EXTRA_COLUMNS = ['实际用件类别', '实际用件编号', '核定值(m)', '交付用途核验'] as const

function rowText(row: EntryRow): string {
  return Object.entries(row)
    .map(([key, value]) => (typeof value === 'string' || typeof value === 'number' ? `${key} ${String(value)}` : ''))
    .join('；')
}

export function classifyDeliveryPurpose(row: EntryRow): DeliveryPurpose {
  const text = rowText(row)
  if (/工程包|控制资料包|工程控制.*包|附入工程/.test(text)) return 'package'
  if (/现场预放样|预放样|现场联测|联测件/.test(text)) return 'field'
  return 'generic'
}

interface ArtifactCandidate extends DeliveryArtifact {
  score: number
  matchTokens: string[]
}

function artifactFromIssuance(iss: IssuanceRecord): ArtifactCandidate {
  const kind: EvidenceKind = iss.evidenceKind === 'none' ? 'generic' : iss.evidenceKind
  return {
    kind,
    label: iss.evidenceLabel || (kind === 'control' ? '控制点复核件' : kind === 'field' ? '现场联测件' : '转换签发成果'),
    code: iss.evidenceCode ?? iss.transformCode,
    value: iss.certifiedValue,
    accepted: true,
    via: `转换单 ${iss.transformCode || `#${iss.transformId}`} 签发`,
    issueKey: iss.issueKey,
    score: 0,
    matchTokens: [iss.evidenceCode, iss.transformCode, iss.issueKey].filter(Boolean) as string[],
  }
}

/** 已确认转换单本身就是一份签发成果：按其文本判定来源类别与核定值 */
function artifactsFromConfirmedTransforms(all: Record<string, EntryRow[]>): ArtifactCandidate[] {
  const out: ArtifactCandidate[] = []
  for (const row of all['transform'] ?? []) {
    if (String(row.status) !== '已确认') continue
    const text = rowText(row)
    const kind = classifyResultKind(text)
    const certMatch = text.match(/核定(?:为|值|结果)?\s*[:：]?\s*(\d+(?:\.\d+)?)/)
    const snapIssue = String(row['签发编号'] ?? '')
    const snapshotIssueText = String(row['实际签发用件'] ?? '')
    out.push({
      kind,
      label: kind === 'control' ? '控制点复核件'
        : kind === 'field' ? '现场联测件'
          : snapshotIssueText || String(row['交付内容'] ?? '已确认转换成果'),
      code: String(row['登记编号'] ?? '') || undefined,
      value: certMatch ? certMatch[1] : undefined,
      accepted: true,
      via: `转换单 ${String(row['登记编号'] ?? `#${row.id}`)} 确认签发`,
      issueKey: snapIssue || undefined,
      score: 0,
      matchTokens: [
        String(row['登记编号'] ?? ''),
        snapshotIssueText,
        snapIssue,
        kind === 'control' ? '控制点复核件' : kind === 'field' ? '现场联测件' : '',
        certMatch ? certMatch[1] : '',
      ].filter(Boolean) as string[],
    })
  }
  return out
}

/** 从质量检查 / 控制点等验收模块里找已通过验收的复核件、联测件 */
function artifactsFromAcceptanceModules(all: Record<string, EntryRow[]>): ArtifactCandidate[] {
  const out: ArtifactCandidate[] = []
  for (const moduleKey of ['qacheck', 'cpoint', 'tsreading', 'gnss', 'benchmark']) {
    for (const row of all[moduleKey] ?? []) {
      const text = rowText(row)
      const kind = classifyResultKind(text)
      if (kind === 'generic') continue
      const confirmed = String(row.status) === '已确认'
      const certMatch = text.match(/核定(?:为|值|结果)?\s*[:：]?\s*(\d+(?:\.\d+)?)/)
      const name = String(row['检查项'] ?? row['点名'] ?? row['标石编号'] ?? row['测站编号'] ?? row['起点站名'] ?? '')
      out.push({
        kind,
        label: kind === 'control' ? '控制点复核件' : '现场联测件',
        code: String(row['登记编号'] ?? '') || undefined,
        value: certMatch ? certMatch[1] : undefined,
        accepted: confirmed,
        via: `${moduleKey === 'qacheck' ? '质量检查' : moduleKey} ${name || `#${row.id}`} 验收`,
        score: 0,
        matchTokens: [String(row['登记编号'] ?? ''), name, kind === 'control' ? '控制点复核件' : '现场联测件', certMatch ? certMatch[1] : ''].filter(Boolean) as string[],
      })
    }
  }
  return out
}

function collectArtifacts(all: Record<string, EntryRow[]>): ArtifactCandidate[] {
  const candidates: ArtifactCandidate[] = [
    ...listIssuances().map(artifactFromIssuance),
    ...artifactsFromConfirmedTransforms(all),
    ...artifactsFromAcceptanceModules(all),
  ]
  // 去重（同 kind+code+label）
  const dedup = new Map<string, ArtifactCandidate>()
  for (const c of candidates) {
    const key = `${c.kind}|${c.code ?? ''}|${c.label}|${c.value ?? ''}`
    const existing = dedup.get(key)
    if (!existing || (c.accepted && !existing.accepted)) dedup.set(key, c)
  }
  return Array.from(dedup.values())
}

/** 在交付原单文本里定位「实际用件」 */
function locateArtifact(row: EntryRow, artifacts: ArtifactCandidate[]): ArtifactCandidate | undefined {
  const blob = rowText(row)
  // 显式关联字段优先
  const linkValues: string[] = []
  for (const [key, value] of Object.entries(row)) {
    if (/关联|转换|签发|用件|成果|依据|来源/.test(key) && typeof value === 'string' && value.trim()) {
      linkValues.push(value.trim())
    }
  }
  const haystack = `${blob}；${linkValues.join('；')}`

  const waitingNote = /待补|待确认|缺位|仍等|尚未|缺少|未拿到|等待/.test(haystack)

  for (const candidate of artifacts) {
    let score = 0
    for (const token of candidate.matchTokens) {
      if (!token) continue
      if (linkValues.some((lv) => lv.includes(token) || token.includes(lv))) score += 10
      if (haystack.includes(token)) score += token.length >= 6 ? 5 : 3
    }
    // 类别关键词只在已有编号/名称/核定值等实体命中，或交付单明确指向该类用件
    // （且不是「控制件待补」之类的等待说明）时作为加分，避免把等待语误判为用件。
    const tokenScore = score
    if (!waitingNote || tokenScore > 0) {
      if (candidate.kind === 'control' && /控制点复核件|控制件/.test(haystack)) score += 4
      if (candidate.kind === 'field' && /现场联测件|联测件/.test(haystack)) score += 4
    }
    candidate.score = score
  }

  const linked = artifacts
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || Number(b.accepted) - Number(a.accepted))
  return linked[0]
}

export function reviewDatapackRow(row: EntryRow, all: Record<string, EntryRow[]>): DeliveryReview {
  const purpose = classifyDeliveryPurpose(row)
  if (purpose === 'generic') {
    return {
      purpose, ok: true, errors: [],
      snapshot: {
        实际用件类别: '',
        实际用件编号: '',
        '核定值(m)': '',
        交付用途核验: '普通交付单，按通用流程确认',
      },
    }
  }

  const artifacts = collectArtifacts(all)
  const artifact = locateArtifact(row, artifacts)
  const errors: string[] = []

  if (!artifact) {
    if (purpose === 'package') {
      errors.push('数据交付为工程包：尚未拿到实际签发的控制点复核件（核定 1000.000 m，可作工程控制依据），工程包仍等控制件，不能确认交付')
    } else {
      errors.push('数据交付为现场预放样：尚未拿到已通过验收的现场联测件（核定 1000.020 m，联测允许差内，仅供现场预放样），不能确认交付')
    }
  } else {
    if (!artifact.accepted) {
      errors.push(`实际用件「${artifact.label}${artifact.code ? `（${artifact.code}）` : ''}」尚未通过各自验收，不能作为交付依据`)
    }
    if (purpose === 'package' && artifact.kind !== 'control') {
      errors.push(
        `两类成果不能互用：工程包须附入控制点复核件（核定 1000.000 m，工程控制依据）；当前实际用件是${artifact.label}` +
          `${artifact.value ? `（核定 ${artifact.value} m）` : ''}，按规定只供现场预放样，不能附入工程包；工程包仍等控制件`,
      )
    }
    if (purpose === 'field' && artifact.kind === 'control') {
      // 控制件等级更高，但本交付原单用途是现场预放样且场景要求联测件；
      // 若交付单明确指向控制件则提示改走工程包，避免两类成果混用。
      errors.push('现场预放样原单应采用现场联测件（核定 1000.020 m，在本次联测允许差内）；控制点复核件（1000.000 m）应附入工程包，两类成果不能互用')
    }
    if (!errors.length && artifact.accepted) {
      // 用途与用件匹配
    }
  }

  const ok = errors.length === 0
  const kindLabel = artifact?.kind === 'control' ? '控制点复核件' : artifact?.kind === 'field' ? '现场联测件' : (artifact?.label ?? '')
  const purposeLabel = purpose === 'package' ? '工程包交付' : '现场预放样'
  const snapshot = {
    实际用件类别: ok || artifact ? kindLabel : '',
    实际用件编号: artifact?.code ?? '',
    '核定值(m)': artifact?.value ?? '',
    交付用途核验: ok
      ? `${purposeLabel}已核对实际用件：${kindLabel}${artifact?.code ? `（${artifact.code}）` : ''}${artifact?.value ? `，核定 ${artifact.value} m` : ''}，用途一致`
      : errors.join('；'),
  }

  return { purpose, ok, errors, artifact, snapshot }
}

export function datapackExtraCells(row: EntryRow, all: Record<string, EntryRow[]>): string[] {
  const review = reviewDatapackRow(row, all)
  return DATAPACK_EXTRA_COLUMNS.map((column) => {
    const persisted = row[column]
    if (persisted !== undefined && persisted !== null && String(persisted).trim() !== '') {
      return String(persisted)
    }
    if (column === '交付用途核验') return review.snapshot[column]
    return review.snapshot[column] ?? ''
  })
}
