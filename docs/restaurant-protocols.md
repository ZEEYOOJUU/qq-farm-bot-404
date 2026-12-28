# 餐厅玩法与爆单计划协议记录

来源：2026-12-28 微信小游戏 1.19.0.2 的三段 Reqable WebSocket 抓包（`gate-obt.nqf.qq.com/prod/ws`，共 1785 帧）及随后 1.19.0.6 的补充抓包，
请求 body 用仓库内微信 1.19.0.2 TSDK 解密，响应/通知为明文；消息结构由官方
`外部资源/qq/1112386029_3_4063580f3fbf8e3af3e7fd0baea8c236/game.js` 中的
`gamepb.restaurantpb` / `gamepb.activitypb` 生成代码静态恢复并交叉验证。

## 协议文件

- `core/src/proto/restaurantpb.proto`：208 个消息、23 个枚举、7 个服务，由官方
  `restaurantpb.ts` 静态生成代码恢复。验证方式：三段抓包中全部 1056 条餐厅协议帧在本地 proto
  与官方模块下解码结果逐字段一致；`core/tests/restaurant-proto.test.js` 固定了抓包 hex 回归向量。
- `core/src/proto/google/protobuf/empty.proto`：`RestockDishRequest.all`（一键补货）引用的空消息。
- `core/src/proto/milk-tea.proto`：`ActivityBodyGrowthFund` / `GrowthFundTierView` 等按 1.19.0.2
  扩展（`score`/`level`/`pass_type`/`exp_per_diamond`/`score_item_id`/`anim_played_tiers`/`groups`/
  `offers`/`pending_gifts`/`gift_rules`，档位 `free_reward`/`free_claimed`/`paid_claimed`/`group_id`/
  `reached`/`claimable`，回复 `claimed_tiers`）。
- `core/src/proto/activitypb.proto`：新增 `RstBattlePassOperateRequest`（Operate 字段号 200~205）、
  OperateReply 的 `growth_fund_buy_exp/buy_offer/send_gift` 字段、`ActivityContent.game_scene_ids = 25`。

## 餐厅服务（gamepb.restaurantpb）

`core/src/services/restaurant/index.ts` 的 `ACTIONS` 按「服务方法名 → service/请求/回复类型」映射，
`operateRestaurant(accountId, action, payload)` 是唯一写入口：前端手工操作与后台自动化共用。
`payload` 支持 camelCase（内部递归转 snake_case），`restockDish` 支持 `{ all: true }`。

- 只读快照 `getRestaurantState()`：串行读取 `GetRestaurant`、`GetAllRecipeProgress`、`GetEmployOverview`、
  `TaskService.TaskInfo(global_scene_id=3)`、`GetFurnitureLimits`、`GetDecorLevelRewards`、
  `GetStudyDispatches`、`GetHostLearners`，归一化为 camelCase DTO，并返回分项 `errors`。
- 卡片/页面的 `Restaurant` / `dishSlots` / `openOrders` / `layout` / `score` / `businessForecast` /
  `social` / `tasks` / `study` 字段均来自实际抓包解码结果。
- 桌面 `place_id` 对应布局中 `item_id=18010001`（桌椅）的家具 `instance_id`；`open_orders` 的
  `checkout_at_ms <= now` 的订单可由 `ProcessOrders.checkout_order_ids` 结算。

### 抓包覆盖率（三次抓包合并）

已命中 40 / 57 服务方法（见仓库提交历史记录）；仍未命中的 17 个方法（前端已实现后端 action，
但页面不暴露手工按钮，等待条件满足/补抓验证）：

