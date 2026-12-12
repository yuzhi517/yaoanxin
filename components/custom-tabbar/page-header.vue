<template>
  <view class="masthead" :style="{ paddingTop: (status + 9) + 'px' }">
    <view class="brand">
      <image src="/static/art/mark.svg" class="mark" mode="aspectFit" aria-hidden="true" />
      <text class="wordmark">药安心</text>
    </view>
    <button class="plain reading" :aria-label="user.elder ? '切换回标准版' : '开启大字版'" @tap="user.setElder(!user.elder)">
      <text class="type" aria-hidden="true">Aa</text>{{ user.elder ? '标准版' : '大字版' }}
    </button>
    <view v-if="!hideMember" class="who"><member-switcher /></view>
  </view>
  <view v-if="title" class="page-intro">
    <view class="heading">{{ title }}</view>
    <text v-if="eyebrow" class="sub">{{ eyebrow }}</text>
  </view>
</template>

<script setup>
import MemberSwitcher from '../member-switcher/member-switcher.vue'
import { useUser } from '../../stores/user.js'
defineProps({ title: String, eyebrow: String, hideMember: Boolean })
const user = useUser()
const status = uni.getSystemInfoSync().statusBarHeight || 0
</script>

<style scoped>
.masthead, .brand, .reading, .page-intro { display: flex; align-items: center; }
.masthead { gap: 12rpx; padding-bottom: 20rpx; }
.brand { gap: 12rpx; flex: none; margin-right: auto; }
.mark { width: 64rpx; height: 64rpx; }
.wordmark { font-size: max(20px,41rpx); font-weight: 850; letter-spacing: 1rpx; color: #10493d; }
.reading { padding: 0 14rpx; min-height: 44px; font-size: var(--small); font-weight: 700; color: var(--accent); gap: 8rpx; flex: none; }
.type { font-size: 1.15em; letter-spacing:-1px; font-family:Arial,sans-serif; }
.who { min-width: 0; max-width: 40%; }
.page-intro { flex-wrap: wrap; justify-content: space-between; gap: 8rpx 20rpx; margin: 8rpx 0 28rpx; }
.heading { margin: 0; }
.elder-mode .type { display: none; }
@media(max-width:359px){ .type { display: none; } .reading { padding: 0 8rpx; } }
</style>
