import { describe, it, expect, beforeEach } from 'vitest'
import { reviewTransformRow } from '@/domain/review/transform-review'
import { reviewDatapackRow } from '@/domain/review/delivery-review'
import { runAction } from '@/api/local-service'
import { listRows, saveRows, resetRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

// 北岸同名基准场景数据集（与验收叙事一致）
function datumRows(): EntryRow[] {
  return [
    {
      id: 1, status: '已确认', pending: false, abnormal: false,
      基准名称: '北岸同名基准', 椭球参数: 'CGCS2000', 投影方式: '高斯-克吕格',
      登记编号: 'DT-N17', 负责人: '北岸测量队', 生效版本: '第2版', 附注: '同名定义之一',
    },
    {
      id: 2, status: '已确认', pending: false, abnormal: false,
      基准名称: '北岸同名基准', 椭球参数: 'CGCS2000', 投影方式: '高斯-克吕格',
      登记编号: 'DT-N18', 负责人: '北岸测量队', 生效版本: '第3版', 附注: '同名定义之二',
    },
    {
      id: 3, status: '待确认', pending: true, abnormal: false,
      基准名称: '北岸待确认基准', 椭球参数: 'X', 投影方式: 'Y',
      登记编号: 'DT-PEND-1', 负责人: 'x', 生效版本: '第1版', 附注: '',
    },
    {
      id: 4, status: '已确认', pending: false, abnormal: false,
      基准名称: '唯一合格基准', 椭球参数: 'X', 投影方式: 'Y',
      登记编号: 'DT-OK-1', 负责人: 'x', 生效版本: '第1版', 附注: '',
    },
  ]
}

function transformRows(): EntryRow[] {
  return [
    {
      id: 101, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-N17', 目标坐标系: 'DT-MISSING@9', 转换参数: '东向平移 +10 m',
      登记编号: 'TRAN-BAD-MISSING', 负责人: '复核员', 生效版本: '', 附注: '',
    },
    {
      id: 102, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-OK-1', 目标坐标系: 'DT-PEND-1', 转换参数: '东向平移 +5 m',
      登记编号: 'TRAN-BAD-PENDING', 负责人: '复核员', 生效版本: '', 附注: '',
    },
    {
      id: 103, status: '待确认', pending: true, abnormal: false,
      源坐标系: '北岸同名基准', 目标坐标系: '北岸同名基准', 转换参数: '东向平移 +25 m',
      登记编号: 'TRAN-BAD-AMBIG', 负责人: '复核员', 生效版本: '', 附注: '',
    },
    {
      id: 104, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-N17 第2版', 目标坐标系: 'DT-N18 第3版',
      转换参数: '东向平移 +25 m；复核点由 1000 m 到 1025 m',
      登记编号: 'TRAN-FWD-OK', 负责人: '复核员', 生效版本: '', 附注: '正向已核',
    },
    {
      id: 105, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-N18 第3版', 目标坐标系: 'DT-N17 第2版',
      转换参数: '东向平移 +25 m；反向复核点 1025 m 到 1000 m',
      登记编号: 'TRAN-REV-STALE-ARITH', 负责人: '复核员', 生效版本: '',
      附注: '两端确认前被调换，参数未改',
    },
    {
      id: 106, status: '已确认', pending: false, abnormal: false,
      源坐标系: 'DT-N18 第3版', 目标坐标系: 'DT-N17 第2版',
      转换参数: '东向平移 -25 m；复核点 1025→1000',
      登记编号: 'TRAN-REV-CTL', 负责人: '控制点复核', 生效版本: '',
      附注: '控制点复核件 核定为 1000.000 m，可作为工程控制依据',
    },
    {
      id: 107, status: '已确认', pending: false, abnormal: false,
      源坐标系: 'DT-N18 第3版', 目标坐标系: 'DT-N17 第2版',
      转换参数: '东向平移 -25 m；复核点 1025→1000',
      登记编号: 'TRAN-REV-FLD', 负责人: '现场联测', 生效版本: '',
      附注: '现场联测件 核定为 1000.020 m，在本次联测允许差内，只供现场预放样',
    },
    {
      id: 108, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-N18 第3版', 目标坐标系: 'DT-N17 第2版',
      转换参数: '东向平移 +25 m；复核点由 1000 m 到 1025 m',
      登记编号: 'TRAN-REV-STALE-DIR', 负责人: '复核员', 生效版本: '',
      附注: '改向后仍挂正向参数',
    },
    {
      id: 109, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-N18 第3版', 目标坐标系: 'DT-N17 第2版',
      转换参数: '东向平移 -25 m；复核点 1025 m 到 1000 m',
      登记编号: 'TRAN-REV-FIXED', 负责人: '复核员', 生效版本: '',
      附注: '补核后反向参数正确，两份成果均已验收',
    },
  ]
}

function datapackRows(): EntryRow[] {
  return [
    {
      id: 201, status: '待确认', pending: true, abnormal: false,
      交付内容: '北岸工程包', 接收单位: '北岸项目部', 交付日期: '2026-12-10',
      登记编号: 'DATA-PKG-FIELD', 负责人: '接班人', 生效版本: '',
      附注: '本包实际用件为现场联测件 TRAN-REV-FLD，核定 1000.020 m',
    },
    {
      id: 202, status: '待确认', pending: true, abnormal: false,
      交付内容: '北岸工程包', 接收单位: '北岸项目部', 交付日期: '2026-12-10',
      登记编号: 'DATA-PKG-CTL', 负责人: '接班人', 生效版本: '',
      附注: '附入控制点复核件 TRAN-REV-CTL，核定 1000.000 m，工程控制依据',
    },
    {
      id: 203, status: '待确认', pending: true, abnormal: false,
      交付内容: '北岸现场预放样', 接收单位: '外业班组', 交付日期: '2026-12-10',
      登记编号: 'DATA-FIELD', 负责人: '接班人', 生效版本: '',
      附注: '采用现场联测件 TRAN-REV-FLD，核定 1000.020 m，联测允许差内',
    },
    {
      id: 204, status: '待确认', pending: true, abnormal: false,
      交付内容: '北岸工程包（控制件待补）', 接收单位: '北岸项目部', 交付日期: '2026-12-10',
      登记编号: 'DATA-PKG-WAIT', 负责人: '接班人', 生效版本: '', 附注: '',
    },
  ]
}

function seedAll() {
  resetRows('datum')
  resetRows('transform')
  resetRows('datapack')
  saveRows('datum', datumRows())
  saveRows('transform', transformRows())
  saveRows('datapack', datapackRows())
  return {
    datum: datumRows(),
    transform: transformRows(),
    datapack: datapackRows(),
    all: { datum: datumRows(), transform: transformRows(), datapack: datapackRows() } as Record<string, EntryRow[]>,
  }
}

describe('坐标转换基准身份复核', () => {
  beforeEach(() => {
    seedAll()
  })

  it('目标基准 DT-MISSING@9 不存在时拒绝确认并指明找不到', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 101)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(false)
    expect(review.target.status).toBe('missing')
    expect(review.errors.join('；')).toContain('DT-MISSING@9')
  })

  it('目标基准仍待确认时拒绝', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 102)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(false)
    expect(review.target.status).toBe('unconfirmed')
    expect(review.errors.join('；')).toContain('待确认')
  })

  it('两端只填同一个重名基准名称时判歧义，不得任选同名版本', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 103)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(false)
    expect(review.source.status).toBe('ambiguous')
    expect(review.target.status).toBe('ambiguous')
    const msg = review.errors.join('；')
    expect(msg).toContain('DT-N17')
    expect(msg).toContain('DT-N18')
  })

  it('两条同名不同编号的已确认定义可按编号+版本选定方向办理', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 104)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(true)
    expect(review.source.code).toBe('DT-N17')
    expect(review.source.version).toBe('第2版')
    expect(review.target.code).toBe('DT-N18')
    expect(review.target.version).toBe('第3版')
    expect(review.directionLabel).toContain('DT-N17')
    expect(review.directionLabel).toContain('DT-N18')
  })

  it('调换方向后仍用 +25 且复核映射为 1025→1000 时算出 1050 并拒绝', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 105)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(false)
    expect(review.errors.join('；')).toContain('1050')
  })

  it('参数文本仍是正向 1000→1025 时，由同方向已验收反向成果比对出方向错位', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 108)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(false)
    const msg = review.errors.join('；')
    expect(msg).toContain('方向不符')
    expect(msg).toContain('1050')
  })

  it('补核为反向 -25 后，两份已验收成果都在；默认签控制点复核件', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 109)!
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(true)
    expect(review.evidence.filter((e) => e.accepted).length).toBe(2)
    expect(review.chosenEvidence?.kind).toBe('control')
    expect(review.snapshot.实际签发用件).toContain('控制点复核件')
    expect(review.snapshot.实际签发用件).toContain('1000.000')
    expect(review.snapshot.转换方向).toContain('DT-N18')
    expect(review.snapshot.转换方向).toContain('DT-N17')
  })

  it('可以显式选择现场联测件作为本次签发用件', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = transformRows().find((r) => r.id === 109)!
    const base = reviewTransformRow(row, all)
    const fieldKey = base.evidence.find((e) => e.kind === 'field')!.key
    const review = reviewTransformRow(row, all, { evidenceKey: fieldKey })
    expect(review.ok).toBe(true)
    expect(review.chosenEvidence?.kind).toBe('field')
    expect(review.snapshot.实际签发用件).toContain('现场联测件')
    expect(review.snapshot.实际签发用件).toContain('1000.020')
  })

  it('核验时间等元数据（含日期短横）不得污染复核点数值提取', () => {
    const all = { datum: datumRows(), transform: transformRows() } as Record<string, EntryRow[]>
    const row = {
      ...transformRows().find((r) => r.id === 109)!,
      核验状态: '待补核',
      核验说明: '复核员已补核',
      核验时间: '2026-12-10 19:50:33',
      确认时间: '2026-12-10T19:50:33.000Z',
    } as EntryRow
    const review = reviewTransformRow(row, all)
    expect(review.ok).toBe(true)
    expect(review.parse.checks.some((c) => c.from === 2026)).toBe(false)
    expect(review.parse.checks).toEqual([{ from: 1025, to: 1000, raw: expect.any(String) }])
  })

  it('DT-MISSING@9 在只有示例基准时仍按“找不到”处理而非版本缺失', () => {
    const genericDatum: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: false, 基准名称: '基准定义样例3', 椭球参数: 'x', 投影方式: 'y', 登记编号: 'DATU-0003', 负责人: 'p', 生效版本: '第1版', 附注: '' },
    ]
    const row = {
      id: 401, status: '草稿', pending: true, abnormal: false,
      源坐标系: 'DATU-0003', 目标坐标系: 'DT-MISSING@9', 转换参数: '东向平移 +10 m',
      登记编号: 'TRAN-X', 负责人: '', 生效版本: '', 附注: '',
    } as EntryRow
    const review = reviewTransformRow(row, { datum: genericDatum, transform: [row] })
    expect(review.ok).toBe(false)
    expect(review.target.status).toBe('missing')
    expect(review.errors.join('；')).toContain('找不到')
    expect(review.errors.join('；')).toContain('DT-MISSING@9')
  })
})

