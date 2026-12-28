// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import type { Alert, AlarmCursor, AlarmPage, Device, Sample } from './service'

// 固定本轮告警上限和已读页尾。确认移除一条时，不让下一页首条悄悄补位。
export function alarmBook() {
  const tails = new Map<number, AlarmCursor['before']>()
  let maxId: number | undefined
  let pages = 1
  function clear() {
    maxId = undefined
    tails.clear()
  }
  function cursor(page: number): AlarmCursor | undefined {
    return maxId == null ? undefined : { maxId, before: tails.get(page - 1) }
  }
  function update(result: { paging?: AlarmPage; alerts: Alert[] }, restart: boolean) {
    const p = result.paging
    if (!p) { clear(); return 1 }
    if (restart || p.maxId == null || maxId !== p.maxId) {
      clear()
      maxId = p.maxId
      pages = Math.max(1, Math.ceil(p.total / p.size))
    }
    if (maxId == null) return pages
    const old = tails.get(p.page)
    const last = result.alerts[result.alerts.length - 1]
    if (old) {
      const within = result.alerts.filter(a =>
        a.openedMs > old.openedMs || (a.openedMs === old.openedMs && a.id >= old.id))
      if (within.length < result.alerts.length) p.hasMore = true
      result.alerts = within
    } else if (last) tails.set(p.page, { id: last.id, openedMs: last.openedMs })
    if (p.hasMore === false) pages = p.page
    return Math.max(pages, p.page + (p.hasMore ? 1 : 0))
  }
  return { cursor, update, clear }
}

type DeviceReading = Device & { sample?: Sample }

export function latestStorage(devices: DeviceReading[]) {
  let latest: DeviceReading | undefined
  let withPower: DeviceReading | undefined
  for (const device of devices) {
    if (device.kind !== 'ESS') continue
    const ts = device.sample?.ts ?? -Infinity
    if (!latest || ts > (latest.sample?.ts ?? -Infinity)) latest = device
    if (Number.isFinite(device.sample?.powerKw) && ts > (withPower?.sample?.ts ?? -Infinity)) {
      withPower = device
    }
  }
  return withPower ?? latest
}

export function sampleWarning(ts: number, now: number) {
  const age = now - ts
  if (age < -30_000) return '采样时间领先手机超过 30 秒，请核对时钟'
  if (age <= 15 * 60_000) return ''
  const minutes = Math.floor(age / 60_000)
  const elapsed = minutes >= 1440 ? Math.floor(minutes / 1440) + ' 天'
    : minutes >= 60 ? Math.floor(minutes / 60) + ' 小时' : '15 分钟以上'
  return '旧样本 · ' + elapsed + '未更新'
}

export function activeAlarm(alert: Pick<Alert, 'historical' | 'recoveredMs'>) {
  return !alert.historical && alert.recoveredMs == null
}

export function durationText(alert: Pick<Alert, 'historical' | 'openedMs' | 'recoveredMs'>) {
  if (alert.historical || alert.recoveredMs == null) return ''
  const ms = alert.recoveredMs - alert.openedMs
  if (ms < 0) return ''
  if (ms < 1000) return ms + ' 毫秒'
  if (ms < 60_000) return ms / 1000 + ' 秒'
  const minutes = Math.floor(ms / 60_000)
  const parts = [Math.floor(minutes / 1440) + ' 天', Math.floor(minutes / 60) % 24 + ' 小时', minutes % 60 + ' 分钟']
  return parts.filter(part => !part.startsWith('0 ')).join(' ')
}

const pad2 = (value: number) => String(value).padStart(2, '0')

// 夏令时回拨可出现两个 01:30，按采样时刻算偏移。
export function stationClock(zone: string) {
  const make = (timeZone: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  })
  let formatter: Intl.DateTimeFormat
  let fallback = false
  try {
    formatter = make(zone || 'invalid')
  } catch {
    formatter = make('UTC')
    fallback = true
  }

  function format(ts: number) {
    if (!Number.isFinite(new Date(ts).getTime())) return '时间无效'
    const p = Object.fromEntries(formatter.formatToParts(ts).map(part => [part.type, part.value]))
    const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
    const offset = (local - Math.floor(ts / 1000) * 1000) / 60_000
    const absolute = Math.abs(offset)
    const suffix = offset === 0 ? 'UTC' :
      'UTC' + (offset < 0 ? '-' : '+') + pad2(Math.floor(absolute / 60)) + ':' + pad2(absolute % 60)
    const ms = new Date(ts).getUTCMilliseconds()
    const fraction = ms ? '.' + String(ms).padStart(3, '0') : ''
    return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second + fraction + ' ' + suffix
  }
  return { format, fallback, zone: fallback ? 'UTC' : zone }
}
