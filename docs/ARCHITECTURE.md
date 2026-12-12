# 「药安心」医药健康管理系统 —— 项目架构设计文档

> **文档版本**：v1.0<br>
> **设计日期**：2026-12-03<br>
> **工程形态**：uni-app（HBuilderX + Vue 3）+ uniCloud（Serverless 云开发）<br>
> **目标运行端**：优先 Android / iOS 原生 App（系统级闹钟与强提醒），兼顾微信小程序<br>
> **视觉参考**：腾讯健康药箱小程序（清爽医疗白底、高可读性卡片、强安全语义色彩）

---

## 1. 项目定位与核心价值

**「药安心」**是一款面向个人及家庭的全周期智能用药与健康守护应用。针对家庭药品囤积易过期、多药联用易冲突、医嘱复杂易忘服、服药期间饮食忌口难判断以及老人居家用药无人照看等核心痛点，结合 **扫码查药 + 国产多模态视觉大模型（VLM）+ 端云协同强提醒**，打造从“药品入库 -> 医嘱排程 -> 准点提醒 -> 冲突预警 -> 饮食把关 -> 就医复盘”的完整闭环。

### 1.1 功能矩阵总览

| 模块 | 核心功能 | 关键技术与实现路径 |
| :--- | :--- | :--- |
| **智能家庭药箱** | 69码/药品追溯码秒录、拍药盒/说明书 VLM 兜底建档、效期倒计时、库存预警、存放位置管理 | `uni.scanCode` + 三级查药降级链路 + 云端每日效期巡检 |
| **医嘱与服药提醒** | 拍处方/医嘱单自动生成服药计划、手动微调排程、系统级闹钟/通知强提醒、服药打卡 | VLM 结构化抽取 + UTS 原生闹钟/通知插件（App）+ 订阅消息/系统日历（小程序） |
| **药物冲突预警（DDI）** | 新药入库或开启计划时自动检测重复有效成分（防叠加超量）与多药配伍禁忌 | 活性成分规则引擎初筛 + 大模型深度临床知识复核 |
| **个人健康档案与病历** | 慢性病史、过敏史、特殊人群状态（孕/哺/肝肾异常）管理；拍病历/出院小结自动归档 | 健康上下文聚合器（`HealthContextBuilder`）+ 隐私脱敏 |
| **AI 饮食适宜性分析** | 主动拍食物/菜肴/零食配料表，结合当前在服药物与病史判断“现在能不能吃” | 国产 VLM 图像识别 + 当前用药/病历上下文联合推理 |
| **家庭成员与适老关怀** | 多成员药箱与档案一键切换、大字适老关怀模式、老人漏服自动推送通知家属 | 家庭组模型 + 全局动态字号主题 + `uni-push 2.0` 云端漏服定时推送 |
| **健康体征与就医报告** | 血压/血糖/体温/心率趋势记录、服药依从性统计、一键生成可导出的“就医用药汇总报告” | `uCharts` 可视化看板 + 前端 Canvas/海报导出 & AI 摘要生成 |

---

## 2. 总体系统架构

采用 **“轻客户端 + uniCloud Serverless 云对象 + 多模态 AI 网关 + 双端原生提醒适配层”** 的四层架构。所有外部 API 密钥（大模型、第三方条码库）均严格收口在云端，前端零密钥暴露。