| 方法 | 说明 |
|---|---|
| `SelectCuisine` | 换菜系；建店选菜系已由 `CreateRestaurant.cuisine_id` 覆盖，客户端未见换菜系按钮 |
| `SetRestaurantCharacter` | 换餐厅形象；客户端未见按钮 |
| `RevealRecipe` | 揭示菜谱；实际点击“揭晓”触发的是 `ResearchRecipe`+`SpeedUpRecipeResearch`+`MarkResearchPopupViewed` |
| `GetLayoutSet` / `GetLayout` / `BuyLayout` / `SwitchLayout` / `RenameLayout` | 布局方案；当前装修界面（建造/换肤）未暴露入口，疑似随餐厅等级/装修档次解锁 |
| `ExpandLayout` | 扩建；餐厅等级不足未触发 |
| `UpgradeFurniture` | 升级家具；未找到入口 |
| `ClaimEmploymentReward` | 领取兼职奖励；抓包时 `claimable_rewards`/`pending_rewards` 均为空，未发请求 |
| `CleanSocialItems` | 清理社交物品；抓包时 `social.social_items` 为空 |
| `TrustCheckStart` / `TrustCheckDecide` / `TrustCheckMarkViewed` | 信任检查，与摸鱼牌(6020)结算相关；当前员工 `trust_checks` 为空 |
| `PayStudyTuition` | 支付学费；抓包时无进行中的学徒 |
| `ExposeLearner` | 展示学徒；客户端未见入口 |

其余 40 个方法（含 `CreateRestaurant`/`GetRestaurant`/`RenameRestaurant`/`RestockDish`/
`ProcessOrders`/`PreviewSaveLayout`/`SaveLayout`/`TrialRecipe`/`ResearchRecipe`/`SpeedUpRecipeResearch`/
`ReplaceDish`/`RecycleDish`/`MarkRecipeViewed`/`GetBuildInventory`/`GetFurnitureLimits`/
`GetDecorLevelRewards`/`MarkBuildViewed`/`GetEmployOverview`/`GetStaffCandidates`/`HireStaff`/
`ChangeStaffJob`/`PreviewDismissStaff`/`DismissStaff`/`GetEmploymentRecords`/`PreviewResignEmployment`/
`ResignEmployment`/`ClaimWage`/`GetRestaurantVisitorView`/`MoochDish`/`CleanTrash`/`GetStudyCandidates`/
`DispatchStudy`/`RecallStudy`/`GetStudyDispatches`/`GetHostLearners`/`PreviewEvictLearner`/`EvictLearner` 等）
均有真实请求/回包样本。

## 爆单计划（2026123000 / 2026123001）

- 类型 `GROWTH_FUND (23)`，`client_id=222`（餐厅成长基金），`game_scene_ids=[3]`（只在餐厅场景 List 返回）。
- 活动窗口：UTC+8 `2026-12-28 00:00:00 ~ 2027-01-10 23:59:59`（`1798387200 ~ 1799596799`），
  前端与 `core/src/config/rst-battle-pass-window.ts` 各维护一份字面量。
- 读取：`ActivityService.List(game_scene_id=3)`，响应组 → 子活动 → `ActivityData.growth_fund`。
  回包顶层 `score` 初始为 0 时省略；实际计划等级在 `groups[0].level`（免费档），客户端与 DTO 都取该值。
- 奖励组：`group 1 = 免费档`、`group 2 = 进阶档`，各 45 档；`state=2` 且 `claimable=true` 为可领。
- 操作命令字（`RstBattlePassOperateRequest`）：
  - `76` `growth_fund_claim{tier_id:0}`：一键领取全部可领档（已买进阶档会一并返回）。
    回包 `growth_fund_claim{claimed_tier_ids, claimed_tiers[{group_id,tier_id}], awards}`。
  - `101` `growth_fund_mark_anim_played{anim_played_tiers{group:maxTier}}`：记录每轨道已播放解锁动画的最高档位。
    纯表现层状态，不影响领奖；自动领奖成功后会按回包 `claimed_tiers` 计算并自动上报（幂等）。
  - `100` `growth_fund_buy_exp{diamond_count}`（手工买等级，消耗钻石，不自动）。
  - `102` `growth_fund_buy_offer{offer_id}`（手工购买进阶档/合作计划，消耗钻石，不自动）。
  - `103` `growth_fund_send_gift{target_gid, gift_rule_id}`（手工赠送礼券）。
  - `104` `growth_fund_resolve_gift{gift_id, accept}`（手工接受/拒绝礼券）。
  - 枚举 `75 GROWTH_FUND_UNLOCK` 在 OperateRequest 中没有对应字段，客户端通过 `buy_offer` 购买。
