<!-- Vue 3 的应用根只注册生命周期，页面视图由平台路由挂载。 -->
<!-- #ifndef VUE3 -->
<template>
  <slot />
</template>
<!-- #endif -->

<script setup>
import { onLaunch, onShow } from '@dcloudio/uni-app'
import { watch } from 'vue'
import { useFamily } from './stores/family.js'
import { useUser } from './stores/user.js'
import { useMedbox } from './stores/medbox.js'
import { familyCall, needsLogin, runtimeMode } from './utils/cloud-client.js'
import { notify } from './utils/format.js'
import { startDueWatcher } from './utils/due-watcher.js'

// #ifdef APP-PLUS
let binding = null
let boundAccount = ''
async function bindDevice() {
  if (typeof uni.getPushClientId !== 'function' || await runtimeMode() !== 'cloud' || await needsLogin()) return
  const family = useFamily()
  await family.init()
  const uid = family.uid
  if (!family.familyId || !uid || binding) return
  binding = new Promise((resolve, reject) => uni.getPushClientId({ success: resolve, fail: reject }))
  try {
    const { cid } = await binding
    if (!cid || uid !== family.uid || boundAccount === uid + '/' + cid) return
    await familyCall('bindPushClientId', cid)
    boundAccount = uid + '/' + cid
  } finally { binding = null }
}
function refreshBinding() { bindDevice().catch(() => {}) }
async function onPush(event) {
  if (event?.type !== 'click') return
  let payload = event.data?.payload
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload) } catch { return }
  }
  const route = payload?.route
  if (!['/pages/home/index', '/pages/medbox/index'].includes(route)) return
  try {
    if (await runtimeMode() !== 'cloud') return
    if (await needsLogin()) {
      uni.switchTab({ url: '/pages/profile/index' })
      return
    }
    const family = useFamily()
    if (route === '/pages/home/index') {
      if (typeof payload.member_id !== 'string' || !payload.member_id || typeof payload.log_id !== 'string' || !payload.log_id) return
      family.apply(await familyCall('openGuardianLog', payload.member_id, payload.log_id))
      family.select(payload.member_id)
      useUser().alertLogId = payload.log_id
    } else {
      await family.init(true)
      if (payload.filter === 'attention') useMedbox().nextFilter = 'attention'
    }
    uni.switchTab({ url: route, fail: () => notify('打开提醒失败，请从底部导航查看') })
  } catch (e) { notify(e) }
}
// #endif

onLaunch(() => {
  uni.hideTabBar({ animation: false, fail: () => {} })
  // 到点提醒：任何页面都会轮询当天待服流水并弹窗（App 原生闹钟可用时自动让位）。
  startDueWatcher()
  // #ifdef APP-PLUS
  try { uni.onPushMessage?.(onPush) } catch { /* 部分标准基座缺少推送模块 */ }
  watch(() => [useFamily().uid, useFamily().familyId], refreshBinding)
  refreshBinding()
  // #endif
})
// #ifdef APP-PLUS
onShow(refreshBinding)
// #endif
</script>

<style lang="scss">
@import './common/styles/common.scss';
</style>