```mermaid
flowchart TD
    subgraph Client["客户端层 (uni-app Vue 3 · HBuilderX)"]
        UI["UI 表现层 (参考腾讯健康药箱风格 + 适老模式)"]
        Store["状态管理 (Pinia: 用户/家庭/药箱/计划/适老主题)"]
        Bridge["双端能力适配层"]
        AppNative["App 端原生能力 (UTS 精确闹钟 / 本地通知 / uni-push 2.0)"]
        MpNative["微信小程序能力 (订阅消息 / 系统日历写入 / 扫码)"]
        UI --> Store
        UI --> Bridge
        Bridge --> AppNative
        Bridge --> MpNative
    end

    subgraph Cloud["云端业务层 (uniCloud 云对象 & 定时函数)"]
        Auth["uni-id 鉴权与家庭权限中间件"]
        DrugObj["drug-service (查药/药箱/效期)"]
        AiObj["ai-health-service (AI网关/医嘱/食物/DDI/报告)"]
        PlanObj["reminder-service (计划/打卡/推送)"]
        FamilyObj["family-service (家庭组/亲情绑定)"]
        Cron["云端定时任务 (漏服检测 / 效期巡检)"]
        Auth --> DrugObj
        Auth --> AiObj
        Auth --> PlanObj
        Auth --> FamilyObj
    end

    subgraph Data["数据与存储层 (uniCloud)"]
        DB[("uniCloud 云数据库 (MongoDB / JQL)")]
        OSS[("uniCloud 云存储 (药盒/医嘱/病历图)")]
    end

    subgraph External["外部服务层 (云端统一代理)"]
        BarcodeAPI["第三方药品/69码开放 API"]
        VLM["国产多模态大模型 (Qwen-VL / 豆包 / GLM-4V)"]
        Push["uni-push 2.0 推送通道"]
    end

    Client <-->|"云对象 RPC / HTTPS"| Auth
    DrugObj --> DB
    DrugObj --> BarcodeAPI
    DrugObj --> VLM
    AiObj --> DB
    AiObj --> VLM
    PlanObj --> DB
    PlanObj --> Push
    FamilyObj --> DB
    Cron --> DB
    Cron --> Push
    Client -->|"直传压缩图"| OSS
    OSS -->|"临时签名 URL"| VLM
```

### 2.1 技术选型清单

| 层级 | 选型 | 说明 |
| :--- | :--- | :--- |
| **前端框架** | `uni-app`（Vue 3 `<script setup>` + HBuilderX 传统目录） | 原生契合 HBuilderX 云打包、真机调试与 `uni_modules` 生态 |
| **状态管理** | `Pinia`（内置持久化插件封装） | 管理当前选中成员、大字模式开关、药箱缓存、今日计划 |
| **UI 组件库** | `uv-ui`（或 `uni-ui`）+ 自定义医疗卡片组件 | 完美兼容 Vue 3 与 App/小程序双端，轻量易定制 |
| **图表组件** | `qiun-data-charts`（uCharts `uni_modules` 版） | 双端零兼容问题的血压/血糖/依从性趋势图 |
| **后端与部署** | `uniCloud`（推荐**支付宝云**起步，可无缝切阿里云） | 免费额度友好、自带 `uni-id` 账户体系、`uni-push 2.0` 与定时函数 |
| **多模态大模型** | 阿里云百炼 **Qwen2.5-VL / Qwen-VL-Plus**（主选） | 采用 OpenAI 兼容协议封装网关，配置文件一键切换豆包 `Doubao-Vision` / 智谱 `GLM-4V` |
| **原生强提醒** | **UTS 原生插件**（Android `AlarmManager` / iOS `UNUserNotificationCenter`）+ `uni-push 2.0` | 解决纯前端定时任务在 App 退后台后失效的问题 |

---

## 3. 核心业务流程与关键技术设计

### 3.1 ECS 演示版的药品条码查询

用户在云端模式扫描或输入包装上的 13 位商品条码。服务器先查 SQLite，再按需查询万维易源。下面的流程对应当前 FastAPI 实现。免登录模式使用单独的本机示例数据。

```mermaid
sequenceDiagram
    participant U as 用户端
    participant D as FastAPI
    participant DB as SQLite 共享目录
    participant API as 万维易源
    U->>D: lookupByBarcode(code)
    alt 商品条码通过 EAN-13 校验
        D->>DB: 按商品条码精确查询
        alt 目录已收录
            DB-->>D: 返回包装资料
        else 未收录且条码以 69 开头，服务已配置
            D->>API: HTTPS 查询药品条码
            API-->>D: 返回查询结果或错误
            D->>D: 核对状态、条码、品名、类别和批准文号
        end
    end
    alt 有可用资料
        D-->>U: 返回待核对的草稿
    else 条码无效、资料不符、未收录或接口不可用
        D-->>U: 提示拍药盒或手工填写
        opt 选择拍药盒
            U->>D: 上传压缩后的包装照片
            D->>D: OCR 提取文字，再与目录匹配
            D-->>U: 返回待核对资料或提示重拍
        end
    end
    U->>D: 核对药名、规格、成分和效期后提交 saveBoxItem
    D-->>U: 返回家庭药箱记录
```

> 万维易源查询结果不自动写入共享目录。重复查询目录外的条码可能重复扣减额度。演示时可使用目录中已有的条码 `6913991300322`。

---

### 3.2 医嘱识别与双端强提醒架构

