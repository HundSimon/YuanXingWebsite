<template>
  <!-- 燃烧转场层：纯叠加浮层，播完自身淡出并卸载，不影响页面任何原有逻辑 -->
  <div v-if="!burned" class="burn-intro" :class="{ done: fading }">
    <!-- 舞台一：引言 -->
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
  lines: { type: Array, default: () => [] },
  autoScroll: { type: Boolean, default: false },
  oncePerSession: { type: Boolean, default: false },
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
let watchdogId = null

// ★ 使用全分辨率 1.0 保证绝对清晰
const SIM = 1
const EDGE = 0.06 // 燃烧边缘宽度
const MAX_PARTICLES = 100
let simCanvas, simCtx, SW, SH
let outImg = null, out32 = null
let simAlpha = null

// ★ 包围盒区域（用于只遍历文字所在的像素，极大幅度提升性能）
let minX = 0, maxX = 0, minY = 0, maxY = 0

function log(...args) {
  if (props.debug) console.log('[BurnIntro]', ...args)
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2)
  W = window.innerWidth
  H = window.innerHeight
  
  // 主画布
  canvas.width = W * DPR
  canvas.height = H * DPR
  canvas.style.width = W + 'px'
  canvas.style.height = H + 'px'
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  
  // 运算画布（尺寸与物理像素一致）
  SW = W
  SH = H
  if (!simCanvas) simCanvas = document.createElement('canvas')
  simCanvas.width = SW
  simCanvas.height = SH
  simCtx = simCanvas.getContext('2d', { willReadFrequently: true })
  outImg = ctx.createImageData(SW, SH)
  out32 = new Uint32Array(outImg.data.buffer)
}

function makeNoise() {
  const size = 256, g = new Float32Array(size * size)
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

function captureText() {
  const off = document.createElement('canvas')
  off.width = SW
  off.height = SH
  const o = off.getContext('2d')
  o.clearRect(0, 0, SW, SH)
  o.textBaseline = 'top'

  let textLines = []
  if (props.lines && props.lines.length) {
    textLines = props.lines
  } else if (intro.value) {
    const els = intro.value.querySelectorAll('.burn-intro__line')
    textLines = els.length 
      ? Array.from(els).map(el => el.textContent.trim())
      : Array.from(intro.value.children).map(el => el.textContent.trim())
  }

  let realSize = Math.max(20, Math.min(W * 0.045, 44))
  let realWeight = '400'
  let realFamily = '"PingFang SC","Microsoft YaHei","WenQuanYi Micro Hei",sans-serif'
  let realColor = '#e9e4da'

  if (intro.value) {
    const sampleEl = intro.value.querySelector('.burn-intro__line') || intro.value.firstElementChild
    if (sampleEl) {
      const cs = window.getComputedStyle(sampleEl)
      if (cs.fontWeight) realWeight = cs.fontWeight
      if (cs.fontFamily) realFamily = cs.fontFamily
      if (cs.color) realColor = cs.color
      const parsedSize = parseFloat(cs.fontSize)
      if (!isNaN(parsedSize)) realSize = parsedSize
    }
  }

  o.fillStyle = realColor
  const spacing = realSize * 0.15
  const lineHeight = realSize * 1.5
  const padX = W * 0.08

  o.font = `${realWeight} ${realSize}px ${realFamily}`

  let totalH = 0
  const wrappedLines = []

  textLines.forEach(text => {
    if (!text) {
      wrappedLines.push('')
      totalH += lineHeight
      return
    }
    let currentLine = ''
    let currentW = 0
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      const chW = o.measureText(ch).width
      if (currentW + chW + spacing > W - padX * 2 && currentLine.length > 0) {
        wrappedLines.push(currentLine)
        totalH += lineHeight
        currentLine = ch
        currentW = chW + spacing
      } else {
        currentLine += ch
        currentW += chW + spacing
      }
    }
    if (currentLine.length > 0) {
      wrappedLines.push(currentLine)
      totalH += lineHeight
    }
  })

  let startY = (H - totalH) / 2

  wrappedLines.forEach(lineText => {
    if (!lineText) {
      startY += lineHeight
      return
    }
    let lineW = 0
    for (let i = 0; i < lineText.length; i++) {
      lineW += o.measureText(lineText[i]).width + spacing
    }
    lineW -= spacing

    let x = W - padX - lineW
    for (let i = 0; i < lineText.length; i++) {
      const ch = lineText[i]
      const chW = o.measureText(ch).width
      if (ch.trim() !== '') o.fillText(ch, x, startY)
      x += chW + spacing
    }
    startY += lineHeight
  })

  return o.getImageData(0, 0, SW, SH)
}

// ★ 灰烬（飘落的纸灰）与火星
function spawnParticle(x, y, isAsh) {
  particles.push({
    x, y,
    vx: (Math.random() - 0.5) * (isAsh ? 1 : 2),
    vy: -0.5 - Math.random() * (isAsh ? 1.5 : 3),
    g: isAsh ? 0.04 : 0.05,
    life: 1,
    decay: isAsh ? 0.01 + Math.random() * 0.015 : 0.03 + Math.random() * 0.03,
    r: isAsh ? 1 + Math.random() * 2 : 1 + Math.random() * 1.5,
    isAsh,
    flick: Math.random() * Math.PI * 2,
    rot: Math.random() * Math.PI,
    rotV: (Math.random() - 0.5) * 0.15
  })
}

