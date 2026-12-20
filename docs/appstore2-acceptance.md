# 应用宝2扫码与自动续期：阶段 6 验收、开放与回滚手册

> 状态（2026-12-20，**临时验收开放窗口**）：阶段 1～6 自动检查及回滚资料已完成；应要求在 `main` 临时从 `UNAVAILABLE` 移除 `appstore2`，供用户重建 3008 容器后亲自扫码验收。**真实环境人工验收结果尚未记录，不能视为正式验收通过**；若验收失败，立即回退本次临时开放提交恢复不可用。

## 一、当前发布窗口（临时验收开放）

- 当前 `main` 的 `UNAVAILABLE` 为 `['qbbrowser', 'pcmgr']`：`appstore2` 在本次授权验收窗口临时可选，`GET /api/wx-login/channels` 返回 `available: true`，可由用户从 Web 面板选择“应用宝2”扫码；此提交即回滚边界，验收失败时回退它即可恢复不可用。
- 默认渠道仍是 `appstore`（显示名“应用宝”）；旧应用宝的扫码、原生取码、刷新、35～45 分钟预检和掉线分支保持原实现。
- 前端无需改代码：下拉列表来自后端 `/api/wx-login/channels`；临时开放期间“应用宝”和“应用宝2”均可选，默认仍选中排在首个可用项的“应用宝”。
- 在真人验收记录填写“全部通过”前，不视为正式开放、不更新公共发布文档。自动测试全部使用固定响应或假网络，不连接真实微信/应用宝或真实农场账号。

## 二、自动验收记录

以下为离线/本地检查结果，可在干净检出中复现；不包含真实账号验收：

| 检查项 | 结果 |
| --- | --- |
| Core 类型检查 `tsc -p tsconfig.json --noEmit` | 通过 |
| Core 构建 `tsc -p tsconfig.json` | 通过 |
| Core 全量测试 `node --test 'tests/*.test.js'`（合并 main 后） | 1080/1080 通过 |
| 阶段 6 改动文件 ESLint | 通过 |
| Web 类型检查 `vue-tsc -b` | 通过 |
| Web 测试 `node --test 'tests/*.test.mjs'`（合并 main 后） | 249/249 通过 |
| Web 生产构建 `vite build` | 通过 |
| 旧渠道隔离静态契约 | 旧 `appstore` 仍为默认；旧 `native-protocol.ts`、旧 `appstore.ts` 不含 `appstore2` 实现引用 |
| 验收窗口与 API 字段 | `/api/wx-login/channels` 返回应用宝2 `available:true` 且仅含渠道公开字段；未知渠道仍被 400 拒绝；测试不创建真实扫码任务 |
| 日志/错误脱敏静态与单测 | 权限令牌、登录缓冲、Bearer 值被脱敏；上游业务响应错误只保留数字码，不回显报文正文、Cookie、OAuth code 或注册对象 |
| 回滚数据边界 | `provider: 'appstore2'` 存读后仍为 `appstore2`，不会被静默归一成旧渠道；旧 `appstore` 记录保持原样 |

自动测试覆盖的核心边界：5 分钟到期窗口、只滚 token 不换 buffer/Code/不重启 Worker、动态退避与 3 次连续熔断/每日 8 次失败上限、明确吊销停止并提示重扫、持久化失败不误报成功、掉线 buffer 优先、被拒后的完整刷新顺序、singleflight/账号锁、既有 `wxKickoutRelogin` 延迟/每日上限、生命周期清理与句柄 `unref`。

## 三、真实环境人工验收（需用户明确授权）

### 准备

