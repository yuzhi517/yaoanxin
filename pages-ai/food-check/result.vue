<template>
  <view class="screen food stack" :class="{'elder-mode':user.elder}">
    <!-- 现代清爽「食物 ✕ 药品」对撞判决大卡（定制白色矢量图标，零 Emoji） -->
    <template v-if="result">
      <view class="verdict-hero" :class="result.risk_level">
        <view class="verdict-top">{{ family.current?.nickname }}的药食安全结果</view>
        <view class="clash-pair">
          <view class="pair-chip">
            <image class="pair-svg" src="/static/icons/meal-white.svg" />
            <text class="pair-name">{{ result.food_name }}</text>
          </view>
          <view class="clash-stamp" :class="result.risk_level">
            <image class="stamp-svg" :src="stampIcon[result.risk_level]" />
          </view>
          <view class="pair-chip">
            <image class="pair-svg" src="/static/icons/pill-white.svg" />
            <text class="pair-name">{{ matchedTarget }}</text>
          </view>
        </view>
        <view class="verdict-big">{{ bigVerdict[result.risk_level] }}</view>
        <view class="verdict-headline">{{ result.headline }}</view>
      </view>

      <view class="card">
        <view class="title">为什么？</view>
        <view v-for="(r,i) in result.reasons" :key="i" class="reason">
          <text class="source-pill" :class="result.risk_level">{{ sources[r.source_type] }} · {{ r.source_name }}</text>
          <view class="reason-detail">{{ r.detail }}</view>
        </view>
      </view>

      <view class="card">
        <view class="title">饮食建议</view>
        <view v-for="(s,i) in result.suggestions" :key="i" class="reason-suggest row">
          <image class="tip-svg" src="/static/icons/bulb-tip.svg" />
          <text class="suggest-text">{{ s }}</text>
        </view>
      </view>
    </template>

    <!-- 拍照或打字查食物卡（3D 软陶西柚汁插画） -->
    <view class="card query-card">
      <view class="between">
        <view class="title">{{ result ? '再查别的食物' : '这份食物能吃吗？' }}</view>
        <view class="who-chip"><image class="who-svg" src="/static/icons/user-mini.svg" /><text>{{ family.current?.nickname || '本人' }}</text></view>
      </view>
      <image v-if="photo && !isSample" :src="photo" class="preview" mode="aspectFit" />
      <view v-if="isSample" class="sample">
        <image src="/static/art/food-grapefruit.jpg" class="sample-art" mode="aspectFill" />
        <text class="sub">当前图片：西柚汁</text>
      </view>

      <button class="photo-btn" :disabled="busy" @tap="choose">
        <image class="btn-svg orange-svg" src="/static/icons/camera.svg" />
        <text>{{ photo ? '换一张食物照片' : '拍食物 / 选照片' }}</text>
      </button>

      <view class="field">
        <text class="label">或者直接写食物名字</text>
        <input v-model="food" class="control" maxlength="500" placeholder="比如：西柚、啤酒、牛奶、海鲜" />
      </view>

      <view class="quick-label">点一下快速试查：</view>
      <view class="wrap sample-row">
        <button v-for="s in samples" :key="s" class="plain sample-chip" :disabled="busy" @tap="example(s)">{{ s }}</button>
      </view>

      <button class="btn check-btn" :disabled="busy" @tap="run">
        <image class="btn-svg white-svg" src="/static/icons/search.svg" />
        <text>{{ busy ? '正在对照您的药单检查…' : '查一下能不能吃' }}</text>
      </button>
    </view>

    <view v-if="error" class="notice">{{ error }}</view>

    <view class="card">
      <view class="title">以前查过的食物</view>
      <view v-if="!history.length" class="hint">还没有查过食物</view>
      <button v-for="row in history" :key="row._id" class="plain between hist-row" @tap="show(row)">
        <view><view class="hist-name">{{ row.result_json.food_name }}</view><text class="sub">{{ dateText(row.create_date) }}</text></view>
        <view class="hist-badge" :class="row.risk_level">
          <image class="hist-svg" :src="stampIcon[row.risk_level]" />
          <text>{{ labels[row.risk_level] }}</text>
        </view>
      </button>
    </view>

    <view class="disclaimer-box">医疗免责声明 · {{ disclaimer }}</view>
  </view>
