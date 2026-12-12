import { defineStore } from 'pinia'
import { useFamily } from './family.js'
import { familyCall, aiHealthCall } from '../utils/cloud-client.js'

export const invoke = (api, options) => new Promise((resolve,reject) => api({...options,success:resolve,fail:reject}))
export const choosePhotos = async (count=1) => (await invoke(uni.chooseImage,{count,sourceType:['camera','album'],sizeType:['compressed']})).tempFilePaths
export const openPage = url => uni.navigateTo({url})
export const tagFields = { chronic_diseases:'慢病史', allergies:'过敏史', special_status:'特殊状态' }
export async function currentScope() {
  const family = useFamily()
  await family.init()
  if (!family.familyId || !family.memberId) throw Error('请先建立成员档案')
  return [family.familyId,family.memberId]
}
const methods = {records:'listMedicalRecords',vitals:'listVitals',history:'listConsultLogs',report:'generateVisitSummary'}
export const useHealth = defineStore('health',{
  state:() => ({ data:{},scope:'',versions:{},foodDraft:null }),
  getters:{
    current:s => s.scope === JSON.stringify([useFamily().familyId,useFamily().memberId]) ? s.data : {}
  },
  actions:{
    async refresh(...keys) {
      const ids = await currentScope(), scope = JSON.stringify(ids)
      if (this.scope !== scope) { this.scope=scope; this.data={}; this.versions={} }
      await Promise.all(keys.map(async key => {
        const version = (this.versions[key] || 0)+1
        this.versions[key] = version
        const rows = await aiHealthCall(methods[key],...ids)
        if (this.scope === scope && this.versions[key] === version) this.data[key] = rows
      }))
    },
    async tags(field,values,member) {
      const family = useFamily()
      if (!tagFields[field] || member._id !== family.memberId || member.family_id !== family.familyId) throw Error('成员已切换，请重新编辑')
      const saved = await familyCall('upsertMemberProfile',{family_id:member.family_id,_id:member._id,nickname:member.nickname,[field]:values})
      const row = family.members.find(m => m._id === saved._id && m.family_id === saved.family_id)
      if (row) Object.assign(row,saved)
    }
  }
})