#### 1. 拍医嘱自动排程
1. 用户拍摄处方单、药袋贴纸或出院带药单，图片经前端压缩（最长边 `1280px`、质量 `0.8`）上传至云存储。
2. 云对象 `ai-health-service.parsePrescription()` 调用 VLM，按严格 JSON Schema 抽取每味药的：`drug_name`、`single_dose`、`frequency_code`（QD/BID/TID/QID/QN/PRN）、`meal_timing`（饭前/饭后/空腹/随餐/睡前）、`duration_days`、`special_notes`。
3. 系统自动匹配家庭药箱中的对应药品（未入库则提供“顺便加入药箱”勾选），并将频次映射为用户习惯的默认作息时间（例如 `TID + 饭后` -> `08:30 / 12:30 / 18:30`）。
4. 用户在可视化确认页微调时间、剂量与提醒强度后保存，同步写入云端计划表与端侧本地闹钟。

#### 2. 双端闹钟与提醒保障矩阵（核心难点攻克）

| 维度 | Android App 端 | iOS App 端 | 微信小程序端 |
| :--- | :--- | :--- | :--- |
| **主力提醒机制** | UTS 插件调用 `AlarmManager.setExactAndAllowWhileIdle` + 高优先级 `NotificationChannel`（带自定义铃声与震动） | UTS 插件调用 `UNUserNotificationCenter` 本地定时通知 + Time-Sensitive 权限 | 微信订阅消息（云端定时触发） |
| **防杀后台/强兜底** | 1. 提供「一键写入系统闹钟/系统日历」可选开关<br>2. 内置「提醒权限体检页」（引导开启通知、精确闹钟 `SCHEDULE_EXACT_ALARM`、关闭省电优化） | 通知中心系统级托管，不依赖 App 存活；支持最多 64 个待触发队列自动滚动刷新 | 调用 `wx.addPhoneCalendar` 一键将服药时间写入手机系统日历（强提醒兜底） |
| **家属漏服联动** | 超过计划时间 **30 分钟**未打卡，云端 `cron-missed-dose-alert` 通过 `uni-push 2.0` 向绑定家属发送强提醒推送 | 同左（走 APNs / `uni-push 2.0`） | 家属端若装有 App 收推送，小程序端收订阅消息/首页红点提示 |

---

### 3.3 个人健康上下文 + 药物冲突（DDI）+ 食物适宜性分析

所有健康推理功能共享统一的云端 **`HealthContextBuilder`**，确保 AI 回答不是泛泛而谈，而是精准锚定当前成员的真实身体状况。

```mermaid
flowchart LR
    subgraph Context["云端 HealthContextBuilder (自动脱敏聚合)"]
        M["成员档案 (年龄/性别/慢病/过敏史/孕哺状态)"]
        P["当前在服药物 & 有效成分列表"]
        R["近期病历结构化诊断摘要"]
        V["近 7 天异常体征 (如血压/血糖偏高)"]
    end

    subgraph Engine["双层安全校验与推理引擎"]
        Rule["规则引擎初筛 (同成分重复累加 / 高危绝对禁忌表)"]
        LLM["国产多模态大模型 (深度推理 + 解释生成)"]
    end

    subgraph Output["前端结构化安全卡片"]
        Badge["三级结论徽章: 适宜 / 谨慎错开 / 不建议"]
        Reason["精准原因溯源 (关联具体药物或病史)"]
        Action["可执行建议 (间隔时长 / 替代食物 / 就医提示)"]
    end

    M --> Rule
    P --> Rule
    R --> LLM
    V --> LLM
    Rule -->|"命中高危直接标红 + 交由 LLM 生成通俗解释"| LLM
    LLM --> Badge
    LLM --> Reason
    LLM --> Action
```

#### 1. 药物相互作用与重复用药预警（DDI）
- **触发时机**：新药入库确认时、开启新服药计划时、或用户在药箱页点击“一键安全体检”时。
- **双层防线**：
  - **规则层（确定性保障）**：比对所有在服药物的 `active_ingredients` 数组（例如同时吃“泰诺”和“999感冒灵”均含**对乙酰氨基酚** -> 立即触发“重复用药/肝损伤超量风险”红牌警告）；内置高频高危配伍规则（如头孢类+酒精、NSAIDs 叠加、抗凝药华法林+高维 K 等）。
  - **大模型层（广度覆盖）**：将当前全部在服药清单 + 成员肝肾/过敏/孕哺状态送入大模型复核，输出风险等级（🟢安全 / 🟡需错开服用或注意观察 / 🔴严禁同服）及通俗解释。

