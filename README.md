# 药安心

面向家庭的用药管理课程项目。可以为不同成员设置提醒、记录打卡、查看药箱库存和整理健康档案。大字版优先展示最近一次提醒和打卡按钮。

使用 HBuilderX、uni-app Vue 3 和 Pinia。默认使用本机示例数据，无需注册、API 密钥或云服务器。请仅使用虚构资料。

## 本机快速体验

1. 在 HBuilderX 选择「文件 → 导入 → 从本地目录导入」，选中含有 `manifest.json` 的项目根目录。使用支持 Vue 3、Pinia 和 UTS 的 HBuilderX，首次运行按 IDE 提示安装编译插件。若提示找不到 Pinia，可在根目录运行 `npm install --no-package-lock` 安装项目声明的依赖。
2. 选择「运行 → 运行到浏览器」。默认直接进入示例家庭。示例库按当前日期生成，首次体验无需账号、云空间和模型密钥。浏览器可以演示计划、打卡、库存变化和到点弹窗提醒：到点后页面内会弹窗并响铃，可在「我的家庭 → 提醒权限检查 → 浏览器通知」开启系统通知（需保持页面打开）。锁屏或关掉浏览器后的系统提醒仍需在 App 端用自定义基座验证。
3. 点首页的「查药入库」，再点「先试一试」。内置模拟条码 **6900000000014** 匹配示例药盒，仅在本机演示中使用。核对界面会要求确认规格、效期、单位和库存。
4. 在「拍医嘱」选择「体验示例门诊处方单」。样例包含布洛芬缓释胶囊和演示药片，可观察已有批次匹配和未匹配草稿。示例 TID 餐后会排为 08:30、12:30、18:30。仅用于验收界面，确认前请区分示例与本人处方。保存后回首页打卡一次，再查看药箱剩余量。
5. 将当前成员切为「妈妈」，在「拍食物」体验「西柚汁」样例，核对结果中关联的在服药品。切换到其他成员，检查档案、体征和报告是否随成员变化。
6. 在「我的家庭 → 家庭成员与漏服监护」为妈妈开启漏服通知，勾选「演示家属」，保存后点「模拟一次漏服提醒」。关闭并保存，再次模拟可看到接收人已清空。初始邀请码为 **650218**。可在 30 分钟内创建另一示例家庭，再用原码加入。加入成功会立即换码。模拟只显示本机结果。
7. 开启大字模式，返回首页体验一次打卡。关闭并重开应用确认偏好保留。「重置演示数据」会先要求确认，再重新生成本机示例家庭、库存及历史记录。

## 可选的 FastAPI 后端

仓库不含在线服务凭据、家庭数据库和用户上传的照片。真实条码检索与药盒文字识别需要单独运行后端。

1. 先按下方「本地运行 FastAPI」启动自己的后端，设置服务地址并重新编译前端。用独立的测试账号登录，全程使用虚构资料。
2. 进入「首页 → 查药入库」或「药箱 → 添加药品」，输入 `布洛芬` 或 `H10900089`。同一个批准文号可能对应多种包装，点选具体条目后核对信息。输入 `6913991300322` 可直接定位 20 粒包装，浏览器没有摄像头也能演示。
3. 进入「拍药盒」，从相册选取 [合成文字标签](tools/fixtures/box-label.png)。服务器用 Tesseract 识别文字，再按批准文号或完整通用名查询 SQLite。多个名称互相冲突时提示重拍。仅凭批准文号无法判断包装、成分或有效期，需要人工核对。
4. 填写演示库存、单位和包装有效期，确认后到药箱查看记录。演示时可以用一句话概括流程——扫码查包装，拍照查药名，用户核对后入库。

### 数据来源和范围

