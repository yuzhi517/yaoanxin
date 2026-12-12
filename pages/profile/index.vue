<template>
  <view class="screen has-banner tab-page" :class="{ 'elder-mode': user.elder }">
    <page-header :hide-member="signIn" />
    <view class="family-sky">
      <image class="meadow" :src="signIn ? '/static/art/meadow.svg' : '/static/art/nest.svg'" mode="aspectFit" aria-hidden="true" />
      <view class="sky-copy">
        <text class="sky-label">{{ signIn ? '家庭药箱与每日提醒' : '我的家庭' }}</text>
        <view class="fam-name">{{ signIn ? '欢迎使用药安心' : (family.family?.name || '尚未选择家庭') }}</view>
        <text v-if="!signIn && family.family" class="fam-sub">已添加 {{ family.members.length }} 位家人</text>
      </view>
    </view>

    <!-- 云端服务器登录 / 注册卡 -->
    <view v-if="signIn" class="card auth-card">
      <view class="between auth-head">
        <view class="title">{{ authTab === 'login' ? '登录云端家庭' : '注册新账号' }}</view>
        <button class="link" @tap="authTab = authTab === 'login' ? 'register' : 'login'">
          {{ authTab === 'login' ? '没有账号？去注册 ›' : '已有账号？去登录 ›' }}
        </button>
      </view>
      <view v-if="connection" class="between connection" :class="connection" aria-live="polite">
        <text class="hint">{{ connection === 'checking' ? '正在检查服务器连接…' : connection === 'online' ? '已连接药安心服务器' : '暂时无法连接药安心服务器' }}</text>
        <button v-if="connection === 'offline'" class="link" @tap="checkConnection">重新检测</button>
      </view>
      <text v-if="serverUrl.startsWith('http://')" class="hint test-note">连接未加密，请使用测试账号和虚构资料。</text>
      <view class="field"><text class="label">账号</text><input v-model="username" aria-label="账号" class="control" placeholder="2-32位字母/数字/中文" /></view>
      <view class="field"><text class="label">密码</text><input v-model="password" aria-label="密码" class="control" password placeholder="至少 6 位密码" confirm-type="done" @confirm="submitAuth" /></view>
      <button class="btn" :loading="busy" :disabled="busy" @tap="submitAuth">{{ authTab === 'login' ? '立即登录' : '注册并自动建家' }}</button>
      <button class="secondary demo-switch" :disabled="busy" @tap="toggleDemo(true)">免登录体验本机演示</button>
    </view>

    <view v-if="error" class="notice" @tap="load">{{ error }} · 点此重试</view>

    <!-- 家庭名片卡 -->
    <view v-if="!signIn" class="card family-card">
      <button class="plain between fam-link" @tap="members">
        <view>管理家人和漏服通知</view><text class="menu-arrow">›</text>
      </button>
    </view>

    <!-- 老人大字模式主卡 -->
    <view v-if="!signIn" class="card elder-card">
      <view class="row elder-head">
        <text class="type-icon">字</text>
        <view class="elder-copy">
          <view class="title">大字版</view>
          <text class="sub">放大文字和按钮，优先显示最近的提醒</text>
        </view>
      </view>
      <button class="secondary elder-toggle" role="switch" :aria-checked="user.elder" @tap="user.setElder(!user.elder)">
        {{ user.elder ? '切换回标准版' : '开启大字版' }}
      </button>
    </view>

    <!-- 吃药闹钟保障卡 -->
    <button v-if="!signIn" class="card plain menu-card" @tap="openGuide">
      <view class="between">
        <view class="row">
          <view class="menu-icon"><image class="alarm-icon" src="/static/art/reminder.svg" /></view>
          <view>
            <view class="menu-title">提醒权限检查</view>
            <text class="sub">查看手机的提醒方式</text>
          </view>
        </view>
        <text class="menu-arrow">›</text>
      </view>
    </button>

    <!-- 隐私与连接状态说明 -->
    <view v-if="!signIn" class="card subtle-card">
      <view class="subtle-title">隐私保护与用药提醒说明</view>
      <text class="hint">请在上传前遮住姓名、身份证号等个人信息。识别结果仅供参考，用药请遵医嘱。</text>
      <text v-if="mode !== 'local' && serverUrl.startsWith('http://')" class="hint test-note">当前连接未加密，请只使用虚构资料。</text>
      <view class="between demo-foot">
        <text class="demo-note">{{ mode === 'local' ? '本机体验数据' : '云端账号 · ' + accountName }}</text>
        <view class="row">
          <button v-if="mode === 'local'" class="link" :disabled="busy" @tap="reset">恢复样例</button>
          <button v-if="mode === 'local' && serverUrl" class="link" :disabled="busy" @tap="toggleDemo(false)">连云服务器</button>
          <button v-else-if="mode !== 'local' && !signIn" class="link" :disabled="busy" @tap="signOut">退出登录</button>
        </view>
      </view>
    </view>

    <custom-tabbar v-if="!signIn" active="profile" />
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import PageHeader from '../../components/custom-tabbar/page-header.vue'
import CustomTabbar from '../../components/custom-tabbar/custom-tabbar.vue'
import { useUser } from '../../stores/user.js'
import { useFamily } from '../../stores/family.js'
import { useHealth } from '../../stores/health.js'
import { useMedbox } from '../../stores/medbox.js'
import { usePlan } from '../../stores/plan.js'
import {
  SERVER_BASE_URL,
  currentUsername,
  login,
  logout,
  needsLogin,
  register,
  resetLocalDemo,
  runtimeMode,
  serverCapabilities,
  setLocalDemoMode
} from '../../utils/cloud-client.js'
import { hideNativeTabs, notify } from '../../utils/format.js'

