<template>
  <!-- 太阳升起转场层：自然天空穹顶 + 太阳，播完自身淡出并卸载 -->
  <div v-if="!risen" class="sunrise" :class="{ done: fading }">
    <!-- 模拟天空的穹顶 -->
    <div class="dome">
      <!-- 基础天光渐变 -->
      <div class="dome__base"></div>
      <!-- 云隙光 / 丁达尔效应 (柔和放射) -->
      <div class="dome__rays"></div>
      <!-- 大气环流 / 高空云层 -->
      <div class="dome__clouds"></div>
      
      <!-- 中心环境大光晕 (太阳升起时被点亮) -->
      <div class="dome__glow"></div>
      
      <!-- 底部上升的光雾 (营造空间层次) -->
      <div class="dome__fog"></div>
    </div>

    <!-- 太阳专属光效层 -->
    <div class="sun-container" :style="{ animationDelay: delayBefore + 'ms' }">
      <!-- 影视级横向镜头光晕 (Lens Flare) -->
      <div class="lens-flare"></div>
      
      <!-- 太阳本体及日冕 -->
      <div class="sun-body">
        <div class="sun-corona"></div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'

const props = defineProps({
  delayBefore: { type: Number, default: 1000 },
  duration: { type: Number, default: 1800 },
  holdAfter: { type: Number, default: 0 },
  fade: { type: Number, default: 700 },
  oncePerSession: { type: Boolean, default: false },
  debug: { type: Boolean, default: false },
})
const emit = defineEmits(['done'])

const risen = ref(false)
const fading = ref(false)

let fadeTimer = null
let doneTimer = null

function log(...args) {
  if (props.debug) console.log('[SunriseEntry]', ...args)
}

function finish() {
  log('finish 触发，开始淡出')
  fading.value = true
  doneTimer = setTimeout(() => {
    risen.value = true
    emit('done')
    log('done 已派发，浮层卸载')
  }, props.fade)
}

onMounted(async () => {
  await nextTick()
  if (props.oncePerSession && typeof window !== 'undefined') {
    let seen = false
    try { seen = window.sessionStorage.getItem('sunrise') === '1' } catch (_) {}
    if (seen) { risen.value = true; emit('done'); return }
    try { window.sessionStorage.setItem('sunrise', '1') } catch (_) {}
  }
  log('已挂载，delayBefore=', props.delayBefore)
  fadeTimer = setTimeout(finish, props.delayBefore + props.duration + props.holdAfter)
})

onBeforeUnmount(() => {
  if (fadeTimer) clearTimeout(fadeTimer)
  if (doneTimer) clearTimeout(doneTimer)
})
</script>

<style>
.sunrise {
  position: fixed; inset: 0; z-index: 99999;
  overflow: hidden;
  background: #d97b1c; /* 兜底底色 */
  transition: opacity .7s ease;
}
.sunrise.done { opacity: 0; pointer-events: none; }

/* ===== 模拟天空的穹顶 ===== */
.dome { 
  position: absolute; 
  inset: 0; 
  overflow: hidden;
}

/* 1. 基础天光 (中心色彩稍微提亮) */
.dome__base {
  position: absolute; inset: 0;
  background: radial-gradient(
    circle at 50% 30%, 
    #ffe4b5 0%, /* 原本 #ffd88a，提亮为偏白金色 */
    #f6a83c 35%, 
    #d97b1c 70%, 
    #9e460e 100%
  );
}

