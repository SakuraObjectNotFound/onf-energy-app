// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'

const mark = readFileSync(new URL('./public/onf.svg', import.meta.url)).toString('base64')

const url = new URL(process.env.ONF_BACKEND || 'http://127.0.0.1:8710')
if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
  || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
  throw Error('ONF_BACKEND 必须是 HTTPS 服务源或本机回环地址')
}
const proxy = { '/api': { target: url.origin, changeOrigin: true, followRedirects: false } }
export default defineConfig({
  base: './',
  plugins: [vue(), {
    name: 'inline-station-mark',
    transformIndexHtml: {
      order: 'pre',
      handler: html => html.replace('href="/onf.svg"', 'href="data:image/svg+xml;base64,' + mark + '"')
    }
  }],
  server: { host: '127.0.0.1', port: 5183, proxy },
  preview: { host: '127.0.0.1', port: 4183, proxy },
  build: { target: 'es2021', license: { fileName: 'THIRD-PARTY.txt' } }
})
