// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import test from 'node:test'
import assert from 'node:assert/strict'
import { connect, ServiceError, StationUnavailable } from '../src/service.ts'

function fixture(t, reply) {
  const calls = []
  const previous = globalThis.location
  globalThis.location = new URL('https://example.org')
  t.after(() => {
    if (previous) globalThis.location = previous
    else delete globalThis.location
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-ONF-Energy'], '1')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    const path = new URL(url).pathname
    calls.push([options.method, path])
    return reply(path, options)
  })
  return { api: connect('', ''), calls, signal: new AbortController().signal }
}

test('station reads and post-ack refresh do not load market history or an entire day', async t => {
  const { api, calls, signal } = fixture(t, path => {
    if (path === '/api/me') return Response.json({ role: 'operator', demo: true })
    if (path === '/api/stations') return Response.json([{ id: 1 }])
    if (path.endsWith('/ack')) return new Response(null, { status: 204 })
    if (path.endsWith('/page')) return Response.json({items: [], total: 0, page: 1, size: 20, pending: 0, active: 0})
    return Response.json([])
  })
  const data = await api.load(undefined, signal)
  assert.equal(data.revision, null)
  assert.equal(calls.length, 5)
  assert.ok(!calls.some(([, path]) => path.includes('/market')))
  await api.acknowledge(1, 7, '已核对', null)
  await api.status(1, signal)
  assert.deepEqual(calls.slice(5), [
    ['POST', '/api/stations/1/incidents/7/ack'],
    ['GET', '/api/stations/1/telemetry/latest'],
    ['GET', '/api/stations/1/incidents/page']
  ])
})

test('a summary falls back only for legacy 404, never for a revoked identity', async t => {
  let status = 200
  const { api, calls, signal } = fixture(t, path => {
    if (path.endsWith('/history')) return Response.json([{ day: '2026-11-01' }])
    if (path.endsWith('/summary') && status !== 200) return new Response(null, { status })
    return Response.json({ latest: { meta: { version: 4 } } })
  })
  assert.equal((await api.market(1, '', signal)).revision.meta.version, 4)
  assert.equal(calls.length, 2)
  status = 404
  assert.equal((await api.market(1, '', signal)).revision.meta.version, 4)
  assert.equal(calls.length, 5)
  status = 401
  await assert.rejects(api.market(1, '', signal), /访问令牌/)
  assert.equal(calls.length, 7)
})

test('an inaccessible or invalid station never falls back to reading the first station', async t => {
  const stations = [{ id: 1, name: '首站' }, { id: 2, name: '第二站' }]
  const { api, calls, signal } = fixture(t, path => {
    if (path === '/api/me') return Response.json({ role: 'operator', demo: true })
    if (path === '/api/stations') return Response.json(stations)
    return Response.json([])
  })
  for (const id of [999999, null, 0, NaN]) {
    await assert.rejects(api.load(id, signal), e => {
      assert.ok(e instanceof StationUnavailable)
      assert.deepEqual(e.stations, stations)
      return true
    })
  }
  assert.ok(calls.every(([, path]) => path === '/api/me' || path === '/api/stations'))
  const data = await api.load(2, signal)
  assert.equal(data.station.id, 2)
  assert.equal(calls.filter(([, path]) => path.startsWith('/api/stations/2/')).length, 3)
})

test('market errors preserve the status so the view can distinguish expired access and retry', async t => {
  let status = 503
  const { api, signal } = fixture(t, () => new Response(null, { status }))
  for (status of [503, 408, 429, 401, 403]) {
    await assert.rejects(api.market(1, '', signal), error => error instanceof ServiceError && error.status === status)
  }
})

test('a missing bookmarked day queries only that date, never another bill', async t => {
  const { api, calls, signal } = fixture(t, path => {
    if (path.endsWith('/history')) return Response.json([{ day: '2026-08-22' }])
    if (path.endsWith('/2026-08-21/summary')) return Response.json({ latest: null })
    return Response.json({ latest: { meta: { version: 1 } } })
  })
  const missing = await api.market(2, '2026-08-21', signal)
  assert.deepEqual(missing, { dates: ['2026-08-22'], date: '2026-08-21', revision: null, recentOnly: false })
  assert.equal(calls.length, 2)
  assert.equal(calls.at(-1)[1], '/api/stations/2/market/2026-08-21/summary')
  const chosen = await api.market(2, '2026-08-22', signal)
  assert.equal(chosen.revision.meta.version, 1)
  assert.equal(calls.at(-1)[1], '/api/stations/2/market/2026-08-22/summary')
})

