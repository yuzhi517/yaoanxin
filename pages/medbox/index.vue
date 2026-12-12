<template>
  <view class="screen has-banner tab-page" :class="{ 'elder-mode': user.elder }">
    <page-header title="家庭药箱" :eyebrow="family.family?.name || '全家药品一目了然'" />

    <!-- 药箱搜索和库存筛选 -->
    <view class="card search-card">
      <view class="search-row">
        <view class="search">
          <image class="small-icon" src="/static/icons/search.svg" />
          <input v-model="search" aria-label="搜索药名或位置" placeholder="输入药名或存放位置" confirm-type="search" />
          <button v-if="search" class="plain clear" @tap="search = ''">清除</button>
        </view>
        <button class="scan-add-btn" aria-label="添加药品" @tap="openIntake()">
          <text aria-hidden="true">＋</text>
          <text>添加药品</text>
        </button>
      </view>
      <view class="stats">
        <button v-for="s in stats" :key="s.key" class="plain stat" :aria-pressed="risk === s.key" :class="[s.key, { chosen: risk === s.key }]" @tap="chooseRisk(s.key)">
          <text class="value">{{ s.count }}</text>
          <text class="stat-name">{{ s.name }}</text>
        </button>
      </view>
    </view>

    <!-- 一键查多药冲突横幅 -->
    <button class="audit-banner" @tap="openAudit">
      <view class="row"><image class="audit-icon" src="/static/art/shield.svg" /><view class="audit-copy"><view class="audit-title">检查用药冲突</view><text class="audit-sub">核对重复成分与相互作用</text></view></view>
      <text class="audit-go">去检查 ›</text>
    </button>

    <scroll-view v-if="!user.elder" class="filters" scroll-x :show-scrollbar="false">
      <view class="pills">
        <button v-for="c in chips" :key="c" class="plain chip" :aria-pressed="category === c" :class="{ active: category === c }" @tap="chooseCategory(c)">{{ c }}</button>
      </view>
    </scroll-view>

    <view class="section-head">
      <picker v-if="user.elder" :range="chips" :value="chips.indexOf(category)" @change="chooseCategory(chips[Number($event.detail.value)])">
        <view class="scope category" aria-label="药品分类">{{ category === '全部' ? '全部分类' : category }} ⌄</view>
      </picker>
      <view v-else class="row"><text class="title">家里的药</text><text class="sub">共 {{ visible.length }} 盒</text></view>
      <picker :range="scopes" :value="scope" @change="scope = Number($event.detail.value)">
        <view class="scope">{{ scopes[scope] }} ⌄</view>
      </picker>
    </view>

    <view v-if="user.elder" class="box-count">家里的药 · 共 {{ visible.length }} 盒</view>
    <view v-if="box.error" class="notice" @tap="box.refresh()">{{ box.error }} · 点此重试</view>
    <drug-card v-for="item in visible" :key="item._id" :item="item" />
    <view v-if="!visible.length && !box.error" class="card empty">
      <view><image v-if="!box.loading" class="empty-kit" src="/static/art/kit.svg" /><view>{{ box.loading ? '正在读取药箱…' : search || risk !== 'all' || category !== '全部' ? '没有找到匹配的药品' : '药箱还是空的' }}</view></view>
      <button v-if="search || risk !== 'all' || category !== '全部'" class="secondary" @tap="reset">查看全部药品</button>
      <button v-else class="btn" @tap="openIntake()">＋ 扫码或拍照加药</button>
    </view>
    <custom-tabbar active="medbox" />
  </view>
</template>

<script setup>
function openAudit() { uni.navigateTo({url:'/pages-ai/ddi-check/report'}) }
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import PageHeader from '../../components/custom-tabbar/page-header.vue'
import CustomTabbar from '../../components/custom-tabbar/custom-tabbar.vue'
import DrugCard from '../../components/drug-card/drug-card.vue'
import { useUser } from '../../stores/user.js'
import { useFamily } from '../../stores/family.js'
import { useMedbox } from '../../stores/medbox.js'
import { categories, matches, hideNativeTabs, openIntake } from '../../utils/format.js'
const user = useUser(), family = useFamily(), box = useMedbox()
const search = ref(''), category = ref('全部'), risk = ref('all'), scope = ref(0)
const scopes = computed(() => [(family.current?.nickname || '本人') + '与共享', '全家药品'])
const chips = ['全部', ...categories, '临期·过期']
const base = computed(() => scope.value === 0 ? box.mine : box.loadedFamily === family.familyId ? box.items : [])
const stats = computed(() => [['all','全部'],['soon','快过期'],['expired','已过期'],['low','快吃完']].map(([key,name]) => ({
  key, name, count: base.value.filter(i => matches(i, { risk: key })).length
})))
const visible = computed(() => base.value.filter(i => matches(i, {
  search: search.value, risk: risk.value, category: ['全部','临期·过期'].includes(category.value) ? '' : category.value
})))
function chooseRisk(key) { risk.value = key; category.value = key === 'attention' ? '临期·过期' : '全部' }
function chooseCategory(name) { category.value = name; risk.value = name === '临期·过期' ? 'attention' : 'all' }
function reset() { chooseRisk('all'); search.value = '' }
onShow(() => {
  hideNativeTabs()
  if (box.nextFilter) { reset(); scope.value = 0; chooseRisk(box.nextFilter); box.nextFilter = '' }
  box.refresh()
})
</script>

