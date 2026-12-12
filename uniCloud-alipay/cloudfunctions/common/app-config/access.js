const crypto = require('crypto')

async function authorize() {
  const auth = require('uni-id-common').createInstance({ clientInfo: this.getClientInfo() })
  const result = await auth.checkToken(this.getUniIdToken())
  if (!result.uid || result.errCode) throw Error('请登录后访问家庭数据')
  this.uid = result.uid
  this.db = uniCloud.database()
}
async function one(db, collection, key) {
  if (typeof key !== 'string' || !key || key.length > 128) throw Error('记录编号无效')
  const { data } = await db.collection(collection).doc(key).get()
  return (Array.isArray(data) ? data[0] : data) || null
}
async function familyFor(ctx, key, db = ctx.db) {
  const f = await one(db, 'med_families', key)
  if (!f || !f.member_uids.includes(ctx.uid)) throw Error('无权访问此家庭')
  return f
}
async function all(db, name, where) {
  const rows = []
  let page
  do {
    page = (await db.collection(name).where(where).orderBy('_id', 'asc').skip(rows.length).limit(100).get()).data
    rows.push(...page)
  } while (page.length === 100)
  return rows
}
function pick(source, keys) {
  const result = {}
  for (const key of keys) if (source[key] !== undefined) result[key] = source[key]
  return result
}
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 24)
module.exports = { authorize, one, familyFor, all, pick, hash }