- 自动化：`core/src/services/restaurant/automation.ts` 在 10 分钟一轮的餐厅定时器中调用
  `autoClaimRstBattlePass()`；仅当活动有效、`restaurant_pass_auto_claim=true` 且存在可领档位时发 cmd 76。
  活动结束后 `normalizeRstBattlePassSwitches()` 会把持久化开关置为 false。
- 手工入口：`/api/activity-center/rst-battle-pass/{claim,buy-offer,buy-exp,send-gift,resolve-gift,mark-anim}`，
  页面位于 `web/src/views/activity-center/RstBattlePassPage.vue`，活动列表卡片由活动窗口目录 + 玩法注册表
  (`activityIds: 2026123000/2026123001 → detailTarget: rstpass`) 驱动。

## 自动化开关（设置 → 账号设置 → 餐厅 / 日常与活动）

默认值（保守全关，`core/src/config/account-config-rules.ts`、`web/src/composables/settings/useAutomationSettings.ts`）：

| 开关 | 默认 | 说明 |
|---|---|---|
| `restaurant_auto_enabled` | false | 餐厅自动化总开关 |
| `restaurant_auto_process_orders` | false | 结算已到期 `open_orders`，为空闲桌椅补发订单（不耗资源） |
| `restaurant_auto_claim_tasks` | false | 批量领取达到进度的餐厅成长/每日任务（不耗资源） |
| `restaurant_auto_allow_consume` | false | 允许消耗资源总控 |
| `restaurant_auto_restock` | false | 自动补货（消耗美食金币 1034）；需允许消耗 |
| `restaurant_auto_research_speedup` | false | 时钟加速研发（消耗时钟 1035）；需允许消耗 |
| `restaurant_auto_clean_social` | false | 清理垃圾/社交物品；需允许消耗 |
| `restaurant_pass_auto_claim` | false | 爆单计划自动领取可领档位；活动结束后归零 |

## 暂缓的活动

- **餐厅相聚** `2026122900/2026122901`（type 34 `INVITE_GIFT`，client 311，scene `[1,3]`，
  `2026-12-28 10:00 ~ 2027-01-03 23:59:59`）：已抓到 `invite_gift` 配置（30 档 tiers、2 条 conds）与
  Operate 111/113 查询；缺 110 `INVITE_GIFT_CLAIM_ALL`、112 `INVITE_GIFT_CLAIM_SELF` 与有邀请对象时的非空样本。
- **开业大吉** `2026122800/2026122801`（type 30 `TASK`，client 301 `开业大吉-餐厅七日签到`，scene `[3]`）：
  `GetGroup(2026122800)` 已抓到（24 个任务、11 个积分档位、`tier_points` 累计），Operate 82 `task_claim`
  已抓（任务 2 领取后 `tier_points=10`）；缺 83 `TASK_TIER_CLAIM`（积分未到 30 门槛）。活动开始/结束时间
  由服务端动态下发（本次样本为 14 天窗口），后续接入不能写死日期。

## 1.19.0.6 更新与餐厅场景修复

- QQ 与微信客户端均更新到 `1.19.0.6_20261228`（微信包 101、QQ 1.19.0.6 包均 `config.version=1.19.0.6`，proto `20261228`）；QQ TSDK 为
  `v3.9.0.1798442470`（161,086 bytes），微信 TSDK 为 `v3.9.0.1798441594`（161,085 bytes），两端均完成结构兼容核对。
