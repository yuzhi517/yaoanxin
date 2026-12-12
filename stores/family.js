import { defineStore } from 'pinia'
import { familyCall } from '../utils/cloud-client.js'

let pending
let revision = 0
export const useFamily = defineStore('family', {
  state: () => ({ family: null, members: [], memberId: '', uid: '', demo: false, ready: false }),
  getters: {
    current: state => state.members.find(m => m._id === state.memberId),
    familyId: state => state.family?._id || ''
  },
  actions: {
    apply(data) {
      this.family = data.family
      this.members = data.members
      this.demo = !!data.mockMode
      this.uid = data.current_uid || ''
      const key = uni.getStorageSync('yaoanxin:member:' + this.familyId)
      this.memberId = this.members.find(m => m._id === key)?._id || data.default_member_id || this.members[0]?._id || ''
      this.ready = true
    },
    async init(force = false) {
      if (this.ready && !force) return
      if (!pending || force) {
        const version = ++revision
        pending = familyCall('getFamilyBootstrap').then(data => {
          if (version === revision) this.apply(data)
        }).finally(() => { if (version === revision) pending = null })
      }
      await pending
    },
    select(key) {
      if (!this.members.some(m => m._id === key)) return
      uni.setStorageSync('yaoanxin:member:' + this.familyId, key)
      this.memberId = key
    },
    async changeFamily(params) {
      const data = await familyCall('createOrJoinFamily', params)
      revision++
      pending = null
      this.apply(data)
    },
    accountName(uid) {
      if (uid === this.uid) return '我的账号'
      if (this.demo && uid === 'demo-guardian') return '演示家属'
      const profile = this.members.find(m => m.linked_uid === uid)
      return (profile?.nickname && profile.nickname !== '我' ? profile.nickname : '家庭账号') + '（' + uid.slice(-6) + '）'
    },
    nameOf(key) {
      return key ? (this.members.find(m => m._id === key)?.nickname || '家庭成员') : '全家共用'
    }
  }
})