describe('数据交付实际用件规则', () => {
  beforeEach(() => seedAll())

  it('工程包引用现场联测件时拒绝（两类成果不能互用）', () => {
    const all = { datum: datumRows(), transform: transformRows(), datapack: datapackRows() }
    const review = reviewDatapackRow(datapackRows().find((r) => r.id === 201)!, all)
    expect(review.purpose).toBe('package')
    expect(review.ok).toBe(false)
    expect(review.errors.join('；')).toContain('不能互用')
    expect(review.errors.join('；')).toContain('工程包')
  })

  it('工程包引用控制点复核件时通过', () => {
    const all = { datum: datumRows(), transform: transformRows(), datapack: datapackRows() }
    const review = reviewDatapackRow(datapackRows().find((r) => r.id === 202)!, all)
    expect(review.ok).toBe(true)
    expect(review.artifact?.kind).toBe('control')
    expect(review.snapshot['核定值(m)']).toBe('1000.000')
  })

  it('现场预放样引用现场联测件时通过', () => {
    const all = { datum: datumRows(), transform: transformRows(), datapack: datapackRows() }
    const review = reviewDatapackRow(datapackRows().find((r) => r.id === 203)!, all)
    expect(review.ok).toBe(true)
    expect(review.artifact?.kind).toBe('field')
    expect(review.snapshot['核定值(m)']).toBe('1000.020')
  })

  it('工程包在控制件缺位时保持阻塞', () => {
    const all = { datum: datumRows(), transform: transformRows(), datapack: datapackRows() }
    const review = reviewDatapackRow(datapackRows().find((r) => r.id === 204)!, all)
    expect(review.ok).toBe(false)
    expect(review.errors.join('；')).toContain('仍等控制件')
  })
})

