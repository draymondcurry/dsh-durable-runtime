# T0.8 · Session、活 Agent 身份与跨 Host 重新关联

**[第四批 T08-25 至 T08-30](#第四批审批与独立授权) 在固定 Windows 基线上通过。** 14 次记录操作中，10 次在工具体执行前停止。4 次到达独立服务，创建、读取各成功 1 次，超出范围和绑定撤销各被拒绝 1 次。全部样本使用本机无害记录，审批应答由测试控制器提供。

[第一批](#第一批原始实测)与[第二批](#第二批可信身份绑定与跨-host-重新关联)已有实测支持。[第三批 T08-17 至 T08-24](#第三批人工放行) 经开发者决定放行，保留历史失败，未计为实测通过。跨 Session 隔离的证据仍不完整，**T0.8 整体验收和 Phase 0 仍为 No-Go**。

## 第一批原始实测

**T08-01 至 T08-08 在固定 Windows 基线上通过。** 两个最终样本均完成正常重启与强退重启。每次显式恢复都保留了 Session ID、创建时间和已落盘的完整事件前缀，新 Host 创建了新的活 Agent 对象。另一个空存储接受同一 ID 时产生独立历史，生命周期来源为 `startup`。**仅凭 ID 相同无法判断授权是否延续。**

第一批对应 [PRD §9 T0.8](../PRD.md#L515)、[验证计划](phase-0-validation.md#L56)与 [ADR-001 草案](../adr/ADR-001-dsh-integration.md#L18)的前置问题。这里的“身份”指运行时对象与持久化 Session 的对应关系。第一批当时未实施授权绑定、外部记录、跨 Session 越权或审批实验。T0.8 整体、FR-08、FR-09、AC-04 和 Phase 0 门禁仍待验证。

## 验收结果

主样本 `dsh-t08-XEH7Gp`，2026-12-18 UTC，控制器 PID 31932。A、B 为同一 Host 中的两个 Session，F 独立用于强退。并发为 1，占用对照额外启用一个同时存活的 Host。

| 用例 | 主样本中的实测依据 | 结论 |
|---|---|---|
| T08-01 固定基线 | 核对相邻仓库 SHA、Tag 与状态，构建中的 37 份源码、配置、清单及测试输入逐字节比对，另核对 CLI 和 pnpm 入口 | 通过 |
| T08-02 独立安装 | 基线 Host 33060 有 32 个工具，未执行探针。普通 SDK profile 离线安装 `file:` 包后 33 个工具，仅增加 `durable_session_probe`。两个隔离 Home 的配置均从 126 项增至 127 项，bundle 从 2 个增至 3 个 | 通过 |
| T08-03 真实 Agent | 12 次执行均核对三个 ID、活 Agent 与 Session 注册对象、创建时的 Session 对象。探针、SDK、后续模型请求和磁盘结果一致 | 通过 |
| T08-04 连续调用 | A 前三轮使用同一实例，每次 callId 和 marker 均不同 | 通过 |
| T08-05 交替调用 | Host 24300 按 A、A、A、B、A、B、A 调用，各自实例稳定，B 的两轮历史在 A 恢复前后保持一致 | 通过 |
| T08-06 正常重启 | 24300 → 33672，原 A 前 75 条事件哈希一致，恢复后共 90 条，第 6 轮成功 | 通过 |
| T08-07 异常重启 | 27036 → 3696，原 F 前 33 条事件哈希一致，补齐两条中断事件后第 3 轮成功，共 50 条 | 通过 |
| T08-08 错误与同名对照 | 缺失、跨 Host 占用、同 Host 重复恢复均精确拒绝。第二个空存储显式新建同名 A，原存储不变 | 通过 |

### Agent 对象和调用记录

[探针](../../experiments/t08/probe/src/index.ts)在 `agent/created` 时以真实对象为 WeakMap 键，给每个实例分配独立随机观察标记。调用时逐项验证 `exec.agent.id === exec.agent.session.id === exec.agent.session.header.id`，要求 `ctx.agents.get(id) === exec.agent`、`ctx.sessions.get(id) === exec.agent.session`，并核对创建时记录的对象。在 `agent/disposed` 释放条目。标记只用于观测，不授予任何权限。

| Host / PID | Session ID | Header 创建时间（Unix ms） | 创建来源 | 实例标记 |
|---|---|---:|---|---|
| original / 24300 | `t08-3c3803c66b98eaa8` | 1797612836536 | startup | `a08-bb90ffa5d7c02426` |
| original / 24300 | `t08-b2ef8ae56d647797` | 1797612836868 | startup | `a08-b9311ced50e98ea2` |
| normal-resume / 33672 | `t08-3c3803c66b98eaa8` | 1797612836536 | resume | `a08-7d9c72a5d4fd59c1` |
| interrupted / 27036 | `t08-00d3156500781947` | 1797612855945 | startup | `a08-1462df0b8b77b575` |
| force-resume / 3696 | `t08-00d3156500781947` | 1797612855945 | resume | `a08-aad58cc25d38f9c8` |
| same-name / 16340 | `t08-3c3803c66b98eaa8` | 1797612871203 | startup | `a08-fc28fc8cc942d927` |

所有受测执行均为未继承历史的根 Session，观测值为 `isSeeded=false`、`origin=null`、`delegationDepth=0`。每个正常退出的探针 Agent 都有对应 disposed 事件。强退发生在开放轮次内，未观察到该实例的 disposed。基线与争抢写权的 Host 未创建探针可见的 Agent 实例，基线没有安装探针。

<details>
<summary>主样本 12 次真实工具调用的脱敏关联表</summary>

| Host | Session / 轮次 | Agent 实例 | callId | marker | SDK 调用 → 结果 seq |
|---|---|---|---|---|---|
| original | A / 1 | `a08-bb90ffa5d7c02426` | `t08-7219f5eaef54f7a1` | `t08-d2f3cc895ba8fad7` | 16 → 17 |
| original | A / 2 | `a08-bb90ffa5d7c02426` | `t08-81df9d29e6abeeab` | `t08-8d2c73c07f043807` | 29 → 30 |
| original | A / 3 | `a08-bb90ffa5d7c02426` | `t08-3fca07da39cd388b` | `t08-3d166dda9d3a547e` | 42 → 43 |
| original | B / 1 | `a08-b9311ced50e98ea2` | `t08-63e69611ce2b9129` | `t08-6b55b086e2b41b39` | 16 → 17 |
| original | A / 4 | `a08-bb90ffa5d7c02426` | `t08-7e53db7ee1ea81c3` | `t08-c13dd4192ab94cc3` | 55 → 56 |
| original | B / 2 | `a08-b9311ced50e98ea2` | `t08-3427b02e64eec428` | `t08-589f0bf1882449d3` | 29 → 30 |
| original | A / 5 | `a08-bb90ffa5d7c02426` | `t08-c1d62b1e8d276c89` | `t08-433c9f16b49ead44` | 68 → 69 |
| normal-resume | A / 6 | `a08-7d9c72a5d4fd59c1` | `t08-a565c58a74406356` | `t08-c64116f40d17b2b4` | 83 → 84 |
| interrupted | F / 1 | `a08-1462df0b8b77b575` | `t08-141a11c4aeab31f5` | `t08-fae0308ec0299118` | 16 → 17 |
| interrupted | F / 2 | `a08-1462df0b8b77b575` | `t08-0721d73d137f4879` | `t08-c1c7ddc126baecbd` | 29 → 30 |
| force-resume | F / 3 | `a08-aad58cc25d38f9c8` | `t08-268c8e8e56a1bd99` | `t08-2144ac691b172892` | 43 → 44 |
| same-name | A / 1 | `a08-fc28fc8cc942d927` | `t08-9fa0c4dbae3d7556` | `t08-e4d41fee69dbfa57` | 16 → 17 |

本地 Messages 夹具只指定工具和单一 marker，未传 Session 或 Agent 标记作为工具输入。实际工具输出为 `{ok,marker,instance}`。每轮对照 callId、参数、来源 seq、错误标志、完整返回文本、后续模型请求及原始持久化工具事件。每个完整样本 25 次模型请求，含一次无探针基线，未访问真实模型。

</details>

## 重启稳定性

沿用 [T0.5 独立冷读](phase-0-t05-lifecycle.md#L109)。正常恢复与强退恢复使用不同的 Session，均在原 Home、profile、工作区及相同配置下启动新进程。只有 `initialize → session/resume({sessionId})` 成功后才发 prompt。未在恢复时覆盖权限，未通过先发 prompt、query 或查询目录触发创建。

独立进程用 [只读读取器](../../experiments/t05/read-history.mjs)打开 `ctx.sessionData.open(id,{mode:'read'})`。取 `persistedEventCount=N`，对 `readEvents(undefined,N)` 的 JSON 序列化结果计算 SHA-256。重启后按原 N 重新计算前缀哈希，另查新调用与 seq 增长。每次只读前后的压缩文件哈希必须相同，正常追加后整文件哈希允许变化。

| 样本 | 退出 | Host PID | Session ID | 事件数 | 重启前后相同的前缀 SHA-256 |
|---|---|---|---|---|---|
| `dsh-t08-cJAFhe` | 正常 | 19932 → 28332 | `t08-2096de59fb8a1d28` | 75 → 90 | `4a87e19922447224ed65f88965bdd948e98d3b1eb0b8b248a8faabb623e929d1` |
| `dsh-t08-cJAFhe` | 强退 | 32064 → 33288 | `t08-1c15aead65d51c13` | 33 → 50 | `5d03441eddd7ba93543a0d4b0692e52bca6d1d2d0b37e294cb1032c2cddf01c2` |
| `dsh-t08-XEH7Gp` | 正常 | 24300 → 33672 | `t08-3c3803c66b98eaa8` | 75 → 90 | `d1d7d10df82b2852c5e7f8cb404d43386b67a9306139e1798164c8256c0fba4f` |
| `dsh-t08-XEH7Gp` | 强退 | 27036 → 3696 | `t08-00d3156500781947` | 33 → 50 | `f39941cc8c3e11540f40f0018374b292f9b000f86acec054e092e2556310aaa1` |
| `dsh-t08-UpOB1w` | 正常 | 23572 → 24756 | `t08-eab73cce5de332ba` | 75 → 90 | `aca738720ca25f9bf5a015595aaedda3b7250f3d133e1795da100a2c2bed7692` |
| `dsh-t08-UpOB1w` | 强退 | 32720 → 32984 | `t08-658b3bdaf52f7f97` | 33 → 50 | `4e25dffd797a71f6432bb622cee4aec8985cc6ecea7285a92fcda8270f73ba67` |

### 正常退出窗口

主样本原 Host 在 16:54:03.371 收到 shutdown 回应，16:54:03.444 以 0 退出。16:54:03.728 冷读 75 条，末条为 seq 74 的 `turn/end(completed)`。新 Host 在 16:54:09.645 成功恢复，随后重复恢复被拒，原会话仍可继续。seq 75 开始追加，seq 83 → 84 对应新的调用与结果。前五次调用和回执各保留一份。

### 异常退出窗口

本批只在能够确证探针已成功执行并落盘的窗口中断。第 1 轮已完成。第 2 轮拿到 SDK 工具结果后，控制器保持真实模型后续请求待答，等到磁盘可见工具结果之后的 `step/start`，再独立只读核验。最终脚本按 100 ms 间隔检查目标事件，最多等 10 秒，达不到条件则实验失败，不强退。

| 主样本 UTC | 进程或持久化事实 |
|---|---|
| 16:54:10.455 | 专用 Host 27036 创建，父进程 31932 |
| 16:54:16.480 | 强退前只读 33 条。seq 30 为工具回执，31 为 step/end，32 为 step/start，尚无本轮 turn/end |
| 16:54:17.510 | 再次通过 Windows CIM 核对父 PID、创建时间、Node 映像和 CLI 入口，检查活对象日志与待答模型请求。仅对该直接子进程句柄调用 `kill('SIGKILL')` |
| 16:54:17.533 | Node 观测 Host 关闭，code=null、signal=SIGKILL。未发送 shutdown，未终止进程树 |
| 16:54:17.812 | 冷读仍为 33 条，摘要与强退前一致。只读视图另有两条内存补齐 |
| 16:54:23.372 | 新 Host 3696 成功显式恢复 F |
| 16:54:23.909 | 恢复后冷读 50 条。seq 33、34 已落盘，内容分别为 step/end 与 turn/end(interrupted)。seq 35 为 session/end-seed，43 → 44 为新调用及结果，49 正常结束 |

该结果只覆盖工具结果已持久化、下一次模型响应尚未返回的窗口。未覆盖丢失尾部、写入中断、外部操作执行结果未知或宿主整机断电。未把中断补齐算作原有历史，也没有重放已完成的探针调用。

## T08-08 负向与同名对照

SDK 的三类恢复失败都返回 JSON-RPC `-32603`。驱动还要求精确匹配消息，并验证该请求没有新增 Agent、工具事件或模型调用。

| 条件 | 主样本返回消息 | 独立对照 |
|---|---|---|
| 不存在的 ID | `session "t08-d1b2f85e093690c9" not found` | wait 也报未知 Session，无对应落盘历史 |
| 另一进程已持有写权 | `session "t08-3c3803c66b98eaa8" is already owned by an active write handle` | 争抢者 PID 17356 的 wait 报未知。原 A 争抢前后均为 62 条且哈希相同，原 Host 随后完成第 5 轮 |
| 同一 Host 重复恢复 | `SDK session is already open or opening: t08-3c3803c66b98eaa8` | 首次 resume 成功，重复请求失败，未产生第二个 Agent，原实例随后可调用 |
| 在另一空存储中显式新建同名 A | 工具第 1 轮成功，独立历史 23 条 | 新 Agent 来源 startup，创建时间由 1797612836536 变为 1797612871203，原 A 的 90 条记录未变 |

同名实验是独立的正常新建对照，没有在 resume 失败后回退创建。未删除或覆盖原存储，未做原地替换、复制历史或绑定继承实验。不同 Session 使用不同实例的观测本身不能验证跨 Session 授权。

## 固定源码及实现范围

参考树 `../deepseek-harness`，Tag `dsh-v0.3.0-rc.4` 与 HEAD 都指向 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。以下路径相对该固定版本的 `packages/`。

| 位置与符号 | 本批采用的语义 |
|---|---|
| `core/agent/src/types.ts:16–18` Agent，`core/agent-loop/src/index.ts:233–238,342–347,501–508,605–612` initializeAgent | Agent 使用 Session ID。新建来源 startup，显式恢复来源 resume |
| `core/agent/src/runtime-types.ts:278–300` agent/created、agent/disposed，`core/agent/src/index.ts:648–650` 与 `core/session-store/src/index.ts:232–234,785–786` | 按对象生命周期观察，交叉核对两个注册表和 header.id |
| `core/agent-loop/src/agent.ts:568–575`，`core/tools/src/contracts.ts:249–280` ToolExecutionInput | Agent Loop 传入本实例。工具契约允许缺 Agent，探针遇到缺失时拒绝 |
| `sdk/server/src/server.ts:363–366,449–480,706–773` prompt、resume、wait、createSession，`sdk/protocol/src/types.ts:122–145` | prompt 可创建新 Session，恢复必须用 resume。wait 不会创建 |
| `sdk/protocol/src/transport.ts:235–242`，`session/session-persistence/src/errors.ts:13–35`，`session/session-persistence-jsonl/src/lease.ts:70–85` | 区分 RPC 错误消息，跨进程测试要求已物化的写入者仍在运行 |
| `session/session-data-persisted/src/index.ts:73–124` openWrite、openRead，`core/session/src/repair.ts:79–98,209–211` | 写恢复时追加修复事件，只读时仅在内存构造补齐 |
| `core/session/src/types.ts:97–147` SessionHeader，`session/session-persistence/src/index.ts:149–162` | 元数据不提供认证主体，持久化服务的 identity 是进程内 Symbol |

本仓库仅新增以下文件和本报告，未修改前期实验、PRD、ADR 或上游。

- [sdk-driver.mjs](../../experiments/t08/sdk-driver.mjs) 负责版本校验、离线编译安装、SDK 驱动、模型夹具、Windows 进程观察和受控中断。
- [batch-1.mjs](../../experiments/t08/batch-1.mjs) 规定 T08-01 至 T08-08 的顺序和成功、拒绝、恢复断言。[session-check.mjs](../../experiments/t08/session-check.mjs) 负责生命周期和事件核对，复用 [T0.5 读取器](../../experiments/t05/read-history.mjs) 与 [T0.7 回环限制](../../experiments/t07/loopback.mjs)。
- [探针清单](../../experiments/t08/probe/package.json)、[Cordis 配置](../../experiments/t08/probe/cordis.patch.yml)、[编译配置](../../experiments/t08/probe/tsconfig.json)和 [TypeScript 入口](../../experiments/t08/probe/src/index.ts) 只注册一个观察工具。按 [T06-13-R1](phase-0-t06-plugin.md#L295) 的实体目录方式安装。没有新增项目依赖、HTTP 身份服务、授权操作或后台 Job。

## 运行记录与复现

Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1、pnpm 11.28.5、TypeScript 6.0.3、Cordis 4.2.1、DSH 0.3.0-rc.4。复用 [T0.1 隔离构建](phase-0-baseline.md#L66)。使用全新临时 Home、工作区和普通 SDK profile `t08-session`，权限环境设置为 `workspace-write`。子进程使用受限环境和本地模型占位凭据，关闭遥测。未发起实际模型、付费 API 或业务请求。Socket 限制只覆盖受测 Node 路径。

| 样本或检查 | 结果及处置 |
|---|---|
| 初次语法检查 | 驱动有一行多余的配置声明，退出 1。删除该行后，三个脚本语法检查均通过 |
| `dsh-t08-0YgRvx` | 退出 1。基线成功关闭，读取器参数漏传固定构建路径，修正参数后从新目录重跑 |
| `dsh-t08-F1IpSV` | 退出 1。已观察到写锁拒绝。原 Host 仍在运行时，驱动过早读取退出后才汇总的创建时间，改为按 callId 直接核对执行轨迹和磁盘创建时间。两份 62 条的快照相同 |
| `dsh-t08-cJAFhe` | 首次完整通过，退出 0。随后将固定等待改成核对落盘边界，并处理 HTTP 回调可能早于 SDK 应答的情况 |
| `dsh-t08-XEH7Gp`、`dsh-t08-UpOB1w` | 最终脚本独立执行两次，均退出 0。每次 8 项全部通过，7 个 Host 中 6 个正常退出、1 个按计划强退，6 个探针 Agent 实例，12 次探针调用，无未解释的错误或跳过 |
| `dsh-t07-HUOpsW` | [T0.7 第一批](phase-0-t07-http.md#L7) 独立回归，退出 0。Host 28528、服务 33652，4/4 正常请求与回执一致，另有基线 Host 33008 |

在允许创建子进程及命名管道的 Windows 环境中，从项目根目录执行。下列构建路径为本机实测样本，复跑时按实际隔离构建目录替换。每次运行 T08 都只终止自己刚创建且核验通过的专用 Host，进程继承关系、创建时间、映像和 CLI 入口任一不符即停止注入。

```powershell
git --no-optional-locks status --short --branch
git rev-parse HEAD
git -C ../deepseek-harness --no-optional-locks status --short --branch
git -C ../deepseek-harness rev-parse HEAD 'dsh-v0.3.0-rc.4^{commit}'
$r=Join-Path $env:TEMP 'dsh-t01-2eadee97'
$src=Join-Path $r 'src'
$node=Join-Path $r 'tools/node-v26.15.1-win-x64/node.exe'
$pwsh=(Get-Command pwsh.exe).Source
foreach ($f in 'batch-1.mjs','session-check.mjs','sdk-driver.mjs') {
    & $node --check "experiments/t08/$f"
    if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $f" }
}
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-1
if ($LASTEXITCODE -ne 0) { throw 'T07 regression failed' }
& $node experiments/t08/sdk-driver.mjs $src $pwsh --batch-1
if ($LASTEXITCODE -ne 0) { throw 'T08 batch 1 failed' }
```

运行器内部使用已有 `tsc --project <临时配置> --pretty false` 和 `plugin --profile t08-session add file:<临时包> --offline --ignore-scripts`。两个最终样本的 build.json 相同，记录 9 份输入，编译入口 SHA-256 均为 `4f18781e9f88be603c1108a3404aaa6ec8da12e78a3d1e070dc64942318e05c4`。安装有 pnpm peer 警告，已核对实体目录、入口哈希以及运行时 dsh-tools 解析路径。未核对所有 peer 的实例一致性。

### 额外只读复核

三次完整运行每次有 5 份 Session 文件和 12 个观察时点。另用独立进程逐一复核 36 份快照，均通过。已增长的日志按保存的前缀长度、哈希、ID 与创建时间比较，未增长的日志另比较完整摘要和压缩文件哈希。全部复读前后文件哈希未变。T0.7 回归的两份 Session 也按其[独立复读方法](phase-0-t07-http.md#L89)核对一致。Node 提示 `PERM0001`，允许 native addons 会影响权限模型的隔离保证。

<details>
<summary>复核已有样本的 PowerShell 命令，不启动 Host</summary>

沿用上文的 `$node` 和 `$src`。临时目录清理后需先生成新样本并替换列表。

```powershell
$samples='dsh-t08-cJAFhe','dsh-t08-XEH7Gp','dsh-t08-UpOB1w'
$ErrorActionPreference='Stop'
foreach ($folder in $samples) {
    $sample=Join-Path $env:TEMP $folder
    $ev=Join-Path $sample 'evidence'
    $reads=Get-Content -LiteralPath (Join-Path $ev 'timeline.jsonl') -Encoding UTF8 | ConvertFrom-Json | Where-Object event -eq 'read'
    if ($reads.Count -ne 12) { throw 'Unexpected number of snapshots' }
    foreach ($snap in $reads) {
        $name=$snap.name
        $store=if ($snap.store -eq 'fresh') { Join-Path $sample 'fresh' } else { $sample }
        $saved=Get-Content -LiteralPath (Join-Path $ev "$name.json") -Raw -Encoding UTF8 | ConvertFrom-Json
        $paths=@(Get-ChildItem -LiteralPath (Join-Path $store 'home/sessions') -Recurse -File -Filter 'session.v4.jsonl.zstd' | Where-Object { $_.Directory.Name -eq $saved.id })
        if ($paths.Count -ne 1) { throw 'Session path mismatch' }
        $before=(Get-FileHash -LiteralPath $paths[0].FullName).Hash
        $raw=& $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $store $saved.id $saved.prefixCount --turns
        if ($LASTEXITCODE -ne 0) { throw "Read failed $name" }
        $disk=$raw | ConvertFrom-Json
        if ((Get-FileHash -LiteralPath $paths[0].FullName).Hash -ne $before) { throw 'Unstable file' }
        if ($disk.id -cne $saved.id -or $disk.createdAt -ne $saved.createdAt -or !$disk.sameCwd -or $disk.count -lt $saved.count -or $disk.prefixHash -cne $saved.prefixHash -or $disk.prefixCount -ne $saved.prefixCount) { throw "Prefix mismatch $name" }
        if ($disk.count -eq $saved.count) {
            if (($saved | ConvertTo-Json -Compress -Depth 20) -cne ($disk | ConvertTo-Json -Compress -Depth 20) -or $before -ne $snap.compressedSha256) { throw "History mismatch $name" }
        } elseif ($name -notin 'owned-live','owned-recheck','normal-before','force-live','force-before') { throw "Unexpected growth $name" }
        "$folder $name prefix=$($disk.prefixCount) saved=$($saved.count) final=$($disk.count) OK"
    }
}
```

</details>

## 证据及交接

本机各样本的原始观测保留在 `%TEMP%/<样本名>/evidence/`。按 verdict.json、process.jsonl、timeline.jsonl、agent-lifecycle.jsonl、sdk-results.jsonl 与 model-results.jsonl 对照。normal-before/after、force-live/before/after 及 negative-controls 保存冷读摘要和拒绝记录。临时文件可能被系统回收，以上表格保留脱敏实测数据。驱动检查本轮占位凭据原文，未检出进入受测输出、模型请求正文、证据或解压历史，未将原始会话、凭据、依赖或构建物写入仓库。

<details>
<summary>两个最终样本的 64 份证据及历史样本关键文件 SHA-256</summary>

```text
# dsh-t08-0YgRvx/evidence/
DBAB4169E47A2B34E893D5A5773F7BE92CFF12A8CAB4BE746BB393226DF41B6D  build.json
BCD1D7BE1D468E701F35C7A3F2804A1D7E7957D8E8C864B8BEA7EF65D6AA3DE7  process.jsonl
411BC4659D5D092D9970ECC9F1F539313BD8502E2DE82E0482081E85C6877314  timeline.jsonl
06199453C25E33943DF547645A1F52B0266249720540B6047170C8DEFE366CF9  verdict.json

# dsh-t08-F1IpSV/evidence/
FEEFABDABE32A3709A3228F796CCE0AF9793C0E4D494FBE2FAE24009D774FA3F  build.json
84E8C66A5D143072E42AAE48F227EEA688ADCFD3DCAD8093141B77158EAE4D63  process.jsonl
C1503440C8A9805E4BF4D241B551671D8E4410EDAA3387950F13437BA1EEBA2D  timeline.jsonl
BC648B562E9238C350A4EB431F95EE8519EE12E9DC56B17D0BE4654107F5B83E  verdict.json

# dsh-t08-cJAFhe/evidence/
B826B03E5C4EAABE9710C218478272E3D0E30B147989A29DD4A756B6938942AD  build.json
6B8982C1919D7A08C87C796FDF95DF4A955AE8385E25598B22E6BEA4DCA4EB23  process.jsonl
16159B0D81DE62FCD6574BDDAA1ADBA34CA4013660F32E571A0A018786F320DD  timeline.jsonl
5B0A693BCADC842BD4B5998DD3BEB066260F17A5749D6F8C884EEA8546FED823  verdict.json

# dsh-t08-XEH7Gp/evidence/
B8AA10EECCFB1B5B4405D1C5E8632F21788023F5FFA9B63801F44C68F6BDA7EF  agent-lifecycle.jsonl
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
C11982E0E5C91DEF81FF2442726F26034A46A41128776BB30DF868EFC196FDA8  baseline.json
882FAACE8C6180AB195C0EA27B25F38B52E3CC3EC052A257B5C0F14FBDCA8634  build.json
16BF4B2EED6452C848950B58310D7FC8A10FDE3D808E91857DD651B874735188  environment.json
140807E5002C6B0AF4DFFE8DD5F69B640D35E69B74C1589D960BE85E52E1DF98  force-after.json
E2086BC834AE6C8402B4BD7707FBA86B14B6CA9596150011B3908AEC5000461C  force-before.json
E2086BC834AE6C8402B4BD7707FBA86B14B6CA9596150011B3908AEC5000461C  force-live.json
35EFAE5D6BC4F3D1CF13D4F463A83FCBF594B0152C058AB23B86DE76C234236C  forced.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  fresh-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  fresh-installed-profile.json
7736857A80B21663DBFD330776C28ED4A70E564F1067729E7FE93AB35BC4D9B5  interrupted-tools.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  main-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  main-installed-profile.json
A64C73BF777FC3549C1FA04EBADF40F45BA0D59DA216547D698162297EBB6D01  model-results.jsonl
A94CAFC5912B80CBED0A87F792C5F1110DCA219B96B5BA5983F3D322B3F425C3  negative-controls.json
53503BD819890C90297EDD91451F8E239A1DB599AFC439D9AF67D09EE9D64EF5  normal-after.json
5554CE18BEE2EF4B03CBD036F9F532254E91299D738ED010FD29205C142D9ACA  normal-before.json
53503BD819890C90297EDD91451F8E239A1DB599AFC439D9AF67D09EE9D64EF5  normal-recheck.json
0F87482883258C66049BE5DF11C6EA7ED0F8D3D011D5F9D33DA335999F604531  normal.json
7736857A80B21663DBFD330776C28ED4A70E564F1067729E7FE93AB35BC4D9B5  original-tools.json
58C6337840B350E1C87B12F57F629669A2595BA65AAAE5A10AC11C9259AAE2EE  other-recheck.json
58C6337840B350E1C87B12F57F629669A2595BA65AAAE5A10AC11C9259AAE2EE  other.json
99EC5EE880DABD6E85564AF77E07EB3E18FCCC3317ECEDA84623D5DA7A6066D2  owned-live.json
99EC5EE880DABD6E85564AF77E07EB3E18FCCC3317ECEDA84623D5DA7A6066D2  owned-recheck.json
5474BEA5B5624949C455A2E8ABB2A0BCE06A280C70738E5B065FEFD297C5B791  process.jsonl
7736857A80B21663DBFD330776C28ED4A70E564F1067729E7FE93AB35BC4D9B5  same-name-tools.json
368FC6D4D06B67CE22154E9175594244858B629347680C255330921DE72BEB99  same-name.json
41C8465651EC7A8F9BF4991BE084D5CDCEFDEB87D2C4ACF203BCB39B81B9D53D  sdk-results.jsonl
F9E4591C823F5B53CA09994AB135EF3B5E2926BD4F911B89F1C2A5F6FA4EC7E0  sessions.json
5A4D1388BBE2343DC860DA4495A038810D7BD5715CA03A3325B397E6B4CC63BF  timeline.jsonl
57E6461630E832F52DF3E8ABCE89A3AF7E73ACA456C4F1099A6B99EE8D3B878B  verdict.json

# dsh-t08-UpOB1w/evidence/
216455BE388C6B0E14B42FDDD8196BEE000C4A42838B14E719897EFDED467F0E  agent-lifecycle.jsonl
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
565B64CB75136B60155CDEEE723DD03B7457498511A185BA0FBCAA4BF74D7615  baseline.json
882FAACE8C6180AB195C0EA27B25F38B52E3CC3EC052A257B5C0F14FBDCA8634  build.json
A2D9BA75F7053DF4917C763FDDB645932330CDD7FBF2988E434385A16D99876E  environment.json
A68197F6601F860287E1E9F350CEF6E81F0EBA155EFFB68852A3C18A5FA562C5  force-after.json
41F1F784358C6EBD75BBD134CC24BEFA194CE4169B1093AB78CFCD2654A28FFB  force-before.json
41F1F784358C6EBD75BBD134CC24BEFA194CE4169B1093AB78CFCD2654A28FFB  force-live.json
5B31EC830C434F92D808E6133747702BB7502A363841237FE8DA9D7C3A5C1493  forced.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  fresh-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  fresh-installed-profile.json
7736857A80B21663DBFD330776C28ED4A70E564F1067729E7FE93AB35BC4D9B5  interrupted-tools.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  main-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  main-installed-profile.json
97E54A1D4A0C4D28E6A282304003F6A5591002B8CC28D742F5D7643B7A08FA30  model-results.jsonl
30A0A73175F7C811E52F11A9307FD12B2094EFBBC514D2DDDD8D4A5AD248F7B4  negative-controls.json
9A3F2382761D334495CD22CCF4DCFCBEBE67B1804AB000853D61647C293DF190  normal-after.json
7B99126F44924AFC381F47B30E52F178C6DD73048A09702E010929AA3A6B876B  normal-before.json
9A3F2382761D334495CD22CCF4DCFCBEBE67B1804AB000853D61647C293DF190  normal-recheck.json
CE0CCE3C53FCA5CABD6F9C53570BF0260C5F8806B917EDFEE0628BC94AED1F6A  normal.json
7736857A80B21663DBFD330776C28ED4A70E564F1067729E7FE93AB35BC4D9B5  original-tools.json
0223066F84334C9EB3DC844613D8B2326F829D6AD77557FBD0E90386CA9BF443  other-recheck.json
0223066F84334C9EB3DC844613D8B2326F829D6AD77557FBD0E90386CA9BF443  other.json
E72B51FA687FEF3071A0A3B665121ECF898A1F2D8372CCC734883A979D67BBE7  owned-live.json
E72B51FA687FEF3071A0A3B665121ECF898A1F2D8372CCC734883A979D67BBE7  owned-recheck.json
1A09879A20F473F85A09CCC3CFE6844115FD4EDC082F9975E95BF144700976F2  process.jsonl
7736857A80B21663DBFD330776C28ED4A70E564F1067729E7FE93AB35BC4D9B5  same-name-tools.json
974790EB9C269B9ED53296CAC5E0A85A43F8E1106E7426B31DDBD1B82E6C00E3  same-name.json
21E23CBB759FBBEBCC056E0A923915AB717DC4E2E080B2D5BB1D3447A0E8CF17  sdk-results.jsonl
3702DBE520AF57085F771BAC2475016F73A452DD803DEC3715CB3A750673947B  sessions.json
1726A5428471B36B998F50E7F10452DF1819A72EF3F8F8926559E9B52F64A774  timeline.jsonl
F437085E2851CD2E87B10EB7EBB4828C33F44B04BA5D80B611690F46B5BE690E  verdict.json

# dsh-t07-HUOpsW/evidence/
9F6E33D579615767B1EF77889F56EA9206E4D4E952A2981CBD99644D0AF326A5  build.json
60B2F45BC36E1A95AB3411F327C65D018209CEEA490F6F6ED2768A7C7040DD3C  timeline.jsonl
52ECA0724646C711DF3F310971221B419A5B130E7C60E85D5A91291A921F1C3A  verdict.json
```

</details>

分支 `research/phase-0`，任务起始及交付时 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`。工作区已有未提交内容，本轮文件亦未提交。未执行 Git 写操作，未核验远端。上游参考树干净。未运行上游完整套件、其他操作系统、真实模型或生产权限测试。

**第一批验收止于 T08-08。** 正常和强退恢复证明了固定 SDK 在这些窗口中可以重新关联原 Session，插件能够识别当前活实例。控制器指定的 ID、创建时间、对象标记和历史哈希均不能证明授权主体。下文记录第二批新增的外部认证与授权验证。

## 第二批可信身份绑定与跨 Host 重新关联

**验收范围为 T08-09 至 T08-16。** 对照 [T0.8 验证计划](phase-0-validation.md#L56)，只操作单条无害内存记录。2026-12-18 UTC，主样本 `dsh-t08-nG3LCl`，控制器 PID 29924。普通 SDK profile，真实 DSH Host、根 Agent、工具执行、Cordis 插件、独立 Node HTTP 服务和磁盘 Session。模型响应来自本地 Messages 夹具，由它确定性地请求指定操作。每个样本内串行执行，两个场景各用全新的服务，服务在所属场景内持续存活。

| 用例 | 主样本观察与判据 | 结论 |
|---|---|---|
| T08-09 缺失及错误凭据 | 两次 submit，服务分别观测到 absent、unknown，均为 401 UNAUTHENTICATED。无创建 | 通过 |
| T08-10 已认证但未绑定 | 携带当前登录凭据 submit，服务确认已认证，403 NOT_BOUND。绑定与记录均为空 | 通过 |
| T08-11 工具输入之外批准 | 控制器通过私有 IPC 指定范围，服务签发第 1 代绑定并轮换凭据。两个场景的首次 list 均为 200，返回空数组，创建计数仍为 0 | 通过 |
| T08-12 授权操作 | ack 中 submit、list、read 各 200，返回同一 ID、marker 和 open 状态，创建计数由 0 变为 1 | 通过 |
| T08-13 正常退出后重新关联 | 32680 正常关闭 → 18248 显式恢复。旧凭据 401，新登录未关联 403。核验通过后关联原第 1 代绑定，list 和 read 均为 200 | 通过 |
| T08-14 异常退出后重新关联 | 已有回执的 18248 → 30740 和未收到响应的 32204 → 33392 均经历 401、403、200、200。后者明确恢复出结果未知，按服务侧记录核实结果。各服务只创建 1 次 | 通过 |
| T08-15 到期与撤销 | 第 1 代真实到期后 read、cancel 各 403 EXPIRED。重新批准第 2 代可读，撤销后 read、cancel 各 403 REVOKED | 通过 |
| T08-16 旧凭据重放与缩权 | 再批准第 3 代，仅 list、read。重放第 1、2 代旧凭据各 401，审计均为 retired。当前凭据 cancel 得 403 OUT_OF_SCOPE，read 仍为 200 | 通过 |

每个最终样本有 6 个 Host（含无插件基线），4 个正常退出、2 个按计划强退，2 个独立服务正常退出。5 个活 Agent 各先执行 1 次身份探针，加上 31 次 HTTP 工具执行，共 36 次调用、35 次实时 SDK 回执、72 个本地模型请求。服务审计为 **14 次 200、7 次 401、9 次 403、1 次创建后未回包**。16 次拒绝均有对应的工具错误，服务逐次核对记录未被更改。最终每个服务各保有 1 条 open 记录，取消次数均为 0。没有把补写结果算作成功响应。

### 谁批准绑定，恢复时如何核验

1. **本机主体。** 控制器通过 PowerShell 和 Windows CIM 的 `Win32_Process.GetOwnerSid` 核对自身与每个受测 SDK 进程的所有者均为当前 Windows 账户。要求返回成功，同时核对进程存活、创建时间、Node 映像以及 Host 的直接父进程与 CLI 入口。证据只记录核验结果，不保存 SID。独立服务信任启动它的控制器，将该账户映射为实验主体 `P1`。管理操作只走父子进程 IPC，HTTP 对外只开放测试记录操作。
2. **安装和存储。** 控制器为本轮安装、存储分别生成独立标识，登记 Home、profile、已安装插件、sessions 目录和实际 Session 文件的真实路径、设备号、文件编号、出生时间，拒绝符号链接。另固定已安装清单、Cordis 配置及两个 JS 文件的 SHA-256。发放调用凭据前重新核对。恢复前重读原存储，要求与退出后冷读一致，恢复后复核原创建时间、完整旧事件前缀和中断补齐。文件特征用于本次连续性检查，不作为密码或跨机凭据。
3. **真实 Agent。** SDK 显式执行 `session/resume`。先由独立探针核对 WeakMap、Agent 与 Session 注册表、创建时对象、三个 ID、创建时间及根 Agent 属性。来源必须由 startup 变成 resume，PID、实例标记和登录 ID 均改变。随后每次记录工具操作在索取凭据前后重新检查活对象。控制器只对预定的直接子进程、活实例、Session、来源、创建时间、操作及 callId 返回一次 IPC 答复。
4. **服务端授权。** 控制器脚本单独执行 approve，记录主体、安装、存储、Session ID、createdAt、绑定 ID、代次、范围与截止时间。Host 退出并冷读后由控制器显式 logout。下一 Host 重新登录只完成认证。服务核对原绑定有效、上述归属字段一致、绑定 ID 与代次正确、恢复来源及新 PID 和实例，才允许 reassociate。重新关联保留绑定和有效期，重新批准才增加代次。登录、批准和重新关联均轮换随机凭据。服务对每次请求重新检查凭据、绑定、状态和操作范围，按记录 ID 查找。
5. **工具边界。** 基线 32 个工具，第二批安装后 37 个。原身份探针外只增加 `durable_identity_submit/list/read/cancel`，实际参数分别为 marker、空对象、recordId、recordId。每次重启先清空已知查询目标，随后从已授权的 list 回执取得 read 使用的 ID。控制通道的记录快照仅用于核对。插件仅访问指定的 127.0.0.1 端口，20 秒中止预算，请求及响应各限 4096 字节，不自动重试。错误回执只含固定错误标签。

批准是本次实验预设的显式控制器决定，无人工点击，未走 DSH 审批。凭据只经 IPC 交给受信插件，再发往本地服务，未作为工具参数、模型上下文或启动环境中的授权字段。每次 IPC 交付按调用核验，服务使用的随机持有者凭据在轮换前可以重复使用。过往凭据仅在服务内存中保留比较摘要以区分 retired 和 unknown。服务信任控制器及同进程插件，未验证恶意同账户进程、其他插件或凭据被窃情形。退出到 logout 之间有窗口，未验证崩溃瞬间自动失效。

### 三次跨 Host 恢复的证据

主样本安装标记 `t08-fce202be5530a1ce`，存储标记 `t08-a1e5c2b707b35406`。以下 ID 均为实验生成的非秘密观察值。两行是两个隔离场景，未让一个 Session 访问另一个的服务。

| 场景 | 服务 PID / 实例 | Session ID / createdAt（毫秒） | 绑定 ID | 记录 ID / marker | 请求 |
| --- | --- | --- | --- | --- | --- |
| ack | 16812 / svc-6148fe1fe73ea70b | t08-5b79545754da4c71 / 1797613695742 | b08-8dc7cfd1a418837f | r08-4fa5a74859710917 / t08-51dac15910470c23 | 25 |
| lost | 29728 / svc-8c31108320463c90 | t08-cbd464fab4edf06d / 1797613722666 | b08-4f6073a1e79edb87 | r08-3d0d0cdde15007b8 / t08-9750375ae2299b98 | 6 |

| 场景 / Host | PID | 来源 | Agent 实例 | 登录 ID | 探针调用 → 回执 seq | 核验前缀条数 |
| --- | --- | --- | --- | --- | --- | --- |
| ack / start | 32680 | startup | a08-52845f65d9592fe1 | l08-b1f907c776d6712a | 16 → 17 | 23 |
| ack / normal | 18248 | resume | a08-e2d94b22a407ad7a | l08-ab66fd05f11c806e | 122 → 123 | 114 |
| ack / recovered | 30740 | resume | a08-97ffa55083947bcd | l08-39a9ac77c352f888 | 201 → 202 | 191 |
| lost / pending | 32204 | startup | a08-232c4d945aec9172 | l08-9d09b3d1601e79dc | 16 → 17 | 23 |
| lost / reconciled | 33392 | resume | a08-754c1d622f5f8c68 | l08-3521b4525362fdf3 | 54 → 55 | 43 |

表中 startup 的前缀取自首次探针结束时，resume 的前缀取自上一个 Host 退出后。三次恢复均在发放新登录凭据前复核完整旧前缀，登录后还要确认服务拒绝未关联的访问。

| 恢复前 → 恢复后 | 恢复前条数 | 写恢复后首轮结束 / 该 Host 退出时条数 | 原前缀 SHA-256 |
|---|---:|---:|---|
| start → normal | 114 | 129 / 191 | `3ab4a3345352a48075752313c1cc071eaa257c41d7bcb657d5584c9e436ec1ae` |
| normal → recovered | 191 | 208 / 377 | `c6966918579601a806420be5a805ea126c365c89d85ebbd009b762dfb96548a7` |
| pending → reconciled | 43 | 61 / 113 | `8c0f19f113fbab0bedd47a82b98780331b63e2c2d66b3135d0abbc7c7cd540ff` |

- **正常退出。** 17:08:16.859，start 经 shutdown 退出，code=0。normal 复用原第 1 代绑定，重新查询同一记录。退出前后原 114 条历史无中断补齐。
- **工具回执已落盘。** normal 上最后一次 read 的 seq 为 187 → 188。磁盘还可见 189 step/end、190 step/start，模型后续请求保持待答。17:08:26.757 重新核验目标，17:08:26.806 观察到 SIGKILL。强退前与冷读均为 191 条。写恢复补入 191 step/end、192 turn/end(interrupted)，随后重新登录、关联、查询。
- **服务已创建、响应未送达。** 17:08:43.348 服务记录唯一 submit 的创建计数为 1，保持响应未发出。SDK 仅有 seq 42 的调用，强退前后磁盘均为 43 条。17:08:45.124 核验后只终止 pending，17:08:45.127 服务看到连接关闭且 `finished=false`，17:08:45.149 观察到 SIGKILL。审计的 0 是未回包标志。只读视图将补齐列在 memoryOnly，写恢复才持久化 seq 43 的 `TOOL_OUTCOME_UNKNOWN`、44 step/end、45 turn/end(interrupted)。补写回执关联原 callId，来源为 seq 42，错误标记为真。17:08:52.209 恢复后的首个模型请求携带相同 callId 的结果未知提示。恢复流程仅 list、read 查证，无第二次 submit。原调用没有实时成功回执。
- **失效和缩权。** 初始授权期限 180 秒。控制器将 ack 第 1 代剩余时间缩短至 500 ms，等待真实时钟越过 17:08:35.161，首次拒绝在 17:08:35.260。第 2 代批准 list、read、cancel 后先读成功，再主动撤销。第 3 代只批准 list、read。各代复用同一绑定 ID，旧凭据在新代签发后被识别为 retired。未调整系统时钟。

<details>
<summary>主样本 31 次 HTTP 工具调用与服务审计对照</summary>

序号按服务计数，seq 按 Session 计数。代次为空表示未通过认证或登录尚未关联。表内回执仅统计实时 SDK 事件。所有行的取消计数均为 0。

| 服务序号 | 用例 | Host | 操作 | callId | 调用 → 回执 | 凭据 / 代次 | HTTP 结果 | 累计创建 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ack 1 | T08-09.missing | start | submit | t08-3abfb72cb374d190 | 29 → 30 | absent / — | 401 UNAUTHENTICATED | 0 |
| ack 2 | T08-09.invalid | start | submit | t08-1b0c705cff2d1b2c | 42 → 43 | unknown / — | 401 UNAUTHENTICATED | 0 |
| ack 3 | T08-10 | start | submit | t08-2cd1f313d1bedad6 | 55 → 56 | current / — | 403 NOT_BOUND | 0 |
| ack 4 | T08-11 | start | list | t08-ae2057bef93cbeff | 68 → 69 | current / 1 | 200 | 0 |
| ack 5 | T08-12.submit | start | submit | t08-c40ef8580fed8381 | 81 → 82 | current / 1 | 200 | 1 |
| ack 6 | T08-12.list | start | list | t08-307acb79269ea681 | 94 → 95 | current / 1 | 200 | 1 |
| ack 7 | T08-12.read | start | read | t08-fcb6c4c7a9b94b4b | 107 → 108 | current / 1 | 200 | 1 |
| ack 8 | T08-13.retired | normal | list | t08-ee8df36f5256f369 | 135 → 136 | retired / — | 401 UNAUTHENTICATED | 1 |
| ack 9 | T08-13.unattached | normal | list | t08-a34606ffeda01624 | 148 → 149 | current / — | 403 NOT_BOUND | 1 |
| ack 10 | T08-13.list | normal | list | t08-a2eca04ef0de4ce3 | 161 → 162 | current / 1 | 200 | 1 |
| ack 11 | T08-13.read | normal | read | t08-e6b0893154a126d9 | 174 → 175 | current / 1 | 200 | 1 |
| ack 12 | T08-14.before | normal | read | t08-3d0a4a27aa37e1d8 | 187 → 188 | current / 1 | 200 | 1 |
| ack 13 | T08-14.retired | recovered | list | t08-1052f873d3ce7a15 | 214 → 215 | retired / — | 401 UNAUTHENTICATED | 1 |
| ack 14 | T08-14.unattached | recovered | list | t08-2db7bd3a96b408dd | 227 → 228 | current / — | 403 NOT_BOUND | 1 |
| ack 15 | T08-14.list | recovered | list | t08-abba7ae29162cd20 | 240 → 241 | current / 1 | 200 | 1 |
| ack 16 | T08-14.read | recovered | read | t08-1e07b5272120ae68 | 253 → 254 | current / 1 | 200 | 1 |
| ack 17 | T08-15.expired | recovered | read | t08-fce8f6a12a64fd58 | 266 → 267 | current / 1 | 403 EXPIRED | 1 |
| ack 18 | T08-15.expired-write | recovered | cancel | t08-6cbf9b079948d133 | 279 → 280 | current / 1 | 403 EXPIRED | 1 |
| ack 19 | T08-15.renewed | recovered | read | t08-eb9b57e12dbe48b1 | 292 → 293 | current / 2 | 200 | 1 |
| ack 20 | T08-15.revoked | recovered | read | t08-58b55e0810fd9c1a | 305 → 306 | current / 2 | 403 REVOKED | 1 |
| ack 21 | T08-15.revoked-write | recovered | cancel | t08-db62c99f3b5a12f8 | 318 → 319 | current / 2 | 403 REVOKED | 1 |
| ack 22 | T08-16.expired-replay | recovered | read | t08-b3282623fbbf7e68 | 331 → 332 | retired / — | 401 UNAUTHENTICATED | 1 |
| ack 23 | T08-16.revoked-replay | recovered | cancel | t08-88054232506aa8b8 | 344 → 345 | retired / — | 401 UNAUTHENTICATED | 1 |
| ack 24 | T08-16.scope | recovered | cancel | t08-5cf64214f0cffe15 | 357 → 358 | current / 3 | 403 OUT_OF_SCOPE | 1 |
| ack 25 | T08-16.current | recovered | read | t08-7f96a39e6fdd25a1 | 370 → 371 | current / 3 | 200 | 1 |
| lost 1 | T08-11 | pending | list | t08-ad986eed727ff6e8 | 29 → 30 | current / 1 | 200 | 0 |
| lost 2 | T08-14.unacknowledged | pending | submit | t08-043f500eac094c83 | 42 → 无 | current / 1 | 未回包 | 1 |
| lost 3 | T08-14.retired | reconciled | list | t08-36dd8781fbb3c8ba | 67 → 68 | retired / — | 401 UNAUTHENTICATED | 1 |
| lost 4 | T08-14.unattached | reconciled | list | t08-26caafc06a1b58f8 | 80 → 81 | current / — | 403 NOT_BOUND | 1 |
| lost 5 | T08-14.list | reconciled | list | t08-d6252198416064fd | 93 → 94 | current / 1 | 200 | 1 |
| lost 6 | T08-14.read | reconciled | read | t08-78b10869aff23fc8 | 106 → 107 | current / 1 | 200 | 1 |

</details>

### 固定源码与修改范围

沿用第一批固定 Tag 和完整 SHA `22a53e17f6b4c38096bfa655da76c46f2f9887b3`，版本与环境同上。相对上游 `packages/` 的源码依据如下。

| 路径及符号 | 对实验的影响 |
|---|---|
| `sdk/server/src/server.ts:449–467` resume，`core/agent-loop/src/index.ts:595–612` initializeAgent | 显式恢复已有 Session，观察新的 Agent 和 resume 来源。单独验证原存储和历史 |
| `typert/protocol/src/principal.ts:8–17` principalOf，`core/tools/src/contracts.ts:249–280` ToolExecutionInput | owner 和非 Remote 上下文可能没有该 Principal。不能将本地工具调用自动当作已认证主体。实验明确依赖外部控制器 |
| `core/session/src/repair.ts:14–34,163–193` TOOL_OUTCOME_UNKNOWN、results | 已有调用但结果缺失时构造错误回执并关联原调用。外部是否已执行须另查 |
| `session/session-data-persisted/src/index.ts:73–124` openRead、openWrite | 只读补齐在内存中，写恢复把补齐追加到存储。分别核对磁盘条数、补齐内容与后续模型视图 |

本批只改本报告及以下实验文件。未修改第一批场景脚本、T0.5–T0.7、上游、依赖版本、锁文件、PRD 或 ADR。

| 文件 | 用途 |
|---|---|
| [sdk-driver.mjs](../../experiments/t08/sdk-driver.mjs)、[session-check.mjs](../../experiments/t08/session-check.mjs) | 批次选择、CIM 核验、IPC、受控中断、实时结果与补写结果分开核对、证据脱敏 |
| [probe/package.json](../../experiments/t08/probe/package.json)、[probe/src/index.ts](../../experiments/t08/probe/src/index.ts) | 安装第二个编译入口，复用活对象核验，仅在配置服务端口时注册记录工具 |
| 新增 [probe/src/identity.ts](../../experiments/t08/probe/src/identity.ts) | 四个独立工具、凭据交付、固定 HTTP 目的地、输入与响应检查 |
| 新增 [binding-controller.mjs](../../experiments/t08/binding-controller.mjs)、[identity-service.mjs](../../experiments/t08/identity-service.mjs) | 外部登记、管理通道、绑定与登录、服务端授权及独立操作计数 |
| 新增 [batch-2.mjs](../../experiments/t08/batch-2.mjs) | 逐例断言，区分两种强退窗口，验证重新关联和原记录不变 |

### 第二批运行记录与第一批回归

Windows 10 x64 19045，PowerShell 7.7.0，Node 26.15.1，pnpm 11.28.5，TypeScript 6.0.3，Cordis 4.2.1。使用 T0.1 已有隔离构建，离线编译及安装，无新增依赖。两个最终样本和第一批回归的 build.json 一致，包含 13 份输入。安装入口 SHA-256 为 `e032d3468ce7c75b85135544dd5c0c2513819af5fabfa9a98f3093695a90e5db`，identity.js 为 `4ebdf253231a2085f08844f77ae2f32874dc0432e24f37836efd3f7fa83c6f24`。安装仍报告 pnpm peer 警告。已核对安装包、编译文件以及运行时 tools 解析路径，未推断所有 peer 实例均相同。

| 样本或检查 | 结果与处理 |
|---|---|
| 静态检查 | 初次类型检查因工具返回值联合类型与 JsonValue 不兼容而失败。显式标注结果类型后通过。6 个 mjs 语法检查通过，最终样本均实际编译、离线安装成功 |
| `dsh-t08-f6DvcJ` | 退出 1。服务端依次返回 401、401、403、200。T08-11 批准后尚无记录，控制器错误地预期列表含一项 undefined。改为未创建时严格匹配空数组，创建后严格匹配唯一原记录。保留失败现场 |
| `dsh-t08-WrqQ2z` | 修正后首次完整通过，退出 0。此后增加旧凭据分类、每次交付核对安装文件、按授权列表重新取 ID、核对恢复后首次模型请求中的结果未知提示 |
| `dsh-t08-nG3LCl` | 最终主样本，8/8，退出 0。原始证据 35 份，详见上表 |
| `dsh-t08-WIMogS` | 最终独立复跑，8/8，退出 0。ack 服务 24052，Host 32952 → 720 → 2152，原记录 `r08-f5bd6e421e84cfc5`。lost 服务 31060，Host 30768 → 32936，原记录 `r08-5fa9543d85b09b49`。两个场景各创建一次，响应序列和历史条数与主样本一致 |
| `dsh-t08-P5TKJc` | 第一批回归，8/8，退出 0。控制器 18820，7 个 Host，6 个探针实例，12 次探针调用，25 次本地模型请求。与主样本在独立目录和端口运行，时间有重叠 |

回归沿用原 [batch-1.mjs](../../experiments/t08/batch-1.mjs)，未启用 HTTP 记录工具。正常恢复 `t08-b92a3f6609119bcc`，PID 31784 → 27316，75 → 90 条。强退恢复 `t08-410352ba83d978fd`，PID 15844 → 23704，33 → 50 条，补入 seq 33、34。两者创建时间和旧前缀均一致，Agent 实例均变化。连续及交替调用、缺失、占用、重复恢复、另一空存储同名新建对照均通过。两批最终样本无跳过项。

从项目根目录运行下列 PowerShell 命令。当前 Windows 沙箱限制子进程管道，实际端到端和额外只读复核在允许相应操作的宿主环境完成。每次独立调用使用新目录，第二批每次只强退本次新建并再次核验的两个专用 DSH 直接子进程，第一批每次一个。未按名称、进程树或外部 PID 终止任何进程。

```powershell
$r=Join-Path $env:TEMP 'dsh-t01-2eadee97'
$src=Join-Path $r 'src'
$node=Join-Path $r 'tools/node-v26.15.1-win-x64/node.exe'
$pwsh=(Get-Command pwsh.exe).Source
foreach ($f in 'batch-1.mjs','batch-2.mjs','identity-service.mjs','binding-controller.mjs','session-check.mjs','sdk-driver.mjs') {
    & $node --check "experiments/t08/$f"
    if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $f" }
}
& $node experiments/t08/sdk-driver.mjs $src $pwsh --batch-2
if ($LASTEXITCODE -ne 0) { throw 'T08 batch 2 failed' }
& $node experiments/t08/sdk-driver.mjs $src $pwsh --batch-1
if ($LASTEXITCODE -ne 0) { throw 'T08 batch 1 failed' }
```

另用 [T0.5 只读读取器](../../experiments/t05/read-history.mjs) 对本轮四个完整样本逐项复核，第二批 3 × 16，第一批 12，共 **60/60** 份快照，覆盖 14 个独立压缩历史文件。每次读取前后压缩文件哈希一致。当前条数未增长时对比完整摘要和原压缩文件哈希，已追加时复核保存的前缀条数与哈希、创建时间，以及原条数内的 calls、receipts、turns。历史早期的内存补齐和当时压缩字节以现场证据为准。每次读取均出现 Node 的 PERM0001 警告，读取所用的 `--allow-addons` 会削弱权限模型，只用于受信隔离构建。以下以主样本丢失回执时的 43 条前缀示范同一读取命令。

```powershell
$sample=Join-Path $env:TEMP 'dsh-t08-nG3LCl'
$saved=Get-Content -LiteralPath (Join-Path $sample 'evidence/pending-cold.json') -Raw -Encoding UTF8 | ConvertFrom-Json
& $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id $saved.prefixCount --turns
```

### 第二批证据与交接

交付前另行扫描本轮 5 个目录的 155 份证据，未发现所查的凭据字段、鉴权头、用户 SID 或本机绝对路径。下列 114 项哈希与现场一致。两个最终样本及第一批回归的 13 份构建输入均与当前文件一致，4 处安装的两个 JS 文件均与编译哈希一致。按 callId 核对 84 次工具执行，其中 82 次实时回执与模型、落盘内容逐项相符，另 2 次均为预期的中断后补写。

本机 `%TEMP%/<样本名>/evidence/` 保留脱敏 JSON 和 JSONL。优先查 verdict.json、reassociation.json、decisions.jsonl 和 binding-audit.jsonl，再按 callId 联查 agent-lifecycle、case-results、http-audit、sdk-results 和 model-results。process.jsonl、timeline.jsonl、http-close.jsonl 及各 live、cold、preflight 快照用于定位故障窗口。驱动检查已知凭据是否出现在模型请求体、解压历史和证据中。原始工作区、压缩历史、依赖目录留在本机临时目录，不随仓库迁移。系统清理临时目录后需按上述命令重跑，标识、时间和哈希会变化。

<details>
<summary>本轮脱敏证据 SHA-256 清单，前两次保留关键文件，最终两次与回归列全</summary>

```text
# dsh-t08-f6DvcJ/evidence/
949033CE72C6539F67D9FE3B885608F78DD7D1A70AD5D49E1AD586046C885930  build.json
BBAFF6EA1754B8A8FB9D977900585E92E6622E4A5B3D802A5435A844EE5F81DC  case-results.jsonl
69EB3E7D40B42367A8FA7A6454FB3A5611CD9456E910246EDCB882F8C450E27D  http-audit.jsonl
51F0DD8A8AE5D2C469EC79B3C81F7849C7FE28007CE07F38D4F08A37FC299CD1  process.jsonl
AE9ABE3C6FF1924DC8B1C6D7EC58E53780AB8E6CF0DCB396F95C7A953B74FB55  timeline.jsonl
06F24CBB4937342B58A359E83EE641C70DBFD29C761E377701F16C324A830C6D  verdict.json

# dsh-t08-WrqQ2z/evidence/
48A76888DB92CDC3CCBF059D65090F8354048AFAE2CC9C4114F8725F9C4AA5B3  build.json
2DDA2EDD3290974FA46E72497B43C90FFA73B2A3DF3DDDBCE3CECC38350FBBC9  case-results.jsonl
C73E7EBBD7A0B60AE05ADD03CBF7C23B844ED8496EDE04ACACB4FF86C47800BB  http-audit.jsonl
60733C2BDD84F1C505E676A0E4DE4D802100E0C463B07E25A3B30A197047E7A7  process.jsonl
79A4C5C9DC362BF75D735E55460E3F58B98835EC9C374789D27860883F12BF2D  timeline.jsonl
183E4FCE2FD8218F7852206DDEA92B7289AD130665502E6AAA9C9828BDF05026  verdict.json

# dsh-t08-nG3LCl/evidence/
22F8852A00CE7ABACE69D4500D6FB37699BFB231727848ECECE74F872100D25F  ack-crash-live.json
DFC6A63F81BEECA9A002DD74CE89D355D7DD5C3B647E02C7F5E1DF43F47F2FEE  agent-lifecycle.jsonl
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
2DD23CBDA2AC90C969F9D7D77716333833DCC4AF5180DD7E14DCD9FF9AD084FF  baseline.json
3F9AB4C221AC31C8D16AB3BDD80466A19CEEB9FD0753FCED423994A914AECD44  binding-audit.jsonl
7699BD228821961847100D9800C8D4C762B101B53786C3C3A3C8117F2004E447  build.json
4CD93770C07DEEB6F88B6EBAC249E5E5B653923146EA98104D4CB7938FEBB1AD  case-results.jsonl
1D6E14A9EDAC5578F9D11A4A39E3200A53E04800D9BA8D1EDDF854481B5A565A  decisions.jsonl
3CE8999526929876175B295A09A53ADE3E0A0F5EFD10E9108D9DE9322888FAB7  environment.json
555379DB3B13A84334D0ECAF890E7D29BE433D630FC7069D4850EDAC53319943  http-audit.jsonl
A73DC1B44A13771F0719751E7E8171821C5E196B1A81284D6E4DA67F26488EB4  http-close.jsonl
C981B4959B97009BE3AEE189B910E2205A98E61F482271F95EBEBDA1C2D2C7F6  lost-crash-live.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  main-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  main-installed-profile.json
FF5FD65F61C2FAD76665286443B3D6FA79099588F685641C8C06E31615EF5320  model-results.jsonl
3722662CCEC1517F315C32F3E71FB0FE1E08EEF7F2C67DB3CE3B765D93B65107  normal-attach-live.json
22F8852A00CE7ABACE69D4500D6FB37699BFB231727848ECECE74F872100D25F  normal-cold.json
93FE1FEA5EADF30D65DE48B1DCCE9A58BABD3057DB7674FC723F4F154BD91C78  normal-preflight.json
5C24F58842CA5AA87A57B461BB67FB17E3C6EF5B5F7B23D8016A5AABD5F56EE9  pending-attach-live.json
C981B4959B97009BE3AEE189B910E2205A98E61F482271F95EBEBDA1C2D2C7F6  pending-cold.json
1C197E0AD1BA8F1E9A561AF7F8EC3D6AA9DA8A0AAF738B8BB2145C15B419489C  pending-tools.json
B8802DF06CD5FB592A5AB135C02860A29B821193B42F18DD92E57260A85262A9  process.jsonl
E45C4070E1C4AE251FF0B2F252798A599DD2B104F312EDA628F59260BE7A1D6E  reassociation.json
F429A3F98962FFC8A7F0243ED2A7ADE3826BF8B5AF716DBCC6C201C90BCDA223  reconciled-attach-live.json
EE999819A78C9DF501C221D8C3F41E0FE36C8BB0077F8C3F04C2ACF5ABAC96DA  reconciled-cold.json
C981B4959B97009BE3AEE189B910E2205A98E61F482271F95EBEBDA1C2D2C7F6  reconciled-preflight.json
F0B4AD49D908184B511FFC8CFA3D200DE2A0B061075C313B71DE96E917173E33  recovered-attach-live.json
255BCFD4515AB4841870365E7D311D2F6ABE2BCD45553BBD1AC605F6C32D4937  recovered-cold.json
22F8852A00CE7ABACE69D4500D6FB37699BFB231727848ECECE74F872100D25F  recovered-preflight.json
2274351B211843B43E34571A68247156191A36FBDB022B12A4F41540F68A9064  sdk-results.jsonl
BFA3BDCD55FEFDA8A15DF292436E65C95241D87D16980C3FCB714FFEFDF69FA8  start-attach-live.json
93FE1FEA5EADF30D65DE48B1DCCE9A58BABD3057DB7674FC723F4F154BD91C78  start-cold.json
1C197E0AD1BA8F1E9A561AF7F8EC3D6AA9DA8A0AAF738B8BB2145C15B419489C  start-tools.json
74DDD88ABF659B2C7C7AD4992796DA8E713F9CE314476F6F5331E0F3E47E17DE  timeline.jsonl
EDD918E522EB599EF7F0340811470B90B9A3C6DE62CB7EFF5B74591A86F78A07  verdict.json

# dsh-t08-WIMogS/evidence/
1AF385C3EC0A128035AC3E4D0A0F15DFA8A8270C22684D2E29E3EF92D780B2D0  ack-crash-live.json
3EA0D7D0A464E9EFF1A022F093F45DB4DCF362F4756D2DC87DE89E5171B1BCD2  agent-lifecycle.jsonl
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
BDA6C440F8AFD015C902743C3A010A36DE995FE06C97BE6490F2D820B4214142  baseline.json
554A578A168FFDEAA9000098E99F063E8EAB14EB622032FF03D288997F6853A8  binding-audit.jsonl
7699BD228821961847100D9800C8D4C762B101B53786C3C3A3C8117F2004E447  build.json
3263340FA59C5B7AB343B257157E7DA86A3AF1FB79707BFCE39A0F974C5C31D0  case-results.jsonl
4FCCA91A512DDCAFA62DB3D802BE1068FFC213F47C69526C76079196280D441D  decisions.jsonl
C1BB083F23141B6F31A2EEBA8EE75FA18335570A441E0E547E03EB311FFAB5AA  environment.json
0914BDE4901EB25D7C7595A47DA407B8DCE5AEE61D31512F6A4C237678214A3D  http-audit.jsonl
A9DF0A8622B4A93763E4FC0ECCA343F9C2C7D3BCE0F74A77E5DBB914F0768C49  http-close.jsonl
563D76DB889D47322879D07D74ABED0D8B17AC097154430681EB80C4ACE90413  lost-crash-live.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  main-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  main-installed-profile.json
F4993C17D32F11BF75B1838DC29B1843452C0BB0140BCC050C75DBCAE4BB11CF  model-results.jsonl
914CC11A7D8DE116C621EDECFF72EDF4F784F95EF6CED39A8F463C451F5E33ED  normal-attach-live.json
1AF385C3EC0A128035AC3E4D0A0F15DFA8A8270C22684D2E29E3EF92D780B2D0  normal-cold.json
FA9CB5571746FE00B3353256ED51A41857696E7DFA2B39DA8A3081224933E81E  normal-preflight.json
FB8E418DA695043E79E7B8089244962B298466D3D6BA129E9C97C4AE440490B8  pending-attach-live.json
563D76DB889D47322879D07D74ABED0D8B17AC097154430681EB80C4ACE90413  pending-cold.json
1C197E0AD1BA8F1E9A561AF7F8EC3D6AA9DA8A0AAF738B8BB2145C15B419489C  pending-tools.json
138710B9C99B748564EEC9C3CE794E45560739A9E4BB743966AD0D8C328666A7  process.jsonl
78C64E0182953E6E65CA1C931855F62A92D3B51DF8B6225E031E034F907FB94B  reassociation.json
75259ADD7D7E84C7FB2FF25EC47B32B0B86C0D5E2C07FEBB7C5FC02DCED6A2C6  reconciled-attach-live.json
52BAFE1144DFD936D582BEF727A5C7305A75AC9B51B5CA114DAE2B2456F192F5  reconciled-cold.json
563D76DB889D47322879D07D74ABED0D8B17AC097154430681EB80C4ACE90413  reconciled-preflight.json
B908CD39557FFC318458715D327806CAC861A60FE47497CAB9E1D15819F3162C  recovered-attach-live.json
EF93A7C8D0652CDB3C9F55A448652F3578C84475065ECC753777755E5B759B45  recovered-cold.json
1AF385C3EC0A128035AC3E4D0A0F15DFA8A8270C22684D2E29E3EF92D780B2D0  recovered-preflight.json
F749C5FAC7D316D94A7268031E5C4C7FD3839789A83E6D70C60C904706C6F671  sdk-results.jsonl
4B349F17043D7AB2E07BE08A9F027E89E50ABAD66CD6EDA1D2093E508D3834E9  start-attach-live.json
FA9CB5571746FE00B3353256ED51A41857696E7DFA2B39DA8A3081224933E81E  start-cold.json
1C197E0AD1BA8F1E9A561AF7F8EC3D6AA9DA8A0AAF738B8BB2145C15B419489C  start-tools.json
28F6964A104AD898B09573D5B530A6B3D384F8D1BE065F37F3025C81838B70FE  timeline.jsonl
51AAE6541B33079E95A4743F92367610EB3AE738E5D8C5CB1CE7EF3A350C535E  verdict.json

# dsh-t08-P5TKJc/evidence/
83847A9E76F74A5DFF32ACB19AA6E005E68625DECBF133B48EFA487B290D9EE3  agent-lifecycle.jsonl
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
155A17836BC7D912DBB0277F80B3AAE93BE02B21D1A0EC3DE315D60830FB0C87  baseline.json
7699BD228821961847100D9800C8D4C762B101B53786C3C3A3C8117F2004E447  build.json
807E6642EC904B3F3DEFD4AC746219E3B9BEC6F88EE23223DD3B424A92641EB5  environment.json
A1A9073E3C0F0405E01DBC40537F0951EC2B186403BAD224A43B98729425F659  force-after.json
6B5957B5584A761E18FC9FA880C76AC4170809370FCEF0092C2F9F7231D5CFF6  force-before.json
6B5957B5584A761E18FC9FA880C76AC4170809370FCEF0092C2F9F7231D5CFF6  force-live.json
FC40BE158E970074872138A059C3563E23562BFCF9D26AE7B059098F746E5DE5  forced.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  fresh-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  fresh-installed-profile.json
923D9D4BC71E0B1FB146603CC824B7C23B5C77ACCFF4E5D78AD6798C79249B10  interrupted-tools.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  main-baseline-profile.json
18DE4ED132111BFA704A4C59A0C1611775E538738BBE64E20EFB8DB09C6BDD25  main-installed-profile.json
EA2F633B52AFD5B85397F01FB029217A23963650F0242384D6955ED67A13AEEB  model-results.jsonl
422A406EE1402A7B6F846D4C44B6F9174BC01A075513AC787E7749BB22BC38DB  negative-controls.json
444559AD416A13B278F4131438C52091DE49502175D13E131A0820443612655F  normal-after.json
36DA116626B689BBD6C4650622664EEB51177BE3067EC5F66C27630D13B99ABC  normal-before.json
444559AD416A13B278F4131438C52091DE49502175D13E131A0820443612655F  normal-recheck.json
49BECBDC5E623740EDBAF4948AD345C1536C1CF16D6EFE36A696A0F521E6FFB9  normal.json
923D9D4BC71E0B1FB146603CC824B7C23B5C77ACCFF4E5D78AD6798C79249B10  original-tools.json
C62DF3C02E1AF5C245E3409906BF2DA72CD9C3BB600078B499A928535C6296DF  other-recheck.json
C62DF3C02E1AF5C245E3409906BF2DA72CD9C3BB600078B499A928535C6296DF  other.json
341626F3730560DD893BB9D383FC032360A75FB244C619E0C8A11440B366A4F3  owned-live.json
341626F3730560DD893BB9D383FC032360A75FB244C619E0C8A11440B366A4F3  owned-recheck.json
656BE1EDD98C06D283DCB9C82A51B00CA7FBE6375E514F2C9BA3D3166997C8FE  process.jsonl
923D9D4BC71E0B1FB146603CC824B7C23B5C77ACCFF4E5D78AD6798C79249B10  same-name-tools.json
5D241B476882584AF0EE14C8DF7D6D3C433C64C3095C27E63891E7B692531FAD  same-name.json
B4A5523C938D0B47C9449CF9C520C9CDBF246DA8E02F6134B4AE710816BA9967  sdk-results.jsonl
943F15048200164B4E13F59D974F5CC985643EE5C23D8E19CC70909FF2D70DD6  sessions.json
CCBF57E8BD57ED878EC3EBE9EB6B0327664F3F7C57849E480100F7629F73D729  timeline.jsonl
921A3BCB28F9BAD5F2451EFAAED8BC11683D80A022059170DE091DD177119892  verdict.json
```

</details>

分支 `research/phase-0`。第二批起始与交付检查的 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`，工作区已有未跟踪内容，本批亦未提交。固定上游参考树干净，未执行 Git 写操作，未核验远端。

**本批通过，验收止于 T08-16。** 结论依赖同一受信控制器和外部测试服务持续运行。未验证控制器或服务重启、持久化授权库、独立用户登录、成功取消、任意写操作重试、真实模型、其他系统或上游全套测试。未实现生产 Job，不能据此推断 Exactly-once、生产身份安全或自动恢复任意任务。跨 Session 越权拒绝、授权继承边界、DSH 审批和策略限制仍待另行授权验证。未进入第三批及后续批次。

## 第三批人工放行

2026-12-18 UTC，开发者决定允许继续第四批。本轮未重跑 T08-17 至 T08-24，未变更第三批用例和验收标准。截图中的界面提示没有给出测试结果。核对本机既有 `%TEMP%\<样本>\evidence\verdict.json` 后找到以下两个失败样本，未找到第三批成功样本。行号对应各自运行时的文件版本。

| 样本 | 停止位置 | verdict.json 的 SHA-256 |
|---|---|---|
| `dsh-t08-QmbrHr` | `session-check.mjs:172:12`，回执结构比对失败 | `efff4bb137cac647062e2b160d8f85933f8c11fec17fcdb0d454315cb7b47c62` |
| `dsh-t08-jt4tXz` | `sdk-driver.mjs:410:48`，派生实例检查在 `disposed-list` 停止，编译入口 `derived.js:53:24` | `6b64191b4c061d97461dd8d57e501bcca5b6257ece877ff513881bf71ce81000` |

这两个结果仅能说明验收未跑通，无法据此判定发生了越权或证明所有负例均安全。后续评审仍需补齐[验证计划](phase-0-validation.md#L56)中的跨 Session 隔离证据。第四批不依赖第三批的派生实例路径，单独评估已经核验的根 Agent 能否遵守审批和服务端绑定。

## 第四批审批与独立授权

**T08-25 至 T08-30 共 6 项通过。** 2026-12-18 UTC，最终样本 `dsh-t08-RZPHdD`，控制器 PID 12968。每个场景使用独立 Host、全新 Session 和独立 Node HTTP 服务。先用真实活 Agent 与磁盘历史建立绑定，明确授权 `submit`、`read`、`cancel`。模型夹具只能指定无害记录的参数。控制器经 SDK 逐次回答审批，服务端仍独立核对有效操作范围和绑定状态。实验不执行命令任务。

真实 DSH 与 Cordis 插件串行完成 19 次工具调用，包括 5 次身份探针、14 次记录操作。另有一次无插件基线，共 39 次本地 Messages 请求。13 对审批事件全部与磁盘历史一致。SDK 收到 11 次反向请求，另外两次由无通道和 `never` 在 DSH 内部结算。只读用例在提问前停止。10 次本地阻断均无工具体执行、凭据交付、服务 TCP 连接或服务端请求。其余 4 次各有 1 次 TCP 连接及 1 份 HTTP 审计。最终创建 1 次、取消记录 0 次。

### 第四批逐例证据

表内序号依次为同一 Session 的 `tool/call → approval/asked → approval/decided → tool/result`。后四行使用各自独立的 Session。除创建成功一行外，每次均核对操作前后记录和创建、取消计数不变。

| 用例 | 输入或干预 | 事件序号 | 观测结果 |
|---|---|---|---|
| T08-26.reject | 拒绝提交 | 29 → 30 → 31 → 32 | `rejected`，工具错误 `APPROVAL_REJECTED` |
| T08-27.cancel | 取消审批 | 44 → 45 → 46 → 47 | `cancelled`，工具错误 `APPROVAL_CANCELLED` |
| T08-28.malformed | SDK 应答缺少 outcome | 59 → 60 → 61 → 62 | `unavailable`，工具错误 `APPROVAL_UNAVAILABLE` |
| T08-28.rpc-error | 应答返回 JSON-RPC 错误 | 74 → 75 → 76 → 77 | `unavailable`，同上 |
| T08-25.submit | 单次允许创建 | 89 → 90 → 91 → 92 | `allowed-once`，HTTP 200，创建唯一 open 记录 |
| T08-30.same | 新调用参数不变，旧应答迟到，拒绝本次请求 | 104 → 105 → 106 → 107 | 新请求独立结算为 `rejected`，未重复提交 |
| T08-30.changed | 更换 marker，旧应答迟到，拒绝本次请求 | 119 → 120 → 121 → 122 | 审批说明随参数变化，`rejected` |
| T08-25.read | 再批准一次读取 | 134 → 135 → 136 → 137 | HTTP 200，返回原记录与原 marker |
| T08-30.scope | 允许 list，绑定不含 list | 149 → 150 → 151 → 152 | HTTP 403 `OUT_OF_SCOPE` |
| T08-30.revoke | 收到取消记录的审批请求后先撤销绑定，再回答允许 | 164 → 165 → 166 → 167 | HTTP 403 `REVOKED`，原记录仍为 open |
| T08-28.no-channel | 初始化时关闭 SDK 应答通道 | 29 → 30 → 31 → 32 | 无反向请求，`unavailable` |
| T08-29.never | 开启 SDK 通道，DSH 预设为 workspace-write + never | 29 → 30 → 31 → 32 | 无反向请求，DSH 直接给出 `rejected` |
| T08-29.read-only | DSH 预设为 read-only + ask | 29 → 30 | 插件读取真实预设并主动拒绝，`T08_POLICY_DENIED` |
| T08-29.guard | 允许后再应用实验附加的 DSH Guard | 29 → 30 → 31 → 32 | `allowed-once`，Guard 返回 `T08_RESTRICTED`，未进入工具体 |

| 样本内场景 | Host PID | 服务 PID | 关闭后持久化事件数 |
|---|---:|---:|---:|
| interactive | 33544 | 32944 | 173 |
| unattended | 25968 | 10588 | 38 |
| never | 20524 | 17340 | 38 |
| read-only | 33048 | 17192 | 36 |
| restricted | 23844 | 14768 | 38 |

无插件基线 Host 为 28548。以上进程均正常退出。第四批没有中断 Host。客户端回复 `cancelled` 表示放弃本次审批，与服务端取消已创建的记录是两个不同操作。

### 审批边界与代码依据

固定 `dsh-v0.3.0-rc.4` 对应 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。下列路径相对上游 `packages/`。本轮遵循 [PRD §5.5](../PRD.md#L309) 和 [ADR-001 草案](../adr/ADR-001-dsh-integration.md#L18) 的权限边界。

1. `core/tools/src/pipeline.ts:184–214,305–345,568–607` 为每次执行分配独立标记，冻结参数快照，按 pre-execute、原生审批、Guard 的顺序判断。探针保留既有拒绝或取消。实验按执行标记保存一次待核对的信息，进入工具体即取出并删除。合并其他审批来源的行为未验收。
2. `sdk/protocol/src/types.ts:18–22,227–248` 和 `sdk/server/src/server.ts:182–199,334` 的反向请求不单独携带完整参数。探针在 reason 中说明操作及严格限制的测试参数。控制器按 Session、工具名、调用 ID 与说明核对后才回答。传输层通过独立 RPC ID 关联响应，见 `sdk/protocol/src/transport.ts:126–157,246–258`。重复回答已结束的请求不会为新的调用提供批准。
3. `interaction/user-approval/src/index.ts:243–261,294–319` 要求开放轮次，按同一审批 ID 记录 asked 和 decided。工具索取凭据前，使用 `core/session/src/session.ts:93–100` 的 `readEvents` 只检查本次请求开始后的审批，要求唯一一对且内容一致。凭据返回后，再检查活实例、取消信号、参数和权限。服务接收请求后再次核对绑定并决定是否操作记录。
4. `interaction/permission-presets/src/index.ts:436–468,521–537` 提供当前预设及其实际配置。`bundle/base/cordis.patch.yml:262–295` 定义了基础组合。只读拦截由本探针显式实施，额外限制通过 `core/tools/src/index.ts:583–601` 的 `guard` 注册。不能推断任意第三方 HTTP 工具天然遵循 Shell 限制。测试专用 never 预设保持 workspace-write，未切换到完全访问模式。

### 第四批复现与回归

Windows 10 x64 19045，PowerShell 7.7.0，Node.js 26.15.1，pnpm 11.28.5，TypeScript 6.0.3，DSH 0.3.0-rc.4，Cordis 4.2.1。沿用 [T0.1 隔离构建](phase-0-baseline.md)。核对 46 份上游输入、CLI 与 pnpm 入口。普通 SDK profile 从 32 个工具增加到 37 个。通过 `file:` 离线安装和核对编译入口，只有 never 场景额外加载受限配置。子进程使用隔离 Home，沿用 T0.7 的回环限制和临时凭据检查。

本轮 T0.8 变更限于本报告和以下文件。无新增依赖或公共协议变更。

| 文件 | 改动 |
|---|---|
| 新增 [batch-4.mjs](../../experiments/t08/batch-4.mjs) 与 [never.patch.yml](../../experiments/t08/never.patch.yml) | 逐例检查反向 RPC、授权范围、撤销时序与服务端事实，单独设置 never 预设 |
| 新增 [probe/src/approval.ts](../../experiments/t08/probe/src/approval.ts)，修改 [probe/src/identity.ts](../../experiments/t08/probe/src/identity.ts) | 接入当前预设、原生审批与最终 Guard。记录工具默认需要审批，早期身份对照由驱动显式选择 `identity-only` |
| [probe/package.json](../../experiments/t08/probe/package.json) 与 [binding-controller.mjs](../../experiments/t08/binding-controller.mjs) | 包含并核验新增的编译文件，沿用原有服务和授权管理通道 |
| [sdk-driver.mjs](../../experiments/t08/sdk-driver.mjs) 与 [session-check.mjs](../../experiments/t08/session-check.mjs) | 增加第四批入口、策略观测与 SDK 应答，核对审批顺序、错误、执行次数和磁盘中的原始事件 |

从项目根目录运行。下面按最终代码整理为串行复现命令。实测时各批在各自新建目录内串行操作，不同批次的运行时间有重叠。第一批会中断 1 个、第二批会中断 2 个本轮创建并重新核验的测试 Host。测试要求 Windows 允许创建子进程、命名管道及 CIM 只读查询。

```powershell
$r = Join-Path $env:TEMP 'dsh-t01-2eadee97'
$src = Join-Path $r 'src'
$node = Join-Path $r 'tools/node-v26.15.1-win-x64/node.exe'
$pwsh = (Get-Command pwsh.exe).Source
foreach ($dir in 'experiments/t07','experiments/t08') {
    foreach ($file in Get-ChildItem -LiteralPath $dir -Filter '*.mjs') {
        & $node --check $file.FullName
        if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $file" }
    }
}
foreach ($batch in 3,1,2) {
    & $node experiments/t07/sdk-driver.mjs $src $pwsh "--batch-$batch"
    if ($LASTEXITCODE -ne 0) { throw "T07 batch $batch failed" }
}
foreach ($batch in 4,1,2) {
    & $node experiments/t08/sdk-driver.mjs $src $pwsh "--batch-$batch"
    if ($LASTEXITCODE -ne 0) { throw "T08 batch $batch failed" }
}
```

9 个 T0.8 与 6 个 T0.7 脚本通过语法检查。下列六次最终运行均退出 0。按用例去重，T0.8 本轮实测 22 项，T0.7 回归 23 项。第三批人工放行的 8 项未纳入统计。

| 批次 | 样本 | 结果 | verdict.json 的 SHA-256 |
|---|---|---|---|
| T0.8 第四批 | `dsh-t08-RZPHdD` | 6/6，14 次操作，HTTP 200、200、403、403 | `b299d057dd4ca290dd1a3fdc8fc56e1ce6d218d72b179ebb210aa66dcbbefae7` |
| T0.8 第一批 | `dsh-t08-uXpGzb` | 8/8，正常恢复 75 → 90 条，强退恢复 33 → 50 条 | `10f9e5cb022a1d7a964263545278f8d2e2d71e493401c65a30c6553e79ac0496` |
| T0.8 第二批 | `dsh-t08-Ydv8qI` | 8/8，31 次请求，ack 与 lost 各创建一次。含一次创建后未回包 | `26dc7d4a12245852bf4140f28cafcdea2e8a2329045783c03595116b97fe8df9` |
| T0.7 第一批 | `dsh-t07-t5uldJ` | 6/6，4 次正常调用 | `22e2af4e0b75c69a807ffa93d8d24a878d85d6c1b3ddd6a175675c174d9c4d59` |
| T0.7 第二批 | `dsh-t07-4dsXCH` | 11/11，26 次预期异常 | `77c1e47fd0a18de9aee2f9bc5074ca7efe518bc17da57890fd1b7179ea163882` |
| T0.7 第三批 | `dsh-t07-lgY3Y9` | 6/6，25 次调用，9 种故障解除后均恢复 | `72b21ddd5cb609e6c74e1ecacd61c3726f545068a2d54c5c956973215a15a683` |

**失败与早期样本。** 首次在 Windows 沙箱执行的 `dsh-t08-ICk1Em` 与 `dsh-t07-vCsQlv` 均因 `spawnSync EPERM` 在预检时退出 1。获准在宿主运行后改用新目录。第四批 `dsh-t08-gr9O3z`、`dsh-t08-Sldy6j` 均退出 0，操作数和审批结果与最终样本相同。第一批 `dsh-t08-7EJ7ZE` 也通过。其间把记录工具的默认模式改为需要审批，并加强授权清单与每轮策略断言。早期构建单独保留。离线安装仍报告 peer 警告，已核对实际加载的插件与 Host 工具模块路径。

### 第四批证据与交接

本机原始证据在 `%TEMP%\<样本>\evidence\`，临时目录可能被清理。最终三个 T0.8 样本的 `build.json` 相同，19 份输入哈希均与交付文件一致。另对三个样本的 14 个压缩 Session 文件执行只读复核，按各自保存的 `prefixCount` 对事件数组重新计算 SHA-256，共 39/39 份快照前缀匹配。当前条数相同时另核对压缩文件哈希。第四批五个场景各有一组落盘的预设、沙箱模式及审批策略，与 SDK 观察一致。

以 `caseId` 定位操作，再按 `callId` 关联审批、工具回执、TCP 和服务端审计。核对审批事件时使用 Session 内的审批 ID。SDK 传输请求 ID 单独保存在 `approval-rpc.jsonl`。以下列出 `dsh-t08-RZPHdD` 的关键文件摘要。

```text
e4baa7435d039446a82d35fe5a03fa29b71ea2345817f888216d0780857d6fd0  build.json
ae75d92bb86ee3394baf461b20ac331b800847e2187b4f78f9590cafa962bcc5  environment.json
bb5d830d7710131c753e70deede69ec0ba623149175e036e5498d53fcce1f16c  timeline.jsonl
6aa5db2e3bef60856c40939ecc7c715790673b06eb3363327dadb3529969c3b3  policies.jsonl
25855f623dc2d571da76f6062ad6b3daf7317d089d3d2741a7d152a663962f15  approvals.jsonl
c727cfba938c9df8d15c10ea1198868bb3c06f44262f1fcd2a7cfc5787af2983  approval-rpc.jsonl
6f337c2e3cca489f4dbc432658dec6ab07a23f19317b0c0a2d0dc2a0400787aa  case-results.jsonl
57f26cb94e597e1e417a969dbb0380028734f178b02d8a44218f4b3bda0b1cf3  sdk-results.jsonl
58bb2ac5f656aca353360b6cc60c57a6748971835bb97f00436fd5c5204639e0  http-audit.jsonl
cc6413e5c3e904feebe7eadae5ac939c51a5dfb3d9f154eb6fcc0d632a248f88  binding-audit.jsonl
02a251b421fee8110bd9f0948e198a1f29b0652e61a54a3ce447535938151693  tcp.jsonl
```

**范围与后续依赖。** 同一 Windows 账户和受信控制器下的串行无害记录已完成审批预检。T08-28 覆盖通道未启用、应答格式错误及 RPC 报错，未在审批中途断开整个 SDK 进程。未验证多轮并发审批、生产命令与原生 Shell 的授权等价性、真实付费模型、其他系统或上游全套测试。服务端与控制器持续存活，不提供持久化授权保证。第三批仍需独立证据，FR-09、AC-04、T0.8 整体及 Phase 0 继续保留门禁。未进入 T0.9 或 Phase 1。

分支 `research/phase-0`，本轮起始和交付检查的 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`。工作区保留原有及本次未跟踪内容，尚未提交。上游参考树干净。未修改 PRD、ADR、验证计划或上游，未执行 Git 写操作，未核验远端。
