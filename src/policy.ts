// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import type { Alert, Inspection } from './service.ts'

export const androidOrigin = 'https://app.onfenergy.invalid'

export function endpoint(input: string, here: string): string {
  const value = input.trim()
  if (!value && here !== androidOrigin) {
    const local = new URL(here)
    if (local.protocol === 'https:' || (local.protocol === 'http:' &&
      ['127.0.0.1', '[::1]', 'localhost'].includes(local.hostname))) return local.origin
    throw Error('请使用 HTTPS 页面或本机开发环境')
  }
  try {
    if (!/^https:\/\/[^/?#\\\s@]+\/?$/i.test(value)) throw Error()
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.origin === androidOrigin || url.username || url.password) throw Error()
    return url.origin
  } catch {
    throw Error('请填写 HTTPS 服务地址，仅含域名和可选端口')
  }
}

export function mayAck(role: string, offline: boolean, ack: number | null) {
  return !offline && ack === null && (role === 'operator' || role === 'inspector')
}

export function validNote(note: string) {
  return note.trim().length > 0 && note.length <= 300
}

// 重连后使用新快照核对原告警，不能依赖刷新前的对象引用。
export function ackBlock(station: number, original: Alert, data: Inspection) {
  if (station !== data.station.id) return '电站已切换，请返回原站核对告警。'
  if (!mayAck(data.account.role, false, null)) return '当前账号已无确认权限，备注仍保留在此处。'
  const item = data.alerts.find(alert => alert.id === original.id)
  if (!item || item.deviceCode !== original.deviceCode || item.rule !== original.rule || item.openedMs !== original.openedMs)
    return '无法核对原告警，请保留备注并重新检查记录。'
  if (item.ackMs != null) return '这条告警已被确认，无需重复提交。'
  if (item.recoveredMs !== original.recoveredMs) return '告警恢复状态已变化，请保留备注并重新核对。'
  return ''
}

export function draftKey(station: number, item: Alert) {
  return JSON.stringify([station, item.id, item.deviceCode, item.rule, item.openedMs])
}

export function shortStation(name: string) {
  const chars = Array.from(name)
  return chars.length > 10 ? chars.slice(0, 4).join('') + '…' + chars.slice(-5).join('') : name
}

const views = ['overview', 'alarms', 'market', 'shift']

// 未指定站点时可使用默认站。无效的书签必须进入选站页，不能退回首站。
export function stationRoute(hash: string): { station?: number | null; tab: number; date?: string } {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const ids = params.getAll('station')
  const id = Number(ids[0])
  const station = !ids.length ? undefined :
    ids.length === 1 && /^[1-9]\d*$/.test(ids[0]) && Number.isSafeInteger(id) ? id : null
  const tab = Math.max(0, views.indexOf(params.get('tab') || ''))
  const days = params.getAll('date')
  if (station && tab === 2 && days.length) {
    // 非法日期也要提示用户重选，不能把它当成未指定日期。
    const date = days.length === 1 && /^\d{4}-\d\d-\d\d$/.test(days[0]) ? days[0] : 'invalid'
    return { station, tab, date }
  }
  return { station, tab }
}

export function stationHash(id: number, tab: number, date?: string) {
  return '#station=' + id + '&tab=' + (views[tab] || views[0]) +
    (tab === 2 && date ? '&date=' + encodeURIComponent(date) : '')
}

export function marketLink(here: URL, origin: string | undefined, id: number, date: string, version: number) {
  if (origin !== here.origin || origin === androidOrigin || !/^\/mobile\/?$/.test(here.pathname) ||
      !Number.isSafeInteger(version) || version < 1 ||
      !Number.isSafeInteger(id) || id <= 0 || !/^\d{4}-\d\d-\d\d$/.test(date)) return ''
  return '/#view=market&station=' + id + '&date=' + date + '&version=' + version + '&readonly=1'
}
