// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import test from 'node:test'
import assert from 'node:assert/strict'
import { ackBlock, draftKey, androidOrigin, endpoint, marketLink, mayAck, shortStation, stationHash, stationRoute, validNote } from '../src/policy.ts'

test('the web build defaults to a secure origin or local development', () => {
  assert.equal(endpoint('', 'http://127.0.0.1:5183'), 'http://127.0.0.1:5183')
  assert.equal(endpoint('', 'https://example.org'), 'https://example.org')
  assert.throws(() => endpoint('', 'http://example.org'))
})

test('standalone and linked patrol pages preserve explicit station and tab choices', () => {
  assert.deepEqual(stationRoute(''), { station: undefined, tab: 0 })
  assert.deepEqual(stationRoute('#station=2'), { station: 2, tab: 0 })
  for (const tab of [0, 1, 2]) {
    assert.deepEqual(stationRoute(stationHash(74, tab)), { station: 74, tab })
  }
  for (const bad of ['', '-1', '0', '2.4', 'invalid', '2&station=1', '9007199254740992']) {
    assert.equal(stationRoute('#station=' + bad).station, null)
  }
})

test('only a bundled same-source browser can link a bill to the read-only console', () => {
  const page = new URL('https://example.org/mobile/#station=2')
  const date = '2026-08-21'
  assert.equal(marketLink(page, page.origin, 2, date, 1), '/#view=market&station=2&date=2026-08-21&version=1&readonly=1')
  for (const version of [undefined, 0, -1, 1.25, '2&readonly=0']) {
    assert.equal(marketLink(page, page.origin, 2, date, version), '')
  }
  for (const origin of [undefined, 'https://other.example.org', androidOrigin]) {
    assert.equal(marketLink(page, origin, 2, date, 1), '')
  }
  assert.equal(marketLink(new URL(androidOrigin + '/mobile/'), androidOrigin, 2, date, 1), '')
  assert.equal(marketLink(new URL(page.origin), page.origin, 2, date, 1), '')
  assert.equal(marketLink(page, page.origin, 2, date + '&view=alerts', 1), '')
})

test('a delivery date belongs to the market view of one explicit station', () => {
  const date = '2026-08-21'
  const hash = stationHash(74, 2, date)
  assert.deepEqual(stationRoute(hash), { station: 74, tab: 2, date })
  assert.equal(stationRoute(hash + '&date=2026-08-22').date, 'invalid')
  assert.equal(stationRoute('#station=74&tab=market&date=oops').date, 'invalid')
  assert.equal(stationRoute('#tab=market&date=' + date).date, undefined)
  assert.equal(stationRoute(stationHash(74, 1, date)).date, undefined)
})

test('station labels keep different endings and do not split surrogate pairs', () => {
  const prefix = '储'.repeat(98)
  assert.equal(shortStation('云汀光储示范站'), '云汀光储示范站')
  assert.equal(shortStation(prefix + '-1'), '储储储储…储储储-1')
  assert.equal(shortStation(prefix + '-2'), '储储储储…储储储-2')
  assert.equal(shortStation('甲乙丙💡' + prefix + '-2'), '甲乙丙💡…储储储-2')
})

test('revalidate an alarm after reconnect by station, record and current permission', () => {
  const alarm = { id: 7, rule: 'HIGH_TEMP', deviceCode: 'BMS-01', openedMs: 42, ackMs: null, recoveredMs: null }
  const fresh = { station: { id: 1 }, account: { role: 'inspector' }, alerts: [{ ...alarm }] }
  assert.equal(ackBlock(1, alarm, fresh), '')
  assert.match(ackBlock(2, alarm, fresh), /切换/)
  assert.match(ackBlock(1, alarm, { ...fresh, account: { role: 'viewer' } }), /权限/)
  assert.match(ackBlock(1, alarm, { ...fresh, alerts: [] }), /核对/)
  for (const change of [{ id: 8 }, { openedMs: 43 }, { deviceCode: 'BMS-02' }, { rule: 'LOW_SOC' }]) {
    assert.match(ackBlock(1, alarm, { ...fresh, alerts: [{ ...alarm, ...change }] }), /核对/)
  }
  assert.match(ackBlock(1, alarm, { ...fresh, alerts: [{ ...alarm, ackMs: 54 }] }), /已被确认/)
  assert.match(ackBlock(1, alarm, { ...fresh, alerts: [{ ...alarm, recoveredMs: 65 }] }), /恢复状态/)
})

test('the Android host only connects to an explicitly chosen HTTPS origin', () => {
  assert.equal(androidOrigin, 'https://app.onfenergy.invalid')
  const invalid = new URL('https://example.org')
  invalid.username = 'demo'
  invalid.password = crypto.randomUUID()
  for (const value of ['', androidOrigin, 'http://localhost:8710', invalid.href, 'https://example.org/api',
    'https://example.org?q=1', 'https://example.org#x', '//example.org', 'https://example.org/../']) {
    assert.throws(() => endpoint(value, androidOrigin))
  }
  assert.equal(endpoint('https://example.org:443/', androidOrigin), 'https://example.org')
})

test('only the inspector and operator may acknowledge a pending server alert', () => {
  for (const role of ['operator','inspector','viewer','ingest','unknown']) {
    assert.equal(mayAck(role, true, null), false)
    assert.equal(mayAck(role, false, 10), false)
    assert.equal(mayAck(role, false, null), ['operator','inspector'].includes(role))
  }
  assert.ok(validNote('已核对数据'))
  assert.ok(!validNote('  '))
  assert.ok(validNote('A'.repeat(300)))
  assert.ok(!validNote('A'.repeat(301)))
  assert.ok(!validNote('A'.repeat(300) + ' '))
})

test('drafts stay attached only to the same station and alarm', () => {
  const alarm = {id: 3, openedMs: 42, rule: 'HIGH_TEMP', deviceCode: 'TC-01'}
  assert.notEqual(draftKey(1, alarm), draftKey(2, alarm))
  assert.notEqual(draftKey(1, alarm), draftKey(1, {...alarm, id: 2}))
  assert.notEqual(draftKey(1, alarm), draftKey(1, {...alarm, openedMs: 44}))
  assert.equal(draftKey(1, alarm), draftKey(1, {...alarm, recoveredMs: 52}))
})
