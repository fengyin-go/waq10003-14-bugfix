/**
 * 签发台账：每一次「从同一原转换单确认出的实际签发成果」都有稳定签发编号。
 * 重复点击同一次确认 / 重复提交同一次签发，只保留一条记录。
 *
 * 与业务模块的大台账分开存储，确认转换时只写这个小键，
 * 避免在基准定义多达上万条时序列化整库。
 */

export interface IssuanceRecord {
  issueKey: string
  transformId: number
  transformCode: string
  sourceCode: string
  sourceVersion: string
  targetCode: string
  targetVersion: string
  direction: string
  parameter: string
  evidenceKind: 'control' | 'field' | 'generic' | 'none'
  evidenceLabel: string
  evidenceCode?: string
  certifiedValue?: string
  issuedAt: string
}

const ISSUANCE_KEY = 'survey-station:issuances-v1'

let cache: IssuanceRecord[] | null = null

function read(): IssuanceRecord[] {
  if (cache !== null) return cache
  if (typeof window === 'undefined' || !window.localStorage) {
    cache = []
    return cache
  }
  try {
    const raw = window.localStorage.getItem(ISSUANCE_KEY)
    cache = raw ? (JSON.parse(raw) as IssuanceRecord[]) : []
  } catch {
    cache = []
  }
  return cache
}

export function listIssuances(): IssuanceRecord[] {
  return read().slice()
}

export function findIssuance(issueKey: string): IssuanceRecord | undefined {
  return read().find((item) => item.issueKey === issueKey)
}

/** 登记一次签发；相同 issueKey 幂等，返回是否为新记录 */
export function recordIssuance(record: IssuanceRecord): { records: IssuanceRecord[]; duplicated: boolean } {
  const records = read()
  const existing = records.find((item) => item.issueKey === record.issueKey)
  if (existing) {
    return { records: records.slice(), duplicated: true }
  }
  records.push(record)
  cache = records
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(ISSUANCE_KEY, JSON.stringify(records))
    } catch {
      // 存储不可用时内存台账仍保证本次会话幂等
    }
  }
  return { records: records.slice(), duplicated: false }
}

export function issuanceStorageKey(): string {
  return ISSUANCE_KEY
}