- 使用**明确授权**的测试账号和测试环境，避免在正在挂机的主账号上首次验收；不要记录或粘贴 token、loginBuffer、OAuth code 或完整 Cookie 到验收报告。
- 如需留存回滚点，先停止服务并备份 `core/data/accounts.json` 与 `core/data/wx-credentials.json`（实际数据目录可由 `core/config/runtime-paths`/环境配置决定；文件含凭据，备份需保密）。
- 构建后端：在仓库根目录执行 `core` 的 TypeScript 构建（例如 `npm --prefix core run build` 或仓库既有构建流程）。不要只运行旧 `dist`。
- 自检工具只做真实扫码登录自检，不执行农场种植/交易等业务操作。用户可手动运行：

  ```bash
  node tools/wx-login-livecheck.cjs appstore2 150
  ```

  工具会打开本地二维码页面，只输出脱敏的渠道、guid/state 摘要、凭据存在性、昵称和注册连接状态；结束或异常退出时调用 `service.destroy` 释放注册长连接。真实验收也可以直接通过 Web 面板扫码页完成。

### 验收清单

每一项记录“通过/失败 + 时间 + 脱敏证据”；有任一项失败时回退临时开放提交恢复不可用，修复并重跑全部相关项。

| 编号 | 操作 | 通过标准 |
| --- | --- | --- |
| 1 | 打开扫码页查看渠道下拉 | 同时看到“应用宝”和“应用宝2”，默认仍为“应用宝”；旧应用宝扫码页面和流程无变化 |
| 2 | 选择“应用宝2”获取二维码；验证等待扫码、已扫码待确认、已授权、取消、二维码过期；取消/过期/关闭弹窗后再取码前等待超过任务 TTL 并尝试退出服务 | 各状态文案/流转正确；取消、过期、关闭弹窗、成功绑定及超时清理后注册长连接均释放，无残留连接或拖住进程退出的句柄 |
| 3 | 完成一次“应用宝2”扫码；检查 `wx-credentials.json` 中该测试账号记录，并再次用“应用宝2”确认 | 绑定后记录 `provider` 为 `appstore2`，保留 `providerData.guid`、宿主 AppID 与 token/buffer；同一微信身份重复确认不会新增重复账号，凭据交接成功且无敏感内容泄漏到前端响应/日志 |
| 4 | 保持新账号在线，等待 token 进入到期前约 5 分钟窗口，观察预检日志与账号状态 | 日志出现 `auto_code_preflight`；只发 token 刷新请求，没有新的 `loginBuffer` 获取请求、没有游戏 Code 请求、Worker 未重启；新 access/refresh token 与到期时间落盘，`loginBuffer` 保持旧值 |
| 5 | 做短时断网/请求失败、模拟进程重启、踢下线/`loginBuffer` 被业务拒绝、令牌明确失效（如 `-109`/`40188`）等场景（按测试环境可控方式） | 临时失败只按寿命退避、不误判失效；重启后恢复；掉线先用保存的 `loginBuffer` 换新 Code，被 `ManualAuth` 拒绝才滚动 token并换新 buffer，成功后再启动 Worker；明确吊销时阻断凭据、停止自动重试并提示重新扫码 |
| 6 | 用旧“应用宝”另登一个测试账号，观察其扫码、预检与掉线恢复 | 旧应用宝可正常使用，默认渠道仍是应用宝；日志/状态显示旧链路，不出现应用宝2预检或新原生协议调度 |
| 7 | 条件允许时让新旧账号连续在线观察至少数小时（含一次跨日） | 记录续期成功/失败、掉线重连次数、每日失败计数与连续失败熔断；不出现重复定时器、重复换码、长连接不释放、旧账号被新渠道影响或持久化写入失败被误报成功 |

### 人工验收记录模板

```text
验收人：
日期/时区：
环境（部署方式/分支提交）：
授权测试账号数量（不要填写 openid/token）：

[ ] 1 渠道展示与旧默认
[ ] 2 应用宝2 全状态与连接释放
[ ] 3 绑定 provider=appstore2 与重复确认
[ ] 4 5 分钟窗口只滚 token、不换 buffer/Code、不重启
[ ] 5 重启/网络失败/踢下线/明确吊销恢复
[ ] 6 旧应用宝回归
[ ] 7 连续观察（时长与次数）

结论：通过 / 未通过
脱敏证据与备注：
```

## 四、正式开放收尾（仅在人工验收全部通过后）