- `restaurantpb.proto` 唯一字段差异：`Buff.start_time = 10`（int64），已同步补充；其余 proto 模块与配置表
  （ItemInfo/Task/GrowthFund*/RestaurantLevel/FoodCfg 等）核对无变化，bundle 版本号更新、移除
  `SpineSilhouetteGlow2`，并新增部分付费二次确认文案。
- **餐厅页面检测不到餐厅的根因**：餐厅属于独立游戏场景 `global_scene_id=3`。抓包中官方进入餐厅前先发
  `GlobalSceneService.PlayerSceneLogin(global_scene_id=3)`，并直接从回包的 `restaurant_scene_ext_data`
  （`RestaurantSceneExtData.restaurant`）读取餐厅快照，之后才按需调用 `GetRestaurant` 等餐厅 RPC；
  此前实现直接发餐厅 RPC、进入场景后立即调用 `GetRestaurant` 取到空对象，页面因此显示未检测到餐厅。
- 修复：`globalscenepb.proto` 的 `PlayerSceneLoginReply` 增加 `restaurant_scene_ext_data = 12`；
  `network.loginGameScene` 支持场景 3 选择对应扩展数据；`restaurantpb.proto` 新增 `SceneExtData`（field 2 `restaurant`）用于解析场景登录内的餐厅快照；
  `restaurant/index.ts` 提供 `withRestaurantScene` 包装器，在串行互斥锁内切换到场景 3、执行操作、结束后恢复原场景，
  读取餐厅时优先使用场景登录快照（与官方一致，官方进入场景 3 后并不立即调用 `GetRestaurant`），快照缺失时才调用 `GetRestaurant` 回退；
  所有餐厅读写、自动化与爆单计划读取/操作均经此包装。`core/tests/restaurant-scene.test.js` 固定了
  「场景 1 → 切 3 → 读取餐厅快照/GetRestaurant 回退 → 恢复 1」的回归用例。
- 前端 `Restaurant.vue` 在读取失败时隐藏建店表单并逐项展示分项错误，避免把读取失败误认为未开店。

## 餐厅配置表与素材（1.19.0.6）

- 餐厅玩法配置位于 `rstRes` 远程 bundle 的 `rstconfig/` 路径（`inspect:cdn --list-tables` 只扫描 `config/`，需从 `rstRes.json` 的 `paths` 解析 `rstconfig/*` JsonAsset）。已提取：
  - `RSTRestaurantCuisine` 8 个菜系（川/鲁/粤/湘/闽/苏/浙/徽）。
  - `RSTRestaurantDish` 450 道菜（400 主菜 = 8 菜系 × 50 道，50 配餐/饮品）；含 name/icon/等级条件/买价/卖价/经验/研发费用/食材候选等。
  - `RSTRestaurantDishSlot` 槽位解锁等级（主槽 1/10/30 级，配餐槽 2/20/40 级）与容量；`RSTRestaurantLevel` 100 级经验与员工上限。
  - `RSTRestaurantIngredient`（加密 TextAsset，官方 `decryptBinData` 使用 XOR 密钥 `NQF_SHANGXIANDAMAI_#2026_SECURE`）78 种食材：ID/名称/类型/bundle/icon；其中 1/2 类为农作物/牧场产物，3 类为 `food` bundle 的调味料/配料（1999xxx）。
  - 汇总为 `core/src/gameConfig/RestaurantCatalog.json`；名称、利润（卖价-买价）、经验、等级、图标、研发费用/时长/食材数/提示费用（`hint_cost`）与 78 个食材都来自配置表。
