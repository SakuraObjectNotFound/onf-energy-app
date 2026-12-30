<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import AboutProject from './AboutProject.vue'
import StationNews from './shift/StationNews.vue'
import OfflinePack from './shift/OfflinePack.vue'
import ShiftDesk from './shift/ShiftDesk.vue'
import {clearQuestions,mask} from './shift/planner'
import { Sparkles } from 'lucide-vue-next'
import type { Jump } from './shift/analysis'
import { author, license } from '../package.json'

const markUrl = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href
import { computed, nextTick, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import {
  AlertTriangle, Bell, BatteryCharging, Check, ChevronDown, ChevronRight, ClipboardList,
  Cpu, Gauge, LoaderCircle, RefreshCw, Settings2, Sun, Thermometer, Unplug, X
} from 'lucide-vue-next'
import { connect, native, ServiceError, StationUnavailable, type Alert, type AlarmFilter, type Inspection, type Sample, type Station } from './service'
import { ackBlock, draftKey, marketLink, mayAck, shortStation, stationHash, stationRoute, validNote } from './policy'
import { example } from './example'
import { activeAlarm, alarmBook, durationText, latestStorage, sampleWarning, stationClock } from './inspection'

const about = ref<InstanceType<typeof AboutProject>>()
const reconnectAs=ref<'a'|'b'|''>('')
const profile=ref<'a'|'b'>(sessionStorage.getItem('onf:profile')==='b'?'b':'a')
function switchProfile(e:Event){
 const el=e.target as HTMLSelectElement
 if(shiftDesk.value?.editing()||!canDiscard()||!confirm('切换巡站演示身份？未保存的个人草稿会清除。')){el.value=profile.value;return}
 forgetSession()
 profile.value=el.value==='b'?'b':'a'
 sessionStorage.setItem('onf:profile',profile.value)
}
const shiftDesk=ref<InstanceType<typeof ShiftDesk>>()
const tabs = [
  { name: '巡站', icon: Gauge }, { name: '告警', icon: Bell }, { name: '交易', icon: ClipboardList }, { name: 'AI 巡站', icon: Sparkles }
]
const initial = stationRoute(location.hash)
// 当前会话按站记住选中的交割日，刷新时从已核验站号的链接恢复。
const daysByStation = new Map<number, string>()
type Bill = Pick<Inspection, 'date' | 'dates' | 'recentOnly' | 'revision'>
const bills = new Map<string, { bill: Bill; time: number }>()
const billKey = (station: number, date: string) => station + '/' + date
const billTime = ref<number>()
const book = alarmBook()
const pageCount = ref(1)
if (initial.station && initial.date) daysByStation.set(initial.station, initial.date)
const dutyAvailable=!!document.querySelector('meta[name="onf-duty"]')
const tab = ref(new URLSearchParams(location.hash.slice(1)).has('tab') ? (!dutyAvailable&&initial.tab===3?0:initial.tab) : dutyAvailable?3:0)
const data = shallowRef<Inspection>()
const offline = ref(false)
const pending = ref(false)
const sending = ref(false)
const target = ref<number | null | undefined>(initial.station)
const choices = shallowRef<Station[]>([])
const stationInfo = ref<HTMLDialogElement>()
const selectedStation = computed(() => data.value?.stations.find(s => s.id === target.value) || data.value?.station)
const marketPending = ref(false)
const marketError = ref('')
let readings: AbortController | undefined
let market: AbortController | undefined
const error = ref('')
const notice = ref('')
const settings = ref<HTMLDialogElement>()
const connectError = ref('')
const errorField = ref<'address' | 'token' | 'station'>('address')
const connecting = ref(false)
const candidateStations = shallowRef<Station[]>([])
const candidateId = ref<number>()
let attempt: AbortController | undefined
const disconnected = ref(!navigator.onLine)
const needsSync = ref(false)
const lastSync = ref<number>()
const stale = computed(() => !offline.value && (disconnected.value || needsSync.value))
const ackDialog = ref<HTMLDialogElement>()
const address = ref('')
const token = ref('')
const record = shallowRef<Alert>()
const recordStation = ref<number>()
const note = ref('')
const checked = ref(false)
const closingDraft = ref(false)
const feedback = ref('')
const noteBox = ref<HTMLTextAreaElement>()
const dayInput = ref('')
const draftNotes = reactive(new Map<string, { station: number; item: Alert; text: string }>())
const hiddenDrafts = computed(() => {
  const d = data.value
  return d ? [...draftNotes.values()].filter(row => row.station === d.station.id &&
    !d.alerts.some(a => draftKey(row.station, a) === draftKey(row.station, row.item))) : []
})
const draftOnly = ref(false)
const identity = (a: Inspection['account']) => a.actor && JSON.stringify([a.tenant, a.actor, a.demo])
let actor: string | undefined
const inspected = ref<Alert>()
const ackResult = computed(() => {
  const active = record.value
  if (!active || !data.value) return
  return data.value.alerts.find(a => a.id === active.id) || inspected.value
})
const ackWarning = computed(() => {
  if (!record.value || recordStation.value === undefined) return ''
  if (sending.value) return '正在提交处置记录…'
  if (pending.value) return '正在重新核对站点和告警…'
  if (!data.value) return error.value || '无法核验原告警，请保留备注并重新连接。'
  if (error.value) return error.value
  if (stale.value) return '网络待核对，重新同步后才能提交。'
  return ackBlock(recordStation.value, record.value, {
    ...data.value, alerts: ackResult.value ? [ackResult.value] : []
  })
})
let client: ReturnType<typeof connect> | undefined
let generation = 0

const now = ref(Date.now())
let timer: number | undefined
let paused = true
let recheck = false
const mode = computed(() => offline.value ? '离线样例 · 只读' : disconnected.value ? '已离线'
  : pending.value ? '正在核对' : !data.value ? '未连接' : needsSync.value ? '待同步'
  : data.value.account.demo ? '模拟回放' : '在线巡站')
const role = computed(() => ({ operator: '运营员', viewer: '只读', inspector: '巡检员' } as Record<string, string>)[data.value?.account.role || ''] || '只读')
const paging = computed(() => data.value?.paging)
const hasNext = computed(() => paging.value?.hasMore ?? (paging.value?.page ?? 1) < pageCount.value)
const newAlerts = computed(() => (paging.value?.latestId ?? 0) > (paging.value?.maxId ?? Infinity))
const activeCount = computed(() => paging.value?.active ?? data.value?.alerts.filter(activeAlarm).length ?? 0)
const pendingCount = computed(() => paging.value?.pending ?? data.value?.alerts.filter(item => !item.ackMs).length ?? 0)
const devices = computed(() => {
  const samples = new Map(data.value?.samples.map(s => [s.deviceCode, s]))
  return data.value?.devices.map(d => ({ ...d, sample: samples.get(d.code) })) || []
})
const battery = computed(() => latestStorage(devices.value))
// 仅忽略演示日的固定采样，用户后来录入的测点仍按实际时间判断。
const replayStart = Date.parse('2026-08-21T00:00:00+08:00')
const replaySample = (ts: number) => data.value?.account.demo && ts >= replayStart && ts < replayStart + 86_400_000
const replay = computed(() => tab.value !== 2 && !!data.value?.samples.length &&
  data.value.samples.every(s => replaySample(s.ts)) &&
  (tab.value !== 1 || data.value.alerts.every(a => replaySample(a.openedMs) && (!a.recoveredMs || replaySample(a.recoveredMs)))))
function sampleLabel(ts: number) {
  if (!data.value?.account.demo || replay.value || offline.value) return ''
  return replaySample(ts) ? '回放样例 · ' : '新增采样 · '
}
const warning = (ts: number) => offline.value || replaySample(ts) ? '' : sampleWarning(ts, now.value)
const batteryWarning = computed(() => battery.value?.sample ? warning(battery.value.sample.ts) : '')
const soc = computed(() => battery.value?.sample?.soc)
const kw = computed(() => battery.value?.sample?.powerKw)
const trade = computed(() => data.value?.revision)
const detailsLink = computed(() => !data.value || !trade.value || offline.value || stale.value ? '' :
  marketLink(new URL(location.href), client?.origin, data.value.station.id, data.value.date, trade.value.meta.version))
const amount = (n: number) => n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const clock = computed(() => stationClock(selectedStation.value?.zone ?? ''))
const when = (ts: number) => clock.value.format(ts)
const fmt = (n: number | null | undefined, digits = 2) => n == null ? '—' :
  n.toLocaleString('zh-CN', { maximumFractionDigits: digits })
const powerText = computed(() => fmt(kw.value == null ? null : Math.abs(kw.value), 6))
const keyName = (rule: string) => rule === 'HIGH_TEMP' ? '温度偏高' : rule === 'LOW_SOC' ? '荷电状态偏低' : rule
const kinds: Record<string, typeof Cpu> = { ESS: BatteryCharging, BMS: Thermometer, PV: Sun, METER: Gauge }
function fields(s: Sample) {
  return [
    ['储能', s.powerKw, 'kW'], ['SOC', s.soc, '%'], ['温度', s.temperatureC, '°C'],
    ['光伏', s.pvKw, 'kW'], ['负荷', s.loadKw, 'kW'], ['电网', s.gridKw, 'kW']
  ].filter(([, value]) => value != null).map(([k, v, unit]) => k + ' ' + fmt(v as number, 6) + ' ' + unit)
}
function forgetSession() {
  clearQuestions()
  daysByStation.clear()
  draftNotes.clear()
  bills.clear()
  actor = undefined
}
function reset(retain = false) {
  ++generation
  if (!retain) forgetSession()
  book.clear()
  billTime.value = undefined
  dayInput.value = ''
  cancelAttempt()
  readings?.abort()
  stopMarket()
  sending.value = recheck = false
  target.value = undefined
  choices.value = []
  lastSync.value = undefined
  needsSync.value = false
  client = undefined
  data.value = undefined
  pending.value = false
  offline.value = false
  error.value = notice.value = note.value = token.value = ''
  record.value = undefined
  settings.value?.close()
  ackDialog.value?.close()
  stationInfo.value?.close()
}
function canDiscard() {
  return !draftNotes.size || window.confirm('将清除本次会话的 ' + draftNotes.size + ' 份告警草稿。确定继续？')
}
function disconnect() {
  if (!canDiscard()) return false
  try{for(const k of Object.keys(localStorage))if(k.startsWith('onf:pack:'))localStorage.removeItem(k)}catch{}
  reset()
  if (!native) {
    sessionStorage.removeItem('onf:profile')
    sessionStorage.setItem('onf:disconnected','1')
    profile.value='a'
    history.replaceState(null, '', location.pathname + location.search)
  }
  tab.value = 0
  return true
}
function localExample() {
  if (!disconnect()) return
  offline.value = true
  data.value = example()
}
function setup() {
  reconnectAs.value=''
  address.value = client?.origin && client.origin !== location.origin ? client.origin : ''
  token.value = ''
  clearCandidate()
  settings.value?.showModal()
}
function clearCandidate() {
  connectError.value = ''
  candidateStations.value = []
  candidateId.value = undefined
}
function cancelAttempt() {
  attempt?.abort()
  connecting.value = false
  token.value = ''
  clearCandidate()
}
async function begin() {
  if (connecting.value || sending.value) return
  connectError.value = ''
  const controller = attempt = new AbortController()
  connecting.value = true
  try {
    // 先验证新连接。失败或取消时，原来的站点、令牌和操作状态都保留。
    const candidate = connect(address.value, token.value)
    const sameSource = candidate.origin === (client?.origin || location.origin)
    const result = await candidate.load(candidateId.value ?? (sameSource ? target.value : undefined), controller.signal)
    if (controller.signal.aborted || !settings.value?.open) return
    const retain = sameSource && !!actor && actor === identity(result.account)
    if (!retain && !canDiscard()) return
    const chosen=!client&&dutyAvailable&&candidate.origin===location.origin&&result.account.demo?reconnectAs.value:''
    reset(retain)
    if(chosen){profile.value=chosen;sessionStorage.setItem('onf:profile',chosen)}
    sessionStorage.removeItem('onf:disconnected')
    client = candidate
    if (!sameSource) tab.value = 0
    actor = identity(result.account)
    pageCount.value = book.update(result, true)
    data.value = withBill(result)
    target.value = result.station.id
    synced()
    if (tab.value === 2) void readMarket()
    window.scrollTo(0, 0)
  } catch (cause) {
    if (controller.signal.aborted) return
    clearCandidate()
    connectError.value = (cause as Error).message
    if (cause instanceof StationUnavailable) {
      candidateStations.value = cause.stations
      errorField.value = 'station'
    } else {
      const denied = cause instanceof ServiceError && [401, 403].includes(cause.status)
      errorField.value = denied || connectError.value.includes('令牌') ? 'token' : 'address'
    }
  } finally {
    if (attempt === controller) {
      connecting.value = false
      await nextTick()
      if (!controller.signal.aborted && connectError.value && settings.value?.open) {
        const field = settings.value.querySelector<HTMLElement>('[data-field="' + errorField.value + '"]')
        field?.querySelector<HTMLElement>('input,select')?.focus({ preventScroll: true })
        field?.scrollIntoView({ block: 'center' })
      }
    }
  }
}
function syncHash() {
  if (native || !data.value || offline.value || pending.value) return
  const id = data.value.station.id
  const hash = client?.origin === location.origin ? stationHash(id, tab.value, daysByStation.get(id)) : ''
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash)
}
function synced() {
  lastSync.value = now.value = Date.now()
  needsSync.value = false
  choices.value = []
  syncHash()
}
function onHashChange() {
  if (native || client?.origin !== location.origin) return
  if (sending.value || ackDialog.value?.open || shiftDesk.value?.editing() || (stale.value && data.value)) {
    syncHash()
    return
  }
  const route = stationRoute(location.hash)
  if (route.station && route.date) daysByStation.set(route.station, route.date)
  ackDialog.value?.close()
  stationInfo.value?.close()
  settings.value?.close()
  tab.value = !dutyAvailable&&route.tab===3?0:route.tab
  target.value = route.station
  void refresh(route.station)
}
function networkChange() {
  disconnected.value = !navigator.onLine
  if (!client) return
  needsSync.value = true
  uncheck('网络发生变化')
  if (disconnected.value) {
    if (data.value?.date) daysByStation.set(data.value.station.id, data.value.date)
    stopMarket()
    if (data.value && !sending.value) {
      ++generation
      readings?.abort()
      pending.value = false
      target.value = data.value.station.id
      syncHash()
    }
  }
  if (!disconnected.value && !paused && !sending.value) void refresh()
}
function stopMarket() {
  market?.abort()
  marketPending.value = false
  marketError.value = ''
}
// 仅限当前身份的内存快照。设备刷新不会刷新账单的同步时间。
function withBill(result: Inspection) {
  const id = result.station.id
  const stored = bills.get(billKey(id, daysByStation.get(id) ?? ''))
  billTime.value = stored?.time
  return stored ? { ...result, ...stored.bill } : result
}
async function readMarket(selected?: string) {
  const current = data.value
  if (!client || !current || tab.value !== 2 || paused || pending.value || stale.value) return
  const id = current.station.id
  const date = selected || daysByStation.get(id) || ''
  // 读取完成前不切换书签，避免中途离开后旧金额挂在新日期下。
  dayInput.value = date === 'invalid' ? '' : date
  stopMarket()
  market = new AbortController()
  const { signal } = market
  marketPending.value = true
  try {
    const result = await client.market(id, date, signal)
    if (!signal.aborted && data.value === current) {
      data.value = { ...current, ...result }
      billTime.value = Date.now()
      const key = billKey(id, result.date)
      if (result.revision) bills.set(key, { bill: result, time: billTime.value })
      else bills.delete(key)
      if (result.date) daysByStation.set(id, result.date)
      dayInput.value = result.date === 'invalid' ? '' : result.date
      syncHash()
    }
  } catch (cause) {
    if (signal.aborted || data.value !== current) return
    if (cause instanceof ServiceError && [401, 403].includes(cause.status)) {
      bills.clear()
      data.value = undefined
      error.value = cause.message
    } else {
      // 重试时保留交割日，清除旧账单。
      if (date) daysByStation.set(id, date)
      syncHash()
      data.value = { ...current, dates: [], date, revision: null }
      marketError.value = (cause as Error).message
    }
  } finally {
    if (!signal.aborted) marketPending.value = false
  }
}
async function refresh(station = target.value,
    ack?: { item: Alert; note: string },
    listing?: { filter: AlarmFilter; page: number; restart?: boolean }, review = false) {
  if (!client || sending.value || paused) return
  const api = client
  const id = ++generation
  const current = data.value
  const sameStation = current && station === current.station.id
  const request = listing ?? (sameStation ? current.paging : undefined)
  const restart = !!listing?.restart || !sameStation || request?.filter !== current.paging?.filter
  const cursor = restart ? undefined : book.cursor(request?.page ?? 1)
  let focus: number | undefined
  readings?.abort()
  stopMarket()
  readings = new AbortController()
  const { signal } = readings
  target.value = station
  pending.value = true
  error.value = notice.value = ''
  let confirmed = false
  try {
    if (ack && current && station === current.station.id) {
      sending.value = true
      await api.acknowledge(station, ack.item.id, ack.note, ack.item.recoveredMs)
      if (generation !== id) return
      confirmed = true
      draftNotes.delete(draftKey(station, ack.item))
      ackDialog.value?.close()
      sending.value = false
      if (paused || recheck) return
      const status = await api.status(station, signal, request?.filter, request?.page, cursor)
      if (generation !== id) return
      pageCount.value = book.update(status, restart)
      const index = current.alerts.findIndex(a => a.id === ack.item.id)
      focus = status.alerts[Math.min(index, status.alerts.length - 1)]?.id
      data.value = { ...current, ...status }
      notice.value = '确认记录已提交，告警恢复状态由后续遥测决定。'
    } else {
      const result = await api.load(station, signal, request?.filter, request?.page, cursor)
      if (generation !== id) return
      const changed = actor !== undefined && actor !== identity(result.account)
      if (changed) {
        forgetSession()
        ackDialog.value?.close()
        notice.value = '账号已变更，原会话草稿已清除。'
      } else if (current && current.account.role !== result.account.role) uncheck('账号权限发生变化')
      actor = identity(result.account)
      const original = record.value
      inspected.value = undefined
      if (!changed && original && recordStation.value === result.station.id) {
        // 列表翻页或状态变化后，通过编号核实原告警。
        const latest = result.alerts.find(a => a.id === original.id) ??
          await api.incident(result.station.id, original.id, signal)
        if (generation !== id) return
        if (record.value === original) {
          inspected.value = latest
          if (latest.ackMs || original.recoveredMs !== latest.recoveredMs) {
            uncheck('告警状态发生变化')
            if (review && draftKey(result.station.id, original) === draftKey(result.station.id, latest)) {
              record.value = latest
              feedback.value = '状态已更新，请重新核对。'
            }
          } else if (review) {
            uncheck('已重新读取')
            feedback.value = '已重新读取，请核对后提交。'
          }
        }
      }
      pageCount.value = book.update(result, changed || restart)
      data.value = withBill(result)
      target.value = result.station.id
    }
    synced()
    if (!listing && !ack) window.scrollTo(0, 0)
  } catch (cause) {
    if (generation !== id) return
    readings.abort()
    uncheck('同步失败')
    choices.value = cause instanceof StationUnavailable ? cause.stations : []
    const temporary = !(cause instanceof StationUnavailable) &&
      (!(cause instanceof ServiceError) || [408, 409, 429].includes(cause.status) || cause.status >= 500)
    if (!confirmed && current && temporary) {
      data.value = current
      target.value = current.station.id
      needsSync.value = true
    } else {
      bills.clear()
      data.value = undefined
    }
    error.value = ack && cause instanceof ServiceError && cause.status === 409
      ? '告警已更新，请重新核对后再操作。'
      : (confirmed ? '已提交，最新状态读取失败。' : ack ? '无法核实结果，请重新核对。' : '') + (cause as Error).message
  } finally {
    if (id === generation) {
      pending.value = paused
      sending.value = false
      syncHash()
      if (recheck && !paused) {
        recheck = false
        void refresh()
      } else if (!paused && tab.value === 2) {
        void readMarket()
      }
      if (!paused && tab.value === 1 && (listing || confirmed)) {
        await nextTick()
        if (id === generation) document.querySelector(focus ? '#incident-' + focus : '.alarm-filter')
          ?.scrollIntoView({ block: focus ? 'center' : 'start' })
      }
    }
  }
}
const isLocalDemo = () => dutyAvailable && !!data.value?.account.demo && !offline.value && client?.origin === location.origin
function fromShift(q:Jump) {
  if(!data.value||pending.value||sending.value||stale.value)return
  if(q.tool==='switch'&&q.site){void refresh(q.site);return}
  if(q.tool==='ack'){
    const a=data.value.alerts.find(x=>x.id===q.alert&&x.deviceCode===q.code)
    if(a&&mayAck(data.value.account.role,offline.value,a.ackMs)){ask(a);return}
    tab.value=1;changePage(1,'pending');return
  }
  if(q.tool==='market'&&q.day)daysByStation.set(data.value.station.id,q.day)
  tab.value=q.tool==='market'?2:q.tool==='incidents'?1:0
}
function selectStation(e: Event) {
  if (data.value && stale.value) return
  void refresh(Number((e.target as HTMLSelectElement).value))
}
function changePage(page: number, filter = paging.value?.filter || 'all') {
  if (!data.value || !Number.isInteger(page) || page < 1 || page > pageCount.value || stale.value || pending.value) return
  void refresh(data.value.station.id, undefined, { page, filter })
}
function reload() {
  const page = paging.value
  void refresh(target.value, undefined, page ? { page: 1, filter: page.filter, restart: true } : undefined)
}
function recheckAlert() {
  if (recordStation.value === undefined) return
  uncheck('正在重查')
  void refresh(recordStation.value, undefined, undefined, true)
}
function ask(item: Alert, viewOnly = false) {
  if (!data.value || stale.value || pending.value) return
  recordStation.value = data.value.station.id
  record.value = item
  draftOnly.value = viewOnly
  note.value = draftNotes.get(draftKey(recordStation.value, item))?.text ?? ''
  feedback.value = !viewOnly && note.value ? '已恢复本次会话草稿，请重新核对。' : ''
  checked.value = false
  ackDialog.value?.showModal()
}
function uncheck(reason: string) {
  if (checked.value) feedback.value = reason + '，请重新核对。'
  checked.value = false
}
function editNote(e: Event) {
  const value = (e.target as HTMLTextAreaElement).value
  if (recordStation.value === undefined || !record.value || sending.value || draftOnly.value || ackResult.value?.ackMs) return
  if (value !== note.value) uncheck('处置记录已修改')
  note.value = value
  const key = draftKey(recordStation.value, record.value)
  if (value.trim()) draftNotes.set(key, { station: recordStation.value, item: record.value, text: value })
  else draftNotes.delete(key)
}
async function copyDraft() {
  const original = record.value
  try {
    await navigator.clipboard.writeText(note.value)
    if (original === record.value) feedback.value = '草稿已复制。'
  } catch {
    if (original !== record.value) return
    noteBox.value?.select()
    feedback.value = '请手动复制选中的文字。'
  }
}
function requestClose() {
  if (sending.value) return
  if (draftOnly.value || ackResult.value?.ackMs) { ackDialog.value?.close(); return }
  if (note.value.trim()) closingDraft.value = !closingDraft.value
  else ackDialog.value?.close()
}
function closeDraft(discard: boolean) {
  if (sending.value || !record.value || recordStation.value === undefined) return
  if (discard) draftNotes.delete(draftKey(recordStation.value, record.value))
  ackDialog.value?.close()
}
function discardSaved() {
  if (window.confirm('删除这份本地草稿？已提交的处置记录不受影响。')) closeDraft(true)
}
const originLabel=computed(()=>isLocalDemo()?'〔手机巡站 '+profile.value.toUpperCase()+' · 演示〕':'')
const safeNote=computed(()=>validNote(note.value)&&note.value.length+originLabel.value.length<=300&&mask(note.value)===note.value)
function acknowledge() {
  const item = record.value
  const d = data.value
  if (!d || !item || draftOnly.value || pending.value || sending.value || offline.value || ackWarning.value ||
      closingDraft.value || !checked.value || !safeNote.value) return
  void refresh(d.station.id, { item, note: originLabel.value+note.value })
}
function clearAck() {
  record.value = inspected.value = undefined
  recordStation.value = undefined
  checked.value = closingDraft.value = draftOnly.value = false
  note.value = feedback.value = ''
}
function protectDraft(event: BeforeUnloadEvent) {
  if (draftNotes.size || sending.value) {
    event.preventDefault()
    event.returnValue = true
  }
}
function unavailable() {
  notice.value = '当前浏览器未能安装离线资源。'
}
watch(tab, () => {
  notice.value = ''
  syncHash()
  if (tab.value === 2) void readMarket()
  else stopMarket()
  window.scrollTo(0, 0)
})
function visibility() {
  const hidden = document.hidden || (native && !!(window as Window & { roundsPaused?: boolean }).roundsPaused)
  if (paused === hidden) return
  paused = hidden
  window.clearInterval(timer)
  if (paused) {
    stopMarket()
    recheck = false
    if (!sending.value) {
      ++generation
      readings?.abort()
      pending.value = !!client
    }
    return
  }
  now.value = Date.now()
  timer = window.setInterval(() => { now.value = Date.now() }, 15_000)
  if (client) {
    if (sending.value) recheck = true
    else if (disconnected.value && data.value) {
      pending.value = false
      needsSync.value = true
    } else void refresh()
  }
}
window.addEventListener('beforeunload', protectDraft)
document.addEventListener('visibilitychange', visibility)
window.addEventListener('hashchange', onHashChange)
window.addEventListener('offline', networkChange)
window.addEventListener('online', networkChange)
if (native) window.addEventListener('rounds-visibility', visibility)
visibility()
const leavePage = () => reset()
window.addEventListener('pagehide', leavePage)
document.addEventListener('offline-unavailable', unavailable)
onUnmounted(() => {
  reset()
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', visibility)
  window.removeEventListener('hashchange', onHashChange)
  window.removeEventListener('offline', networkChange)
  window.removeEventListener('online', networkChange)
  window.removeEventListener('rounds-visibility', visibility)
  window.removeEventListener('beforeunload', protectDraft)
  window.removeEventListener('pagehide', leavePage)
  document.removeEventListener('offline-unavailable', unavailable)
})
if (native) localExample()
else if (sessionStorage.getItem('onf:disconnected')!=='1') {
  try {
    client = connect('', '')
    void refresh()
  } catch (cause) {
    error.value = (cause as Error).message
  }
}
</script>