const user = useUser(), family = useFamily(), health = useHealth(), box = useMedbox(), plan = usePlan()
const signIn = ref(false), authTab = ref('login'), username = ref(''), password = ref('')
const mode = ref(''), error = ref(''), busy = ref(false), accountName = ref('')
const serverUrl = SERVER_BASE_URL
const connection = ref('')

async function checkConnection() {
  if (connection.value === 'checking') return
  connection.value = 'checking'
  try {
    const caps = await serverCapabilities()
    connection.value = caps ? (caps.mockMode === false ? 'online' : 'offline') : ''
  } catch {
    connection.value = 'offline'
  }
  if (process.env.NODE_ENV === 'development') console.log('[药安心] 服务器连接', connection.value)
}

function openGuide() { uni.navigateTo({ url: '/pages-health/family/alarm-guide' }) }
function members() { uni.navigateTo({ url: '/pages-health/family/members' }) }
async function load() {
  error.value = ''
  try {
    mode.value = await runtimeMode()
    signIn.value = await needsLogin()
    accountName.value = mode.value === 'local' ? '' : currentUsername()
    if (signIn.value) {
      family.$reset()
      checkConnection()
    } else await family.init()
  } catch (e) { error.value = e.message || e.errMsg || '读取失败' }
}
onShow(() => { hideNativeTabs(); load() })
async function perform(fn) {
  if (busy.value) return
  busy.value = true
  try { await fn() } catch (e) { notify(e) } finally { busy.value = false }
}
function submitAuth() {
  perform(async () => {
    try {
      if (authTab.value === 'register') await register(username.value, password.value)
      else await login(username.value, password.value)
    } finally { password.value = '' }
    signIn.value = false
    accountName.value = currentUsername()
    await family.init(true)
    notify(authTab.value === 'register' ? '注册成功，已自动创建家庭' : '登录成功')
    uni.switchTab({ url: '/pages/home/index', fail: notify })
  })
}
function signOut() {
  logout()
  authTab.value = 'login'
  password.value = ''
  family.$reset()
  box.$reset()
  plan.$reset()
  health.$reset()
  signIn.value = true
  accountName.value = ''
  checkConnection()
  notify('已退出登录')
}
async function toggleDemo(enable) {
  setLocalDemoMode(enable)
  family.$reset()
  box.$reset()
  plan.$reset()
  health.$reset()
  await load()
  if (enable && !error.value) uni.switchTab({ url: '/pages/home/index', fail: notify })
}
function reset() {
  uni.showModal({ title: '恢复初始样例数据？', content: '本机创建的示例家庭、档案、计划、药箱和打卡将恢复为初始样例。', confirmText: '恢复',
    success: r => { if (r.confirm) perform(async () => {
      await resetLocalDemo()
      health.$reset()
      plan.$reset()
      box.$reset()
      user.alertLogId = ''
      await family.init(true)
      await Promise.all([box.refresh(), plan.refresh()])
      notify('已恢复初始样例数据')
    }) } })
}
</script>