<style scoped>
.search-card { padding: 24rpx; }
.search-row { display: flex; gap: 14rpx; align-items: center; }
.search { background: var(--input); border: 1px solid #cdded4; border-radius: 20rpx; flex: 1; min-width: 0; box-sizing: border-box; min-height: var(--tap); display: flex; align-items: center; padding: 0 20rpx; gap: 12rpx; }
.search input { flex: 1; width: 0; min-width: 0; font-size: var(--small); }
.clear { font-size: var(--tiny); color: var(--accent); font-weight: 700; }
.scan-add-btn { width: auto; box-sizing: border-box; min-height: var(--tap); padding: 0 24rpx; border-radius: 20rpx; background: linear-gradient(135deg, var(--brand), var(--brand-deep)); color: #fff; font-size: var(--small); font-weight: 700; display: flex; align-items: center; gap: 8rpx; flex-shrink: 0; border: 0; margin: 0; }
.scan-add-btn::after { border: 0; }

.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6rpx; margin-top: 22rpx; }
.stat { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 16rpx 6rpx; border-radius: 18rpx; background: transparent; border: 2rpx solid transparent; }
.stat.chosen { background: var(--safe-bg); border-color: var(--brand); }
.value { font-size: 42rpx; color: var(--ink); font-weight: 800; line-height: 1.2; }
.stat-name { font-size: var(--small); color: var(--muted); font-weight: 600; margin-top: 4rpx; }
.soon .value { color: var(--warn-ink); }
.expired .value { color: var(--danger-ink); }
.low .value { color: var(--blue-ink); }

.audit-banner { width: 100%; margin: 22rpx 0; padding: 22rpx 26rpx; border-radius: 24rpx; background: #e4f0f9; gap:12rpx; display: flex; align-items: center; justify-content: space-between; text-align: left; }
.audit-banner::after { border: 0; }
.audit-icon { width: 74rpx; height: 74rpx; flex-shrink: 0; }
.audit-copy { margin-left: 8rpx; line-height: 1.5; }
.audit-title { font-size: var(--body); font-weight: 800; color: var(--blue-ink); }
.audit-sub { display: block; margin-top: 4rpx; font-size: var(--tiny); color: #42659A; }
.audit-go { font-size: var(--small); font-weight: 800; color: var(--blue-ink); background: #fff; padding: 10rpx 20rpx; border-radius: 30rpx; flex-shrink: 0; line-height: 1.5; }

.filters { white-space: nowrap; width: 100%; }
.pills { display: inline-flex; align-items: center; gap: 12rpx; padding: 6rpx 0; }
.chip { display:flex; align-items:center; justify-content:center; border-radius: 40rpx; min-height: 44px; padding: 8rpx 22rpx; font-size: var(--small); font-weight: 600; color: var(--muted); background: #fff; border: 2rpx solid #E4EBF2; flex-shrink: 0; }
.chip.active { color: #fff; border-color: var(--brand); background: var(--brand); font-weight: 700; }
.scope { color: var(--accent); font-size: var(--small); font-weight: 700; background: var(--safe-bg); padding: 10rpx 20rpx; border-radius: 30rpx; }
.section-head { margin:20rpx 0 12rpx; }
.scope { display:flex; align-items:center; box-sizing:border-box; min-height:44px; overflow-wrap:anywhere; }
.empty-kit { width:150rpx; height:150rpx; }
.clear { min-height:44px; }
.elder-mode .search-row { flex-direction:column; align-items:stretch; }
.elder-mode .scan-add-btn { justify-content:center; }
.elder-mode .stats { grid-template-columns:1fr 1fr; }
.elder-mode .stat { flex-direction:row; gap:16rpx; }
.elder-mode .scope { min-height:var(--tap); }
.category { background:white; border:1px solid var(--line); }
.box-count { font-weight:750; margin:12rpx 0 20rpx; }
.elder-mode .audit-icon { display:none; }
@media(max-width:359px) { .search-row { flex-direction:column; align-items:stretch; } .scan-add-btn { justify-content:center; } }
</style>
