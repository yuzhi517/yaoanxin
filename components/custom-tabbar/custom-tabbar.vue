<template>
  <view class="dock" :class="{ large: user.elder }">
    <button v-for="item in tabs" :key="item.key" class="dock-item" :class="{ selected: active === item.key }" :aria-label="item.label" :aria-current="active === item.key ? 'page' : undefined" @tap="go(item)">
      <view v-if="item.key === 'scan'" class="scan-orb"><image src="/static/icons/scan.svg" class="scan-mark" /></view>
      <view v-else class="nav-mark"><image class="nav-icon" :src="item.icon" /></view>
      <text class="nav-label">{{ item.label }}</text>
    </button>
  </view>
</template>

<script setup>
import { useUser } from '../../stores/user.js'
import { notify } from '../../utils/format.js'
const props = defineProps({ active: { type: String, required: true } })
const user = useUser()
const tabs = [['home','首页'],['medbox','药箱'],['scan','扫一扫'],['health','健康'],['profile','我的']].map(([key,label]) => ({
  key, label, icon: '/static/icons/' + (key === 'medbox' ? 'box' : key) + '.svg'
}))
function go(item) {
  if (item.key === 'scan') return uni.navigateTo({ url: '/pages-ai/scanner/index?mode=scan', fail: notify })
  if (props.active !== item.key) uni.switchTab({ url: '/pages/' + item.key + '/index', fail: notify })
}
</script>

<style scoped>
.dock { position: fixed; left: 0; right: 0; bottom: 0; z-index: 10; display: flex; align-items: flex-end; background: #fff; box-shadow: 0 -5rpx 32rpx #1745350c; border-top: 1px solid #e0eae2; padding: 10rpx 8rpx calc(10rpx + env(safe-area-inset-bottom)); }
.dock-item { flex: 1; position: relative; overflow: visible; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 6rpx; min-height: max(50px,100rpx); padding: 0 0 4rpx; margin: 0; background: transparent; border: 0; border-radius: 0; color: #526962; line-height: 1.3; font-weight: 600; }
.dock-item::after { border: 0; }
.nav-mark { width: 85rpx; height: 52rpx; display: flex; align-items: center; justify-content: center; border-radius: 30rpx; }
.nav-icon { width: 48rpx; height: 48rpx; opacity: .82; filter: grayscale(.95); }
.nav-label { font-size: var(--tiny); }
.selected { color: var(--accent); font-weight: 800; }
.selected .nav-mark { background: #d9f3e5; }
.selected .nav-icon { opacity: 1; filter: none; }
.scan-orb { background: #076956; width: 102rpx; height: 94rpx; border: 7rpx solid #fff; box-shadow: 0 6rpx 18rpx #07574924; border-radius: 36rpx; position: absolute; bottom: calc(var(--tiny) * 1.3 + 8rpx); display: flex; align-items: center; justify-content: center; }
.scan-mark { width: 56rpx; height: 56rpx; filter: brightness(0) invert(1); }
.large .dock-item { min-height: max(62px,122rpx); }
</style>