#### 2. 主动拍食物查忌口（“我现在能吃吗？”）
- **输入方式**：拍实物菜肴/水果/饮品、拍包装食品配料表，或直接语音/文字输入食物名称。
- **分析维度**：
  1. **药-食冲突**：如西柚影响降压药/他汀代谢、含酒精菜肴/酒心巧克力与头孢/甲硝唑冲突、浓茶/咖啡影响铁剂吸收或加重茶碱副作用、高钾食物与保钾利尿剂冲突。
  2. **病-食冲突**：结合慢性病（痛风查嘌呤、糖尿病查升糖指数/配料表添加糖、高血压查高钠、过敏史查坚果/海鲜/麸质等）。
- **输出结构**：顶部高对比度红/黄/绿判定徽章 + 一句话核心结论 + 逐条冲突明细（明确点出涉及哪款在服药或哪项病史）+ 替代建议 + 医疗免责底栏。

#### 3. 隐私脱敏与医疗合规护栏
- **PII 脱敏**：调用第三方大模型前，云端严格剥离真实姓名、手机号、身份证号、住院号、家庭住址，仅传递“年龄段 + 性别 + 医学标签 + 药品名”。
- **免责声明**：所有 AI 分析卡片底部固定呈现提示：“*AI 建议仅供健康参考，不能替代执业医师或药师的专业诊断与处方意见*”，遇到高风险（红色）结论时，显著引导用户咨询医生/药师。

---

## 4. UI / UX 视觉与信息架构设计（参考腾讯健康药箱）

### 4.1 视觉设计规范（Design Tokens）

参考**腾讯健康药箱小程序**的清爽、高信赖感与低认知负担设计语言，同时建立「药安心」独立品牌调性：

- **色彩系统**：
  - **品牌主色（安心青绿）**：`#00B59A`（主按钮、今日完成环、安全状态）
  - **辅助深蓝（医疗信赖）**：`#1E3A5F`（标题文字、专业标签）
  - **页面背景**：`#F4F7FA`（冷灰白底，衬托纯白圆角卡片 `#FFFFFF`）
  - **语义状态色**：
    - 安全 / 适宜 / 效期充裕：`#00B59A`（浅底 `#E6F8F5`）
    - 注意 / 临期（≤30天）/ 需错开：`#FAAD14`（浅底 `#FFF8E6`）
    - 危险 / 已过期 / 严禁同服 / 漏服：`#FF4D4F`（浅底 `#FFF1F0`）
- **卡片与圆角**：主卡片 `border-radius: 24rpx`，轻微弥散阴影 `0 4rpx 20rpx rgba(30, 58, 95, 0.05)`，留白充足，避免信息拥挤。
- **适老关怀模式（一键切换）**：
  - 通过根容器动态 class（`.elder-mode`）绑定 CSS 变量：正文字号 `28rpx -> 38rpx`、标题 `34rpx -> 46rpx`、主要点击热区高度 `≥ 104rpx`。
  - 适老模式下首页自动简化为 **“超大当前待服药品卡片 + 一键‘我已服药’大按钮 + 一键呼叫/拍照问药”**，屏蔽复杂统计图表。

### 4.2 导航与核心页面地图

底部采用 **4 Tab + 中央凸起「AI 慧眼快扫」按钮** 结构：

```mermaid
flowchart TD
    Root["底部主导航栏"]
    T1["Tab 1: 首页 (今日安心)"]
    T2["Tab 2: 药箱 (家庭药箱)"]
    TC["中央凸起: AI 慧眼 (融合相机)"]
    T3["Tab 3: 健康 (档案·体征·报告)"]
    T4["Tab 4: 我的 (家庭·适老·设置)"]

    Root --> T1
    Root --> T2
    Root --> TC
    Root --> T3
    Root --> T4

    T1 --> P1A["顶部家庭成员切换胶囊"]
    T1 --> P1B["今日服药时间轴 & 一键打卡"]
    T1 --> P1C["预警横幅 (临期/冲突/漏服)"]
    T1 --> P1D["快捷金刚区 (拍医嘱/查食物/记体征/药箱体检)"]

    T2 --> P2A["搜索 + 分类筛选 (全部/常用/处方/临期·过期)"]
    T2 --> P2B["药品卡片列表 (效期条/剩余量/存放位置)"]
    T2 --> P2C["药品详情页 (结构化说明书/DDI提示/关联计划)"]

    TC --> PCA["扫药码 (69码/追溯码)"]
    TC --> PCB["拍药盒/说明书入库"]
    TC --> PCC["拍医嘱单自动建计划"]
    TC --> PCD["拍食物/配料表查忌口"]

    T3 --> P3A["健康档案卡 (慢病/过敏/特殊状态)"]
    T3 --> P3B["病历拍照归档库"]
    T3 --> P3C["体征趋势看板 (血压/血糖/体温)"]
    T3 --> P3D["一键生成/导出就医用药汇总报告"]

    T4 --> P4A["家庭组管理 & 漏服通知家属绑定"]
    T4 --> P4B["大字适老关怀模式开关"]
    T4 --> P4C["闹钟与推送权限体检中心"]
```

