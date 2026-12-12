<template>
  <view class="screen safe-bottom stack" :class="{'elder-mode':user.elder}">
    <view class="card">
      <view class="row">
        <image class="shield" src="/static/art/shield.svg" aria-hidden="true" />
        <view><text class="sub">{{ family.current?.nickname }} · 用药安全</text><view class="title">多药联用安全体检</view></view>
      </view>
      <view class="hint">检查重复成分、配伍冲突与过敏禁忌。请核对在服药品是否齐全。</view>
      <button class="btn" :disabled="busy" @tap="audit">{{ busy ? '正在核对…' : '开始安全体检' }}</button></view>
    <view v-if="error" class="notice">{{ error }}</view>
    <template v-if="report">
      <view class="card badge" :class="report.risk_level"><text class="sub">{{ report.source==='vlm' ? '规则与 AI 复核' : '确定性规则筛查' }}</text>
        <view class="title">{{ riskNames[report.risk_level] }}</view><view>{{ report.explanation || report.headline }}</view></view>
      <view class="card"><view class="title">当前在服药品 · {{ report.active_drugs.length }}</view>
        <view v-for="(d,i) in report.active_drugs" :key="i" class="line">{{ d.drug_name }}<view class="sub">有效成分　{{ d.active_ingredients.join('、') || '待补充' }}</view></view>
        <text v-if="!report.active_drugs.length" class="hint">该成员暂无生效中的服药计划。</text>
        <view v-if="report.candidate_drug" class="notice">拟加入　{{ report.candidate_drug.drug_name }}</view></view>
      <view v-for="(f,i) in report.findings" :key="i" class="card badge" :class="f.risk_level">
        <text class="tag">{{ riskNames[f.risk_level] }} · {{ f.category }}</text><view class="title">{{ f.drugs.join(' ＋ ') }}</view>
        <view>{{ f.detail }}</view><view class="line">{{ f.suggestion }}</view></view>
    </template>
    <view class="notice">医疗免责声明 · {{ disclaimer }}</view>
  </view>
</template>
<script setup>
import {ref} from 'vue'
import {onLoad} from '@dcloudio/uni-app'
import {useFamily} from '../../stores/family.js'
import {useUser} from '../../stores/user.js'
import {useHealth,currentScope} from '../../stores/health.js'
import {aiHealthCall,drugCall,reminderCall} from '../../utils/cloud-client.js'
import {riskNames,disclaimer} from '../../utils/ddi-local-rules.js'
const family=useFamily(),user=useUser(),health=useHealth(),report=ref(null),busy=ref(false),error=ref(''),itemId=ref('')
async function audit() {
  if (busy.value) return
  busy.value=true; error.value=''; report.value=null
  try {
    const [fid,mid]=await currentScope()
    let candidate
    if (itemId.value) {
      const item=await drugCall('getBoxItemDetail',itemId.value,mid)
      if (item.family_id!==fid || item.owner_member_id && item.owner_member_id!==mid) throw Error('药品不属于当前成员')
      const plans=await reminderCall('listPlans',fid,mid)
      const today=dateText()
      if (!plans.some(p=>p.box_item_id===item._id && p.status==='active' && p.start_date<=today && (!p.end_date || p.end_date>=today))) candidate=item
    }
    const result=await aiHealthCall('runDdiAudit',fid,mid,candidate)
    if (fid===family.familyId && mid===family.memberId) report.value=result
  } catch(e) { error.value=e.message || e.errMsg } finally { busy.value=false }
}
import {dateText} from '../../utils/format.js'
onLoad(async q=>{
  itemId.value=q.item || ''
  if (!q.log) { await audit(); return }
  try { await health.refresh('history'); report.value=health.current.history.find(r=>r._id===q.log && r.scene==='ddi_check')?.result_json } catch(e) {error.value=e.message || e.errMsg}
})
</script>
<style scoped>
.shield { width:98rpx; height:98rpx; flex:none; }
.title { margin:12rpx 0; }.btn { margin-top:24rpx; }.badge { border-left:8rpx solid var(--accent); }.safe { background:#e0f4ea; }.caution { background:#fff3d7;border-color:#a66b11; }.danger { background:#ffebeb;border-color:#ae3339; }.line { padding-top:14rpx;margin-top:14rpx;border-top:1px solid var(--line); }
</style>