describe('服务层确认流转与幂等', () => {
  beforeEach(() => seedAll())

  it('非法转换确认不落已确认，原单转为待补核并记录原因', () => {
    const result = runAction('transform', 101, '确认记录')
    expect(result.ok).toBe(false)
    const row = listRows('transform').find((r) => r.id === 101)!
    expect(row.status).toBe('待确认')
    expect(row['核验状态']).toBe('待补核')
    expect(String(row['核验说明'])).toContain('DT-MISSING@9')
  })

  it('合法反向单确认后写入两端依据快照，重复确认幂等', () => {
    const first = runAction('transform', 109, '确认记录')
    expect(first.ok).toBe(true)
    const row = listRows('transform').find((r) => r.id === 109)!
    expect(row.status).toBe('已确认')
    expect(row['源基准登记编号']).toBe('DT-N18')
    expect(row['源基准生效版本']).toBe('第3版')
    expect(row['目标基准登记编号']).toBe('DT-N17')
    expect(row['目标基准生效版本']).toBe('第2版')
    expect(String(row['转换方向'])).toContain('DT-N18')
    expect(String(row['参数核验'])).toContain('-25')

    const second = runAction('transform', 109, '确认记录')
    expect(second.ok).toBe(true)
    expect(second.message).toContain('只记一次')
  })

  it('交付单按用件规则确认', () => {
    const blocked = runAction('datapack', 201, '确认记录')
    expect(blocked.ok).toBe(false)
    const ok = runAction('datapack', 202, '确认记录')
    expect(ok.ok).toBe(true)
    expect(listRows('datapack').find((r) => r.id === 202)!.status).toBe('已确认')
    expect(listRows('datapack').find((r) => r.id === 201)!.status).toBe('待确认')
  })
})

