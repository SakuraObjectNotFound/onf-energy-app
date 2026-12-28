// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import type { Inspection } from './service'

// 离线模式专用的合成数据。
export function example(): Inspection {
  const station = { id: 1, name: '青屿光储站', zone: 'Asia/Shanghai', powerKw: 500, capacityKwh: 1050 }
  const ts = Date.parse('2026-08-21T16:30:00+08:00')
  const blank = { ts, powerKw: null, soc: null, temperatureC: null, loadKw: null, gridKw: null, pvKw: null }
  return {
    account: { role: 'viewer', actor: '离线演示', demo: true }, stations: [station], station,
    devices: [
      { code: 'BAT-01', name: '一号储能柜', kind: 'ESS' },
      { code: 'TC-01', name: '电池簇监测', kind: 'BMS' },
      { code: 'SUN-01', name: '屋顶光伏', kind: 'PV' },
      { code: 'GRID-01', name: '并网总表', kind: 'METER' }
    ],
    samples: [
      { ...blank, deviceCode: 'BAT-01', soc: 68.4, powerKw: 182.6, temperatureC: 31.4 },
      { ...blank, deviceCode: 'TC-01', temperatureC: 46.8, soc: 68.4 },
      { ...blank, deviceCode: 'SUN-01', pvKw: 124.9 },
      { ...blank, deviceCode: 'GRID-01', loadKw: 385.2, gridKw: 77.7 }
    ],
    alerts: [
      { id: 1, rule: 'HIGH_TEMP', deviceCode: 'TC-01', reading: 46.8, openedMs: ts - 360000, recoveredMs: null, ackMs: null, ackBy: null, note: null },
      { id: 2, rule: 'LOW_SOC', deviceCode: 'BAT-01', reading: 8.8, openedMs: ts - 32400000, recoveredMs: ts - 30000000, ackMs: ts - 32000000, ackBy: '示例巡检员', note: '已核对当日充电计划。' }
    ],
    dates: ['2026-08-21'], date: '2026-08-21',
    revision: {
      meta: { version: 2, createdAt: ts - 86400000, confirmedAt: ts - 84600000, settledAt: ts + 28800000 },
      plan: { chargeKwh: 780, dischargeKwh: 704, amount: 381.2 },
      settlement: { deviationKwh: -8, adjustment: -4.8, amount: 376.4 }
    }
  }
}