- 菜品图标来自 `food` bundle（`texure/main/<菜系>/dish_*_1/spriteFrame`、`texure/drink/drink_*_1/spriteFrame`），450 个 PNG 存于 `web/public/restaurant/dishes/<dish_id>.png`。
- 食材图标 77 个（40002 使用本地既有图标；1999036 石耳在官方 1.19.0.6 配置路径无对应资源，前端用汉字占位）存于 `web/public/restaurant/ingredients/<ingredient_id>.png`。
- 餐厅物品（家具 72 种、家具皮肤、美食金币/时钟/经验、餐厅仓库道具等，共 249 个）图标从 `furniture`/`rstRes`/`extraRes` 等远程 bundle 解析，存于 `web/public/restaurant/items/<item_id>.png`，映射 `core/src/gameConfig/RestaurantItemImages.json` 供 `itemDto` 使用。
- 素材清单 `web/public/restaurant/assets-manifest.json` 记录每张图的来源 URL、来源路径、字节数与 sha256；`core/tests/restaurant-assets.test.js` 逐一校验存在与摘要。
- 修复 `GetAllRecipeProgress.recipes` 的 protobufjs `map<int64, RecipeProgress>` 键为 8 字节小端字符串（不是十进制 ID）的问题：归一化改为优先取 `entry.dish_id`，否则按小端解码 map 键；`GetBuildInventoryReply` 的 `limit_by_furniture_type`/`owned_by_furniture_type` 同样按小端解码。

## 仓库 / 工作 / 员工与自动雇佣好友

- 仓库（餐厅道具）：截图与抓包确认餐厅「仓库」**不是**家具/皮肤仓库，而是 `ItemService.GetBagTab/GetBag(global_scene_id=3)` 的餐厅道具背包（标签 10「餐厅道具」，`show_tab_ids` 含 10 的物品：外卖 80041-80043、餐厅垃圾 390001、钱包/手机/手表/钻戒/彩票 390002-390006、鲜花 6021-6023、摸鱼牌 6020 等）。`GetBag` 返回 `physical_items`（有 uid/数量/格子占用）、`virtual_items`（货币等虚拟物品）、`max_grid_num`（210）、`curr_grid_num`（已用格子）。`getRestaurantState` 新增 `warehouse` 归一化；页面展示物品网格、格子上限、选中道具说明与「使用」按钮（外卖显示当前可售卖份数 = 各槽位 remaining 之和）。
- 使用仓库道具：前端 `UseRestaurantItem` → 后端 `ItemService.Use`，请求 `UseRequest{item:{id,count,uid}}`（未命中真实抓包，按现有 `warehouse.useItem` 同款空 target 请求实现；鲜花/垃圾等可能需要目标好友 `target.host_gid` 的道具暂未补目标选择）。
- 装修：`GetBuildInventory` 回包包含 `furnitures`（未摆放家具实例）、`furniture_goods`（48 项）、`skin_ids`/`skin_goods`（10/43 项）、`limit_by_furniture_type`/`owned_by_furniture_type`、`red_dot`。家具/皮肤库存与只读商店移到「装修」面板（装修编辑页面下次补充）。
- 工作：`GetEmployOverview` 提供雇主员工 `staffs`、岗位配额 `quotas`（服务员=2、厨师=1、保安=3）、`max_staffs` 与自己的兼职 `employee_state.active/history`；`GetStaffCandidates` 提供候选人（`target.source` 1=实习 NPC、2=好友；`state` 1=待雇佣、2=已受雇、3=冷却；`hire_costs` 6/12/24 小时档；NPC 有 `target.avatar_id` + `cfg_id`，无 gid）。
- 雇佣请求抓包（用户补充 `外部资源/qq端工作雇佣NPC抓包`，QQ 帧用 QQ TSDK 解密）：
  - NPC（`RSTRestaurantCook` id14 显眼包，`target.avatar_id=111`）：`HireStaffRequest.targets=[{source:1,tier_id:3,job:3,cfg_id:14}]`，编码 hex `0a08080118032003300e`；回包 `results[0].source=1,gid=14,staff{profile.source=1,name=显眼包,avatar_id=111,cfg_id=14,job=3,employment_id=...}`，`total_cost=1034:1512`。
  - 好友（`target.source=2`）：`HireStaffRequest.targets=[{source:2,target_id:<gid>,tier_id:3,job:2}]`；回包 `total_cost=1034:<wage>`。
  - 页面已按 `source=1 → cfg_id`、`source=2 → target_id` 区分请求；自动雇佣好友仍只选 `source=2`。