test('aborting a station read stops its active request and prevents dependent requests', async t => {
  const { api, calls } = fixture(t, (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const controller = new AbortController()
  const result = api.load(2, controller.signal)
  controller.abort()
  await assert.rejects(result)
  assert.deepEqual(calls, [['GET', '/api/me']])
})

test('an old bill can be reopened beyond the history limit', async t => {
  const { api, signal, calls } = fixture(t, path => {
    if (path.endsWith('/history')) return Response.json(Array.from({length: 100}, (_, i) => ({
      day: new Date(Date.UTC(2026, 8, i + 1)).toISOString().slice(0,10)
    })))
    return Response.json({ latest: { settlement: { amount: 1116.64 } } })
  })
  const bill = await api.market(1, '2026-08-21', signal)
  assert.equal(bill.revision.settlement.amount, 1116.64)
  assert.ok(bill.recentOnly && bill.dates.includes('2026-08-21'))
  assert.equal(calls[1][1], '/api/stations/1/market/2026-08-21/summary')
  for (const invalid of ['invalid','2026-02-30','0001-02-01']) {
    assert.equal((await api.market(1, invalid, signal)).revision, null)
    assert.ok(calls.at(-1)[1].endsWith('/history'))
  }
})

test('station counts are independent from page and active filter', async t => {
  const { api, signal } = fixture(t, path => path.endsWith('/page') ?
    Response.json({ items: [{id: 12}], total: 1, active: 1, pending: 501, page: 1, size: 20 }) : Response.json([]))
  const { alerts, paging } = await api.status(1, signal, 'active')
  assert.equal(alerts.length, 1)
  assert.equal(paging.filter, 'active')
  assert.equal(paging.pending, 501)
})

test('legacy capped alarms have an explicit limit and local pagination', async t => {
  let status = 400
  const { api, signal } = fixture(t, path => {
    if (path.endsWith('/page')) return new Response(null, { status })
    if (!path.endsWith('/incidents')) return Response.json([])
    return Response.json(Array.from({ length: 500 }, (_, id) => ({id, historical: id > 0, ackMs: id ? null : 3})))
  })
  const { alerts, paging } = await api.status(1, signal, 'historical', 25)
  assert.equal(alerts.length, 19)
  assert.equal(paging.limited, true)
  assert.equal(paging.active, 1)
  assert.equal(paging.pending, 499)
  status = 403
  await assert.rejects(api.status(1, signal), e => e.status === 403)
})

test('confirmation includes the verified recovery state', async t => {
  let expected = 0
  const { api } = fixture(t, (_,options) => {
    assert.deepEqual(JSON.parse(options.body), {note: '已核对', expectedRecoveredMs: expected})
    return new Response(null, {status: 204})
  })
  await api.acknowledge(1, 6, '已核对', null)
  expected = 12345
  await api.acknowledge(1, 6, '已核对', expected)
})

test('alarm continuation pins the station maximum and the last time and id', async t => {
  const { api, signal } = fixture(t, path => path.endsWith('/page')
    ? Response.json({ items: [{ id: 4 }], latestId: 19, maxId: 17, hasMore: false }) : Response.json([]))
  const result = await api.status(1, signal, 'pending', 2, { maxId: 17, before: { id: 5, openedMs: 9900 } })
  const call = globalThis.fetch.mock.calls.find(c => c.arguments[0].includes('/incidents/page'))
  const q = new URL(call.arguments[0]).searchParams
  assert.deepEqual(Object.fromEntries(q), {
    filter: 'pending', page: '2', size: '20', maxId: '17', beforeMs: '9900', beforeId: '5'
  })
  assert.equal(result.paging.latestId, 19)
  assert.equal(result.paging.hasMore, false)
})
