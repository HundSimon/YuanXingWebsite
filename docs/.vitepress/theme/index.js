import './theme.css'
import Layout from './Layout.vue'
import Tabber from './components/Tabber.vue'
import BurnIntro from './components/BurnIntro.vue'   // ← 必须有这行
import {
  installHistoryTraversalCapture
} from '../../../src/app/navigation/historyTraversalCapture.js'

export default {
  Layout,
  enhanceApp({ app }) {
    app.component('Tabber', Tabber)
    app.component('BurnIntro', BurnIntro)             // ← 和上面配对
  }
}

if (typeof window !== 'undefined') {
  installHistoryTraversalCapture()
}