---

## 5. 数据库模型设计（uniCloud MongoDB / DB Schema）

以下为 uniCloud 云数据库核心集合设计与关联关系（遵循 JQL Schema 规范，字段命名统一采用 `snake_case`）：

```mermaid
erDiagram
    uni_id_users ||--o{ med_families : "creates / joins"
    med_families ||--|{ med_members : "has"
    med_families ||--o{ med_box_items : "owns"
    med_drug_catalog ||--o{ med_box_items : "references"
    med_members ||--o{ med_plans : "follows"
    med_box_items ||--o{ med_plans : "linked_to"
    med_plans ||--o{ med_intake_logs : "generates"
    med_members ||--o{ med_medical_records : "owns"
    med_members ||--o{ med_vitals_logs : "records"
    med_members ||--o{ med_ai_consult_logs : "queries"
```

### 核心集合字段定义

1. **`uni-id-users`**（扩展内置用户表）
   - 扩展字段：`current_family_id`、`default_member_id`、`elder_mode`（Boolean）、`push_client_id`（uni-push 设备标识）、`notify_preferences`（免打扰/铃声设置）
2. **`med_families`**（家庭组表）
   - `_id`、`name`（如“温馨小家”）、`owner_uid`、`invite_code`（6位邀请码）、`member_uids`（数组，含权限控制用的家庭成员 `uid`）、`create_date`
3. **`med_members`**（家庭成员健康档案表）
   - `_id`、`family_id`、`linked_uid`（可选：若该成员自己也登录了 App，则关联其 `uid`；若老人没装 App 仅由子女代管则为空）、`guardian_uids`（漏服时需通知的家属 `uid` 数组）、`nickname`、`avatar`、`relation`（本人/父亲/母亲/子女/配偶）、`gender`、`birth_date`、`height_cm`、`weight_kg`、`blood_type`
   - 健康标签：`chronic_diseases`（数组，如 `["高血压","2型糖尿病"]`）、`allergies`（数组，如 `["青霉素","花生"]`）、`special_status`（数组，如 `["孕期","哺乳期","肝肾功能不全"]`）
4. **`med_drug_catalog`**（全平台共享药品百科缓存表）
   - `_id`、`barcode`（唯一索引，69码）、`approval_no`（国药准字）、`generic_name`（通用名）、`brand_name`（商品名）、`spec`（规格）、`dosage_form`（剂型）、`manufacturer`、`otc_type`（OTC甲/OTC乙/Rx）、`active_ingredients`（数组，核心化学成分，供 DDI 规则引擎使用）、`indications`（适应症）、`usage_dosage`（标准用法用量）、`contraindications`（禁忌摘要）、`food_warnings`（常见饮食禁忌标签，如 `["忌酒","忌西柚"]`）、`source`（barcode_api / vlm / manual）、`update_date`
5. **`med_box_items`**（家庭药箱库存表）
   - `_id`、`family_id`、`owner_member_id`（空代表全家共用，有值代表某成员专属）、`catalog_id`、`drug_name`、`generic_name`、`active_ingredients`、`cover_image`、`category`（常用药/处方药/慢病药/儿童药/保健品/外用药）、`storage_location`（客厅药箱/卧室/冰箱冷藏）、`expiry_date`（时间戳，建索引）、`opened_expiry_days`（开封后有效天数，如眼药水30天）、`remaining_qty`（剩余数量）、`unit`（片/粒/袋/ml）、`low_stock_threshold`、`status`（`normal` / `expiring_soon` / `expired` / `depleted`）、`create_date`
