<template>
  <!-- 燃烧转场层：纯叠加浮层，播完自身淡出并卸载，不影响页面任何原有逻辑 -->
  <div v-if="!burned" class="burn-intro" :class="{ done: fading }">
    <!-- 舞台一：引言（文案由使用方通过 lines 传入；点击后隐藏，交给 canvas 燃烧） -->
    <section ref="intro" class="burn-intro__intro" :class="{ hidden: hidingText }">
      <div
        v-for="(l, i) in lines"
        :key="i"
        class="burn-intro__line"
        :style="{ animationDelay: 0.3 + i * 0.8 + 's' }"
      >
        {{ l }}
      </div>
      <slot v-if="!lines.length" />
    </section>

    <div ref="hint" class="burn-intro__hint">点 击 点 燃</div>
    <!-- 火焰层 + 燃烧痕迹层 -->
    <canvas ref="fire" class="burn-intro__fire"></canvas>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'

const props = defineProps({
  // ['我们的生命太过短暂', '没有那么多时间可供憎恨']
  lines: { type: Array, default: () => [] },
  // 烧完后是否自动把页面滚到顶部。你的站点有自己的滚动/转场逻辑，默认关闭，避免冲突
  autoScroll: { type: Boolean, default: false },
  // 同一会话只播一次（刷新后不再出现）。需要就传 true
  oncePerSession: { type: Boolean, default: false },
  // 调试开关：打开后会在 console 打印每一步，便于定位“点了没反应”
  debug: { type: Boolean, default: false },
})
const emit = defineEmits(['done'])

const intro = ref(null)
const hint = ref(null)
const fire = ref(null)
const burned = ref(false)
const fading = ref(false)
const hidingText = ref(false)

let canvas, ctx, W, H, DPR
let burning = false
let imgData, ignitions, burnLevel = 0
let particles = []
let rafId = null
let lastT = 0
let watchdogId = null // ★ 看门狗：万一烧到一半卡住，兜底强制收尾，绝不把黑幕挂死
const EDGE = 0.07
// ★ 性能优化：燃烧模拟走低分辨率再放大，像素量降到 ~1/8，视觉几乎无损
const SIM = 1                 // 模拟分辨率缩放比（0.3~0.5 之间调，越小越快越糊）
const MAX_PARTICLES = 60         // 粒子上限，防止火花爆炸式增长拖垮主线程
let simCanvas, simCtx, SW, SH    // 离屏低分辨率画布
let outImg = null, out32 = null  // 复用的像素缓冲区（不再每帧 createImageData）
let simAlpha = null              // 低分辨率下的文字 alpha 源

function log(...args) {
  if (props.debug) console.log('[BurnIntro]', ...args)
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2)
  W = window.innerWidth
  H = window.innerHeight
  canvas.width = W * DPR
  canvas.height = H * DPR
  canvas.style.width = W + 'px'
  canvas.style.height = H + 'px'
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  // ★ 低分辨率模拟画布：只用于逐像素燃烧计算，最后放大贴回主画布
  SW = Math.max(1, Math.round(W * SIM))
  SH = Math.max(1, Math.round(H * SIM))
  if (!simCanvas) simCanvas = document.createElement('canvas')
  simCanvas.width = SW
  simCanvas.height = SH
  simCtx = simCanvas.getContext('2d', { willReadFrequently: false })
  outImg = ctx.createImageData(SW, SH)          // 复用缓冲区，只建一次
  out32 = new Uint32Array(outImg.data.buffer)   // 32 位视图，整像素一次写入
}

// 简易 value noise（燃烧边缘扰动）
function makeNoise() {
  const size = 256, g = new Float32Array(size * 256 === 0 ? 0 : size * size)
  for (let i = 0; i < g.length; i++) g[i] = Math.random()
  const smooth = t => t * t * (3 - 2 * t)
  return (x, y) => {
    const xi = Math.floor(x) & (size - 1), yi = Math.floor(y) & (size - 1)
    const xf = x - Math.floor(x), yf = y - Math.floor(y)
    const a = g[yi * size + xi], b = g[yi * size + ((xi + 1) & (size - 1))]
    const c = g[((yi + 1) & (size - 1)) * size + xi], d = g[((yi + 1) & (size - 1)) * size + ((xi + 1) & (size - 1))]
    const sx = smooth(xf), sy = smooth(yf)
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
  }
}
let noise

