<template>
  <view class="screen safe-bottom stack" :class="{'elder-mode':user.elder}">
    <view class="between"><view><text class="sub">{{ family.current?.nickname }} · 健康体征</text><view class="title">测量趋势</view></view>
      <button class="btn" @tap="start">＋ 记录</button></view>
    <view class="wrap"><button v-for="(metric,k) in vitalTypes" :key="k" class="plain chip" :aria-pressed="type===k" :class="{chosen:type===k}" @tap="type=k">{{ metric.label }}</button></view>
    <view v-if="type==='blood_glucose'" class="wrap"><button v-for="(label,k) in timings" :key="k" class="plain chip" :aria-pressed="timing===k" :class="{chosen:timing===k}" @tap="timing=k">{{ label }}</button></view>
    <view class="card"><view class="between"><text class="title">{{ spec.label }}</text><text class="sub">{{ spec.unit }} · 最近 30 天</text></view>
      <canvas canvas-id="vitalTrend" id="vitalTrend" class="chart" :style="{height:height+'px'}" />
      <view v-if="!plot.length" class="hint">这个时段还没有测量记录</view>
      <view class="hint">{{ legend }}</view>
      <view class="hint">成人居家筛查参考。儿童、孕期及个体治疗目标请按医嘱解读。</view></view>
    <view v-if="error" class="notice">{{ error }}</view>
    <view class="section-head"><text class="title">测量记录</text><text class="sub">{{ rows.length }} 次</text></view>
    <view v-for="row in rows" :key="row._id" class="card between">
      <view><view>{{ vitalText(row) }}</view><text class="sub">{{ stamp(row.measured_at) }}</text></view>
      <view><view class="tag" :class="{abnormal:row.level!=='normal'}">{{ type==='weight' ? '已记录' : levelNames[row.level] }}</view><button class="link" :disabled="busy" @tap="remove(row)">删除</button></view></view>
    <view v-if="editing" class="mask"><view class="card dialog" role="dialog" aria-modal="true" :aria-label="spec.label"><view class="title">记录{{ spec.label }}</view>
      <view class="field"><text class="label">{{ type==='blood_pressure' ? '收缩压' : spec.label }}（{{ spec.unit }}）</text>
        <input v-model="value" type="digit" class="control" placeholder="输入测量值" /></view>
      <view v-if="type==='blood_pressure'" class="field"><text class="label">舒张压（mmHg）</text><input v-model="diastolic" type="digit" class="control" /></view>
      <text v-if="type==='blood_glucose'" class="hint">测量时机 · {{ timings[timing] }}</text><view v-if="formError" class="notice">{{ formError }}</view>
      <view class="between"><button class="link" :disabled="busy" @tap="editing=false">取消</button><button class="btn" :disabled="busy" @tap="save">保存测量</button></view></view></view>
  </view>