describe('12000 条基准台账下的复核性能', () => {
  it('索引与复核在万级台账下保持轻量', () => {
    const bigDatum: EntryRow[] = Array.from({ length: 12000 }, (_, i) => ({
      id: i + 1,
      status: '已确认',
      pending: false,
      abnormal: false,
      基准名称: `外围基准${i}`,
      椭球参数: 'X',
      投影方式: 'Y',
      登记编号: `DT-BIG-${String(i + 1).padStart(5, '0')}`,
      负责人: 'p',
      生效版本: '第1版',
      附注: '',
    }))
    const legal: EntryRow = {
      id: 9001, status: '待确认', pending: true, abnormal: false,
      源坐标系: 'DT-BIG-00001', 目标坐标系: 'DT-BIG-00002',
      转换参数: '东向平移 +12.5 m',
      登记编号: 'TRAN-PERF', 负责人: 'p', 生效版本: '', 附注: '',
    }
    const all = { datum: bigDatum, transform: [legal] } as Record<string, EntryRow[]>
    const t0 = performance.now()
    const review = reviewTransformRow(legal, all)
    const t1 = performance.now()
    expect(review.ok).toBe(true)
    expect(review.source.code).toBe('DT-BIG-00001')
    expect(t1 - t0).toBeLessThan(200)
    // 第二次走索引缓存
    const t2 = performance.now()
    reviewTransformRow(legal, all)
    const t3 = performance.now()
    expect(t3 - t2).toBeLessThan(50)
  })
})
