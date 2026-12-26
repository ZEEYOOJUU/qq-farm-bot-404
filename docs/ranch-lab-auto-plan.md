# 自动培育闪耀幼崽：方案、点券开关与休眠调度

记录 2026-12-27 对牧场「自动培育闪耀幼崽」的改动前后对照、确认口径、实现与验证。对应配置字段为 `ranch_lab_*`，主要代码位于 `core/src/services/ranch/lab.ts`、`lab-auto-state.ts`、`automation.ts`、`book.ts` 以及设置页/培育所面板。

## 一、改动前

- 开关只有 `ranch_lab_auto`，挂在牧场统一巡查的 `lab` 阶段；默认关闭，受牧场总开关与自家牧场总开关门控。
- 每次巡查读取 `RanchLabService.GetLabInfo`，只要 `remaining > 0` 就按固定内存计划逐次发送 `ResearchAnimal`：
  - `buildLabAutoPlan()` 把所有已解锁动物按 `layer` 分组，最高层动物固定重复 3 次，再每层各取一只；
  - 最高层会一共出现 4 次；鹅与兔同为 2 层，兔解锁后鹅永远不会被自动选中；
  - 未到 14 级时多数情况用不满 6 次，内存计划与图鉴无关；
  - 免费次数用完后没有单独的「是否允许点券」开关，可能直接消耗点券；
  - 次数耗尽后下一个巡查周期仍会再次进入培育所查询 `GetLabInfo`；
  - 没有持久化暂停状态，重启不会保留「本周已用完」；
  - 自动化测试只 mock 了 `buildLabAutoPlan` 与执行顺序，没有直接覆盖方案选择、完成判据、收益/费用或刷新调度。

## 二、确认后的需求口径

1. **点券开关**：`ranch_lab_allow_coupon` 默认 `false`。关闭时只用松果培育次数（松果次数耗尽即暂停）；开启后松果次数耗尽会使用点券档直到全部次数用完。两种档位都额外消耗金券，不涉及钻石。
2. **方案 1「补图鉴」**（`ranch_lab_plan = illustrated`）
   - 目标 `ranch_lab_book_target` 默认 `simple`：
     - `simple` 简单图鉴：全部闪耀动物 20 个色系格都至少点亮一次（收集过即可，不要求品阶/分数）。
     - `advanced` 高级图鉴：全部 20 格达到「极曜」（`tier >= 5`）。
     - `perfect` 完美图鉴：全部 20 格达到满分（`score >= 10000`）；未激活色系按 0 分/未点亮处理。界面必须明确提醒资源消耗很大。
   - 范围 `ranch_lab_book_scope` 默认 `all`：
     - `all` 全部轮询：每次培育后重新读取最新闪耀图鉴，跳过已单独达标的动物，从全部已解锁且可培育的动物中重新选当前最优一只；
     - `single` 单独指定：只培育 `ranch_lab_animal` 指定的一只，完成判据只看该动物的五格；未选择或未解锁时不培育并记录原因。
   - 选择顺序：
     - 简单：`layer`（几品）降序 → 未点亮色系数降序 → `requiredLevel` 降序 → 动物 ID 降序；
     - 高级：五色最低成色 `min(tier)` 升序 → 离极曜总档位差 `Σ(5 - tier)` 降序 → `layer` 降序 → `requiredLevel` 降序 → ID 降序；
     - 完美：五色中最低分 `min(score)` 升序 → `layer` 降序 → `requiredLevel` 降序 → ID 降序。
   - 达到所设目标后停止培育，进入「目标已完成/休眠」，不再查询闪耀图鉴和培育所。
3. **方案 2「固定培育一种动物」**（`fixed`）：使用 `ranch_lab_animal`。不因图鉴达标停止，一直培育到本周可用次数用完或资源不足；未选择/未解锁时不降级换动物。
4. **方案 3「按收益自动选择」**（`profit`）：只考虑当前已解锁且可培育的动物，只把金券支出计入成本：
   - 直接卖幼崽净收益 = 幼崽金券售价 − 单次培育金券成本；
   - 养成体卖产物净收益 = 成体产物金券售价 − 同一笔培育金券成本；
   - 取二者较高者作为该动物单次净收益，不重复扣两次培育成本；不按时间折算，也不把松果/点券折算成金券；
   - 当前静态配置下：鸭 1080、鹅 2712、兔 4068、火鸡 5640（净金券），因此依次选择已解锁中收益最高的鸭/鹅/兔/火鸡；图鉴已满也继续培育到额度用完。
5. **暂停与恢复**
   - 每账号持久化暂停状态（`data/ranch-lab/<accountHash>.json`）。
   - 达到设置次数（仅松果 3 次；允许点券则全部 6 次）或完成目标后停止查询培育所；目标完成同时停止查询闪耀图鉴。
   - 次数耗尽暂停时长：有服务端 `resetTimeMs` 时等到该时刻 + 每账号 1~15 分钟随机延迟；缺失或已过期时改为 6 小时 + 1~15 分钟随机延迟。随机延迟在写入暂停状态时生成并落盘，重启不重抽。
   - 目标完成状态无到期时间，跨日/周刷新也不会重新查询，直到配置签名变化。
   - 配置签名包含方案、图鉴目标、范围、指定动物、点券开关和当前可培育动物 ID 清单；修改任一配置、提高/修改目标、配置新增/删除闪耀动物都会立即失效旧暂停并重新评估。
   - 暂停期间不计入自家牧场待办；没有其他牧场任务时不进入牧场场景，其他牧场任务开启时仍正常执行但跳过培育所与闪耀图鉴查询。
   - 余额不足等软失败不写暂停状态，仅中止本轮培育循环，其他牧场任务继续；后续巡查按正常间隔低频重试，资源补足后从服务端已用次数继续。
   - 每次成功培育后重新读取 `GetLabInfo` 并使用服务端已用次数/剩余次数，下一次目标实时重算，不依赖内存固定计划。

