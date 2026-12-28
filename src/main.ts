// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import { createApp } from 'vue'
import App from './App.vue'
import { native } from './service'
import './style.css'

createApp(App).mount('#app')
if (import.meta.env.PROD && !native && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    document.dispatchEvent(new Event('offline-unavailable'))
  })
}
