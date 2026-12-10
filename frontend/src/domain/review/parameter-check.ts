import type { EntryRow } from '@/data/types'

/**
 * 转换参数的方向/数值核验。
 *
 * 典型登记文本：
 *   「东向平移 +25 m，复核点由 1000 m 到 1025 m」
 *   「东向平移 -25 m；复核点 1025→1000；控制点复核件核定 1000.000 m」
 *
 * 核验两层：
 * 1. 单内算术：平移量与复核点起讫必须自洽（1025 + 25 = 1050 ≠ 1000 即不通过）；
 * 2. 方向适用：与同一有序两端方向上已验收成果的参数/复核映射比对，
 *    调换两端后仍沿用正向 +25 属于参数与方向错位。
 */

export interface CheckPair {
  from: number
  to: number
  raw: string
}

export interface ParameterParse {
  raw: string
  /** 东向平移量（米，带符号；+ 表示向东） */
  shiftEast?: number
  /** 西向等反向措辞已折算进 shiftEast 的符号 */
  shiftText: string
  checks: CheckPair[]
  /** 文本中出现的核定值（数值，用于计算） */
  certifiedValues: number[]
  /** 核定值原文（保留 1000.000 / 1000.020 这类验收口径精度） */
  certifiedTexts: string[]
}

const NUMBER = '(-?\\d+(?:\\.\\d+)?)'

function toNumber(text: string): number {
  return Number(text)
}

/** 只取业务字段里的参数与附注，避免把核验时间/状态等元数据（如 2026-12-10）当成数值对 */
export function parameterTextOf(row: EntryRow): string {
  return [String(row['转换参数'] ?? ''), String(row['附注'] ?? '')].join('；')
}

export function parseParameterText(text: string): ParameterParse {
  const raw = text ?? ''
  let shiftEast: number | undefined
  let shiftText = ''

  // 1) 明确的东向/西向平移
  const east = raw.match(new RegExp(`东(?:向|移|方向)?(?:平移|位移|偏移|平移量|偏移量)?\\s*[:：]?\\s*${NUMBER}\\s*(?:m|米)?`))
  if (east) {
    shiftEast = toNumber(east[1])
    shiftText = east[0]
  } else {
    const west = raw.match(new RegExp(`西(?:向|移|方向)?(?:平移|位移|偏移|平移量|偏移量)?\\s*[:：]?\\s*${NUMBER}\\s*(?:m|米)?`))
    if (west) {
      shiftEast = -Math.abs(toNumber(west[1]))
      shiftText = west[0]
    }
  }

  // 2) 通用「平移 +25 m」
  if (shiftEast === undefined) {
    const generic = raw.match(new RegExp(`平移(?:量)?\\s*[:：]?\\s*${NUMBER}\\s*(?:m|米)?`))
    if (generic) {
      shiftEast = toNumber(generic[1])
      shiftText = generic[0]
    }
  }

  // 3) 兜底：第一个带单位的带符号数（如「+25 m」「-25m」）
  if (shiftEast === undefined) {
    const signed = raw.match(new RegExp(`([+-]\\s?${NUMBER})\\s*(?:m|米)`))
    if (signed) {
      shiftEast = toNumber(signed[1].replace(/\s+/g, ''))
      shiftText = signed[0]
    }
  }

  // 复核点起讫对：1000 m 到 1025 m / 1000→1025 / 1000 -> 1025。
  // 只认显式方向连接符，不用裸短横区间，以免把日期（2026-12）、编号（DT-N17）误判成复核点。
  const checks: CheckPair[] = []
  const arrowRe = new RegExp(
    `(\\d+(?:\\.\\d+)?)\\s*(?:m|米)?\\s*(?:→|➜|➡|⇒|->|=>|到|至)\\s*(\\d+(?:\\.\\d+)?)\\s*(?:m|米)?`,
    'g',
  )
  for (const m of raw.matchAll(arrowRe)) {
    checks.push({ from: toNumber(m[1]), to: toNumber(m[2]), raw: m[0] })
  }
  // 显式「复核点 1025-1000」式短横对（两侧都像坐标且上下文含复核/点），仍排除日期形态
  const hyphenRe = /(?:复核点?|点检|检查点|控制点)?\s*(\d{3,5}(?:\.\d+)?)\s*[-–~～]\s*(\d{3,5}(?:\.\d+)?)\s*(?:m|米)?/g
  for (const m of raw.matchAll(hyphenRe)) {
    const a = toNumber(m[1])
    const b = toNumber(m[2])
    if (checks.some((c) => c.from === a && c.to === b)) continue
    checks.push({ from: a, to: b, raw: m[0] })
  }

  // 核定值（保留原文精度）
  const certifiedValues: number[] = []
  const certifiedTexts: string[] = []
  const certRe = /核定(?:为|值|结果)?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:m|米)?/g
  for (const m of raw.matchAll(certRe)) {
    certifiedValues.push(toNumber(m[1]))
    certifiedTexts.push(m[1])
  }

  return { raw, shiftEast, shiftText: shiftText.trim(), checks, certifiedValues, certifiedTexts }
}