## 三、改动后的配置

`core/src/config/ranch-automation.ts` 的 `RANCH_AUTOMATION_DEFAULTS` 新增：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `ranch_lab_allow_coupon` | `false` | 松果次数用完后是否允许使用点券次数 |
| `ranch_lab_plan` | `illustrated` | `illustrated` 补图鉴 / `fixed` 固定动物 / `profit` 按收益 |
| `ranch_lab_book_target` | `simple` | `simple` / `advanced` / `perfect` |
| `ranch_lab_book_scope` | `all` | `all` 全部轮询 / `single` 单独指定 |
| `ranch_lab_animal` | `0` | 方案 2 固定或方案 1 单只指定共用的动物 ID，0 为未选择 |

- `normalizeRanchSetting` 校验枚举、动物 ID（仅允许有 `shine_item_id` 的 4 种闪耀动物或 0）与布尔值；旧配置缺少新字段时按默认值迁移，已有 `ranch_lab_auto=true` 保留但默认不允许点券。
- `/api/ranch/automation-options` 的动物项新增 `shine` 标记，设置页只列出可培育的闪耀动物供指定；`web/src/utils/bulk-account-settings.mjs` 同步复制全部新字段。

## 四、实现落点

- `core/src/services/ranch/lab.ts`
  - 保留 `GetLabInfo`/`prepareResearch` 报价与 `ResearchAnimal` 协议校验；
  - 新增 `labCatalogIds()`、`normalizeShineColors()`、`isLabBookTargetComplete()`、`selectLabAutoAnimal()`、`profitInfo()`、`voucherSale()`；
  - `labAnimals()` 透传 `profit` 指标（费用/两种收入/两种净收益/较高净收益），仍只使用静态配置，不联网；
  - 移除旧固定 `buildLabAutoPlan`。
- `core/src/services/ranch/book.ts`：闪耀图鉴归一化条目补充 `animalId`、`shineItemId`；导出 `getShinyBook()` 供自动培育只读最新快照。
- `core/src/services/ranch/lab-auto-state.ts`（新增）
  - 配置签名、随机延迟（1~15 分钟）、暂停状态生成（重置时间优先/6 小时兜底/目标完成）、按账号原子落盘与读取校验、暂停判定和界面状态文案。
- `core/src/services/ranch/automation.ts`
  - `getRoutineState()` 排除已暂停的培育待办并给出下一次唤醒时间，暂停仅剩培育任务时不需要进入牧场；
  - `lab` 阶段在计划 1 下初始读图鉴判目标完成；逐次培育后重新读取 `GetLabInfo` 与图鉴、重新选目标；次数达到设置写 `exhausted`，目标完成写 `goal_complete`；每次动作仍复用既有报价、持久化预留与回包核验（奖励为目标闪耀幼崽×1、剩余次数正好减 1、库存扣减一致）。
- `core/src/services/ranch/state.ts`：`view=lab` 返回 `auto` 状态供培育所页面展示。
- `web/src/utils/ranch.ts` / `web/src/stores/setting.ts` / `web/src/stores/ranch.ts`：新配置类型、方案/目标/范围选项说明、`RanchLabAutoStatus` 映射与 `fetchAutomationOptions` 的 `shine` 字段。
- `web/src/components/settings/AccountFeatureSettings.vue`：开启自动培育后展示方案、点券开关、目标、范围、动物选择及完整规则；完美图鉴显示高资源消耗警示。
- `web/src/components/ranch/RanchLabPanel.vue`：展示自动培育状态；目标完成显示「目标已完成/休眠」，次数耗尽显示等待刷新时间；未开启/总开关暂停时分别显示对应文案。

## 五、验证

- 新增/更新测试：
  - `core/tests/ranch-lab-auto.test.js`：配置默认值与校验、费用/收益（金券成本只扣一次）、三种目标边界（点亮/极曜 tier=5/10000 分）、三种方案选择顺序、单只范围、随机延迟、签名失效、暂停持久化与界面文案。
  - `core/tests/ranch-automation-lab-decor.test.js`：逐次重新评估、6 次/仅松果 3 次暂停、开启点券立即续跑、资源不足不阻塞同轮其它任务并下轮续跑、目标完成后休眠不查询且切换目标恢复、关闭开关无请求。
  - `web/tests/ranch-automation-config.test.mjs`、`web/tests/bulk-account-settings.test.mjs`、`web/tests/ranch-lab-auto-ui.test.mjs`：前后端默认值/枚举/节点文案/批量复制/状态视图契约。
- 命令与结果：
  - `pnpm -C core test`：`1189/1189` 通过（等价执行 `pnpm -C core run build:ts` 后 `node --test tests/*.test.js`）。
  - `pnpm -C web test`：`292/292` 通过。
  - `pnpm -C core typecheck`、`pnpm typecheck:web`、`pnpm -C web build`：通过。
- 仍待人工在游戏内验收：真实账号下周刷新点附近首次查询时机、随机延迟落盘/重启保持、目标完成后页面状态展示、以及真实点券/金券扣减与游戏 UI 对照。