6. **`med_plans`**（服药计划表）
   - `_id`、`family_id`、`member_id`、`box_item_id`、`drug_name`、`source`（`manual` / `prescription_vlm`）、`prescription_record_id`（关联病历/医嘱表）、`single_dose_qty`、`single_dose_unit`、`meal_timing`（`before_meal` / `after_meal` / `with_meal` / `bedtime` / `anytime`）、`remind_times`（数组，如 `["08:30", "12:30", "18:30"]`）、`repeat_rule`（`daily` / `interval_days` / `weekdays` / `as_needed`）、`start_date`、`end_date`、`alarm_level`（`strong` / `normal`）、`status`（`active` / `paused` / `completed`）、`notes`
7. **`med_intake_logs`**（服药打卡记录表）
   - `_id`、`family_id`、`plan_id`、`member_id`、`drug_name`、`scheduled_date`（`YYYY-MM-DD`）、`scheduled_time`（`HH:mm`）、`scheduled_ts`（毫秒时间戳，建联合索引供漏服定时扫描）、`actual_taken_ts`、`status`（`pending` / `taken` / `skipped` / `missed`）、`guardian_notified`（Boolean，防重复推送家属）、`remark`
8. **`med_medical_records`**（个人病历与处方归档表）
   - `_id`、`family_id`、`member_id`、`record_type`（`outpatient` / `discharge` / `prescription` / `lab_report`）、`hospital_name`、`department`、`visit_date`、`images`（云存储 fileID 数组）、`diagnosis_tags`（数组）、`ai_summary`（VLM 提取的结构化就诊与医嘱摘要）、`create_date`
9. **`med_vitals_logs`**（健康体征记录表）
   - `_id`、`family_id`、`member_id`、`vital_type`（`blood_pressure` / `blood_glucose` / `temperature` / `heart_rate` / `weight`）、`values`（对象，如 `{ systolic: 128, diastolic: 82, pulse: 74 }` 或 `{ glucose: 5.8, timing: "fasting" }`）、`level`（`normal` / `elevated` / `high` / `low`）、`measured_at`、`remark`
10. **`med_ai_consult_logs`**（AI 饮食适宜性与 DDI 分析记录表）
    - `_id`、`family_id`、`member_id`、`scene`（`food_check` / `ddi_check` / `prescription_ocr` / `medical_report`）、`input_text`、`input_image`、`context_snapshot`（当时的在服药与健康标签快照）、`risk_level`（`safe` / `caution` / `danger`）、`result_json`（结构化推理结果）、`create_date`

---

## 6. 工程目录结构（HBuilderX + Vue 3 传统规范）

