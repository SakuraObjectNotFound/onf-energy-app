// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import { androidOrigin, endpoint } from './policy.ts'

export const native = globalThis.location?.origin === androidOrigin

export interface Account { role: string; demo: boolean; actor: string; tenant?: number }
export interface Station { id: number; name: string; zone: string; powerKw: number; capacityKwh: number }
export interface Device { code: string; name: string; kind: string }
export interface Sample {
  deviceCode: string; ts: number; soc: number | null; powerKw: number | null; temperatureC: number | null
  loadKw: number | null; gridKw: number | null; pvKw: number | null
}
export interface Alert {
  historical?: boolean; detectedThroughMs?: number | null
  id: number; rule: string; deviceCode: string; reading: number; openedMs: number
  recoveredMs: number | null; ackMs: number | null; ackBy: string | null; note: string | null
}
export interface Revision {
  meta: { version: number; createdAt: number; confirmedAt: number | null; settledAt: number | null }
  plan: { chargeKwh: number; dischargeKwh: number; amount: number }
  settlement: { deviationKwh: number; adjustment: number; amount: number } | null
}
export type AlarmFilter = 'all' | 'active' | 'pending' | 'historical'
export interface AlarmCursor { maxId: number; before?: Pick<Alert, 'openedMs' | 'id'> }
export interface AlarmPage {
  page: number; size: number; total: number; active: number; pending: number
  filter: AlarmFilter; limited?: boolean
  maxId?: number; latestId?: number; hasMore?: boolean
}
export interface Inspection {
  account: Account; stations: Station[]; station: Station; samples: Sample[]; devices: Device[]
  alerts: Alert[]; paging?: AlarmPage; dates: string[]; date: string; revision: Revision | null; recentOnly?: boolean
}

export class ServiceError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export class StationUnavailable extends Error {
  readonly stations: Station[]
  constructor(stations: Station[]) {
    super('原站点不存在或无权访问，请重新选择电站。')
    this.stations = stations
  }
}