- 抓包还确认了 `ChangeStaffJob`（`{employment_id,job:2}`）、`PreviewDismissStaff`（`{employment_id}` → 返还 1034 数量）、`GetEmploymentRecords` 等；与既有 proto 一致。
- 自动雇佣好友：`restaurant_auto_hire_friend` 默认 false；仅当 `restaurant_auto_enabled` + `restaurant_auto_allow_consume` + 该开关同时开启才执行；每 10 分钟一轮、每轮最多 1 人；只选 `source=2` 好友、`state=1` 待雇佣、未在本店员工列表中的候选人；按配额优先补有 `max` 的空缺岗位，无显式上限时补人数最少岗位；固定选 24 小时档（tier 3，缺失时取 hire_sec 最大档）；调用 `HireStaff` 前不自行扣费，由服务端校验金币并返回错误。
- 前端 `Restaurant.vue` 按游戏四入口重排：主按钮 `仓库 / 菜谱 / 工作 / 装修`（装修本轮先展示已保存布局占位）；菜谱按主菜/配餐、菜系筛选、槽位卡片、菜品名称/图标/利润/经验/等级与补货/替换/研发/加速按钮展示；工作页含店铺员工/我的兼职/人才市场（筛选、搜索、岗位选择、6/12/24 小时档、合计消耗与雇佣）；仓库展示家具/皮肤与只读商店列表。原有订单/学艺与社交/任务保留为次级入口。
- 菜谱研发/试菜流程（截图确认）：点击菜品「研发」打开「菜品研发」弹窗，显示菜品图/名称/描述、配方槽位（数量=`ingredient_count`）、熟练度 `proficiency/proficiency_cap`、候选食材 `candidate_ingredient_ids`（带名称/图标）、研发时长（`study_time_ms`）与研发费用（`research_cost`）。选满食材后客户端自动调用 `TrialRecipe{dish_id,ingredient_ids}` 验证：回包 `matched=true` 时所有槽位显示「正确配方」并解锁绿色「研发」按钮；`matched=false` 时按 `slots[{ingredient_id,match}]` 显示「正确配方/错误配方」，可移除食材反复尝试。配方正确后点击「研发」才调用 `ResearchRecipe`。弹窗右上角「提示」按钮按 `hint_cost`（如 10 美食金币）调用 `RevealRecipe{dish_id}`（尚未命中真实抓包，回包 `ingredient_ids` 用于标记提示食材）。
- 暂缺资料（待用户补充）：
  1. 我的兼职界面截图（信任检查、兼职奖励领取、工资/离职交互细节）。
  2. `RevealRecipe` 提示按钮的真实请求/回包样本；`Use` 餐厅仓库道具（小份外卖/鲜花/垃圾等）的真实请求样本与目标参数。
  3. 装修页面截图与交互抓包（下轮补充）。

  1. 仓库界面截图与可执行动作抓包（当前仅按 `GetBuildInventory` 展示列表，购买/摆放/升级等入口未实现）。
  2. 我的兼职界面截图（信任检查、兼职奖励领取、工资/离职交互细节）。
  3. 菜谱「研发/试菜/补货/替换」弹窗截图与 NPC 雇佣请求样本；当前按捕获到的 `ResearchRecipe`/`RestockDish`/`ReplaceDish`/`TrialRecipe` 字段实现，研发是否需要先试菜由服务端校验。
  4. 装修页面截图与交互抓包（下轮补充）。

## 本次工具修复

