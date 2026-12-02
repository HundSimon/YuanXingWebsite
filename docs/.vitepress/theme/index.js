// 修复：补上缺失的 DefaultTheme 导入
import DefaultTheme from 'vitepress/theme'

import './theme.css'
import Layout from './Layout.vue'
import Tabber from './components/Tabber.vue'
import SunriseEntry from './components/SunriseEntry.vue'
import BurnIntro from './components/BurnIntro.vue'   // ← 必须有这行
import {
  installHistoryTraversalCapture
} from '../../../src/app/navigation/historyTraversalCapture.js'

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component('Tabber', Tabber)
    app.component('BurnIntro', BurnIntro)             // ← 和上面配对
    app.component('SunriseEntry', SunriseEntry) 
  }
}

if (typeof window !== 'undefined') {
  installHistoryTraversalCapture()
}