# 牧场巡查被 1 秒农场/好友巡查饿死 — 调查记录

- 日期：2026-12-15
- 分支：`codex/investigate-ranch-patrol-interval`（从 `61a78426` 新建）
- 状态：**仅调查，未改生产代码，修复方案待确认**
- 用户反馈与上游 issue [#82](https://github.com/muyuewang/qq-farm-bot-404/issues/82) 一致：农场巡查最小/最大、好友巡查最小/最大都设为 1 秒后，牧场不干活；把农场/好友间隔调大后牧场恢复。

## 结论

这不是牧场里某个动作的开关、协议或配置单位问题，而是 **worker 的统一调度把牧场饿死了**。

1. **好友巡查 1 秒是硬饿死的决定性原因。** 好友巡查间隔为 1 秒时，首轮结束后每个统一 tick 都处于 `dueFriend=true`。同一 tick 里，`runUnifiedTick()` 先启动好友巡查（同步把 `friendTaskRunning` 置 `true`），再调 `runRanchRoutine()`；而 `ranchNextRunAt()` 只要看到 `friendTaskRunning` 就返回 `Infinity`，所以牧场连被调度的机会都没有。只要好友是 1 秒，即使农场用默认 3–5 秒，也仍是 0 次进入。
2. **农场巡查 1 秒是第二个独立触发因素。** 农场 tick 结束后只隔 1 秒就再次到期，牧场启动时拿到的 `farmDeadline` 只剩约 1 秒。牧场在第一个越过该 deadline 的 checkpoint 就 `RANCH_PATROL_YIELD`，随后把 `nextCheckAt` 设为 `now + 20 秒`（`SCENE_REENTRY_MS`）。1 秒内切场景、读状态和发操作通常来不及，于是每次都在动作前让路，表现为“不干活”。
3. **所以只拉高其中一项往往不够。** 只拉高农场，好友 1 秒仍会硬饿死牧场；只拉高好友，牧场能进入但每次仍只拿到约 1 秒切片，慢一点的 RPC 依旧 0 动作。两项都恢复到默认 3–5 秒 / 12–15 秒后，牧场才能正常拿到时间片。这也解释了“把农场巡查、好友巡查的间隔拉高，牧场就会干活了”。

复现前提：好友总开关开启，牧场已解锁且至少有一个自动动作开启（`getRoutineState().doneToday === false`），网关健康。若牧场本来就无事可做或未解锁，自然也不会执行。

## 根因链路

### 1. 1 秒是合法配置，确实按 1000ms 生效

- 设置页只限制 `min=1`：`web/src/components/settings/StrategyTimingPanel.vue:51-77`
- 后端归一化下限是 1 秒：`core/src/config/account-config-rules.ts:280-314`
- worker 把它换算成毫秒：`core/src/core/worker.ts:259-286`；随机间隔与统一 tick 的 1 秒下限见 `worker.ts:288-294`、`worker.ts:457`
- 因而没有“填 1 被回退成默认值”的问题。

### 2. 好友 1 秒：牧场在同 tick 里永远排在好友后面

`core/src/core/worker.ts`：

- `runUnifiedTick()` 在 `427-441` 行：先 `await` 农场 tick，再 `void runFriendTick(auto)`，最后才 `void runRanchRoutine(true)`。
- `runFriendTick()` 在 `390-425` 行：`friendTaskRunning = true` 在 `410` 行先同步置位，之后才 `await checkFriends()`；下一轮的 `nextFriendRunAt` 只在整轮 `finally`（`419` 行）才更新。
- 当好友间隔为 1 秒时，上一轮结束设置的 `nextFriendRunAt = 结束时刻 + 1 秒`，恰好等于统一 tick 的最早下一次触发时刻（`457` 行 `Math.max(1000, nextAt - now)`）。于是 `dueFriend` 在每个 tick 开始时都为 `true`。
- `ranchNextRunAt()` 在 `138-145` 行：`farmTaskRunning || friendTaskRunning` 时直接返回 `Infinity`。`runRanchRoutine()` 在 `173` 行先判断 `Date.now() < ranchNextRunAt()`，`440` 行调它时 `friendTaskRunning` 已经是 `true`，所以直接返回，`ranchAutomation.run()` 0 次进入。
- 即使把调用顺序简单挪到好友前也不够：`runFriendTick()` 会马上置 `friendTaskRunning=true`，`farmDeadline` 中的 `friendTaskRunning ? Date.now() : nextFriendRunAt`（`191-194` 行）会立刻把牧场 deadline 压成当前时间，牧场在入口检查（`core/src/services/ranch/automation.ts:215-217`）就让路。

### 3. 农场 1 秒：牧场即使进入，也只有约 1 秒切片

- 农场 tick 在结束时设置 `nextFarmRunAt = Date.now() + farmMs`（`core/src/core/worker.ts:383`）；农场间隔 1 秒时，这个到期点只有约 1 秒远。
- 牧场启动时 `farmDeadline: () => Math.min(nextFarmRunAt, ...)`（`worker.ts:191-194`），所以 deadline 约等于当前时间 + 1 秒。
- 牧场 `shouldYield` / `checkpoint` 在 `core/src/services/ranch/automation.ts:227-234`；它会在 `Date.now() >= farmDeadline()` 时抛 `RANCH_PATROL_YIELD`。入口预检在 `215-217` 行，进场后第一个 checkpoint 在 `240` 行，加载状态后 `act()` 前还有 checkpoint（`308`、`323` 行）。
- 捕获让路后无条件把 `nextCheckAt = Date.now() + SCENE_REENTRY_MS`（`automation.ts:692-696`；`SCENE_REENTRY_MS = 20_000`，`51-52` 行）。下次再试仍是 1 秒窗口。
- 默认农场 3–5 秒时，牧场通常有 1.3–3 秒可用；1 秒配置下只剩 1 秒。若切场景 + `loadRaw()` 已经超过 1 秒，就会在第一个动作前让路，**动作数为 0，但已经切过一次场景又恢复**，看起来就是牧场一直不动。

### 4. 放大因素（不是主因）

- `runRanchRoutine()` 拿到锁后还有 `Date.now() >= Math.min(nextFarmRunAt, nextFriendRunAt)` 的早退（`worker.ts:178-179`）；好友到期时这道门也会直接关掉。
- 入口要求网关彻底空闲 `isGatewayIdleForLowPriority()`（`worker.ts:185-187`；判定见 `core/src/utils/low-priority-gate.ts:37-45`）。1 秒高频巡查下 `businessPending/backgroundPending` 更容易非 0，从而把牧场再推迟 1 秒；它是放大器，但不是根因（离线复现时网关完全空闲、健康，仍是 0 次进入）。
- 牧场入口/锁内/网关让路全部是静默 early return，`RANCH_PATROL_YIELD` 也不打日志；`status.nextChecks` 只暴露农场和好友倒计时（`worker.ts:1272-1295`），现场日志无法区分“没被调度”“切片太短让路”“网关不空闲”“今天已完成”，因此反馈里只能看到“牧场不干活”。

## 离线复现

本次调查用一份**未入库**的假时钟探针加载真实的 `core/dist/core/worker.js`，替换外部依赖（网络、农场、好友、牧场自动化、定时器），只观察 worker 的调度决策。牧场桩为 5 步 × 300ms 的确定性工作量，被截断后按真实逻辑设置 `nextCheckAt = now + 20 秒`；农场 tick 300ms，好友 tick 1200ms，`Math.random=0`。

输出（当前基线，2026-12-15）：

| 场景 | 配置 | 假时间 | 农场 tick | 好友 tick | 牧场 `run` 进入 | 牧场切片 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SC1 | 农场 1/1，好友 1/1 | 500 秒 | 200 | 200 | **0** | — | 牧场硬饿死，从未被调用 |
| SC2 | 农场 1/1，好友 20/25 | 45.5 秒 | 32 | 2 | 2 | 恒 **1000ms** | 1.5 秒工作量被切成两次，拖到 45.5 秒才完成 |
| SC3 | 农场 20/25，好友 1/1 | 446 秒 | 20 | 200 | **0** | — | 仅好友 1 秒也足以硬饿死 |

探针保存在本机 `.local/ranch-repro/`（`.local` 被本地 exclude，未进分支提交），只读 dist、不联网、不读写账号数据。探针里的牧场是调度桩，证明的是 worker 调度机制；真实切片场景切换和 RPC 只会更慢。

既有 25 个牧场/锁/调度相关离线测试（`ranch-automation`、`automation-lock`、`scheduler-runtime`）在当前基线全部通过；缺口正是 **worker 级统一调度没有测试**，也从未覆盖 `farmMin/farmMax/friendMin/friendMax = 1`。

## 已排除的候选原因

- **1 秒被回退/单位写错**：已核对设置页 → 保存归一化 → worker 换算 → `randomIntervalMs`，1 秒最终是 1000ms，未被默认值覆盖。
- **牧场未解锁/没开动作/已完成**：这也会导致不执行，但无法解释“调高农场/好友间隔就恢复”。排查时应先确认 `getRoutineState().doneToday === false`、至少一个牧场动作开启；本次根因判断建立在“牧场确实有活要干”的前提下。
- **请求队列优先级/网关限流**：请求层的防饿死（`docs/network-concurrency.md:42-44`）管的是同一条连接上的请求排序，牧场 0 次进入发生在 worker 调度层；探针中网关完全健康、空闲，仍然 0 次。
- **牧场内部让路逻辑单独有 bug**：让路逻辑会放大农场 1 秒的问题，但双 1 秒下 `ranchAutomation.run()` 根本没被调用，先要修的是外层调度。

## 解决方案摘要（待确认）

### 方案 A（推荐）：把牧场作为到期任务，保证最小执行片

目标：保留 1 秒配置可用，同时确保到期的牧场巡查不会被农场/好友的短周期无限压住。共享场景和单连接决定了“严格 1 秒 + 牧场连续执行”不能同时成立，所以需要在牧场到期时给农场/好友让出一个有界的执行片。

要点：

1. `runUnifiedTick()` 在启动**新一轮**农场/好友之前先看牧场是否到期；牧场到期时先执行牧场，或至少不在同一 tick 先拉起好友。牧场执行期间不启动新的农场/好友轮次。
2. 牧场拿到一段**最小保证片**（建议 5 秒，与现有 `PATROL_SLICE_MS` 一致；下限可讨论为 3 秒），而不是把下一个 1 秒农场/好友到期点直接当截止时间。片结束后立刻恢复农场/好友；`farmDeadline` 不再把 `friendTaskRunning` 压成当前时刻。
3. 修正 `ranchNextRunAt()` 的硬跳过与 `runRanchRoutine()` 的 deadline 早退：已在进行的好友轮次可以等其结束后再让牧场先走，但不能让“新一轮好友”抢在到期牧场前面；同时保留 `ranchRoutineQueued` 防重入、首轮门控、代际校验。
4. 保留网关健康退避（30→60 秒）和空闲门控，不放宽安全闸门；但空闲门控只能延后牧场自己，不能因此无限挡住农场/好友，需要设置有限重试或退避上限，避免形成新的饥饿。
5. 让路后的重试不要只靠固定 20 秒覆盖所有原因：至少记录原因，优先在下一次窗口重试；可先保留 20 秒场景重入窗口，重点保证每次切片有实质进展。
6. 增加可观测性与离线回归测试：记录牧场 `skip reason`、入口预算、yield 原因/耗时/已完成步骤，并覆盖“双 1 秒 / 仅农场 1 秒 / 仅好友 1 秒 / 默认间隔 / 网关健康与不健康 / 运行中改间隔 / 停止与重启”的假时钟测试。

代价与风险：牧场到期时（默认每 5 分钟一次；若把牧场间隔调成 1 分钟则每分钟一次），农场和好友巡查最多顺延约一个牧场切片（5 秒）。这是共享场景下保证牧场不被饿死的必要成本；若不能接受任何顺延，应选方案 B，而不是要求两个目标同时严格成立。改调度核心的回归面较大，需配离线测试和现场观测日志。

离线原型验证（非正式实现，未入库）：把牧场到期检查放到新农场/好友轮次之前，并在牧场调用时预留 5 秒 deadline 后，探针 SC1/SC3 从 0 次进入变为完成牧场模拟轮次，SC2 的切片从 1000ms 变为 5000ms。原型尚未处理完整网关让路/重试与生产边界，需按上面 1–6 正式实现并测试。

### 方案 B（保守）：限制最小间隔，不再支持 1 秒

把农场/好友巡查最小允许间隔提高到一个可保证牧场切片的范围（至少让好友间隔明显大于 1 秒；例如回到默认 3–5 秒 / 12–15 秒），并在设置界面标明下限、迁移旧的 1 秒配置。实现小、风险低，但等于收回 1 秒配置；调度层的公平性问题仍在，只是不再由这组配置触发。

### 不改代码的立即缓解

把农场巡查恢复为 3–5 秒、好友巡查恢复为 12–15 秒，并重载/重新保存配置。注意：**只恢复农场不够，必须至少让好友间隔大于 1 秒**；只恢复好友则牧场能进入但仍有约 1 秒切片、可能继续看起来不干活。

## 待确认

1. 是否按**方案 A**在同一个调查分支实施修复？若接受“牧场到期时农牧巡查最多顺延约 5 秒”，1 秒配置继续保留。
2. 最小保证片取 **5 秒**（推荐，复用现有牧场切片语义）还是更短的 3 秒？
3. 是否接受方案 A 的配套：牧场 skip/yield 可观测性日志 + worker 级假时钟离线测试 + 保留网关健康退避？
4. 如果希望严格 1 秒且不允许农牧巡查顺延，则只能走**方案 B**（限制最小间隔）；请在 A/B 之间确认。

确认前本分支不修改生产代码、不启动真实账号、不连接服务端。