// ★ 按 DOM 真实位置把引言画到离屏 canvas：保证点击前后坐标完全一致，不“蹦新行”
//   增强：① 支持超长段落按宽度自动折行；② 跟随 CSS 右对齐；③ 抓不到 .burn-intro__line 时回退插槽子节点
function captureText() {
  const off = document.createElement('canvas')
  off.width = W; off.height = H
  const o = off.getContext('2d')
  o.clearRect(0, 0, W, H)
  o.fillStyle = '#ffffff'
  o.textBaseline = 'top'

  // 取节点：优先 .burn-intro__line，取不到就回退插槽直接子节点
  let nodes = null
  try {
    const lineEls = intro.value && intro.value.querySelectorAll('.burn-intro__line')
    if (lineEls && lineEls.length) nodes = Array.from(lineEls)
    else if (intro.value && intro.value.children.length) nodes = Array.from(intro.value.children)
  } catch (_) { nodes = null }

  const defaultSize = Math.max(20, Math.min(W * 0.045, 44))
  const padX = W * 0.08

  const items = (nodes && nodes.length)
    ? nodes.map(n => {
        const cs = window.getComputedStyle(n)
        const r = n.getBoundingClientRect()
        return {
          text: (n.textContent || '').trim(),
          x: r.left, y: r.top, w: r.width,
          size: parseFloat(cs.fontSize) || defaultSize,
          weight: cs.fontWeight || '600',
          family: cs.fontFamily,
          align: cs.textAlign || 'right',
          node: n,
        }
      })
    : (props.lines.length ? props.lines.map(t => ({ text: t })) : [])

  const FB = '"PingFang SC","Microsoft YaHei","WenQuanYi Micro Hei",sans-serif'
  let cursorY = null
  items.forEach((it, i) => {
    if (!it.text || !it.node) return
    const size = it.size || defaultSize
    o.font = `${it.weight || '600'} ${size}px ${it.family || FB}`
    o.textBaseline = 'top'

    // ★ 用 Range 读出 DOM 中每个字符的真实坐标，逐字原位置绘制
    //   → 与 DOM 排版 100% 重合，字号/折行/位置完全一致，不再“突然变小”
    const node = it.node
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null)
    let tn, drew = false
    while ((tn = walker.nextNode())) {
      const txt = tn.nodeValue || ''
      for (let c = 0; c < txt.length; c++) {
        const rg = document.createRange()
        rg.setStart(tn, c); rg.setEnd(tn, c + 1)
        const rect = rg.getBoundingClientRect()
        if (!rect || (!rect.width && !rect.height)) continue       // 换行符/不可见字符跳过
        if (rect.top === 0 && rect.left === 0) continue
        const ch = txt[c]
        if (ch === '\n' || ch === '\r') continue
        // 空格等空白不画字，但仍占位（直接 skip 绘制即可）
        if (ch.trim() === '') continue
        // DOM 坐标是视口坐标；canvas 覆盖视口，故直接用；按字宽居中到该字符盒
        o.fillText(ch, rect.left, rect.top)
        drew = true
      }
    }

    // 兜底：Range 一个字都没画出来时（极端环境），退回按 DOM 顶行顺序排
    if (!drew) {
      const startX = (it.x != null && it.x !== 0) ? it.x : padX
      const startY = (it.y != null && it.y !== 0) ? it.y
        : (cursorY != null ? cursorY : (H / 2 - items.length * size * 0.9))
      o.fillText(it.text, startX, startY)
      cursorY = startY + size * 1.5
    }
  })

  log('captureText 完成，绘制节点数：', items.filter(i => i.text).length)
  return o.getImageData(0, 0, W, H)
}

function spawnParticle(x, y, hot) {
  const spark = Math.random() < 0.7
  particles.push({
    x: x + (Math.random() - 0.5) * 6,
    y,
    vx: (Math.random() - 0.5) * (spark ? 1.4 : 0.5),
    vy: -0.5 - Math.random() * (spark ? 2.4 : 1.2),
    g: spark ? 0.03 : 0.008,               // 重力：火花回落，烟继续升
    life: 1,
    decay: spark ? 0.02 + Math.random() * 0.03 : 0.01 + Math.random() * 0.015,
    r: spark ? 0.8 + Math.random() * 1.8 : 2 + Math.random() * 4,
    spark,
    hot: hot != null ? hot : Math.random() < 0.55,
    flick: Math.random() * Math.PI * 2,
  })
}