- [登记目录](server/registrations.csv) 由 [2022 年公开药品表](https://file.smejs.cn/group1/M00/01/8E/rBIAAWI4Mh6AL88uAHWEWtmBH7w054.pdf) 筛选而来。仅摘取 876 组批准文号、注册名称和企业名称。原表的国家药品代码不能用作商品条码。用 `pdfplumber` 和 `python tools/build_drug_index.py <原表路径>` 可重建这份 CSV。
- [包装目录](server/barcodes.csv) 收录 22 个经过 EAN-13 校验的商品条码，每行附 39 药品通或兔灵的参考链接。条码校验仅排除部分录入错误。两张表合计 898 条记录，去重后为 39 个药品名称。旧模拟数据及家庭手填快照不参与公共查询。目录有年份和覆盖限制，仅供课程展示，不能验证真伪、判断用药安全或代替药品说明书。

### 万维易源条码查询

配置后端并登录测试账号后，打开「首页 → 查药入库 → 扫药码」。也可输入 13 位商品条码。免登录演示只查询本机示例。答辩练习可用 `6913991300322`，服务器目录已收录，重复查询不消耗外部额度。

服务端用 `BARCODE_API_URL=https://barcode2.market.alicloudapi.com/barcodeDrug` 和 `BARCODE_API_KEY`（阿里云市场 AppCode）启用[药品条码接口](https://market.aliyun.com/detail/cmapi00035652)。实际凭据仅放在服务器的私有 `.env`。重启后检查 `/health` 的 `barcode_providers` 是否包含 `aliyun_barcode_api`。健康检查不调用外部接口。

当共享目录未命中时，后端才向万维易源发送以 69 开头且校验通过的 13 位商品条码。查无结果也可能扣次数，重复查询同一未收录条码会再次请求。返回的条码须一致，药名和药品批准文号须符合要求。标为非药品、数据不符或请求失败时可改用拍照或手工填写。结果只供本次核对，不写入公共药库。试用结束后可清空上述两项并重启后端，继续使用本地目录和 OCR。

### 本地运行 FastAPI

在项目根目录使用 Python 3.12 虚拟环境执行下列命令。第三步使用临时数据库，不会写入已有家庭资料。

```sh
python -m pip install -r server/requirements.txt
python tools/setup_box_ocr.py
python server/test_server.py
python server/main.py
```

- 只做文字或条码查询可跳过第二步。OCR 安装脚本下载并校验 [简体中文模型](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd)，模型及依赖只放在被 Git 忽略的 `server/ocr/`。要让接口测试也跑真实识别，运行测试前在 PowerShell 设置 `$env:OCR_TEST_IMAGE = (Resolve-Path tools/fixtures/box-label.png).Path`。
- 电脑浏览器联调时，在项目根目录创建 `.env.local`，写入 `VITE_YAOANXIN_SERVER_URL=http://127.0.0.1:8090` 后重启编译。手机联调请使用设备能访问的测试服务地址。访问外网时使用 HTTPS。移除该变量并重新编译即可回到本机演示。
- 客户端变量会打包进应用。所有凭据只放在后端私有配置中。通过 `/health` 查看目录记录数和识别功能状态。
- 默认无需第三方密钥。OCR 在药安心服务器处理已上传的药盒照片，照片保存在上传目录。医嘱、病历和食物图片识别需要视觉模型，未开通时客户端在上传前提示手工录入。
- 可选设置仅写入服务端的 `.env`。设置 [极速数据](https://www.jisuapi.com/api/medicine/) 的 `JISU_APPKEY` 后，未命中的有效条码会发给查询服务。设置 `VLM_PROVIDER=qwen` 和 `VLM_API_KEY` 后，图片识别走配置的视觉模型，所选照片会发送至该模型服务。禁止将实际密钥提交到 Git。

## 功能与目录

| 入口 | 可以完成的操作 |
| --- | --- |
| 首页 | 切换成员、查看今日时间轴、打卡或跳过、查看服药日历。打卡成功后同步扣减关联批次库存。 |
| 药箱、AI 慧眼 | 扫条码、拍药盒、核对入库、按成员或效期筛选、登记用量。拍医嘱后可核对药名、频次、时间及匹配批次，再确认计划。 |
| 健康 | 维护慢病与过敏标签、归档病历、记录体征、查看趋势、做多药安全体检、拍食物查忌口、导出就医报告长图。 |
| 我的家庭 | 创建或加入家庭、管理代管档案、给成员绑定接收漏服通知的家庭账号、打开提醒权限体检。 |
| 大字模式 | 所有页面使用放大的正文和标题，主按钮至少 104rpx。简化首页优先展示与当前时间最近的待服记录、打卡按钮和两个拍摄入口。偏好保存在本机。 |

```text
pages/                               四个主导航页、药品详情与核对入库
pages-ai/                            扫描、医嘱核对、DDI 与食物分析
pages-health/                        计划、体征、病历、报告、家庭与闹钟体检
server/                              FastAPI、SQLite 与示例药品目录
components/  common/styles/          共用组件与适老主题
stores/  utils/                      成员状态、云端路由、本机数据、提醒和图片处理
uni_modules/yaoanxin-alarm/          Android 与 iOS 的 UTS 原生实现
uniCloud-alipay/database/            九个业务集合 Schema 和用户扩展字段
uniCloud-alipay/cloudfunctions/      四个业务云对象、公共模块、两个定时函数
tools/verify_project.mjs             本地一次性回归验收
docs/ARCHITECTURE.md                 架构与数据模型
```

## 可选部署方式 · uniCloud

### 1. 空间、账号与数据

1. 在 HBuilderX 登录 DCloud 账号，为项目获取自有 DCloud AppID。右击 `uniCloud-alipay` 关联支付宝云开发空间。首次部署请选测试空间，保持部署用 AppID、关联空间和推送后台一致。
2. 部署副本需补齐官方账号后端。本仓库自带账号密码登录表单。导入 `uni-id-pages` 所带的 `uni-id-co` 和依赖，包括 `uni-id-common`、`uni-config-center`，部署插件附带的数据库集合。保留现有 18 页路由即可。按账号插件版本在 `uni-config-center/uni-id/config.json` 设置独立的 token 和密码密钥，使用同一配置部署账号服务和依赖鉴权的业务云对象。通过连接同一空间的 uni-admin 用户管理创建两个获准登录本应用的普通测试账号。[uni-id 配置](https://doc.dcloud.net.cn/uniCloud/uni-id/summary) · [uni-id-pages](https://doc.dcloud.net.cn/uniCloud/uni-id-pages.html)
3. 右击 `database` 下九个 `med_*.schema.json` 上传 Schema。在官方 `uni-id-users` Schema 的 `properties` 中合并仓库 `uni-id-users.schema.ext.json` 提供的字段及权限，保留官方登录字段和索引。已有空间先备份并核对差异。业务集合的客户端直接读写权限保持关闭。在云存储设置私有目录。药盒使用 `drug-box/<familyId>/<uid>/`，病历使用 `record/<familyId>/<memberId>/<uid>/`。原图预览经云对象授权，私有识别端使用临时签名地址读取图片。升级后需重新上传旧公共目录中的待识别药盒照片。[uniCloud 云存储权限](https://doc.dcloud.net.cn/uniCloud/storage/dev.html)
4. 在 uniCloud 控制台「云数据库 → 对应集合 → 索引管理」创建下表索引。逗号分隔的字段属于同一个复合索引，均按升序创建。在开放建家和换码前完成邀请码唯一索引，已有数据先检查重复。升级后，缺少 `invite_expires_at` 的旧码失效。创建者在家庭成员页点「生成新邀请码」，新码有效 30 分钟，成功加入即轮换。同一账号 15 分钟内累计失败 5 次后锁定 15 分钟。从 openDB 初始化推送依赖的 `opendb-tempdata`，保留仅服务端访问的权限。绑定 CID 时，两次并发请求会争用同一设备的临时记录，设备移交与用户表更新在同一事务提交。[索引配置](https://doc.dcloud.net.cn/uniCloud/db-index.html) · [推送使用的 openDB 表](https://doc.dcloud.net.cn/uniCloud/uni-cloud-push/mate.html)

| 集合 | 索引字段 | 作用 |
| --- | --- | --- |
| med_families | `invite_code` 唯一 | 六位码查找和并发换码防冲突，旧家庭主键保留 |
| uni-id-users | `push_client_id` 普通索引 | 查找设备的旧绑定，允许多个尚未绑定设备的账号 |
| med_members | `family_id, _id` | 家庭成员分页 |
| med_drug_catalog | `barcode` 唯一 | 共享条码目录 |
| med_box_items | `family_id, _id` 和 `family_id, expiry_date` | 家庭库存巡检及效期查询 |
| med_plans | `family_id, member_id, status` 和 `status, guardian_schedule_date` | 成员计划和当天流水补齐 |
| med_intake_logs | `status, guardian_notified, scheduled_ts` 和 `status, guardian_delivery, guardian_lease_until` | 到期查询与投递中断恢复 |
| med_intake_logs | `family_id, member_id, scheduled_date` | 时间轴与月日历 |
| med_medical_records、med_vitals_logs、med_ai_consult_logs | 各建 `family_id, member_id` | 成员健康数据查询 |

**阿里云部署差异。** 在部署副本通过 HBuilderX 创建阿里云 uniCloud 目录，关联目标空间，将本项目的 `cloudfunctions` 和 `database` 放入对应目录，重新部署账号服务、Schema、索引和业务函数。核对目标空间的事务 SDK。DCloud 文档要求阿里云使用 `startTransaction()`；仓库已有药箱、提醒等业务使用 `runTransaction(callback)`。在仅提供前者的空间，上线前需移植这些事务调用，保持成功提交、异常回滚和原子更新，并在目标空间复验建家、保存计划、重复打卡及库存扣减。当前交付的默认部署目录为支付宝云。[数据库事务](https://doc.dcloud.net.cn/uniCloud/cf-database.html)

### 2. 云对象与供应商配置

阿里云部署副本可将上述事务适配集中放在 `common/app-config/access.js` 的 `authorize` 中。保留鉴权后的 `this.db = uniCloud.database()`，在其后为这次请求设置下列方法，再将公共模块及依赖它的云对象一起上传。这样现有云对象可继续使用相同的业务回调。发生并发写冲突时，本次请求回滚，可使用原请求编号重试。

```js
const db = this.db
db.runTransaction = async function (work) {
  const tx = await db.startTransaction()
  try {
    const result = await work(tx)
    await tx.commit()
    return result
  } catch (error) {
    await tx.rollback()
    throw error
  }
}
```

在 `cloudfunctions` 下上传公共模块 `app-config`、`health-context`、`ai-gateway`、`ddi-rules`，然后对 `family-service`、`drug-service`、`reminder-service` 和 `ai-health-service` 分别选择「上传部署」，包含各自 `package.json` 的依赖。选择支持可选链、动态 import 和 ESM 公共模块的 Node 运行时。环境变量按**实际运行的云对象或函数**分别设置，修改后在对应详情页核对生效值。[云函数环境变量](https://doc.dcloud.net.cn/uniCloud/cf-env-variables.html)

| 云端变量 | 设置位置与用途 |
| --- | --- |
| `MOCK_MODE` | 业务对象和两个巡检函数设字符串 `false`。缺省为演示模式，巡检跳过真实发送。部署完成后再将客户端 `LOCAL_MOCK` 改为 `false` 并重新编译，登录后确认「运行模式 · 云端家庭」。 |
| `VLM_PROVIDER`、`VLM_API_KEY`、`VLM_MODEL` | 在 AI 网关调用方配置。供应商标识依次为 `qwen`（百炼）、`doubao`（火山方舟）、`glm`（智谱）。仓库默认模型依次为 `qwen-vl-plus`、`doubao-1-5-vision-pro`、`glm-4v-plus`。按账号实际开通的模型名或方舟接入点 ID 覆盖 `VLM_MODEL`。 |
| `HEALTH_PRIVATE_VISION_URL` | 在 `ai-health-service` 和 `drug-service` 配置可达的内网 HTTPS Chat Completions **完整端点**，例如 `https://vision.internal/v1/chat/completions`。允许的主机为受控私网 IPv4 或 `.internal` 域名。先连通私网、DNS、TLS 以及识别端读取签名图片所需的网络。 |
| `HEALTH_PRIVATE_VISION_KEY`、`HEALTH_PRIVATE_VISION_MODEL` | 真实图像识别必填私有端 Bearer 凭据，模型名可选。端点或凭据缺失时接口返回配置错误。接口接收 OpenAI 兼容的图文 messages，返回 `choices[0].message.content` 中的 JSON。 |
| `BARCODE_API_URL`、`BARCODE_API_KEY` | 在 `drug-service` 设置第三方 HTTPS 接口与 APPCODE。请求是 GET，参数为 `code`，请求头为 `Authorization: APPCODE <凭据>`。成功响应需有 `data.generic_name`，可含 `spec`、`active_ingredients` 等字段。 |
| `PUSH_APP_ID` | 两个巡检函数均填写本项目的 DCloud AppID，与 manifest 和推送后台对应。厂商密钥、APNs 凭据由推送后台管理。 |

药盒、医嘱、病历和食物原图由私有识别端转录。外部供应商复核接收经过筛选的医学词条及中性占位图。可用示例图片分别检查原图转录与脱敏复核；私有端不可用时按页面提示重试或手工填写。外部复核失败时仍可查看本地规则结果。条码未收录或供应商超时时，扫描页会引导拍药盒核对。

### 3. uni-push 2.0 与定时巡检

1. 在 manifest 的 App 模块配置确认 Push、uni-push 2.0 和离线推送。到 DCloud 推送后台开通该 AppID，关联同一服务空间，配置 Android 厂商通道和 iOS APNs。包名、Bundle ID、签名和调试／生产证书应与测试安装包匹配。每个巡检函数的 `extensions` 已声明 `uni-cloud-push`。[uni-push 2.0](https://uniapp.dcloud.net.cn/unipush-v2) · [服务端发送接口](https://doc.dcloud.net.cn/uniCloud/uni-cloud-push/api.html)
2. 右击 `cron-missed-dose-alert` 和 `cron-expiry-check` 上传部署，选择同步触发器配置。进入控制台检查两个定时器各有一个实例，时区为 UTC+8。包内 Cron 依次为 `0 */10 * * * * *`、`0 0 9 * * * *`。若在支付宝云或阿里云的网页控制台手工配置，去掉最后的年份通配符，使用 `0 */10 * * * *` 和 `0 0 9 * * *`。[定时触发器](https://doc.dcloud.net.cn/uniCloud/trigger.html) · [package.json 配置](https://doc.dcloud.net.cn/uniCloud/cf-functions)
3. 两台测试设备各用一个普通账号加入同一家庭。在家属机允许通知，启动或重新切回 App，确认该账号的 `uni-id-users.push_client_id` 已写入。每个账号保存一个 CID。移交设备时，原账号可先调用 `unbindPushClientId(cid)`，新账号再绑定。也可由原账号调用 `issuePushTransferChallenge(cid, targetUid)`，目标账号在 5 分钟内调用 `bindPushClientId(cid, transferChallenge)`。凭证成功使用一次即失效。在目标成员档案勾选家属账号，保存。代管档案也可绑定已加入家庭的账号。
4. 在测试家庭准备今天已到计划时间且满 30 分钟的待服流水。管理员可在测试空间「上传并运行」提前验证。巡检会按中国日期补齐活动计划当天的流水，以条件更新领取漏服记录；未打卡满 30 分钟后，由下一次十分钟巡检处理。正常发送后记录为 `missed`、`guardian_notified: true`。接收方点击进入首页；连续运行两次核对消息没有重复。没有接收账号或有效 CID 时记录 `guardian_delivery: no_recipient`，不会记作已送达。投递中断可在租约到期后重试。
5. 在同一测试家庭登记昨天到期、今天到期、第 30 天到期、第 31 天到期的有库存批次，再登记一个已用完的批次。每日 09:00 巡检应依次得到已过期、临期、临期、正常，跳过零库存。家属收到家庭汇总数量；点通知打开药箱的「临期·过期」筛选，可选择「全家药品」查看所有成员批次。同一家庭当日成功推送后会记录 `expiry_notice_day`。云函数成功表示推送服务已接收，实际到达请以真机和厂商回执核对。

## 原生打包与微信真机

**Android / iOS。** 在 manifest 配置自己的应用标识、包名、签名与版本，确认相机、相册读写、通知和 Android 精确闹钟所需声明。保留 `uni_modules/yaoanxin-alarm`，其中 AndroidManifest 注册服药和开机完成接收器。Android 会恢复已保存且仍在未来的本机提醒，使用 AlarmManager，iOS 实现使用 UserNotifications。通过 HBuilderX「发行 → 原生 App 云打包」勾选制作自定义调试基座。基座生成后在「运行到手机或模拟器」选择自定义基座。变更原生模块、证书或推送通道后重新制作。[自定义基座](https://uniapp.dcloud.net.cn/tutorial/run/run-app.html) · [UTS 真机运行](https://uniapp.dcloud.net.cn/plugin/uts-plugin.html)

Android 在「我的家庭 → 闹钟与通知权限体检」检查通知、精确闹钟和设备省电设置。iOS 准备匹配 Bundle ID 的证书、描述文件及推送能力，确认通知授权；导出报告时验证相册写入许可。两端分别测试锁屏、后台、前台、点击冷启动通知，以及拒绝权限后的提示。正式包从同一云打包入口取消调试基座选项，选择发布签名，再用正式安装包核对通道。[HBuilderX 云打包](https://uniapp.dcloud.net.cn/quickstart-hx)

**微信小程序。** 填写 `manifest.json → mp-weixin.appid`，在微信开发者工具启用服务端口。HBuilderX 选择「运行 → 运行到小程序模拟器 → 微信开发者工具」，云端模式按空间信息配置合法请求、上传和下载域名。用「预览」或「真机调试」扫码，体验扫码入库、选图、切换成员、分享邀请码和日历授权。已有合规订阅模板时可在构建环境设置 `VITE_WEIXIN_REMINDER_TEMPLATE_ID`。当前桥接提供订阅授权与系统日历写入，亲情巡检通过 App CID 投递；微信订阅消息的云端发送需要单独接入。

## 一次性自动验收

在项目根目录使用支持 ESM 和 `structuredClone` 的 Node.js（建议 22 或更高）运行：

```sh
node tools/verify_project.mjs
```

脚本检查 18 个路由、Schema、模块引用、JS 语法、Vue SFC，以及 Phase 1–4 的离线业务链路。安装 HBuilderX 后可用 `HBUILDERX_HOME` 指向含 `plugins` 的安装目录；输出应包含「HBuilderX Vue SFC 编译：27 个文件」「错误：0」，进程退出码为 0。缺少 HBuilderX 编译器时，脚本会报告验收错误。离线测试使用隔离存储、数据库和推送桩，适合发布前反复执行。真实空间鉴权、原生签名、厂商推送和系统提醒需按上述步骤联调。

## 医疗与隐私说明

本项目用于整理用药记录和提示可能的风险。AI 输出、提醒、效期标记与家属通知仅供健康管理参考，不能替代执业医师或药师的诊断与处方。未打卡只说明缺少记录，请先核实是否已经服药；漏服后的处理请遵循本人医嘱或咨询药师。上传前请遮盖身份资料，分享邀请码和授权监护时请取得相应家庭成员同意。
