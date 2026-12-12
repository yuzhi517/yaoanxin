<template>
  <view class="screen safe-bottom stack" :class="{ 'elder-mode': user.elder }">
    <view v-if="!drug" class="top-tip">
      <view class="title">选择查询方式</view>
    </view>

    <view v-if="!drug" class="mode-grid">
      <button v-for="m in modes" :key="m.key" class="plain mode-tile" :aria-pressed="mode === m.key" :class="{ active: mode === m.key }" :disabled="busy" @tap="select(m.key)">
        <image class="mode-icon" :src="m.icon" mode="aspectFit" aria-hidden="true" />
        <view class="mode-text">
          <view class="mode-label">{{ noVlm && m.key === 'rx' ? '录入医嘱' : noVlm && m.key === 'food' ? '查食物' : m.label }}</view>
          <text class="mode-short">{{ noVlm && m.key === 'rx' ? '手动建计划' : noVlm && m.key === 'food' ? '输入食物名' : m.short }}</text>
        </view>
      </button>
    </view>

    <view v-if="!drug" class="card finder-box">
      <view class="viewfinder">
        <view class="corner tl" /><view class="corner tr" /><view class="corner bl" /><view class="corner br" />
        <image class="vf-icon" :src="mode === 'scan' ? '/static/art/kit.svg' : current.icon" mode="aspectFit" aria-hidden="true" />
        <view class="vf-title">{{ noVlm && mode === 'rx' ? '按医嘱建立计划' : noVlm && mode === 'food' ? '输入食物名称' : current.title }}</view>
        <text class="vf-hint">{{ hint }}</text>
      </view>

      <view v-if="mode === 'food'" class="action-stack">
        <button v-if="!noVlm" class="btn big-cta orange-cta" :disabled="busy" @tap="food('photo')"><image class="cta-icon" src="/static/icons/camera.svg" /><text>拍食物 / 选照片</text></button>
        <button class="secondary big-sub" :disabled="busy" @tap="food('text')"><image class="sub-icon" src="/static/icons/keyboard.svg" /><text>直接打字输入食物名</text></button>
        <button v-if="family.demo" class="demo-btn" :disabled="busy" @tap="food('sample')">先试一试：查“西柚汁”能不能吃</button>
      </view>
      <view v-else-if="mode === 'rx' && noVlm" class="action-stack">
        <button class="secondary big-sub" @tap="openPlan">手动建立计划</button>
      </view>
      <view v-else-if="!drug" class="action-stack">
        <DrugCatalog v-if="caps?.catalogSearch" :key="mode" :busy="busy" @choose="showDrug" />
        <template v-if="family.demo && (mode === 'photo' || mode === 'scan')">
          <button v-if="SERVER_BASE_URL" class="btn big-cta" :disabled="busy" @tap="openProfile">去「我的」登录云端</button>
        </template>
        <button v-else-if="mode !== 'scan' || canScan" class="btn big-cta" :disabled="busy" @tap="recognize(false)"><image class="cta-icon" :src="mode === 'scan' ? '/static/icons/scan.svg' : '/static/icons/camera.svg'" /><text>{{ mode === 'scan' ? '打开扫码' : '拍照或从相册选择' }}</text></button>
        <button v-if="family.demo" class="demo-btn" :disabled="busy" @tap="recognize(true)">先试一试：{{ current.demo }}</button>
      </view>
    </view>

    <view v-if="progress && !drug" class="card progress-card" aria-live="polite"><view class="progress-text">{{ progress }}</view></view>

    <view v-if="drug" class="card result">
      <button class="link" :disabled="busy" @tap="select(mode)">‹ 返回查询</button>
      <view class="title">核对一下，然后存进药箱</view>
      <text class="hint">{{ family.demo ? '本机示例 · 不代表实际药品' : drug.source === 'ocr' ? '药盒文字匹配 · 待核对' : '药品资料 · 待核对' }}</text>
      <view v-if="drug.drug.approval_no" class="hint">{{ drug.drug.approval_no }} {{ drug.drug.manufacturer }}</view>

      <view class="field"><text class="label">通用名</text><input v-model="form.generic_name" class="control" /></view>
      <view class="field"><text class="label">商品名</text><input v-model="form.drug_name" class="control" /></view>
      <view class="field"><text class="label">规格</text><input v-model="form.spec" class="control" /></view>
      <view class="field"><text class="label">有效成分</text><input v-model="form.ingredients" class="control" placeholder="多项用顿号隔开" /></view>
      <view class="field"><text class="label">包装有效期</text><picker mode="date" :value="form.expiry || today" @change="form.expiry = $event.detail.value"><view class="control">{{ form.expiry || '点此选过期日期' }}</view></picker></view>
      <view class="field-pair"><view class="field"><text class="label">家里还剩</text><input v-model="form.qty" class="control" type="digit" /></view><view class="field"><text class="label">单位</text><input v-model="form.unit" class="control" /></view></view>
      <view class="field"><text class="label">药品分类</text><picker :range="categories" @change="form.category = categories[$event.detail.value]"><view class="control">{{ form.category }} ⌄</view></picker></view>
      <button class="btn big-cta" :disabled="busy" @tap="saveDrug">核对无误，存入药箱</button>
      <button class="link center-link" :disabled="busy" @tap="select(mode)">重新查询或识别</button>
    </view>

    <view v-if="error" class="notice" role="alert">{{ error }}</view>
  </view>