```text
d:\药安心\
├── docs\
│   └── ARCHITECTURE.md                # 本架构设计文档
├── pages\                             # 主包页面 (底部 Tab 页 & 高频入口)
│   ├── home\
│   │   └── index.vue                  # 首页：今日服药时间轴、打卡、预警、适老视图
│   ├── medbox\
│   │   ├── index.vue                  # 家庭药箱列表 (参考腾讯健康药箱)
│   │   ├── detail.vue                 # 药品详情、成分与 DDI 提示、效期管理
│   │   └── add-confirm.vue            # 扫码/拍药盒识别结果核对与入库页
│   ├── health\
│   │   └── index.vue                  # 健康页：成员档案、病历入口、体征迷你看板
│   └── profile\
│       └── index.vue                  # 我的：家庭管理、适老模式、闹钟权限体检
├── pages-ai\                          # 分包 1：AI 视觉交互与报告 (减轻小程序主包体积)
│   ├── scanner\
│   │   └── index.vue                  # 统一 AI 慧眼页 (扫药码/拍药盒/拍医嘱/拍食物)
│   ├── prescription\
│   │   └── confirm.vue                # 医嘱识别结果确认 -> 批量生成服药计划
│   ├── food-check\
│   │   └── result.vue                 # 食物适宜性分析结果页 & 历史记录
│   └── ddi-check\
│       └── report.vue                 # 多药联用安全体检报告页
├── pages-health\                      # 分包 2：计划、体征、病历与家庭管理
│   ├── plan\
│   │   ├── edit.vue                   # 手动新增/编辑服药计划
│   │   └── calendar.vue               # 服药日历与依从性统计
│   ├── record\
│   │   ├── list.vue                   # 病历库列表
│   │   └── edit.vue                   # 拍照上传/编辑病历
│   ├── vitals\
│   │   └── index.vue                  # 血压/血糖/体温录入与趋势图表
│   ├── report\
│   │   └── summary.vue                # 一键生成就医用药汇总报告 (支持保存长图)
│   └── family\
│       ├── members.vue                # 家庭成员管理与漏服亲情绑定
│       └── alarm-guide.vue            # App 闹钟权限与防杀后台体检引导页
├── components\                        # 全局公共业务组件
│   ├── member-switcher\               # 顶部成员切换胶囊
│   ├── drug-card\                     # 腾讯健康药箱风格药品卡片
│   ├── intake-timeline-card\          # 今日服药打卡卡片 (含适老超大变体)
│   ├── risk-badge\                    # 三级安全语义徽章 (适宜/注意/禁忌)
│   └── custom-tabbar\                 # 自定义底部栏 (含中央 AI 慧眼凸起按钮)
├── stores\                            # Pinia 状态仓库
│   ├── user.js                        # 登录态、适老模式、推送 CID
│   ├── family.js                      # 当前家庭、成员列表与当前激活成员
│   ├── medbox.js                      # 药箱列表与效期统计缓存
│   └── plan.js                        # 今日待服计划与本地闹钟同步状态
├── utils\                             # 前端工具与双端桥接层
│   ├── alarm-bridge.js                # 统一提醒调度器 (App UTS / 小程序日历与订阅消息)
│   ├── image-compress.js              # 拍照上传前压缩与云存储直传封装
│   ├── ddi-local-rules.js             # 端侧轻量兜底规则与展示格式化
│   └── format.js                      # 效期倒计时、日期、体征异常判定工具
├── common\
│   └── styles\
│       ├── theme.scss                 # 全局 Design Tokens (颜色/圆角/间距/适老变量)
│       └── common.scss                # 原子样式类
├── uni_modules\                       # 插件市场模块 & 自研 UTS 插件
│   ├── uv-ui\                         # UI 组件库
│   ├── qiun-data-charts\              # uCharts 体征趋势图
│   ├── uni-id-pages\                  # 登录注册与账号体系
│   └── yaoanxin-alarm\                # 自研 UTS 原生闹钟与本地强通知插件 (Android/iOS)
├── uniCloud-alipay\                   # uniCloud 云空间目录 (可按需选用 aliyun)
│   ├── cloudfunctions\
│   │   ├── common\
│   │   │   ├── ai-gateway\            # 多模态大模型统一适配器 (Qwen-VL/豆包/GLM-4V)
│   │   │   ├── health-context\        # 健康上下文脱敏聚合器
│   │   │   └── ddi-rules\             # 高危药物成分冲突规则表
│   │   ├── drug-service\              # 云对象：扫码查药/拍药盒识别/药箱 CRUD
│   │   ├── ai-health-service\         # 云对象：医嘱解析/食物分析/DDI 复核/报告摘要
│   │   ├── reminder-service\          # 云对象：服药计划/打卡/推送触发
│   │   ├── family-service\            # 云对象：家庭组与成员健康档案管理
│   │   ├── cron-missed-dose-alert\    # 定时云函数 (每10分钟)：漏服检测与家属推送
│   │   └── cron-expiry-check\         # 定时云函数 (每日09:00)：效期巡检与提醒
│   └── database\                      # JQL DB Schema 定义文件 (*.schema.json)
├── static\                            # 静态图标、默认药盒占位图、自定义提醒铃声
├── App.vue                            # 应用生命周期、Push 监听、适老样式注入
├── main.js                            # Vue 3 + Pinia 初始化入口
├── pages.json                         # 路由、分包预载、导航栏与 TabBar 配置
└── manifest.json                      # App 权限声明 (相机/通知/精确闹钟/Push) 与小程序配置
```

---

## 7. 云对象 API 契约概览