1. 确认验收记录已归档（可追加到本文或单独验收记录），确认没有遗留阻断项。
2. 当前临时验收提交已经从 `core/src/services/wx-login/channels/registry.ts` 的 `UNAVAILABLE` 移除 `'appstore2'`，并更新了 `appstore2-channel.test.js`、`wx-login-channels.test.js`、`appstore2-policy-contracts.test.js`、`appstore2-release-gate.test.js` 的窗口断言；验收通过后确认这些改动保留即可，`DEFAULT_CHANNEL` 仍是 `appstore`。
3. 验收通过后把用户确认日期、环境、通过项写入本文或单独验收记录，并更新 `docs/appstore2-implementation-outline.md` 阶段 6 为完成。
4. 按仓库约定更新 `docs/README.md`、根 `README.md` 项目文档入口和 `docs/CHANGELOG.md`（这三处留到真实验收通过后再改）。
5. 重新执行 Core 类型检查/构建/全量测试、Web 类型检查/测试/生产构建，并把验收记录与文档收尾作为单独提交，便于区分实现/临时验收窗口和正式验收结论。

## 五、回滚步骤

### 当前临时验收窗口或正式开放后异常回滚

- 当前 `main` 正处于临时验收开放窗口且尚未记录验收通过；发现任何验收失败，立即回退临时开放提交（`git revert <临时开放提交>`）或手工把 `'appstore2'` 放回 `UNAVAILABLE`，再重新构建部署 3008。回滚后 `GET /api/wx-login/channels` 返回 `available:false`，`POST /api/wx-login/tasks` 对应用宝2返回 400，前端置灰不可选择。
- 若尚未部署/未扫码且无异常，可保持窗口等待验收；也可随时按上述方式恢复不可用。未使用应用宝2绑定的旧账号始终无需迁移。

### 开放后异常回滚

1. **立即止血**：把 `'appstore2'` 放回 `UNAVAILABLE`（恢复该处版本或提交回退），重新构建部署。`GET /api/wx-login/channels` 立即返回 `available:false`，`POST /api/wx-login/tasks` 对应用宝2返回 400，前端置灰不可选择。
2. **旧账号不受影响**：未使用应用宝2重新扫码的账号仍是 `provider: 'appstore'`，默认渠道仍为旧“应用宝”，无需迁移或重扫；旧扫码/刷新/保活代码从未调用新协议。
3. **已绑定应用宝2的账号**：本地记录仍是 `provider: 'appstore2'`，不会被静默归一成旧渠道。软回滚只阻断新扫码；若需完整回到旧路径，应停止受影响账号并让用户改用旧“应用宝”重新扫码，使该微信身份重新绑定旧渠道凭据（旧记录 `provider` 会更新为 `appstore`，不保留第二套 active 凭据）。在完成重扫前，这些账号的现有凭据仍可能按应用宝2预检/连回策略运行，因此若怀疑新链路导致异常，应先停用这些账号的自动启动/运行并保留凭据备份。
4. **代码回退**：可回退开放提交及阶段 6 文档/门禁调整；若整条新链路需要停用，再回退阶段 1～5 对应提交。回退前如已发生 token 轮换，只保留已落盘的新 token 记录并避免重复使用旧 refresh token。
5. **回滚后验证**：确认渠道列表只有旧渠道可选、默认应用宝、旧账号可正常扫码启动/续期；受影响账号用旧应用宝重新扫码后 `wx-credentials.json` 中 provider 回到 `appstore`，再恢复自动运行。

触发回滚的典型条件：应用宝2绑定后持续被网关拒绝且无有效续期、重复创建账号或凭据 provider 错误、旧渠道被新调度影响、Worker 反复重启/定时器重复、长连接无法释放或日志/API 泄漏凭据。

## 六、关联资料

- [分阶段实现大纲](appstore2-implementation-outline.md)
- [微信连接适配与掉线诊断](wechat-connection.md)
- [真实扫码自检工具](../tools/wx-login-livecheck.cjs)
