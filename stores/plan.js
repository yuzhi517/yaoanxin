import { defineStore } from 'pinia'
import { useFamily } from './family.js'
import { reminderCall } from '../utils/cloud-client.js'
import { needsAlarmMigration, syncPlansToLocalAlarms } from '../utils/alarm-bridge.js'
import { dateText, notify } from '../utils/format.js'

let revision = 0
export const mealLabels = { before_meal: '餐前', after_meal: '餐后', with_meal: '随餐', bedtime: '睡前', anytime: '不限餐时' }
export const frequencyLabels = { QD: '每日一次', BID: '每日两次', TID: '每日三次', QID: '每日四次', QN: '每晚一次', PRN: '按需服用' }
export const requestId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
export async function finishPlanChange(store, leave) {
  await store.refresh()
  const state = store.alarm
  if (!store.error && store.currentPlans.some(p => p.status === 'active' && p.remind_times.length) &&
      (state?.mode === 'wechat' || state?.mode === 'native' && (!state.exact || !state.notifications))) {
    uni.showModal({ title: '计划已保存', content: state.message, confirmText: state.mode === 'wechat' ? '写入日历' : '权限体检',
      cancelText: '稍后', success: r => {
        if (r.confirm) uni.redirectTo({ url: '/pages-health/family/alarm-guide', fail: leave })
        else leave()
      }, fail: leave })
  } else {
    notify('计划已更新 · ' + (store.error || state?.message || '已保存'))
    leave()
  }
}
export const usePlan = defineStore('plan', {
  state: () => ({ plans: [], logs: [], scope: '', draft: null, loading: false, error: '', alarm: null }),
  getters: {
    currentLogs: s => s.scope === useFamily().memberId ? s.logs : [],
    currentPlans: s => s.scope === useFamily().memberId ? s.plans : []
  },
  actions: {
    async refresh() {
      const version = ++revision, family = useFamily()
      this.loading = true
      this.error = ''
      try {
        await family.init()
        const fid = family.familyId, mid = family.memberId
        const [plans, logs, previousPlans] = fid && mid ? await Promise.all([
          reminderCall('listPlans', fid, mid), reminderCall('getTodaySchedule', fid, mid, dateText()),
          needsAlarmMigration() ? reminderCall('listPlans', fid) : []
        ]) : [[], [], []]
        if (version !== revision || mid !== family.memberId || fid !== family.familyId) return
        this.plans = plans
        this.logs = logs
        this.scope = mid
        const localPlans = family.demo ? plans.map(p => ({ ...p, demo: true })) : plans
        const alarm = await syncPlansToLocalAlarms(localPlans, logs, mid, JSON.stringify([family.demo,family.uid,fid]), previousPlans)
        if (version === revision) this.alarm = alarm
      } catch (e) {
        if (version === revision) this.error = e.message || e.errMsg || '计划读取失败'
      } finally { if (version === revision) this.loading = false }
    }
  }
})