| 云对象 | 核心方法 | 功能说明 |
| :--- | :--- | :--- |
| **`drug-service`** | `lookupByBarcode(code)` | 按 13 位商品条码查询。FastAPI 先查共享目录，未收录的 69 开头有效条码可用万维易源核对，返回结果不写入公共目录。 |
| | `recognizeDrugImage(fileId)` | VLM 识别药盒/说明书并返回结构化草稿 |
| | `saveBoxItem(payload)` | 写入药箱并返回同步触发的 DDI 预警结果 |
| | `listBoxItems(familyId, filter)` | 按分类/成员/效期筛选药箱 |
| **`ai-health-service`** | `parsePrescription(fileIds, memberId)` | 识别医嘱/处方单，返回可执行服药计划草案 |
| | `checkFoodSafety({ fileId, text, memberId })` | 聚合健康上下文，判断食物适宜性 |
| | `runDdiAudit(memberId, candidateDrug?)` | 规则 + AI 联合检测重复用药与配伍冲突 |
| | `parseMedicalRecord(fileIds, memberId)` | 病历拍照 OCR 摘要提取与归档 |
| | `generateVisitSummary(memberId, days)` | 生成带用药/体征/依从性的就医报告摘要 |
| **`reminder-service`** | `batchCreatePlans(plans)` | 批量落库服药计划并生成当日待服记录 |
| | `getTodaySchedule(memberId, date)` | 拉取今日时间轴与打卡状态 |
| | `markIntakeStatus(logId, status)` | 服药打卡/跳过（同步扣减药箱剩余库存） |
| **`family-service`** | `createOrJoinFamily(params)` | 创建家庭组或通过邀请码加入 |
| | `upsertMemberProfile(memberData)` | 新增/更新成员健康档案与漏服通知绑定 |

---

## 8. 分阶段研发里程碑（Roadmap）

建议按照 **“先跑通垂直核心闭环，再叠加 AI 进阶能力与原生强提醒”** 的节奏分四期推进：

- **Phase 1：工程底座 + 智能药箱闭环（MVP 基础）**
  - 搭建 HBuilderX Vue 3 工程结构、Design Tokens 主题、自定义 4+1 TabBar 与家庭成员切换。
  - 配置 uniCloud 数据库 Schema、`uni-id` 登录、`family-service` 与 `drug-service`。
  - 实现 **扫码查药 + VLM 拍药盒兜底入库 + 腾讯健康药箱风格列表 + 效期/库存展示**。
- **Phase 2：医嘱识别 + 双端强提醒与打卡闭环**
  - 完成 `ai-gateway` 统一大模型适配层与医嘱单结构化抽取流程。
  - 实现服药计划手动/自动排程、今日服药时间轴打卡（联动扣减药箱库存）。
  - 集成 App 端 **UTS 本地精确闹钟/通知插件**、提醒权限体检页与微信小程序日历/订阅消息兜底。
- **Phase 3：个人健康守护（病历 + DDI 冲突 + 食物适宜性 + 体征）**
  - 落地 `HealthContextBuilder` 上下文聚合与脱敏层。
  - 实现 **DDI 重复用药与相互作用预警**、**拍食物/配料表查忌口**。
  - 实现病历拍照归档、血压/血糖/体温趋势看板与**一键导出就医用药汇总报告**。
- **Phase 4：适老关怀 + 漏服亲情推送 + 双端打磨发布**
  - 完成全站**大字适老关怀模式**与极简老人首页视图。
  - 上线 `cron-missed-dose-alert` 与 `cron-expiry-check` 定时云函数 + `uni-push 2.0` 亲情推送。
  - 真机多机型（华为/小米/OPPO/iOS 及微信开发者工具）兼容性测试与云打包。

---

## 9. 关键风险与应对策略

1. **国产 Android 定制系统杀后台导致漏提醒**
   - **对策**：不依赖 JS `setTimeout`，完全基于系统级 `AlarmManager` + 提供“写入手机原生闹钟/日历”一键兜底 + 云端 `uni-push 2.0` 厂商通道（小米/华为/OPPO/VIVO/魅族）补充推送。
2. **VLM 视觉识别幻觉或药盒反光误识**
   - **对策**：System Prompt 强制要求无法看清的字段返回 `null` 而非猜测；所有 AI 提取结果均经过「高危字段高亮确认页」由用户二次确认后入库；DDI 高危冲突先由确定性规则引擎兜底。
3. **API 调用费用与响应延迟**
   - **对策**：扫码查药优先命中共享缓存库；图片在端侧压缩至 200KB 左右再上传；AI 分析页采用清晰的骨架屏/分步状态反馈（“正在识别食物成分 -> 正在比对您的在服药物...”）。
4. **医疗内容合规与个人隐私安全**
   - **对策**：严格执行 PII 脱敏后再调用大模型；每条 AI 建议附带医疗免责提示；高危交互不替代医生诊断，仅作风险预警与就医建议。
