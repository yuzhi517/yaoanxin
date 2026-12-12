import { defineStore } from 'pinia'

export const useUser = defineStore('user', {
  state: () => ({ elder: uni.getStorageSync('yaoanxin:elder') === true, alertLogId: '' }),
  getters: { elderMode: state => state.elder },
  actions: {
    setElder(value) {
      uni.setStorageSync('yaoanxin:elder', !!value)
      this.elder = !!value
    }
  }
})