<template>
  <header>
    <button type="button" class="project-name" title="关于 ONF Energy" aria-label="关于 ONF Energy" @click="about?.open()">
      <img :src="markUrl" width="31" height="31" alt=""/>
      <b translate="no">ONF 储能</b>
    </button>
    <span class="mode" :class="{ muted: !data }">{{ mode }}</span>
    <button class="icon" aria-label="连接设置" @click="setup" :disabled="pending"><Settings2/></button>
  </header>
  <main v-if="data && selectedStation" class="inspection">
    <div class="panels" :class="{'shift-panels':tab===3}">
    <div class="station-panel" :class="{compactAI:tab===3}">
    <div class="station">
      <div class="site-name">
        <div class="station-name">
          <h1 :aria-label="selectedStation.name" :title="selectedStation.name">{{ shortStation(selectedStation.name) }} <ChevronDown v-if="data.stations.length > 1" :size="18" /></h1>
          <select v-if="data.stations.length > 1" aria-label="切换站点" :value="selectedStation.id" @change="selectStation" :disabled="sending || stale">
            <option v-for="s in data.stations" :key="s.id" :value="s.id">#{{ s.id }} · {{ shortStation(s.name) }}</option>
          </select>
        </div>
        <p>{{ fmt(selectedStation.powerKw, 6) }} kW / {{ fmt(selectedStation.capacityKwh, 6) }} kWh · {{ clock.zone }}</p>
      </div>
      <button class="station-number" :aria-label="'查看电站全称，站号 ' + selectedStation.id" @click="stationInfo?.showModal()">
        #{{ selectedStation.id }}<span>全称</span>
      </button>
      <button v-if="!offline" class="icon refresh" aria-label="刷新" @click="reload" :disabled="pending">
        <RefreshCw :class="{ spin: pending }" :size="18"/>
      </button>
    </div>
    <div v-if="!offline" class="sync" role="status">
      <p v-if="stale" class="time-warning">{{ error || (disconnected ? '网络已断开。' : '等待同步。') }}仅显示本站上次数据。暂不可切站或确认，点刷新重试。</p>
      <small v-if="!pending && lastSync">
        <span v-if="replay">固定回放 2026-08-21 · </span>上次同步 <time :title="when(lastSync)">{{ when(lastSync).slice(11, 19) }}</time>
      </small>
    </div>
    <div v-if="isLocalDemo()" class="onf-person">
      <select :value="profile" aria-label="切换巡站演示身份" :disabled="stale||pending||sending" @change="switchProfile">
       <option value="a">巡站 A · 演示</option><option value="b">巡站 B · 演示</option>
      </select>
      <StationNews v-if="tab!==3" :site="data.station.id" :actor="profile" :offline="stale||pending" @enter="tab=3"/>
    </div>
    <p v-if="!pending && clock.fallback" role="alert" class="time-warning">
      当前设备无法识别站点时区{{ data.station.zone ? ' ' + data.station.zone : '' }}，以下时刻均以 UTC 显示。交割日不变。
    </p>
    <p v-if="paging?.limited && tab !== 2" class="time-warning">旧服务仅返回最近 500 条，以下统计不含更早告警。</p>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>

    <p v-if="pending" role="status" class="empty">{{ sending ? '正在提交处置记录…' : '正在核对站点数据…' }}</p>
    <template v-else-if="tab === 0">
      <section v-if="battery" class="power" aria-label="储能设备功率">
        <div class="line source"><b>{{ battery.name }}</b><span>{{ battery.code }}</span></div>
        <div class="energy" :class="{ dense: powerText.length > 7, wide: powerText.length > 11 }">
          <div>
            <div class="amount">{{ powerText }} <small>kW</small></div>
            <b class="flow" :class="{ aged: batteryWarning }">
              {{ kw == null ? '暂无功率读数' : kw === 0 ? '待机' : kw > 0 ? '放电' : '充电' }}
            </b>
          </div>
          <div class="gauge">
            <svg viewBox="0 0 120 114" aria-hidden="true">
              <defs>
                <path id="slice" d="M13 30 Q7 27 13 24 L55 4 Q60 2 65 4 L107 24 Q113 27 107 30 L65 51 Q60 53 55 51Z"/>
              </defs>
              <g v-for="i in 6" :key="i" :transform="'translate(0,'+(6-i)*11+')'"
                  :class="{ lit: soc != null && soc > (i-1)*100/6 }">
                <path class="edge" d="M10 27V33 Q10 36 13 37 L55 58 Q60 60 65 58 L107 37 Q110 36 110 33V27Z"/>
                <use href="#slice"/>
              </g>
            </svg>
            <span>SOC <b>{{ fmt(soc, 6) }}%</b></span>
          </div>
        </div>
        <div class="reading-time">
          <b v-if="batteryWarning">{{ batteryWarning }}</b>
          <span>{{ battery.sample ? (sampleLabel(battery.sample.ts) || '采样 ') + when(battery.sample.ts) : '暂无采样' }}</span>
        </div>
      </section>
      <button class="attention" :class="{ warning: activeCount || pendingCount }" @click="tab=1">
        <AlertTriangle v-if="activeCount || pendingCount" :size="20"/><Check v-else :size="20"/>
        <b>{{ activeCount }} 条未恢复</b><span>{{ pendingCount }} 条待确认</span><ChevronRight :size="17"/>
      </button>
    </template>
    <p v-else-if="tab === 1" class="alarm-count"><b>{{ activeCount }} 条未恢复</b> · {{ pendingCount }} 条待确认</p>
    <section v-else-if="tab===2 && trade && !marketPending && !marketError" class="bill-summary">
      <div class="line">
        <b>交割日</b>
        <select :value="data.date" aria-label="选择交割日" :disabled="pending || offline || stale"
                @change="readMarket(($event.target as HTMLSelectElement).value)">
          <option v-for="d in data.dates" :key="d">{{ d }}</option>
        </select>
      </div>
      <div class="line bill-total">
        <span>{{ trade.settlement ? '结算金额' : '计划金额' }}</span>
        <strong>{{ amount(trade.settlement?.amount ?? trade.plan.amount) }} 元</strong>
      </div>
      <a v-if="detailsLink" :href="detailsLink" target="_blank" rel="noopener noreferrer">查看 96 段明细（只读）↗</a>
      <p v-if="stale && billTime" class="bill-stamp">只读快照 · 账单同步于 {{ when(billTime) }}</p>
    </section>
    </div>
    <ShiftDesk v-if="tab===3 && data.station.id===selectedStation.id" ref="shiftDesk" :key="'patrol'+profile+data.station.id" :profile="profile" mobile :site="data.station" :sites="data.stations" :actor="data.account" :offline="stale||offline" :busy="pending||sending" :sync="String(lastSync)" :local="isLocalDemo()" @jump="fromShift" @refresh="reload"/>
    <section v-if="!pending && tab === 0" class="detail-panel">
      <h2>设备快照 <small>{{ devices.length }} 台{{ offline ? '' : ' · 手动刷新' }}</small></h2>
      <div class="list">
        <article v-for="d in devices" :key="d.code" class="device">
          <div class="kind"><component :is="kinds[d.kind] || Cpu" :size="20"/></div>
          <div>
            <div class="line"><b>{{ d.name }}</b><small>{{ d.code }}</small></div>
            <p v-if="d.sample" class="metrics"><span v-for="f in fields(d.sample)" :key="f">{{ f }}</span></p>
            <small v-if="d.sample" class="sample-time">
              {{ sampleLabel(d.sample.ts) }}{{ when(d.sample.ts) }}
              <b v-if="warning(d.sample.ts)">{{ warning(d.sample.ts) }}</b>
            </small>
            <small v-else>尚未上报</small>
          </div>
        </article>
        <p v-if="!devices.length" class="empty">该站尚未登记设备</p>
      </div>
    </section>

    <section v-else-if="!pending && tab === 1" class="detail-panel">
      <h2>告警记录 <small>{{ pendingCount }} 条待确认</small></h2>
      <details v-if="hiddenDrafts.length" class="hidden-drafts">
        <summary>{{ hiddenDrafts.length }} 份草稿不在本页</summary>
        <button v-for="row in hiddenDrafts" :key="draftKey(row.station, row.item)" type="button" class="outline"
                :disabled="stale" @click="ask(row.item, true)">查看草稿 · {{ row.item.deviceCode }} · {{ when(row.item.openedMs) }}</button>
      </details>
      <div v-if="paging" class="alarm-filter">
        <select aria-label="筛选告警" :value="paging.filter" :disabled="stale"
                @change="changePage(1, ($event.target as HTMLSelectElement).value as AlarmFilter)">
          <option value="all">全部告警</option><option value="pending">待确认</option>
          <option value="active">未恢复</option><option value="historical">历史补报</option>
        </select>
        <small v-if="paging.total">本页 {{ data.alerts.length }} 条 · 当前共 {{ paging.total }} 条</small>
        <button v-if="newAlerts" class="outline" :disabled="stale" @click="reload">有新告警，刷新回到第一页</button>
        <div v-if="pageCount > 1" class="alarm-pages">
          <button :disabled="stale || paging.page === 1" @click="changePage(paging.page - 1)">上一页</button>
          <label>第 <select aria-label="告警页码" :disabled="stale" :value="paging.page" @change="changePage(Number(($event.target as HTMLSelectElement).value))">
            <option v-for="i in pageCount" :key="i" :value="i">{{ i }}</option>
          </select> / {{ pageCount }} 页</label>
          <button :disabled="stale || !hasNext" @click="changePage(paging.page + 1)">下一页</button>
        </div>
      </div>
      <p v-if="!data.alerts.length" class="empty">{{ hasNext ? '本页已核完，请继续下一页。' : paging?.filter && paging.filter !== 'all' ? '本页没有符合条件的告警' : '该站暂无告警记录' }}</p>
      <article v-for="a in data.alerts" :key="a.id" class="alarm" :id="'incident-' + a.id">
        <div class="line">
          <h3>{{ keyName(a.rule) }}</h3>
          <span v-if="a.historical" class="historical">迟到补报</span>
          <span v-else :class="activeAlarm(a) ? 'unresolved' : 'resolved'">{{ activeAlarm(a) ? '未恢复' : '已恢复' }}</span>
        </div>
        <p class="reading">{{ a.deviceCode }} · 触发值 {{ fmt(a.reading, 6) }} {{ a.rule === 'HIGH_TEMP' ? '°C' : a.rule === 'LOW_SOC' ? '%' : '' }}</p>
        <small v-if="a.rule === 'HIGH_TEMP' || a.rule === 'LOW_SOC'">{{ a.rule === 'HIGH_TEMP' ? '触发条件 ≥ 45 °C' : '触发条件 < 15%' }}</small>
        <p v-if="a.historical" class="review-note">仅供回顾，不改变当前告警状态。</p>
        <p v-else-if="a.recoveredMs != null">持续 {{ durationText(a) }}</p>
        <dl class="timeline">
          <dt>{{ a.historical ? '采样' : '触发' }}</dt><dd>{{ when(a.openedMs) }}</dd>
          <template v-if="a.historical && a.detectedThroughMs != null">
            <dt>补报前最新采样</dt><dd>{{ when(a.detectedThroughMs) }}</dd>
          </template>
          <template v-else-if="!a.historical && a.recoveredMs != null">
            <dt>恢复</dt><dd>{{ when(a.recoveredMs) }}</dd>
          </template>
        </dl>
        <div v-if="a.ackMs" class="record"><small>{{ a.ackBy }} 已确认<br>{{ when(a.ackMs) }}</small><p>{{ a.note }}</p></div>
        <button class="solid" v-else-if="mayAck(data.account.role, offline, a.ackMs)" @click="ask(a)" :disabled="pending || stale">填写处置记录</button>
        <p class="record" v-else>待确认 · 当前只读</p>
        <template v-if="draftNotes.has(draftKey(data.station.id, a))">
          <button v-if="a.ackMs || !mayAck(data.account.role, offline, a.ackMs)" type="button" class="outline"
                  :disabled="pending || stale" @click="ask(a, true)">查看我的暂存草稿</button>
          <p v-else class="notice">已有暂存草稿</p>
        </template>
      </article>
      <div v-if="paging && pageCount > 1" class="alarm-pages">
        <button :disabled="stale || paging.page === 1" @click="changePage(paging.page - 1)">上一页</button>
        <small>{{ paging.page }} / {{ pageCount }}</small>
        <button :disabled="stale || !hasNext" @click="changePage(paging.page + 1)">下一页</button>
      </div>
    </section>

    <section v-else-if="!pending && tab===2" class="detail-panel">
      <h2>模拟交易 <small>只读</small></h2>
      <form v-if="!offline && !stale && (data.recentOnly || (!trade && !marketPending && !marketError))" class="day-search" @submit.prevent="readMarket(dayInput)">
        <small v-if="data.recentOnly">列表仅含最近 100 个交割日，更早账单可按日期查。</small>
        <input type="date" min="1000-01-01" max="9999-12-31" required v-model="dayInput" aria-label="按日期查询"/>
        <button type="submit" :disabled="marketPending || !dayInput">查当日</button>
      </form>
      <p v-if="marketPending" class="empty" role="status">正在读取交易摘要…</p>
      <div v-else-if="marketError" class="empty">
        <p role="alert">交易摘要读取失败。{{ marketError }}</p>
        <button class="outline" @click="readMarket()" :disabled="stale">重试读取交易摘要</button>
      </div>
      <p v-else-if="!trade && stale" class="empty">本次未读取交易摘要，请联网后刷新。</p>
      <div v-else-if="!trade && data.date" class="empty">
        <p role="alert">本站找不到所选交割日{{ data.date === 'invalid' ? '' : ' ' + data.date }}的申报。{{ data.dates.length ? '请重新选择日期。' : '当前没有可选日期。' }}</p>
        <label v-if="data.dates.length" class="choose">重新选择交割日
          <select aria-label="选择交割日" :disabled="stale" @change="readMarket(($event.target as HTMLSelectElement).value)">
            <option disabled selected value="">请选择</option>
            <option v-for="d in data.dates" :key="d">{{ d }}</option>
          </select>
        </label>
      </div>
      <p v-else-if="!trade" class="empty">该站尚无申报。请在交易工作台保存草稿后刷新。</p>
      <section v-else class="bill">
        <details>
          <summary>v{{ trade.meta.version }} · {{ trade.meta.settledAt ? '已结算' : trade.meta.confirmedAt ? '已确认' : '草稿' }} · 查看时间记录</summary>
          <ol>
          <li v-for="step in [{name:'保存 v'+trade.meta.version,t:trade.meta.createdAt},{name:'确认',t:trade.meta.confirmedAt},{name:'结算',t:trade.meta.settledAt}]"
              :key="step.name" :class="{ done: step.t }">
            <i><Check v-if="step.t" :size="14"/></i>{{ step.name }}
            <small>{{ step.t ? when(step.t) : '待完成' }}</small>
          </li>
          </ol>
        </details>
        <dl>
          <dt>计划充电</dt><dd>{{ fmt(trade.plan.chargeKwh, 5) }} kWh</dd>
          <dt>计划放电</dt><dd>{{ fmt(trade.plan.dischargeKwh, 5) }} kWh</dd>
          <template v-if="trade.settlement">
            <dt>计划金额</dt><dd>{{ amount(trade.plan.amount) }} 元</dd>
            <dt>净偏差</dt><dd>{{ fmt(trade.settlement.deviationKwh, 8) }} kWh</dd>
            <dt>偏差金额</dt><dd>{{ amount(trade.settlement.adjustment) }} 元</dd>
          </template>
        </dl>
      </section>
    </section>
    </div>
    <footer>{{ offline ? '离线合成样例，仅供浏览' : (data.account.demo ? '服务端合成样本' : '在线服务') + ' · ' + role }}<br/>
      <button class="credit" type="button" translate="no" @click="about?.open()">
        © 2026 {{ author.name }} · {{ license }}<br/>{{ author.email }}
      </button>
    </footer>
  </main>

  <main v-else class="unavailable">
    <template v-if="pending"><LoaderCircle class="spin" :size="32"/><h1>正在连接站点</h1></template>
    <template v-else>
      <Unplug :size="32"/><h1>{{ error ? '连接未完成' : '尚未连接' }}</h1>
      <p role="alert">{{ error || '请连接服务，或打开离线合成样例。' }}</p>
      <label v-if="choices.length" class="choose">重新选择电站
        <select aria-label="重新选择电站" @change="selectStation">
          <option disabled selected value="">请选择</option>
          <option v-for="s in choices" :key="s.id" :value="s.id">#{{ s.id }} · {{ shortStation(s.name) }}</option>
        </select>
      </label>
      <button v-else-if="client" class="solid" @click="refresh()">重新连接</button>
      <OfflinePack v-if="!native" :actor="profile" :key="profile"/>
      <button class="outline" @click="setup">配置服务</button>
      <button class="link" @click="localExample">查看离线样例（只读）</button>
    </template>
  </main>

  <nav v-if="data" aria-label="主导航" :style="!dutyAvailable?{gridTemplateColumns:'repeat(3,1fr)'}:undefined">
    <button v-for="i in dutyAvailable?[3,0,1,2]:[0,1,2]" :key="i" @click="tab=i" :aria-current="tab===i ? 'page' : undefined">
      <component :is="tabs[i].icon" :size="22"/>{{ tabs[i].name }}
    </button>
  </nav>

  <AboutProject ref="about" :logo="markUrl" :native="native"/>
  <dialog ref="stationInfo" aria-label="电站全称">
    <div class="line"><h2>电站 #{{ selectedStation?.id }}</h2><button type="button" aria-label="关闭电站信息" class="icon" @click="stationInfo?.close()"><X/></button></div>
    <p class="full-name">{{ selectedStation?.name }}</p>
  </dialog>
  <dialog ref="settings" @close="cancelAttempt">
    <form @submit.prevent="begin" autocomplete="off" novalidate>
      <div class="line"><h2>连接设置</h2><button type="button" aria-label="关闭" class="icon" @click="settings?.close()"><X/></button></div>
      <div data-field="address">
        <label>服务地址<input v-model.trim="address" @input="token='';clearCandidate()" :required="native" :disabled="connecting" type="url" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false"/></label>
        <p v-if="connectError && errorField === 'address'" role="alert" class="time-warning">{{ connectError }}</p>
      </div>
      <p>{{ native ? '请输入 HTTPS 服务地址。' : '本机演示请留空。远程服务需使用 HTTPS 并允许本站跨域。' }}只填服务源，无需 /api。</p>
      <div data-field="token">
        <label>访问令牌<input v-model="token" :disabled="connecting" @input="clearCandidate" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false"/></label>
        <p v-if="connectError && errorField === 'token'" role="alert" class="time-warning">{{ connectError }}</p>
      </div>
      <p>仅连接可信服务。令牌仅用于当前会话，重新连接需再次输入。演示服务可留空。</p>
      <div v-if="candidateStations.length" data-field="station">
        <label class="choose">请选择可访问的电站
          <select v-model="candidateId" :disabled="connecting">
            <option disabled :value="undefined">请选择</option>
            <option v-for="s in candidateStations" :key="s.id" :value="s.id">#{{ s.id }} · {{ shortStation(s.name) }}</option>
          </select>
        </label>
        <p role="alert" class="time-warning">{{ connectError }}</p>
      </div>
      <label v-if="!data&&dutyAvailable&&!address" class="choose">重新选择巡站身份
        <select v-model="reconnectAs" required :disabled="connecting">
          <option disabled value="">请选择演示身份</option><option value="a">巡站 A</option><option value="b">巡站 B</option>
        </select>
      </label>
      <button class="solid" :disabled="connecting || (candidateStations.length > 0 && !candidateId)">{{ connecting ? '正在核对连接…' : '连接服务' }}</button>
      <button type="button" class="outline" @click="localExample">切换至离线样例（只读）</button>
      <button type="button" v-if="client" class="link" @click="disconnect">断开并清除会话</button>
    </form>
  </dialog>

  <dialog ref="ackDialog" class="ack" @close="clearAck" @cancel.prevent="requestClose">
    <form @submit.prevent="acknowledge">
      <div class="line ack-title">
        <div>
          <h2>{{ draftOnly || ackResult?.ackMs ? '我的暂存草稿' : '确认告警' }}</h2>
          <div v-if="record" class="ack-key">
            <b>站 #{{ recordStation }} · {{ record.deviceCode.length > 12 ? '…' + record.deviceCode.slice(-10) : record.deviceCode }} · {{ keyName(record.rule) }}</b>
            <small>告警 #{{ record.id }} · {{ when(record.openedMs) }}</small>
          </div>
        </div>
        <button type="button" aria-label="取消" class="icon" :disabled="sending" @click="requestClose"><X/></button>
      </div>
      <div v-if="closingDraft" class="draft-choice">
        <p>处置记录尚未提交。暂存仅限本次会话，重载或退出后清除。</p>
        <button type="button" class="solid" @click="closingDraft = false">继续编辑</button>
        <button type="button" class="outline" @click="closeDraft(false)">暂存并关闭</button>
        <button type="button" class="link" @click="closeDraft(true)">放弃草稿</button>
      </div>
      <template v-else>
        <div class="ack-body">
          <p v-if="record">{{ data?.station.name }} · {{ record.deviceCode }}
            <template v-if="!draftOnly"> · {{ record.historical ? '迟到补报' : record.recoveredMs ? '已恢复' : '未恢复' }}</template></p>
          <p v-if="ackResult?.ackMs">已确认 · {{ ackResult.ackBy }} · {{ when(ackResult.ackMs) }}<br>{{ ackResult.note }}</p>
          <label>{{ draftOnly || ackResult?.ackMs ? '本地草稿 · 只读' : '处置记录' }}<textarea ref="noteBox" :value="note" @input="editNote" :readonly="sending || draftOnly || !!ackResult?.ackMs" rows="4" required autocomplete="off"
            :aria-invalid="note.length > 300-originLabel.length" aria-describedby="note-size"/></label>
          <div class="line draft-tools">
            <p v-if="mask(note)!==note">团队可见。<button type="button" @click="note=mask(note);checked=false">遮盖联系方式</button></p>
            <small id="note-size" :class="{ over: note.length > 300-originLabel.length }">{{ note.length > 300-originLabel.length ? '超出 ' + (note.length - 300+originLabel.length) + ' 字' : note.length + ' / '+(300-originLabel.length)+' 字 '+originLabel }}</small>
            <button type="button" :disabled="!note" @click="copyDraft">复制草稿</button>
          </div>
          <p v-if="feedback" role="status">{{ feedback }}</p>
          <label v-if="!draftOnly && !ackResult?.ackMs" class="check"><input type="checkbox" v-model="checked" :disabled="sending || !!ackWarning || !safeNote" @change="feedback=''"/>已核对站点和记录。提交后无法修改，确认不会改变恢复状态。</label>
        </div>
        <button v-if="draftOnly || ackResult?.ackMs" type="button" class="link discard" :disabled="!note" @click="discardSaved">删除本地草稿</button>
        <template v-else>
          <p v-if="ackWarning" class="ack-feedback" role="alert">{{ ackWarning }}</p>
          <p v-else-if="checked" class="ack-note">{{ note }}</p>
          <button type="button" v-if="ackWarning && !pending" class="outline" @click="recheckAlert">重新核对</button>
          <button v-else class="solid" :disabled="!safeNote || !checked || pending || sending || !!ackWarning">提交确认</button>
        </template>
      </template>
    </form>
  </dialog>