<style scoped>
.family-sky { position: relative; display:flex; align-items:center; min-height:272rpx; overflow:hidden; background:linear-gradient(110deg,#08564c,#087662); border-radius:40rpx 40rpx 0 0; }
.meadow { position:absolute; right:-2rpx; bottom:-2rpx; width:47%; height:263rpx; }
.sky-copy { position:relative; padding:32rpx 0 32rpx 32rpx; width:54%; }
.sky-label,.fam-sub { font-size:var(--small); color:#dcf6e6; }
.fam-name { font-size:max(21px,43rpx); font-weight:800; color:white; margin:10rpx 0; line-height:1.35; overflow-wrap:anywhere; }
.family-card,.auth-card { border-radius:0 0 var(--radius) var(--radius); }
.auth-card { padding:24rpx 30rpx 32rpx; }
.auth-head, .connection, .demo-foot, .demo-foot .row { flex-wrap:wrap; gap:8rpx 20rpx; }
.connection { justify-content:flex-start; margin-bottom:8rpx; }
.connection .hint { margin-top:0; }
.connection::before { content:''; width:16rpx; height:16rpx; border-radius:50%; background:var(--muted); margin-right:-8rpx; }
.connection.online::before { background:var(--brand); }
.connection.offline::before { background:var(--warn); }
.test-note { font-size:var(--tiny); color:var(--warn-ink); line-height:1.55; }
.auth-card .btn, .demo-switch { width:100%; margin:18rpx 0 0; }
.family-card { padding:8rpx 30rpx; }
.fam-link { width:100%; min-height:var(--tap); text-align:left; font-weight:700; color:var(--accent); }
.type-icon, .menu-icon { width:82rpx; height:82rpx; border-radius:24rpx; display:flex; align-items:center; justify-content:center; flex:none; }
.type-icon { color:var(--safe-ink); background:var(--safe-bg); font-weight:750; font-size:46rpx; }
.elder-card, .subtle-card, .menu-card { margin-top:var(--gap); }
.elder-head { gap:20rpx; }
.elder-copy { flex:1; }
.elder-toggle { width:100%; margin-top:24rpx; }
.menu-card { width:100%; text-align:left; padding:26rpx; background:#fff; border-radius:var(--radius); }
.menu-card .between { flex-wrap:nowrap; }
.menu-card .row { flex:1; gap:20rpx; }
.alarm-icon { width:72rpx; height:72rpx; }
.menu-title { font-size:var(--body); font-weight:700; }
.menu-arrow { font-size:44rpx; color:var(--muted); }
.subtle-card { background:transparent; box-shadow:none; border:1px solid var(--line); }
.subtle-title { font-weight:700; }
.demo-foot { margin-top:16rpx; padding-top:12rpx; border-top:1px solid var(--line); }
.demo-note { font-size:var(--small); color:var(--muted); overflow-wrap:anywhere; }
</style>