function startBurn() {
  if (burning || burned.value) return
  log('startBurn 触发')
  burning = true
  if (hint.value) hint.value.style.display = 'none'

  try {
    imgData = captureText()
  } catch (e) {
    log('captureText 异常：', e)
    imgData = null
  }

  let hasText = false
  if (imgData) {
    const d = imgData.data
    for (let i = 3; i < d.length; i += 4) { if (d[i] > 10) { hasText = true; break } }
  }
  if (!hasText) {
    burning = false
    finish()
    return
  }

  hidingText.value = true
  const { data } = imgData
  
  simAlpha = new Uint8Array(SW * SH)
  for (let i = 0; i < simAlpha.length; i++) {
    simAlpha[i] = data[i * 4 + 3]
  }
  
  // ★ 计算包围盒（大幅提升性能的核心）
  minX = SW; maxX = 0; minY = SH; maxY = 0;
  ignitions = new Float32Array(SW * SH)
  
  for (let y = 0; y < SH; y++) {
    for (let x = 0; x < SW; x++) {
      const idx = y * SW + x
      if (simAlpha[idx] > 10) {
        // 更新包围盒
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y

        // 纸张燃烧的蔓延逻辑：自下而上 + 噪点扰动
        const n = noise(x * 0.03, y * 0.03) * 0.5 + noise(x * 0.1, y * 0.1) * 0.2
        ignitions[idx] = (y / SH) + n - 0.15
      } else {
        ignitions[idx] = Infinity
      }
    }
  }
  
  // 预留一点边界
  minX = Math.max(0, minX - 20); maxX = Math.min(SW - 1, maxX + 20);
  minY = Math.max(0, minY - 20); maxY = Math.min(SH - 1, maxY + 20);

  burnLevel = -0.1
  lastT = performance.now()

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
  
  // 燃烧速度
  burnLevel += 0.006 * dt 
  const od32 = out32
  od32.fill(0)
  let alive = 0

  // ★ 只遍历包围盒内部的像素，比全屏遍历快 10 倍以上
  for (let y = minY; y <= maxY; y++) {
    const yOffset = y * SW
    for (let x = minX; x <= maxX; x++) {
      const idx = yOffset + x
      const ig = ignitions[idx]
      if (ig === Infinity) continue
      const diff = ig - burnLevel
      let r, g, b, a

      if (diff > EDGE) {
        // 1. 未燃烧区域：高清晰度，保持原有的偏白文字色
        r = 240; g = 235; b = 225; a = simAlpha[idx]
        alive++
      } else if (diff > 0) {
        // 2. 燃烧前沿区域：纸张的炭化过程
        const t = diff / EDGE
        if (t > 0.65) {
          // 白热内焰（刚刚接触纸张的极度高温）
          r = 255; g = 240; b = 180;
        } else if (t > 0.25) {
          // 橙红色明火
          r = 255; g = (80 + 100 * t) | 0; b = 15;
        } else {
          // ★ 厚重的暗黑色碳化边缘（焦炭）
          r = 25; g = 12; b = 8;
        }
        a = simAlpha[idx]

        // 抛出灰烬和火星
        if (Math.random() < 0.015) {
          spawnParticle(x, y, Math.random() < 0.7) // 70% 是灰烬
        }
      } else {
        // 3. 烧毁区域：保留残缺的焦炭感（随机噪点灰烬）
        const n = noise(x * 0.1, y * 0.1)
        if (n > 0.55) {
          r = 15; g = 10; b = 5; a = (simAlpha[idx] * 0.4) | 0;
        } else {
          a = 0;
        }
      }
      
      od32[idx] = (a << 24) | (b << 16) | (g << 8) | r
    }
  }

  simCtx.putImageData(outImg, 0, 0)
  ctx.clearRect(0, 0, W, H)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(simCanvas, 0, 0, SW, SH, 0, 0, W, H)

  // 粒子层渲染 (去掉了全局背景闪烁)
  ctx.globalCompositeOperation = 'lighter'
  
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i]
    pt.x += pt.vx * dt
    pt.y += pt.vy * dt
    pt.vy += pt.g * dt
    pt.life -= pt.decay * dt
    pt.rot += pt.rotV * dt

    if (pt.life <= 0) {
      particles.splice(i, 1)
      continue
    }

    const a = Math.max(0, pt.life)

    if (pt.isAsh) {
      // 灰烬：像碎纸片一样旋转、飘落，使用 source-over 正常混合
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = `rgba(20, 15, 10, ${a})`
      ctx.save()
      ctx.translate(pt.x, pt.y)
      ctx.rotate(pt.rot)
      ctx.fillRect(-pt.r, -pt.r, pt.r * 2, pt.r * 1.5)
      ctx.restore()
      ctx.globalCompositeOperation = 'lighter'
    } else {
      // 火星：发光点
      const fl = 0.7 + 0.3 * Math.sin(pt.flick)
      ctx.globalAlpha = a * fl
      ctx.fillStyle = '#ffaa33'
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2)
      ctx.fill()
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
}
.burn-intro__intro.hidden { opacity: 0; pointer-events: none; }

.burn-intro__line {
  font-size: clamp(20px, 4vw, 44px);
  font-weight: 400; 
  letter-spacing: .15em; color: #e9e4da;
  line-height: 1.5; 
  opacity: 0; transform: translateY(8px);
  animation: burnRise 1.6s ease forwards;
  text-align: right;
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