</template>
<script setup>
import {computed,ref} from 'vue'
import {onLoad} from '@dcloudio/uni-app'
import {useHealth,choosePhotos,currentScope} from '../../stores/health.js'
import {useFamily} from '../../stores/family.js'
import {useUser} from '../../stores/user.js'
import {checkFoodPhoto} from '../../utils/cloud-client.js'
import {disclaimer} from '../../utils/ddi-local-rules.js'
import {dateText} from '../../utils/format.js'
const health=useHealth(),family=useFamily(),user=useUser()
const food=ref(''),photo=ref(''),result=ref(null),busy=ref(false),error=ref('')
const samples=['西柚汁','冰镇啤酒','清炒西兰花']
const labels={safe:'可以吃',caution:'少吃/隔开',danger:'不要吃'}
const bigVerdict={safe:'可以放心吃',caution:'建议少吃或隔开吃',danger:'不要吃！与在服药冲突'}
const stampIcon={safe:'/static/icons/check-safe.svg',caution:'/static/icons/warn-tri.svg',danger:'/static/icons/ban-danger.svg'}
const sources={drug:'正在吃的药',condition:'健康情况',allergy:'过敏史',food:'食物成分'}
const matchedTarget=computed(()=>result.value?.reasons?.[0]?.source_name || '当前在服药物')
const history=computed(()=>(health.current.history || []).filter(r=>r.scene==='food_check'))
const isSample=computed(()=>photo.value==='sample-grapefruit')
async function choose() {
  try { photo.value=(await choosePhotos())[0]; result.value=null } catch(e) { if (!/cancel/i.test(e.errMsg || '')) error.value=e.message || e.errMsg }
}
function show(row) { if (!busy.value) { result.value=row.result_json; food.value=result.value.food_name; photo.value='' } }
function example(s) { photo.value='';food.value=s;run() }
async function run() {
  if (busy.value) return
  busy.value=true; error.value='';result.value=null
  try {
    const [fid,mid]=await currentScope()
    const checked=await checkFoodPhoto(fid,mid,photo.value,food.value)
    if (fid===family.familyId && mid===family.memberId) result.value=checked
    await health.refresh('history')
  } catch(e) { error.value=e.message || e.errMsg } finally { busy.value=false }
}
onLoad(async q=>{
  try {
    const [fid,mid]=await currentScope(),draft=health.foodDraft
    health.foodDraft=null
    await health.refresh('history')
    if (q.log) { const row=history.value.find(r=>r._id===q.log); if (row) show(row) }
    else if (draft?.fid===fid && draft.mid===mid && draft.path) {
      photo.value=draft.path
      if (isSample.value) food.value='西柚汁'
      await run()
    }
  } catch(e) { error.value=e.message || e.errMsg }
})
</script>
<style scoped>
.food { padding-bottom: 64rpx; }
.verdict-hero { border-radius: 32rpx; padding: 34rpx 28rpx; color: #fff; text-align: center; box-shadow: 0 12rpx 28rpx rgba(0, 0, 0, .12); }
.verdict-hero.danger { background: var(--danger-ink); }
.verdict-hero.caution { background: var(--warn-ink); }
.verdict-hero.safe { background: linear-gradient(135deg, var(--brand), var(--brand-deep)); }
.verdict-top { font-size: var(--small); opacity: .92; font-weight: 600; }
.clash-pair { display: flex; align-items: center; justify-content: center; gap: 14rpx; margin: 22rpx 0 20rpx; }
.pair-chip { flex: 1; background: rgba(255, 255, 255, .18); border: 2rpx solid rgba(255, 255, 255, .34); border-radius: 22rpx; padding: 16rpx 10rpx; display: flex; flex-direction: column; align-items: center; gap: 8rpx; min-width: 0; }
.pair-svg { width: 48rpx; height: 48rpx; }
.pair-name { font-size: var(--tiny); font-weight: 800; color: #fff; white-space:normal; overflow-wrap:anywhere; max-width: 100%; }
.clash-stamp { width: 72rpx; height: 72rpx; border-radius: 50%; background: #fff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; box-shadow: 0 6rpx 16rpx rgba(0, 0, 0, .18); }
.stamp-svg { width: 44rpx; height: 44rpx; }
.verdict-big { font-size: 46rpx; font-weight: 900; margin: 4rpx 0 10rpx; line-height: 1.2; }
.verdict-headline { font-size: var(--small); font-weight: 600; line-height: 1.45; opacity: .96; }

.reason { padding: 20rpx 0; border-top: 1px solid var(--bg); margin-top: 14rpx; }
.source-pill { display: inline-block; padding: 6rpx 16rpx; border-radius: 14rpx; font-size: var(--tiny); font-weight: 700; margin-bottom: 10rpx; }
.source-pill.danger { background: var(--danger-bg); color: var(--danger-ink); }
.source-pill.caution { background: var(--warn-bg); color: var(--warn-ink); }
.source-pill.safe { background: var(--safe-bg); color: var(--safe-ink); }
.reason-detail { font-size: var(--body); color: var(--ink); line-height: 1.55; font-weight: 500; }
.reason-suggest { padding: 16rpx 0; font-size: var(--body); color: #2F485E; line-height: 1.5; border-top: 1px solid var(--line); margin-top: 10rpx; align-items: flex-start; }
.tip-svg { width: 34rpx; height: 34rpx; flex-shrink: 0; margin-top: 4rpx; }
.suggest-text { flex: 1; }

.query-card { padding: 28rpx; }
.who-chip { display: inline-flex; align-items: center; gap: 6rpx; background: var(--safe-bg); color: var(--safe-ink); padding: 8rpx 18rpx; border-radius: 30rpx; font-size: var(--tiny); font-weight: 700; }
.who-svg { width: 26rpx; height: 26rpx; }
.preview { width: 100%; height: 220rpx; margin-top: 16rpx; border-radius: 22rpx; }
.sample { text-align: center; margin-top: 18rpx; }
.sample-art { width: 100%; height: 280rpx; border-radius: 24rpx; display: block; margin-bottom: 10rpx; }
.photo-btn { width: 100%; margin-top: 18rpx; min-height: 92rpx; border-radius: 22rpx; background: var(--warn-bg); color: var(--warn-ink); border: 2rpx solid #FFD499; font-size: var(--body); font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 10rpx; }
.photo-btn::after { border: 0; }
.btn-svg { width: 34rpx; height: 34rpx; flex-shrink: 0; }
.white-svg { filter: brightness(0) invert(1); }
.quick-label { font-size: var(--tiny); color: var(--muted); margin: 8rpx 0 12rpx; }
.sample-row { gap: 12rpx; margin-bottom: 22rpx; }
.sample-chip { min-height:44px; padding: 12rpx 22rpx; border-radius: 30rpx; background: var(--bg); color: var(--ink); font-size: var(--tiny); font-weight: 600; border: 2rpx solid #E2EAF2; }
.check-btn { width: 100%; min-height: 100rpx; font-size: var(--body); border-radius: 24rpx; }

.hist-row { width: 100%; text-align: left; border-top: 1px solid var(--line); padding: 20rpx 0; margin-top: 8rpx; }
.hist-name { font-size: var(--body); font-weight: 700; color: var(--ink); }
.hist-badge { display: inline-flex; align-items: center; gap: 6rpx; font-size: var(--tiny); font-weight: 700; padding: 8rpx 16rpx; border-radius: 16rpx; }
.hist-badge.danger { background: var(--danger-bg); color: var(--danger-ink); }
.hist-badge.caution { background: var(--warn-bg); color: var(--warn-ink); }
.hist-badge.safe { background: var(--safe-bg); color: var(--safe-ink); }
.hist-svg { width: 26rpx; height: 26rpx; }

.disclaimer-box { background: #FFF8E6; border: 2rpx solid #FFE2A8; border-radius: 20rpx; padding: 20rpx 24rpx; color: #8A5A10; font-size:var(--small); line-height:1.55; }
</style>