export function connect(input: string, credential: string) {
  const origin = endpoint(input, location.origin)
  const token = credential.trim()
  if (token && /[^\x21-\x7E]/.test(token)) throw Error('令牌格式无效')
  async function call<T>(path: string, signal?: AbortSignal, body?: { note: string; expectedRecoveredMs: number }): Promise<T> {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(abort, 16000)
    const headers: Record<string, string> = { 'X-ONF-Energy': '1' }
    if (token) headers.Authorization = 'Bearer ' + token
    if (body) headers['Content-Type'] = 'application/json'
    try {
      const response = await fetch(origin + '/api' + path, {
        method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
        cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', credentials: 'omit', signal: controller.signal
      })
      if (!response.ok) {
        const errors: Record<number, string> = {
          400: '请求未通过服务校验', 401: '请检查访问令牌', 403: '当前账号无权执行该操作',
          404: '服务路径或记录不存在', 409: '记录已更新，请刷新后核对'
        }
        throw new ServiceError(response.status, errors[response.status] || '服务暂不可用，请重试')
      }
      const raw = await response.text()
      return (raw ? JSON.parse(raw) : undefined) as T
    } catch (e) {
      if (e instanceof TypeError || e instanceof SyntaxError || controller.signal.aborted) {
        throw Error('无法读取服务，请检查网络、服务地址和访问授权')
      }
      throw e
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }

  const incident = (station: number, id: number, signal: AbortSignal) =>
    call<Alert>('/stations/' + station + '/incidents/' + id, signal)
  async function alertsAt(path: string, signal: AbortSignal, filter: AlarmFilter, page: number, cursor?: AlarmCursor) {
    const size = 20
    try {
      const params = new URLSearchParams({ page: String(page), size: String(size), filter })
      if (cursor) {
        params.set('maxId', String(cursor.maxId))
        if (cursor.before) {
          params.set('beforeMs', String(cursor.before.openedMs))
          params.set('beforeId', String(cursor.before.id))
        }
      }
      const result = await call<AlarmPage & { items: Alert[] }>(
        path + '/incidents/page?' + params, signal)
      const { items, ...paging } = result
      return { alerts: items, paging: { ...paging, filter } }
    } catch (cause) {
      // 旧服务可能将 page 当作告警编号，返回 400。
      if (cursor || !(cause instanceof ServiceError) || ![400, 404].includes(cause.status)) throw cause
    }
    const rows = await call<Alert[]>(path + '/incidents', signal)
    const active = (a: Alert) => !a.historical && a.recoveredMs == null
    const pending = (a: Alert) => a.ackMs == null
    const chosen = rows.filter(a => filter === 'all' || (filter === 'pending' ? pending(a)
      : filter === 'active' ? active(a) : a.historical))
    const total = chosen.length
    const current = Math.min(page, Math.max(1, Math.ceil(total / size)))
    return {
      alerts: chosen.slice((current - 1) * size, current * size),
      paging: { size, page: current, filter, total, pending: rows.filter(pending).length,
        active: rows.filter(active).length, limited: rows.length >= 500 }
    }
  }
  async function status(id: number, signal: AbortSignal, filter: AlarmFilter = 'all', page = 1, cursor?: AlarmCursor) {
    const path = '/stations/' + id
    const [samples, alerts] = await Promise.all([
      call<Sample[]>(path + '/telemetry/latest', signal), alertsAt(path, signal, filter, page, cursor)
    ])
    return { samples, ...alerts }
  }

  return {
    origin,
    status, incident,
    async load(id: number | null | undefined, signal: AbortSignal, filter: AlarmFilter = 'all', page = 1, cursor?: AlarmCursor): Promise<Inspection> {
      const account = await call<Account>('/me', signal)
      if (!account?.role || typeof account.demo !== 'boolean') throw Error('服务身份无法识别')
      const stations = await call<Station[]>('/stations', signal)
      if (!stations.length) throw Error('账号下没有可巡查的站点')
      const station = id === undefined ? stations[0] : stations.find(s => s.id === id)
      if (!station || !Number.isSafeInteger(station.id) || station.id <= 0) throw new StationUnavailable(stations)
      const path = '/stations/' + station.id
      const [devices, current] = await Promise.all([
        call<Device[]>(path + '/devices', signal), status(station.id, signal, filter, page, cursor)
      ])
      return { account, stations, station, devices, ...current, dates: [], date: '', revision: null }
    },
    async market(id: number, date: string, signal: AbortSignal) {
      const path = '/stations/' + id + '/market'
      const days = await call<{ day: string }[]>(path + '/history', signal)
      const dates = days.map(d => d.day).filter(s => /^\d{4}-\d\d-\d\d$/.test(s))
      const selected = date || dates[0] || ''
      const base = { dates, date: selected, recentOnly: days.length >= 100 }
      // 列表只展示近期交割日。书签和手选日期按当天摘要核对。
      if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(selected) || !Number.isFinite(Date.parse(selected)) ||
          new Date(selected).toISOString().slice(0, 10) !== selected) return { ...base, revision: null }
      const url = path + '/' + selected
      const summary = await call<{ latest: Revision | null }>(url + '/summary', signal).catch(cause => {
        // 旧服务缺少摘要接口时读取当日详情。
        if (!(cause instanceof ServiceError) || cause.status !== 404) throw cause
        return call<{ latest: Revision | null }>(url, signal)
      })
      if (summary.latest && !dates.includes(selected)) dates.push(selected)
      return { ...base, revision: summary.latest }
    },
    async acknowledge(station: number, id: number, note: string, recoveredMs: number | null) {
      if (!Number.isSafeInteger(station) || !Number.isSafeInteger(id)) throw Error('告警记录无效')
      await call<void>('/stations/' + station + '/incidents/' + id + '/ack', undefined, { note: note.trim(), expectedRecoveredMs: recoveredMs ?? 0 })
    }
  }
}
