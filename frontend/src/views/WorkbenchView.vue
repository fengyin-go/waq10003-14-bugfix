<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <div
      v-if="feedback"
      class="action-alert"
      :class="feedback.kind === 'ok' ? 'alert-ok' : 'alert-err'"
      data-testid="action-message"
      role="status"
    >
      {{ feedback.text }}
    </div>

    <form class="filter-bar" @submit.prevent="submitQuery">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table" :class="{ 'review-table': isTransform || isDatapack }">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th v-if="isTransform">源基准依据（登记编号·版本）</th>
          <th v-if="isTransform">目标基准依据（登记编号·版本）</th>
          <th v-if="isTransform">方向与参数核验</th>
          <th v-if="isTransform">实际签发用件</th>
          <th v-if="isDatapack">实际用件</th>
          <th v-if="isDatapack">交付用途核验</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>

          <!-- 坐标转换：源/目标实际采用基准的登记编号与生效版本分别核对 -->
          <template v-if="isTransform">
            <td class="basis-cell" :class="{ 'cell-blocked': sourceView(row).blocked }" :data-testid="`basis-source-${row.id}`">
              <template v-if="isLegacyConfirmed(row)">
                <span class="basis-raw">{{ row['源坐标系'] || '—' }}</span>
                <span class="basis-tag tag-legacy">历史已确认·按原样</span>
              </template>
              <template v-else>
                <span class="basis-code">{{ sourceView(row).code || '—' }}</span>
                <span class="basis-version">{{ sourceView(row).version || '' }}</span>
                <span class="basis-state" :class="sourceView(row).blocked ? 'state-bad' : 'state-ok'">
                  {{ sourceView(row).stateText }}
                </span>
                <span v-if="sourceView(row).blocked" class="basis-reason">{{ sourceView(row).message }}</span>
              </template>
            </td>
            <td class="basis-cell" :class="{ 'cell-blocked': targetView(row).blocked }" :data-testid="`basis-target-${row.id}`">
              <template v-if="isLegacyConfirmed(row)">
                <span class="basis-raw">{{ row['目标坐标系'] || '—' }}</span>
                <span class="basis-tag tag-legacy">历史已确认·按原样</span>
              </template>
              <template v-else>
                <span class="basis-code">{{ targetView(row).code || '—' }}</span>
                <span class="basis-version">{{ targetView(row).version || '' }}</span>
                <span class="basis-state" :class="targetView(row).blocked ? 'state-bad' : 'state-ok'">
                  {{ targetView(row).stateText }}
                </span>
                <span v-if="targetView(row).blocked" class="basis-reason">{{ targetView(row).message }}</span>
              </template>
            </td>
            <td class="param-cell" :class="{ 'cell-blocked': paramView(row).blocked }" :data-testid="`param-check-${row.id}`">
              <span class="param-direction">{{ paramView(row).direction }}</span>
              <span class="param-text">{{ paramView(row).text }}</span>
              <span v-if="paramView(row).blocked" class="basis-reason">{{ paramView(row).message }}</span>
            </td>
            <td class="issue-cell" :data-testid="`issue-evidence-${row.id}`">
              <span>{{ issueView(row) }}</span>
              <button
                v-if="transformReview(row)?.evidence?.some((e) => e.accepted)"
                class="link evidence-link"
                type="button"
                :data-testid="`choose-evidence-${row.id}`"
                @click="openSupplement(row)"
              >
                选择补核成果
              </button>
            </td>
          </template>

          <!-- 数据交付：实际用件与用途核对 -->
          <template v-else-if="isDatapack">
            <td class="basis-cell" :data-testid="`delivery-artifact-${row.id}`">
              <template v-if="deliveryReview(row)?.purpose !== 'generic'">
                <span class="basis-code">{{ deliveryArtifactView(row) }}</span>
                <span v-if="deliveryReview(row)?.artifact?.code" class="basis-version">{{ deliveryReview(row)?.artifact?.code }}</span>
                <span v-if="deliveryReview(row)?.artifact?.value" class="basis-version">核定 {{ deliveryReview(row)?.artifact?.value }} m</span>
              </template>
              <span v-else>—</span>
            </td>
            <td class="param-cell" :class="{ 'cell-blocked': !deliveryReview(row)?.ok && deliveryReview(row)?.purpose !== 'generic' }" :data-testid="`delivery-check-${row.id}`">
              <span class="param-text">{{ deliveryCheckView(row) }}</span>
            </td>
          </template>

          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="isTransform && row.status !== '已确认'"
              class="link supplement-link"
              type="button"
              :data-testid="`supplement-${row.id}`"
              @click="openSupplement(row)"
            >
              补核更正
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="totalColumns" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <datalist v-if="isTransform" id="datum-identity-list">
          <option v-for="opt in datumOptions" :key="opt.value + opt.label" :value="opt.value">{{ opt.label }}</option>
        </datalist>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input
            v-model="createValues[field]"
            :data-testid="`create-${field}`"
            :required="meta.fields.slice(0, 3).includes(field)"
            :list="isTransform && (field === '源坐标系' || field === '目标坐标系') ? 'datum-identity-list' : undefined"
            :placeholder="isTransform && (field === '源坐标系' || field === '目标坐标系') ? '可填登记编号（如 DT-N17）或基准名称；须为已确认定义' : ''"
          />
          <small v-if="isTransform && (field === '源坐标系' || field === '目标坐标系')" class="field-hint">
            确认时将分别核对该端实际采用的基准登记编号与生效版本；缺项、找不到、未确认或同名无法辨明都会退回原单补核。
          </small>
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <!-- 坐标转换原单补核：更正两端/参数并选择已验收的反向成果 -->
    <div v-if="showSupplement && supplementRow" class="modal-backdrop" data-testid="supplement-modal">
      <form class="modal" @submit.prevent="submitSupplement">
        <h3>原单补核 · {{ supplementRow['登记编号'] || `#${supplementRow.id}` }}</h3>
        <p class="supplement-tip">更正后仍从同一原单执行「确认记录」；系统会重新核对两端基准身份、方向与参数适用性。</p>
        <label v-for="field in supplementFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="supplementValues[field]" :data-testid="`supplement-${field}`" :required="true" />
        </label>
        <fieldset v-if="supplementEvidence.length" class="evidence-fieldset">
          <legend>本次签发采用的已核成果（北岸接受先签任一已核成果）</legend>
          <label
            v-for="(item, idx) in supplementEvidence"
            :key="item.key"
            class="evidence-option"
            :class="{ selected: supplementEvidenceKey === item.key }"
          >
            <input
              v-model="supplementEvidenceKey"
              type="radio"
              :value="item.key"
              :data-testid="`evidence-choice-${supplementRow.id}-${idx}`"
            />
            <span>
              <strong>{{ item.label }}</strong>
              <em v-if="item.code">编号 {{ item.code }}</em>
              <em v-if="item.certifiedValue !== undefined">核定 {{ item.certifiedValue }} m</em>
              <em>{{ item.accepted ? '已通过验收' : '尚未验收' }}</em>
            </span>
          </label>
        </fieldset>
        <div class="page-actions">
          <button class="btn" type="button" @click="showSupplement = false">取消</button>
          <button class="btn primary" data-testid="submit-supplement" type="submit" :disabled="supplementSaving">
            {{ supplementSaving ? '保存中…' : '保存补核内容' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="footer-error">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  updateEntry,
} from '@/api/local-service'
import { allRows, listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { reviewTransformRow, type TransformReview } from '@/domain/review/transform-review'
import { reviewDatapackRow, type DeliveryReview } from '@/domain/review/delivery-review'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const isTransform = meta.key === 'transform'
const isDatapack = meta.key === 'datapack'
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const feedback = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

const showSupplement = ref(false)
const supplementSaving = ref(false)
const supplementRow = ref<EntryRow | null>(null)
const supplementValues = ref<Record<string, string>>({})
const supplementFields = meta.fields.slice(0, 3)
const supplementEvidence = ref<TransformReview['evidence']>([])
const supplementEvidenceKey = ref('')
const chosenEvidenceByRow = ref<Record<number, string>>({})

const totalColumns = computed(
  () => meta.fields.length + 2 + (isTransform ? 4 : isDatapack ? 2 : 0),
)

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

/** 登记弹窗里的基准身份候选（编号/名称两种填法都给出） */
const datumOptions = computed(() => {
  if (!isTransform) return []
  const options: { value: string; label: string }[] = []
  for (const datum of listRows('datum')) {
    const code = String(datum['登记编号'] ?? '').trim()
    const name = String(datum['基准名称'] ?? '').trim()
    const version = String(datum['生效版本'] ?? '').trim()
    const status = String(datum.status ?? '').trim()
    if (code) options.push({ value: code, label: `${code} ${version}｜${name}｜${status}` })
    if (name) options.push({ value: name, label: `${name}｜${code} ${version}｜${status}` })
  }
  return options
})

/** 每行转换单的实时复核结论（基准索引按台账数组引用记忆化） */
const transformReviews = computed<Map<number, TransformReview>>(() => {
  const map = new Map<number, TransformReview>()
  if (!isTransform) return map
  const all = allRows()
  for (const row of rows.value) {
    map.set(Number(row.id), reviewTransformRow(row, all, {
      evidenceKey: chosenEvidenceByRow.value[Number(row.id)],
    }))
  }
  return map
})

const deliveryReviews = computed<Map<number, DeliveryReview>>(() => {
  const map = new Map<number, DeliveryReview>()
  if (!isDatapack) return map
  const all = allRows()
  for (const row of rows.value) {
    map.set(Number(row.id), reviewDatapackRow(row, all))
  }
  return map
})

function transformReview(row: EntryRow): TransformReview | undefined {
  return transformReviews.value.get(Number(row.id))
}
function deliveryReview(row: EntryRow): DeliveryReview | undefined {
  return deliveryReviews.value.get(Number(row.id))
}

function isLegacyConfirmed(row: EntryRow): boolean {
  return String(row.status) === '已确认' && !row['签发编号']
}

interface EndView {
  code: string
  version: string
  stateText: string
  message: string
  blocked: boolean
}

function endView(row: EntryRow, side: 'source' | 'target'): EndView {
  const review = transformReview(row)
  const end = side === 'source' ? review?.source : review?.target
  const snapshotCode = side === 'source' ? row['源基准登记编号'] : row['目标基准登记编号']
  const snapshotVersion = side === 'source' ? row['源基准生效版本'] : row['目标基准生效版本']
  if (String(row.status) === '已确认' && row['签发编号']) {
    return {
      code: String(snapshotCode ?? end?.code ?? ''),
      version: String(snapshotVersion ?? end?.version ?? ''),
      stateText: '已核对确认',
      message: '',
      blocked: false,
    }
  }
  if (!end) return { code: '', version: '', stateText: '', message: '', blocked: false }
  if (end.status === 'ok') {
    return { code: end.code ?? '', version: end.version ?? '', stateText: '已确认', message: '', blocked: false }
  }
  const stateText = end.status === 'missing' ? '找不到' : end.status === 'unconfirmed' ? '未确认' : end.status === 'ambiguous' ? '同名歧义' : '缺项'
  return { code: end.code ?? '', version: end.version ?? '', stateText, message: end.message, blocked: true }
}

function sourceView(row: EntryRow): EndView {
  return endView(row, 'source')
}
function targetView(row: EntryRow): EndView {
  return endView(row, 'target')
}

interface ParamView {
  direction: string
  text: string
  message: string
  blocked: boolean
}

function paramView(row: EntryRow): ParamView {
  const review = transformReview(row)
  if (String(row.status) === '已确认' && row['签发编号']) {
    return {
      direction: String(row['转换方向'] ?? review?.directionLabel ?? ''),
      text: String(row['参数核验'] ?? ''),
      message: '',
      blocked: false,
    }
  }
  const blocked = (review?.parameterMessages.length ?? 0) > 0 || !review?.ok
  return {
    direction: review?.directionLabel ?? '',
    text: review?.snapshot.参数核验 ?? String(row['转换参数'] ?? ''),
    message: review?.errors.join('；') ?? '',
    blocked,
  }
}

function issueView(row: EntryRow): string {
  if (String(row.status) === '已确认') {
    return String(row['实际签发用件'] ?? '本单核验通过')
  }
  const review = transformReview(row)
  if (review?.chosenEvidence) return review.snapshot.实际签发用件
  if (review?.ok) return '本单核验通过（未指定外部成果）'
  return '待补核'
}

function deliveryArtifactView(row: EntryRow): string {
  const review = deliveryReview(row)
  if (!review || review.purpose === 'generic') return ''
  const kind = review.artifact?.kind === 'control' ? '控制点复核件'
    : review.artifact?.kind === 'field' ? '现场联测件'
      : String(row['实际用件类别'] ?? review.artifact?.label ?? '')
  const code = review.artifact?.code ?? String(row['实际用件编号'] ?? '')
  return [kind, code].filter(Boolean).join(' ')
}

function deliveryCheckView(row: EntryRow): string {
  const review = deliveryReview(row)
  if (!review) return ''
  if (String(row.status) === '已确认' && row['交付用途核验']) return String(row['交付用途核验'])
  return review.snapshot['交付用途核验'] || ''
}

function resetFilters() {
  filters.value = {}
  feedback.value = null
  errorMessage.value = ''
  void reload()
}

function submitQuery() {
  feedback.value = null
  errorMessage.value = ''
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  feedback.value = null
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

function openSupplement(row: EntryRow) {
  supplementRow.value = row
  supplementValues.value = Object.fromEntries(meta.fields.map((field) => [field, String(row[field] ?? '')]))
  const review = transformReview(row)
  supplementEvidence.value = review?.evidence ?? []
  supplementEvidenceKey.value = chosenEvidenceByRow.value[Number(row.id)] ?? review?.chosenEvidence?.key ?? ''
  feedback.value = null
  errorMessage.value = ''
  showSupplement.value = true
}

async function submitSupplement() {
  if (!supplementRow.value) return
  supplementSaving.value = true
  errorMessage.value = ''
  try {
    const result = await updateEntry(meta.key, Number(supplementRow.value.id), supplementValues.value)
    if (!result.ok) throw new Error(result.message)
    if (supplementEvidenceKey.value) {
      chosenEvidenceByRow.value = {
        ...chosenEvidenceByRow.value,
        [Number(supplementRow.value.id)]: supplementEvidenceKey.value,
      }
    }
    showSupplement.value = false
    await reload()
    feedback.value = { kind: 'ok', text: result.message }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '补核保存失败'
  } finally {
    supplementSaving.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  feedback.value = null
  try {
    const options = isTransform && action === '确认记录' && chosenEvidenceByRow.value[Number(row.id)]
      ? { evidenceKey: chosenEvidenceByRow.value[Number(row.id)] }
      : {}
    const result = await applyAction(meta.key, Number(row.id), action, options)
    if (!result.ok) {
      errorMessage.value = result.message
      feedback.value = { kind: 'err', text: result.message }
    } else {
      feedback.value = { kind: 'ok', text: result.message }
    }
    // 无论成败都重新读取：失败时服务端已把原单置为待补核并落盘原因
    await reload()
  } catch (error) {
    const message = error instanceof Error ? error.message : '操作失败'
    errorMessage.value = message
    feedback.value = { kind: 'err', text: message }
    await reload().catch(() => undefined)
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>

<style scoped>
.action-alert {
  margin: 10px 0 12px;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.6;
  border: 1px solid;
}
.alert-ok { background: #ecfdf3; border-color: #7bd3a0; color: #16503a; }
.alert-err { background: #fef3f2; border-color: #f0a9a0; color: #b42318; }
.basis-cell { min-width: 13em; max-width: 26em; vertical-align: top; }
.basis-code { display: block; font-family: 'IBM Plex Mono', monospace; font-weight: 700; color: #173c32; }
.basis-version { display: inline-block; margin-left: 6px; color: #50665e; font-size: 12px; }
.basis-state { display: inline-block; margin-top: 2px; font-size: 12px; padding: 1px 8px; border-radius: 999px; }
.state-ok { background: #e6f4ea; color: #1e6b3a; }
.state-bad { background: #fde7e4; color: #b42318; }
.basis-reason { display: block; margin-top: 4px; color: #b42318; font-size: 12px; line-height: 1.5; }
.basis-raw { display: block; font-weight: 600; }
.basis-tag { display: inline-block; margin-top: 2px; font-size: 12px; padding: 1px 8px; border-radius: 999px; background: #eef2f7; color: #50665e; }
.param-cell { min-width: 16em; max-width: 30em; vertical-align: top; }
.param-direction { display: block; font-weight: 600; color: #192e27; }
.param-text { display: block; margin-top: 2px; color: #344e40; }
.issue-cell { min-width: 12em; max-width: 22em; vertical-align: top; }
.evidence-link { display: block; margin-top: 4px; font-size: 12px; }
.supplement-link { margin-left: 10px; color: #8a5a12; }
.cell-blocked { background: #fff7f6; }
.field-hint { display: block; margin-top: 4px; color: #6b7f76; font-size: 12px; line-height: 1.5; }
.supplement-tip { color: #50665e; font-size: 13px; line-height: 1.6; margin: 0 0 12px; }
.evidence-fieldset { border: 1px solid #cfdbd5; border-radius: 8px; padding: 10px 12px; margin: 6px 0 12px; }
.evidence-fieldset legend { font-size: 13px; font-weight: 700; color: #344e40; padding: 0 6px; }
.evidence-option { display: flex; gap: 8px; align-items: flex-start; padding: 8px; border-radius: 6px; cursor: pointer; }
.evidence-option.selected { background: #e6ede7; }
.evidence-option strong { display: block; font-size: 13px; }
.evidence-option em { display: inline-block; margin-right: 10px; font-style: normal; font-size: 12px; color: #50665e; }
</style>