/* 2. 云隙光（丁达尔效应） */
.dome__rays {
  position: absolute; 
  inset: -30% -30% auto -30%;
  height: 150%;
  background: repeating-conic-gradient(
    from 0deg at 50% 26%,
    transparent 0deg,
    transparent 6deg,
    rgba(255, 245, 210, 0.2) 8deg,
    transparent 12deg,
    transparent 18deg
  );
  filter: blur(15px);
  -webkit-mask-image: radial-gradient(120% 100% at 50% 26%, #000 15%, transparent 75%);
          mask-image: radial-gradient(120% 100% at 50% 26%, #000 15%, transparent 75%);
  transform-origin: 50% 26%;
  opacity: 0.3;
  
  animation: 
    sky-rotate 120s linear infinite,
    rays-brighten 1.8s ease-out forwards;
  animation-delay: 0ms, 1000ms;
}

/* 3. 大气云层 */
.dome__clouds {
  position: absolute; inset: 0;
  background: 
    radial-gradient(ellipse 80% 30% at 50% 20%, rgba(255, 255, 255, 0.25) 0%, transparent 60%),
    radial-gradient(ellipse 70% 40% at 20% 40%, rgba(255, 200, 150, 0.15) 0%, transparent 60%),
    radial-gradient(ellipse 60% 40% at 80% 40%, rgba(255, 230, 180, 0.15) 0%, transparent 60%);
  filter: blur(25px);
  mix-blend-mode: screen;
  animation: cloud-drift 20s ease-in-out infinite alternate;
}

/* 4. 中心环境大光晕 (核心提亮区) */
.dome__glow {
  position: absolute; left: 50%; top: 30%;
  width: 90vw; height: 90vw;
  transform: translate(-50%, -50%);
  background: radial-gradient(
    circle, 
    rgba(255, 255, 255, 1) 0%,     /* 纯白中心 */
    rgba(255, 255, 255, 0.6) 20%,  /* 增加白光的扩散半径 */
    rgba(255, 220, 140, 0.4) 40%, 
    transparent 70%
  );
  pointer-events: none;
  opacity: 0.6;
  animation: glow-intensify 1.8s ease-out forwards;
  animation-delay: 1000ms;
}

/* 5. 底部光雾 */
.dome__fog {
  position: absolute; bottom: -10%; left: 0; right: 0;
  height: 50%;
  background: radial-gradient(
    ellipse at bottom, 
    rgba(255, 180, 80, 0.6) 0%, 
    rgba(255, 140, 50, 0.2) 40%, 
    transparent 70%
  );
  filter: blur(20px);
  opacity: 0.4;
  animation: fog-rise 1.8s ease-out forwards;
  animation-delay: 1000ms;
}

/* ===== 太阳专属光效层 ===== */
.sun-container {
  position: absolute;
  left: 50%; 
  top: 120%;
  width: 260px; 
  height: 260px;
  margin-left: -130px; 
  margin-top: -130px;
  
  animation: sun-rise 1.8s cubic-bezier(.22, .68, .36, 1) forwards;
}

/* 太阳本体 */
.sun-body {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: radial-gradient(
    circle at 50% 50%, 
    #ffffff 0%, 
    #ffffff 15%, 
    #fff2a8 40%, 
    #ffd24a 65%, 
    #ff8a00 100%
  );
  
  box-shadow: 
    0 0 30px 10px #ffffff,                     
    0 0 80px 30px #ffea7c,                     
    0 0 180px 70px #ff9d2f,                    
    0 0 350px 150px rgba(255, 100, 0, 0.4);    
}

/* 日冕效果：动态呼吸的强光 */
.sun-corona {
  position: absolute;
  inset: -20px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255,255,255,0.9) 0%, rgba(255, 220, 100, 0.4) 40%, transparent 70%);
  filter: blur(15px);
  animation: corona-pulse 3s ease-in-out infinite alternate;
  animation-delay: 2800ms; 
}

/* 影视级横向镜头光晕 (Lens Flare) */
.lens-flare {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%) scaleX(0);
  width: 800px;
  height: 4px;
  background: linear-gradient(
    90deg, 
    transparent 0%, 
    rgba(255, 255, 255, 0.8) 20%, 
    #ffffff 50%, 
    rgba(255, 255, 255, 0.8) 80%, 
    transparent 100%
  );
  border-radius: 50%;
  filter: blur(4px);
  opacity: 0;
  mix-blend-mode: screen;
  
  animation: flare-expand 1.2s cubic-bezier(.16, .84, .44, 1) forwards;
  animation-delay: 2500ms; 
}

/* ===== 动画关键帧 ===== */
@keyframes sky-rotate {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

/* 提高光线的最终亮度 */
@keyframes rays-brighten {
  0%   { opacity: 0.3; filter: blur(15px) brightness(1); }
  100% { opacity: 1; filter: blur(20px) brightness(1.8); } 
}

@keyframes cloud-drift {
  0% { transform: translateX(-3%) scale(1); opacity: 0.6; }
  100% { transform: translateX(3%) scale(1.05); opacity: 1; }
}

/* 光晕最终的扩张范围更大，白光更亮 */
@keyframes glow-intensify {
  0%   { opacity: 0.6; transform: translate(-50%, -50%) scale(0.8); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1.25); } 
}

@keyframes fog-rise {
  0%   { opacity: 0.4; transform: translateY(10%); }
  100% { opacity: 0.8; transform: translateY(0); }
}

@keyframes sun-rise {
  0%   { top: 120%; transform: scale(.6); }
  100% { top: 38%;  transform: scale(1); } 
}

@keyframes corona-pulse {
  0% { transform: scale(1); opacity: 0.8; }
  100% { transform: scale(1.15); opacity: 1; }
}

@keyframes flare-expand {
  0% { transform: translate(-50%, -50%) scaleX(0); opacity: 0; }
  30% { opacity: 1; }
  100% { transform: translate(-50%, -50%) scaleX(1); opacity: 0.8; }
}

@media (prefers-reduced-motion: reduce) {
  .dome__rays, .dome__clouds, .dome__glow, .dome__fog { animation: none; }
  .sun-container { animation: none; top: 38%; transform: scale(1); }
  .sun-corona, .lens-flare { animation: none; opacity: 1; transform: translate(-50%, -50%) scaleX(1); }
}
</style>