function startBurn() {
  if (burning || burned.value) return
  log('startBurn 触发')
  burning = true
  if (hint.value) hint.value.style.display = 'none'

  // ★ 兜底 1：捕获阶段任何异常都不允许中断 → 否则会“文字还在、点了没反应”
  try {
    imgData = captureText()
  } catch (e) {
    log('captureText 异常：', e)
    imgData = null
  }

  // ★ 兜底 2：一张文字像素都没抓到 → 直接收尾淡出，别把黑幕挂死
  let hasText = false
  if (imgData) {
    const d = imgData.data
    for (let i = 3; i < d.length; i += 4) { if (d[i] > 10) { hasText = true; break } }
  }
  if (!hasText) {
    log('未捕获到任何文字像素，走兜底收尾')
    burning = false
    finish()
    return
  }

  hidingText.value = true          // 隐藏 DOM 文字，只剩 canvas 在烧，杜绝“重影/新行”
  // ★ 把全分辨率文字 alpha 降采样到低分辨率：取块内最大 alpha，保住细笔画不丢
  const { width, height, data } = imgData
  simAlpha = new Uint8Array(SW * SH)
  const sx = width / SW, sy = height / SH
  for (let y = 0; y < SH; y++) {
    const y0 = (y * sy) | 0, y1 = Math.min(height, ((y + 1) * sy) | 0)
    for (let x = 0; x < SW; x++) {
      const x0 = (x * sx) | 0, x1 = Math.min(width, ((x + 1) * sx) | 0)
      let maxA = 0
      for (let yy = y0; yy < y1; yy++) {
        let p = (yy * width + x0) * 4 + 3
        for (let xx = x0; xx < x1; xx++, p += 4) {
          if (data[p] > maxA) maxA = data[p]
        }
      }
      simAlpha[y * SW + x] = maxA
    }
  }
  // ★ 低分辨率下构建 ignitions（只遍历 SW*SH，约全屏 1/8）
  ignitions = new Float32Array(SW * SH)
  for (let y = 0; y < SH; y++) {
    for (let x = 0; x < SW; x++) {
      const idx = y * SW + x
      if (simAlpha[idx] > 10) {
        const n = noise(x * 0.03, y * 0.03) * 0.4 + noise(x * 0.12, y * 0.12) * 0.15
        ignitions[idx] = (y / SH) + n - 0.15
      } else {
        ignitions[idx] = Infinity
      }
    }
  }
  burnLevel = -0.05
  lastT = performance.now()

  // ★ 兜底 3：看门狗——4.5s 内没烧完就强制收尾，防任何意外卡死
  if (watchdogId) clearTimeout(watchdogId)
  watchdogId = setTimeout(() => {
    if (burning) { log('看门狗触发，强制收尾'); finish() }
  }, 4500)

  rafId = requestAnimationFrame(tick)
}

function tick(now) {
  if (!burning) return
  const dt = Math.min(2.5, (now - lastT) / 16.67 || 1)
  lastT = now
  burnLevel += 0.0075 * dt
  // 复用缓冲区，逐像素只写非 Infinity 的文字点；32 位整像素写入（小端 ABGR）
  const od32 = out32
  od32.fill(0)                       // 每帧清 0（透明），比 createImageData 便宜得多
  let alive = 0
  for (let idx = 0; idx < ignitions.length; idx++) {
    const ig = ignitions[idx]
    if (ig === Infinity) continue
    const diff = ig - burnLevel
    let r, g, b, a
    if (diff > EDGE) {
      // 未燃：文字本体（偏暖白）
      r = 233; g = 229; b = 220; a = simAlpha[idx]
      alive++
    } else if (diff > 0) {
      // ★ 火舌前沿：白热→黄→橙→红，越靠燃点越白热
      const t = diff / EDGE          // 0(将要熄灭) → 1(刚点燃，最热)
      if (t > 0.72) { r = 255; g = 250; b = 210 }
      else if (t > 0.45) { r = 255; g = (200 + 55 * t) | 0; b = (60 + 90 * t) | 0 }
      else if (t > 0.2) { r = 255; g = (110 + 120 * t) | 0; b = (15 + 40 * t) | 0 }
      else { r = (150 + 105 * t) | 0; g = (35 + 60 * t) | 0; b = (10 + 10 * t) | 0 }
      a = (simAlpha[idx] * (0.55 + 0.45 * t)) | 0
      // 火舌处喷火花（限流 + 上限）
      if (particles.length < MAX_PARTICLES) {
        if (Math.random() < 0.02) spawnParticle((idx % SW) / SIM, ((idx / SW) | 0) / SIM, t > 0.5)
        else if (t < 0.25 && Math.random() < 0.004) spawnParticle((idx % SW) / SIM, ((idx / SW) | 0) / SIM, false)
      }
    } else {
      // ★ 已燃尽：留下焦黑炭痕（半透明暗色），会被下方淡出收尾
      r = 26; g = 20; b = 18; a = (simAlpha[idx] * 0.5) | 0
    }
    // 小端：内存序 R,G,B,A → 低字节是 R
    od32[idx] = (a << 24) | (b << 16) | (g << 8) | r
  }
  // 低分辨率缓冲 → 离屏画布 → 放大贴回主画布（双线性放大天然把火焰糊软，正好）
  simCtx.putImageData(outImg, 0, 0)
  ctx.clearRect(0, 0, W, H)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(simCanvas, 0, 0, SW, SH, 0, 0, W, H)

  // ★ 火花/余烬/烟：叠加发光
  ctx.globalCompositeOperation = 'lighter'
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i]
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += pt.g * dt; pt.life -= pt.decay * dt
    if (pt.life <= 0) { particles.splice(i, 1); continue }
    const a = Math.max(0, pt.life)
    pt.flick += 0.3 * dt
    const fl = 0.7 + 0.3 * Math.sin(pt.flick)
    if (pt.spark) {
      // 火花：带辉光的亮点 + 拖尾
      ctx.shadowBlur = 8; ctx.shadowColor = pt.hot ? '#ffd24a' : '#ff5a12'
      ctx.globalAlpha = a * fl
      ctx.fillStyle = pt.hot ? '#fff2a8' : '#ff7a1e'
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = a * 0.35
      ctx.beginPath(); ctx.arc(pt.x, pt.y + 2, pt.r * 1.6, 0, Math.PI * 2); ctx.fill()
      ctx.shadowBlur = 0
    } else {
      // 烟/余烬：暗红渐变团，缓慢升腾
      ctx.globalAlpha = a * 0.5
      const grd = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, pt.r * 2)
      grd.addColorStop(0, 'rgba(120,40,10,0.9)')
      grd.addColorStop(1, 'rgba(20,16,14,0)')
      ctx.fillStyle = grd
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r * 2, 0, Math.PI * 2); ctx.fill()
    }
  }
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1

  if (alive > 0 || particles.length > 0) {
    rafId = requestAnimationFrame(tick)
  } else {
    ctx.clearRect(0, 0, W, H)
    finish()
  }
}

