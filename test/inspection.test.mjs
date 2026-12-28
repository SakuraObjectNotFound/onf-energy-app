// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import test from 'node:test'
import assert from 'node:assert/strict'
import { activeAlarm, alarmBook, durationText, latestStorage, sampleWarning, stationClock } from '../src/inspection.ts'

test('acknowledging the last item does not pull the next page into the current one', () => {
  const book = alarmBook()
  const row = id => ({ id, openedMs: 47000 })
  const page = { maxId: 5, page: 1, size: 2, total: 3, hasMore: true }
  assert.equal(book.update({ paging: page, alerts: [row(5), row(4)] }, true), 2)
  const result = { paging: { ...page, hasMore: false, total: 2 }, alerts: [row(5), row(3)] }
  assert.equal(book.update(result, false), 2)
  assert.deepEqual(result.alerts, [row(5)])
  assert.equal(result.paging.hasMore, true)
  assert.deepEqual(book.cursor(2), { maxId: 5, before: row(4) })
  book.update({ paging: { ...page, maxId: 8 }, alerts: [row(8), row(7)] }, true)
  assert.deepEqual(book.cursor(2), { maxId: 8, before: row(7) })
  book.clear()
  assert.equal(book.cursor(2), undefined)
})

test('the newest ESS power wins, including standby, without mixing snapshots', () => {
  const standby = { kind: 'ESS', code: 'ESS-01', sample: { ts: 22, powerKw: 0, soc: null } }
  const backup = { kind: 'ESS', code: 'ESS-02', sample: { ts: 12, powerKw: -89, soc: 88 } }
  const absent = { kind: 'ESS', code: 'ESS-03' }
  const thermal = { kind: 'ESS', code: 'ESS-04', sample: { ts: 33, powerKw: null, temperatureC: 31 } }
  const meter = { kind: 'METER', sample: { ts: 44, powerKw: 99 } }
  assert.equal(latestStorage([absent, meter, backup, standby, thermal]), standby)
  assert.equal(latestStorage([standby, backup]), standby)
  assert.equal(latestStorage([thermal, meter, backup]), backup)
  assert.equal(latestStorage([absent, thermal]), thermal)
  assert.equal(latestStorage([absent]), absent)
  assert.equal(latestStorage([meter]), undefined)
})

test('sample age and clock lead use the phone clock with explicit tolerances', () => {
  const now = 2_000_000
  assert.equal(sampleWarning(now - 900_000, now), '')
  assert.equal(sampleWarning(now + 30_000, now), '')
  assert.match(sampleWarning(now - 900_001, now), /旧样本/)
  assert.match(sampleWarning(now - 56 * 86400_000, now), /56 天/)
  assert.match(sampleWarning(now + 30_001, now), /时钟/)
})

test('fall-back hour includes the offset for each sample and preserves milliseconds', () => {
  const ny = stationClock('America/New_York')
  assert.equal(ny.fallback, false)
  assert.equal(ny.format(1793511000000), '2026-11-01 01:30:00 UTC-04:00')
  assert.equal(ny.format(1793514600007), '2026-11-01 01:30:00.007 UTC-05:00')
  assert.equal(stationClock('Asia/Kathmandu').format(Date.parse('2026-12-31T18:15:00Z')), '2027-01-01 00:00:00 UTC+05:45')
})

test('invalid or unsupported zones explicitly fall back to UTC', () => {
  const result = stationClock('Unknown/Station')
  assert.equal(result.fallback, true)
  assert.equal(result.zone, 'UTC')
  assert.equal(result.format(1793514600000), '2026-11-01 06:30:00 UTC')
})

test('late reviews never count as active or claim a recovery duration', () => {
  const alarm = { openedMs: 123, recoveredMs: null }
  assert.equal(activeAlarm(alarm), true)
  assert.equal(activeAlarm({ ...alarm, historical: true }), false)
  assert.equal(durationText(alarm), '')
  const brief = { ...alarm, recoveredMs: 130 }
  assert.equal(activeAlarm(brief), false)
  assert.equal(durationText(brief), '7 毫秒')
  assert.equal(durationText({ ...brief, historical: true }), '')
  assert.equal(durationText({ ...alarm, recoveredMs: 11234 }), '11.111 秒')
})
