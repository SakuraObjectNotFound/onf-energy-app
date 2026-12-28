// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

await copyFile('LICENSE', 'dist/LICENSE.txt')

// 只缓存构建清单内的静态资源，排除查询串和 API。
const assets = (await readdir('dist/assets')).filter(name => /-[\w-]{8}\.(js|css)$/.test(name))
const names = ['index.html','onf-192.png','onf-512.png','onf-maskable-512.png','manifest.webmanifest',
  ...assets.map(name => 'assets/' + name)]
for (const name of assets) {
  const path = 'dist/assets/' + name
  await writeFile(path + '.gz', gzipSync(await readFile(path), { level: 9 }))
}
const digest = createHash('sha256')
for (const name of names) digest.update(name).update(await readFile('dist/' + name))
const worker = await readFile('scripts/worker.js', 'utf8')
const cache = digest.update(worker).digest('hex').slice(0, 18)
await writeFile('dist/sw.js', 'const build = ' + JSON.stringify(cache) +
  '\nconst files = ' + JSON.stringify(names) + '\n' + worker)
