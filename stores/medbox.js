import { defineStore } from 'pinia'
import { useFamily } from './family.js'
import { drugCall } from '../utils/cloud-client.js'
import { matches } from '../utils/format.js'

let generation = 0
export const useMedbox = defineStore('medbox', {
  state: () => ({ items: [], loadedFamily: '', loading: false, error: '', nextFilter: '', pendingPlan: null }),
  getters: {
    mine(state) {
      const family = useFamily()
      return state.loadedFamily === family.familyId ? state.items.filter(i => matches(i, { memberId: family.memberId })) : []
    }
  },
  actions: {
    async refresh() {
      const version = ++generation
      const family = useFamily()
      this.loading = true
      this.error = ''
      try {
        await family.init()
        const key = family.familyId
        const items = key ? await drugCall('listBoxItems', key, {}) : []
        if (version === generation && key === family.familyId) {
          this.items = items
          this.loadedFamily = key
        }
      } catch (e) {
        if (version === generation) this.error = e.message || e.errMsg || '药箱读取失败'
      } finally {
        if (version === generation) this.loading = false
      }
    }
  }
})