function finish() {
  if (watchdogId) { clearTimeout(watchdogId); watchdogId = null }
  burning = false
  if (props.oncePerSession && typeof window !== 'undefined') {
    try { window.sessionStorage.setItem('burned', '1') } catch (_) {}
  }
  fading.value = true
  // 等淡出过渡结束再卸载燃烧层，露出正文（焦痕随整层一起淡出）
  setTimeout(() => {
    burned.value = true
    emit('done')
    if (props.autoScroll) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }, 700)
}

function onKey(e) { if (e.key === 'Enter' || e.key === ' ') startBurn() }

function onTap(e) {
  e.stopPropagation()
  e.preventDefault()
  startBurn()
}

onMounted(async () => {
  await nextTick()
  // 会话内已播过则直接跳过
  if (props.oncePerSession && typeof window !== 'undefined') {
    let seen = false
    try { seen = window.sessionStorage.getItem('burned') === '1' } catch (_) {}
    if (seen) { burned.value = true; emit('done'); return }
  }
  canvas = fire.value
  if (!canvas) return
  ctx = canvas.getContext('2d')
  noise = makeNoise()
  resize()
  window.addEventListener('resize', resize)
  document.addEventListener('click', startBurn)
  document.addEventListener('keydown', onKey)
  setTimeout(() => hint.value && hint.value.classList.add('show'), 3200)
  log('已挂载，lines 行数：', props.lines.length)
})

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  if (watchdogId) clearTimeout(watchdogId)
  window.removeEventListener('resize', resize)
  document.removeEventListener('click', startBurn)
  document.removeEventListener('keydown', onKey)
})
</script>

<style>
.burn-intro { position: fixed; inset: 0; z-index: 9999; background: #050505; transition: opacity .7s ease; }
.burn-intro.done { opacity: 0; pointer-events: none; }

.burn-intro__intro {
  position: fixed; inset: 0;
  display: flex; flex-direction: column;
  align-items: flex-end; justify-content: center;
  gap: .35em; padding: 0 8vw; z-index: 1;
  transition: opacity .18s ease;
}
.burn-intro__intro.hidden { opacity: 0; }   /* 点击瞬间隐去 DOM 文字，交给 canvas */
.burn-intro__line {
  font-size: clamp(20px, 4vw, 44px);
  letter-spacing: .15em; color: #e9e4da;
  opacity: 0; transform: translateY(8px);
  animation: burnRise 1.6s ease forwards;
  text-align: right;                        /* 与 canvas 折行右对齐保持一致，点击不跳 */
}
@keyframes burnRise { to { opacity: 1; transform: none; } }

.burn-intro__hint {
  position: fixed; left: 0; right: 0; bottom: 6vh;
  text-align: center; letter-spacing: .4em;
  font-size: 13px; color: #8a8175; z-index: 1; opacity: 0;
  animation: burnBlink 2.4s ease 2.2s forwards;
}
@keyframes burnBlink { 0% { opacity: 0 } 50% { opacity: .8 } 100% { opacity: 0 } }
.burn-intro__hint.show { animation: burnPulse 1.8s ease-in-out infinite; }
@keyframes burnPulse { 0%, 100% { opacity: .25 } 50% { opacity: .9 } }

.burn-intro__fire { position: fixed; inset: 0; z-index: 2; pointer-events: none; }
</style>