export function formatMetres(value: number): string {
  // 整数不带小数，非整数保留必要精度
  if (Number.isInteger(value)) return String(value)
  return String(Math.round(value * 1000) / 1000)
}

const ARITH_TOL = 0.001

/** 单内算术自洽性检查，返回错误信息列表（空=自洽或缺少可核数值） */
export function checkInternalArithmetic(parse: ParameterParse): string[] {
  const errors: string[] = []
  if (parse.shiftEast === undefined) return errors
  for (const check of parse.checks) {
    const computed = check.from + parse.shiftEast
    if (Math.abs(computed - check.to) > ARITH_TOL) {
      errors.push(
        `参数算术与复核点不符：${formatMetres(check.from)} m 按「${parse.shiftText || `${formatMetres(parse.shiftEast)} m`}」计算应为 ${formatMetres(computed)} m，` +
          `但单内复核目标写的是 ${formatMetres(check.to)} m（差值 ${formatMetres(check.to - computed)} m）`,
      )
    }
  }
  return errors
}

/** 方向参照：同一有序方向上已验收成果给出的平移量与复核映射 */
export interface DirectionReference {
  source: string
  sourceId?: number
  shiftEast?: number
  checks: CheckPair[]
  certifiedValues: number[]
  certifiedTexts: string[]
  text: string
  kind: 'control' | 'field' | 'generic'
}

export function classifyResultKind(text: string): 'control' | 'field' | 'generic' {
  if (/控制点复核|控制依据|工程控制|控制点.{0,6}复核件/.test(text)) return 'control'
  if (/现场联测|联测件|联测成果|联测允许差|预放样/.test(text)) return 'field'
  return 'generic'
}

/**
 * 用当前单参数对照方向参照，找出「参数不适用于这次方向」的错误。
 * references 应只包含与当前有序两端同方向的已验收成果。
 */
export function checkDirectionApplicability(
  parse: ParameterParse,
  references: DirectionReference[],
  directionLabel: string,
): string[] {
  const errors: string[] = []
  if (parse.shiftEast === undefined) return errors

  for (const ref of references) {
    if (ref.shiftEast === undefined) continue
    const sameShift = Math.abs(ref.shiftEast - parse.shiftEast) <= ARITH_TOL
    if (sameShift) continue

    // 优先用参照里的复核起讫构造 1025 -> 1050 vs 1000 的具体算式
    const anchor = ref.checks.find((c) => Math.abs(c.to - (c.from + ref.shiftEast!)) <= 0.01) ?? ref.checks[0]
    if (anchor) {
      const predicted = anchor.from + parse.shiftEast
      errors.push(
        `参数与本次方向不符：当前两端为反向（${directionLabel}），同方向已验收成果「${ref.source}」核定应使用 ${formatMetres(ref.shiftEast)} m` +
          `（复核点 ${formatMetres(anchor.from)} m → ${formatMetres(anchor.to)} m）；` +
          `本单仍用 ${formatMetres(parse.shiftEast)} m，会把 ${formatMetres(anchor.from)} m 算到 ${formatMetres(predicted)} m，` +
          `与核定目标 ${formatMetres(anchor.to)} m 不一致，不能确认`,
      )
      break
    }
    if (ref.certifiedValues.length > 0) {
      const expected = ref.certifiedValues[0]
      // 找当前单里的来源复核点（任一 check 的 from，或正向映射的 to）
      const sourcePoint = parse.checks[0]?.from
      if (sourcePoint !== undefined) {
        const predicted = sourcePoint + parse.shiftEast
        errors.push(
          `参数与本次方向不符：${directionLabel} 方向的已核定成果为 ${formatMetres(expected)} m（来源「${ref.source}」），` +
            `本单参数 ${formatMetres(parse.shiftEast)} m 会把复核点 ${formatMetres(sourcePoint)} m 算到 ${formatMetres(predicted)} m，不能确认`,
        )
        break
      }
    }
    errors.push(
      `参数与本次方向不符：${directionLabel} 方向经已验收成果「${ref.source}」核定应使用 ${formatMetres(ref.shiftEast)} m，` +
        `而本单填写的是 ${formatMetres(parse.shiftEast)} m；调换两端后不得沿用原正向参数`,
    )
    break
  }
  return errors
}