</template>
<script setup>
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useFamily } from '../../stores/family.js'
import { useUser } from '../../stores/user.js'
import { usePlan, requestId } from '../../stores/plan.js'
import { demoCode } from '../../utils/mock-db.js'
import { SERVER_BASE_URL, drugCall, parsePhotos, recognizePhoto, serverCapabilities } from '../../utils/cloud-client.js'
import DrugCatalog from '../../components/DrugCatalog.vue'
import { barcodeMissMessage, categories, checkItem, dateText, dateValue } from '../../utils/format.js'
import { useHealth, choosePhotos } from '../../stores/health.js'
const health = useHealth()
async function food(action) {
  if (busy.value) return
  busy.value=true
  try {
    await family.init()
    if (!family.memberId) throw Error('请先选择成员')
    const path = action === 'sample' ? 'sample-grapefruit' : action === 'photo' ? (await choosePhotos())[0] : ''
    health.foodDraft={fid:family.familyId,mid:family.memberId,path}
    uni.navigateTo({url:'/pages-ai/food-check/result'})
  } catch(e) { if (!/cancel/i.test(e.errMsg || '')) error.value=e.message || e.errMsg } finally { busy.value=false }
}
const family = useFamily(), user = useUser(), plan = usePlan()
const modes = [
  { key: 'scan', label: '扫药码', short: '扫商品条码', title: '扫描药盒条形码', hint: '找到药盒背面 69 开头的条形码，扫一下自动填好药名。', icon: '/static/art/barcode.svg', demo: '模拟扫布洛芬 69 码' },
  { key: 'photo', label: '拍药盒', short: '拍正面识药名', title: '拍清药盒正面', hint: '没有条码也没关系，拍清楚药名和有效期就行。', icon: '/static/art/camera.svg', demo: '识别示例药盒照片' },
  { key: 'rx', label: '拍医嘱单', short: '核对用药计划', title: '拍一下医生开的处方或药袋', hint: '请遮住姓名和身份证号，只拍药名、每天吃几次和吃几片，自动帮您定好闹钟。', icon: '/static/art/paper.svg', demo: '识别示例门诊处方单' },
  { key: 'food', label: '拍食物', short: '查看忌口提示', title: '拍一下食物、水果或配料表', hint: '核对食物与已记录的用药信息，查看相关提示。', icon: '/static/art/fruit.svg' }
]
const mode = ref('scan'), progress = ref(''), error = ref(''), busy = ref(false), drug = ref(null)
const current = computed(() => modes.find(m => m.key === mode.value)), form = reactive({}), today = dateText()
const caps = ref(null)
let canScan = true
// #ifdef H5
canScan = false
Object.assign(modes[0], { label: '查药品', short: '药名或条码', title: '查找药品资料' })
// #endif
const noVlm = computed(() => caps.value?.vlmConfigured === false)
const hint = computed(() => {
  if (family.demo && ['scan', 'photo'].includes(mode.value)) return SERVER_BASE_URL ? '本机演示只查示例。使用真实药盒需要登录云端。' : '本机演示只使用示例药盒。点击下方按钮体验查药和入库。'
  if (mode.value === 'scan' && !canScan) return '输入药名、批准文号或药盒背面的 13 位商品条码。'
  if (mode.value === 'scan' && caps.value?.catalogSearch) return '可扫已收录的商品条码，也可直接输入药名或批准文号。'
  if (mode.value === 'photo' && caps.value) return noVlm.value
    ? '请拍清药品通用名和批准文号。照片发给药安心服务器识别，请勿包含个人信息。'
    : '照片将发送至配置的视觉服务，请勿包含个人信息。'
  if (mode.value === 'rx' && noVlm.value) return '当前未开通医嘱图片识别，请按医嘱手动填写。'
  if (mode.value === 'food' && noVlm.value) return '当前支持输入食物名查询，未开通食物图片识别。'
  return current.value.hint
})
const invoke = (api, options) => new Promise((resolve,reject) => api({ ...options, success: resolve, fail: reject }))
onLoad(async q => {
  if (modes.some(m => m.key === q.mode)) mode.value = q.mode
  try { await family.init(); caps.value = await serverCapabilities() } catch (e) { error.value = e.message || e.errMsg }
})
function select(key) { mode.value = key; progress.value = error.value = ''; drug.value = null }
function openProfile() { uni.switchTab({ url: '/pages/profile/index' }) }
function openPlan() { uni.navigateTo({ url: '/pages-health/plan/edit' }) }
function showDrug(result) {
  error.value = ''
  const d = result.drug
  if (result.source === 'mock' && !family.demo) throw Error('视觉服务当前返回示例，请在药箱中按真实包装手工入库')
  Object.assign(form, { request_id: requestId(), family_id: family.familyId, drug_name: d.brand_name || '', generic_name: d.generic_name || '',
    spec: d.spec || '', ingredients: (d.active_ingredients || []).join('、'), category: '常用药', unit: '', qty: '', expiry: d.expiry_date ? dateText(d.expiry_date) : '' })
  drug.value = result
  uni.pageScrollTo?.({ scrollTop: 0, duration: 0 })
  progress.value = ''
}
async function recognize(sample) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await family.init()
    if (!family.memberId) throw Error('请先在“我的”建立家庭档案')
    const memberId = family.memberId
    if (sample && !family.demo) throw Error('示例仅在本地体验模式开放')
    if (!sample && family.demo && ['scan', 'photo'].includes(mode.value)) return openProfile()
    if (mode.value === 'scan') {
      progress.value = '准备读取条码'
      const code = sample ? demoCode : (await invoke(uni.scanCode, {})).result
      progress.value = '正在查询药品目录'
      const result = await drugCall('lookupByBarcode', code)
      if (result.needImageFallback) { error.value = barcodeMissMessage(code, family.demo); return }
      showDrug(result)
    } else {
      progress.value = '准备图片'
      const paths = sample ? ['local-example'] : (await invoke(uni.chooseImage, { count: mode.value === 'rx' ? 5 : 1, sizeType: ['compressed'], sourceType: ['camera','album'] })).tempFilePaths
      if (!family.demo && mode.value === 'rx') {
        const approved = await invoke(uni.showModal, { title: '确认上传用药部分', content: '请确认图片中的身份信息已遮盖。所选图片将发送至云端视觉服务转录。', confirmText: '已遮盖' })
        if (!approved.confirm) return
      }
      progress.value = mode.value === 'rx' ? '正在转录医嘱并匹配家庭库存' : '正在识别药盒文字'
      if (mode.value === 'photo') showDrug(await recognizePhoto(paths[0], family.familyId))
      else {
        const draft = await parsePhotos(paths, memberId)
        if (!family.demo && draft.source === 'mock') throw Error('视觉服务当前返回示例，请根据真实医嘱手动建立计划')
        plan.draft = draft
        progress.value = '已生成时间草案，进入核对'
        uni.navigateTo({ url: '/pages-ai/prescription/confirm' })
      }
    }
  } catch (e) {
    if (!/cancel|取消/i.test(e.errMsg || e.message || '')) error.value = e.message || e.errMsg || '识别失败'
  } finally { busy.value = false; if (!drug.value) progress.value = '' }
}
async function saveDrug() {
  if (busy.value || !drug.value) return
  busy.value = true
  try {
    if (!family.familyId || form.family_id !== family.familyId) throw Error('家庭已切换，请重新查询')
    const payload = { ...form, member_id:family.memberId, catalog_id: drug.value.drug.catalog_id || '', active_ingredients: form.ingredients.split(/[、，,]/).map(v => v.trim()).filter(Boolean),
      remaining_qty: String(form.qty).trim() === '' ? NaN : Number(form.qty), expiry_date: dateValue(form.expiry), low_stock_threshold: 0, owner_member_id: '' }
    checkItem(payload)
    const item = await drugCall('saveBoxItem', payload)
    uni.redirectTo({ url: '/pages/medbox/detail?id=' + encodeURIComponent(item._id) })
  } catch (e) { error.value = e.message || e.errMsg } finally { busy.value = false }
}
</script>
<style scoped>
.top-tip { padding: 8rpx 4rpx 0; }
.mode-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16rpx; }
.mode-tile { padding:24rpx 16rpx; border-radius:26rpx; background:white; border:3rpx solid #fff; display:flex; align-items:center; gap:12rpx; text-align:left; box-shadow:var(--shadow); }
.mode-tile.active { background:var(--safe-bg); border-color:var(--brand); }
.mode-icon { width:74rpx; height:74rpx; flex:none; }
.mode-text { flex:1; min-width:0; }
.mode-label { font-size:var(--body); font-weight:750; line-height:1.35; }
.mode-short { font-size:var(--tiny); color:var(--muted); display:block; margin-top:4rpx; line-height:1.4; }
.finder-box { padding:24rpx; }
.viewfinder { position:relative; background:linear-gradient(#e5f6ea,#f7fbf5); border-radius:26rpx; padding:30rpx 28rpx 40rpx; text-align:center; }
.corner { position:absolute; width:28rpx; height:28rpx; border-color:var(--brand); border-style:solid; border-width:0; }
.tl { top:18rpx; left:18rpx; border-top-width:5rpx; border-left-width:5rpx; border-top-left-radius:12rpx; }
.tr { top:18rpx; right:18rpx; border-top-width:5rpx; border-right-width:5rpx; border-top-right-radius:12rpx; }
.bl { bottom:18rpx; left:18rpx; border-bottom-width:5rpx; border-left-width:5rpx; border-bottom-left-radius:12rpx; }
.br { bottom:18rpx; right:18rpx; border-bottom-width:5rpx; border-right-width:5rpx; border-bottom-right-radius:12rpx; }
.vf-icon { width:132rpx; height:132rpx; }
.vf-title { font-size:var(--title); font-weight:750; color:var(--ink); }
.vf-hint { display:block; margin-top:14rpx; color:var(--muted); line-height:1.55; }
.action-stack { display:flex; flex-direction:column; gap:18rpx; margin-top:22rpx; }
.big-cta,.big-sub,.demo-btn { width:100%; font-size:var(--body); }
.big-cta { min-height: max(var(--tap),108rpx); }
.cta-icon { width:42rpx; height:42rpx; filter: brightness(0) invert(1); }
.sub-icon { width:36rpx; height:36rpx; }
.demo-btn { min-height:var(--tap); padding:16rpx; border-radius:22rpx; background:var(--safe-bg); color:var(--accent); font-size:var(--small); font-weight:650; line-height:1.5; display:flex; align-items:center; justify-content:center; margin:0; }
.result .big-cta { margin-top:24rpx; }
.result .hint { color:var(--warn-ink); }
.progress-card { background:var(--safe-bg); color:var(--safe-ink); font-weight:700; }
.center-link { width:100%; margin-top:12rpx; }
.elder-mode .mode-tile { flex-direction:column; text-align:center; padding:20rpx 8rpx; gap:8rpx; }
.elder-mode .vf-icon { width:90rpx; height:90rpx; }
@media(max-width:359px){ .mode-tile { flex-direction:column; text-align:center; } }
</style>