</template>
<script setup>
import {computed,ref,watch,getCurrentInstance,nextTick} from 'vue'
import {onLoad,onReady,onShow} from '@dcloudio/uni-app'
import {useHealth,currentScope,invoke} from '../../stores/health.js'
import {useFamily} from '../../stores/family.js'
import {useUser} from '../../stores/user.js'
import {aiHealthCall} from '../../utils/cloud-client.js'
import {vitalTypes,vitalText,levelNames} from '../../utils/ddi-local-rules.js'
import {requestId} from '../../stores/plan.js'
import {dateText,DAY} from '../../utils/format.js'
const family=useFamily(),user=useUser(),health=useHealth(),vm=getCurrentInstance().proxy
const type=ref('blood_pressure'),timing=ref('fasting'),timings={fasting:'空腹',postmeal:'餐后两小时'}
const editing=ref(false),busy=ref(false),error=ref(''),formError=ref(''),value=ref(''),diastolic=ref('')
const ready=ref(false),height=204,width=ref(300),spec=computed(()=>vitalTypes[type.value])
const rows=computed(()=>(health.current.vitals || []).filter(r=>r.vital_type===type.value && (type.value!=='blood_glucose' || r.values.timing===timing.value)))
const plot=computed(()=>rows.value.filter(r=>r.measured_at>=Date.now()-30*DAY).slice().reverse())
const band=computed(()=>type.value==='blood_glucose' && timing.value==='postmeal' ? [3.9,7.7] : spec.value.band)
const legend=computed(()=>{
  if (!band.value) return '体重以个人变化为参考。'
  const range=band.value.join('–')+' '+spec.value.unit
  return type.value==='blood_pressure' ? '青绿线为收缩压，蓝线为舒张压。浅绿带为收缩压参考 '+range+'，舒张压参考 60–79 mmHg。' : '浅绿带为参考范围 '+range
})
function stamp(ts) { return dateText(ts)+' '+new Date(ts+8*3600000).toISOString().slice(11,16) }
function draw() {
  if (!ready.value) return
  const ctx=uni.createCanvasContext('vitalTrend',vm),points=plot.value,w=width.value
  const left=38,right=w-12,top=20,bottom=height-30
  ctx.setFillStyle('#ffffff');ctx.fillRect(0,0,w,height)
  const values=points.flatMap(r=>type.value==='blood_pressure' ? [r.values.systolic,r.values.diastolic] : [r.values[spec.value.key]])
  const domain=[...(band.value || []),...values]
  if (!domain.length) { ctx.draw(); return }
  const lo=Math.min(...domain),hi=Math.max(...domain),margin=Math.max((hi-lo)*0.14,0.5)
  const y=n=>bottom-(n-lo+margin)/(hi-lo+2*margin)*(bottom-top)
  const first=points[0]?.measured_at,last=points[points.length-1]?.measured_at
  const x=t=>first===last ? (left+right)/2 : left+(t-first)/(last-first)*(right-left)
  if (band.value) {
    ctx.setFillStyle('#dcf3e7');ctx.fillRect(left,y(band.value[1]),right-left,y(band.value[0])-y(band.value[1]))
  }
  ctx.setFontSize(10);ctx.setFillStyle('#526879')
  for (let i=0;i<=3;i++) {
    const n=lo+(hi-lo)*i/3,cy=y(n)
    ctx.setStrokeStyle('#d8e5e3');ctx.setLineWidth(1);ctx.beginPath();ctx.moveTo(left,cy);ctx.lineTo(right,cy);ctx.stroke()
    ctx.fillText(String(Number(n.toFixed(1))),1,cy+3)
  }
  function line(key,color) {
    ctx.setStrokeStyle(color);ctx.setFillStyle(color);ctx.setLineWidth(2);ctx.beginPath()
    points.forEach((r,i)=>{const px=x(r.measured_at),py=y(r.values[key]); if (!i) ctx.moveTo(px,py); else ctx.lineTo(px,py)})
    ctx.stroke()
    for (const r of points) {ctx.beginPath();ctx.arc(x(r.measured_at),y(r.values[key]),2.8,0,2*Math.PI);ctx.fill()}
  }
  line(spec.value.key,'#007561')
  if (type.value==='blood_pressure') line('diastolic','#426bad')
  ctx.setFillStyle('#526879')
  if (first) { ctx.fillText(dateText(first).slice(5),left,height-6); if (last!==first) ctx.fillText(dateText(last).slice(5),right-32,height-6) }
  ctx.draw()
}
async function refresh() { error.value='';try { await health.refresh('vitals') } catch(e) {error.value=e.message || e.errMsg} }
watch([plot,width,ready],()=>nextTick(draw))
onReady(()=>{ uni.createSelectorQuery().in(vm).select('#vitalTrend').boundingClientRect(r=>{if(r?.width) width.value=r.width;ready.value=true}).exec() })
onLoad(q=>{if (Object.prototype.hasOwnProperty.call(vitalTypes,q.type)) type.value=q.type})
onShow(refresh)
let saveKey
function start() { saveKey=requestId();value.value=diastolic.value=formError.value='';editing.value=true }
async function save() {
  if (busy.value) return
  busy.value=true
  try {
    const scope=await currentScope(),values={ [spec.value.key]:Number(value.value) }
    if (type.value==='blood_pressure') values.diastolic=Number(diastolic.value)
    if (type.value==='blood_glucose') values.timing=timing.value
    await aiHealthCall('addVitalLog',...scope,{request_id:saveKey,vital_type:type.value,values})
    editing.value=false;await refresh()
  } catch(e) {formError.value=e.message || e.errMsg} finally {busy.value=false}
}
async function remove(row) {
  if (busy.value) return
  busy.value=true
  try {
    if (!(await invoke(uni.showModal,{title:'删除这次测量？',content:vitalText(row),confirmText:'删除'})).confirm) return
    await aiHealthCall('deleteVitalLog',...await currentScope(),row._id); await refresh()
  } catch(e) {error.value=e.message || e.errMsg} finally {busy.value=false}
}
</script>
<style scoped>
.chip { background:white; }.chosen { background:var(--accent);color:white; }.chart { width:100%;margin-top:12rpx; }.abnormal { background:#ffebdb;color:#8a4007; }.mask { position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:#152d3980; }.dialog { width:85%; }
</style>