- `core/scripts/inspect-protocol-capture.js`：`--decrypt-requests` 改为调用 `TsdkRuntime.transform(body, true)`
  （原 `runtime.decrypt` 方法不存在）。
- `core/src/services/cdn-resource-finder.js`：`remoteBundleNames()` 排除 `settings.assets.subpackages`
  （1.19.0.2 新增本地分包 `mcboot`/`rstboot` 不在 CDN 上，此前 `inspect:cdn --source` 会 404）。

## 上游餐厅方案对照与选择性吸收

2026-12-28 只读对比 `upstream/main`（`63359ed3 feat(restaurant): 接入餐厅玩法与三场景入口`）后，未合并上游代码，只吸收与现有抓包/官方协议一致的工程做法：

- **按视图分片读取**：`getRestaurantState(accountId, view)` 支持 `recipes` / `warehouse` / `work` / `decor` / `orders` / `study` / `tasks`（默认 `all` 兼容旧调用）。例如仓库视图只调用 `GetRestaurant`、`GetBagTab`、`GetBag`，菜谱视图只额外读取菜谱进度、学艺记录与学徒，减少进入餐厅后的 RPC 数与等待时间；`GET /api/restaurant?view=`、data-provider、worker-api 与 `/api/restaurant` 路由已透传 view，接口超时预算 45s。前端按当前页签请求对应视图，合并响应并保留未请求的数据段缓存；切页刷新。
- **并发与账号切换保护**：前端引入 `loadSeq` 与 `accountEpoch`，账号切换时递增代际并清空旧响应、旧运行中操作结果与页面缓存，过期响应/操作不能写回当前账号；仍保持手动刷新禁用与 `busy` 互斥。
- **场景恢复结果可见**：`withRestaurantScene` 在恢复场景重试 2 次仍失败时，给对象结果附加 `sceneRestored=false`、`refreshRequired=true`，前端显示「场景恢复未确认，请点击刷新核对数据/结果」，不再只写后端日志。
- **未开店错误兜底**：`GetRestaurant` 若返回含「餐厅不存在/未创建/未开设/未开启/还没有」的拒绝信息，读取接口返回空快照让页面展示创建餐厅入口，而不是整页加载失败；其余错误仍按分项失败上报。
- **人才市场信息补全**：候选人卡片补充显示 `workingJob` 擅长岗位与候选人 `shop` 店铺等级。
- **官方 UI 素材**：只取与当前页面相关的 5 个上游官方 UI 图片（`tab-main`、`tab-side`、`recipe-pattern`、`icon-study`、`icon-clean`）到 `web/public/restaurant/ui/`，仍记录来源 commit/URL/字节数/sha256 到 `assets-manifest.json` 并校验；不引入与当前功能无关或协议未验证的素材。

明确排除/未采用的上游实现：

- 未采用上游裁剪手写 proto 中错误的 `RestockDishRequest.all`（上游为 `bool=2`，本项目抓包验证为 `google.protobuf.Empty`）和缺失的 `Buff.start_time=10`；继续使用官方恢复的 209 消息/23 枚举/7 服务完整 proto。
- 未采用上游缺少 1999xxx 食材/图标、只读 `physical_items` 的配置与背包模型；继续保留 78 食材、249 物品图标、450 菜品与 sha256 清单。
- 未采用上游「试菜可直接研发/不校验配方槽位」的流程与把好友候选人置为不可雇佣的限制；继续保留逐槽试菜对错、配方正确后才允许研发、仅当前菜系可研发、好友/ NPC 雇佣与保守自动化开关。
- 上游的餐厅商城、好友拜访、开业大吉等协议尚未在本项目抓包中验证，暂不接入；也不采纳服务端/前端重复维护一份餐厅目录的做法，继续以统一 `gameConfig` 目录为准。
- 未采用上游未针对账号切换与旧请求回写的轻量 store，改为在当前页面实现代际防护与合并缓存。