</template>
<style scoped>
.onf-person{display:flex;align-items:center;gap:8px;margin:4px 0}
.onf-person select{font-size:13px;background:#e7f5ee;color:#096954;border-radius:8px;padding:6px 8px;min-height:38px;border:0;max-width:100%}
@media(max-height:680px){.compactAI .site-name p,.compactAI .sync small{display:none}.compactAI .station{margin:0}.compactAI .onf-person{margin:0}}
@media(max-height:480px) and (orientation:landscape){.compactAI{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.compactAI .station{flex:1}.compactAI .sync{display:none}}
@media(max-height:480px){
 :global(body:has(.compactAI) main){padding-top:4px}
 :global(body:has(.compactAI) #app>header){padding-block:2px}
 :global(body:has(.compactAI) nav button){min-height:46px;display:flex;align-items:center;justify-content:center;gap:5px;padding:4px}
 .compactAI{display:flex;align-items:center;gap:6px;flex-wrap:nowrap}.compactAI .station{min-width:0;flex:1}.compactAI .sync{display:none}.compactAI .onf-person{max-width:36%}
}
@media(max-width:319px){
 .compactAI .station-name h1{font-size:15px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;max-width:100%;display:block}
 .compactAI .station,.compactAI .site-name,.compactAI .station-name{min-width:0}
 .compactAI .station{gap:3px}
}
@media(max-width:259px){
 .compactAI{flex-wrap:wrap}
 .compactAI .station{flex-basis:100%}
 .compactAI .onf-person{max-width:100%}
}
</style>
