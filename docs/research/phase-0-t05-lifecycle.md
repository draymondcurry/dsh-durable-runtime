# T0.5 · Windows 原生 Local Jobs 生命周期

2026-12-18（UTC+8） · [PRD §9、§10，PB-01 / B01](../PRD.md) · [实验设计](phase-0-validation.md) · [T0.1 环境](phase-0-baseline.md) · [ADR-001 草案](../adr/ADR-001-dsh-integration.md)

**在 Windows 的四组退出与恢复实验中，原 Session 均成功恢复，原 PowerShell 均已停止，用原 Job ID 查询均返回 `JOB_NOT_FOUND`。** 正常退出的两例记录了 `killed / teardown`。单独强退 Host 后，两例只留下 Job 登记，恢复时补齐了被中断的轮次，仍无 Job 结算事件。详见 T05-03 / T05-05 和 T05-04 / T05-06。

## T05-01 和 T05-02 · 同进程对照

两例均通过。在同一普通 SDK Host 中，真实 PowerShell 后台任务可查询、按增量读取、自然完成和主动取消。两次结算均有操作系统进程退出和 Session 落盘记录佐证。这两例未在任务运行中退出 Host。

| 观测 | T05-01 自然完成 | T05-02 主动取消 |
|---|---|---|
| Session ID | `t05-1-ea1a4dafd211` | `t05-2-bf4db51447be` |
| 原生 Job ID | `pwsh-5342869839364d42` | `pwsh-26fec3398e0f45f5` |
| 负载 | 每秒 1 次，共 16 次 | 上限 45 次，发出取消前已有 3 次 |
| Windows 进程链（PID） | node 29112 → node 10480 → node 8128 → pwsh 25264 | node 29112 → node 7896 → node 19484 → pwsh 1016 |
| `job_list` 两次读数 | running → completed | running → killed |
| `job_output` 两次读数 | 两个流首次各 1–3，续读各 4–16，最终 exit code 0 | 两个流首次各 1–3，取消后无新输出，最终 killed |
| 心跳和副作用 | 1–16，完成标记 1 个 | 1–3，无完成标记 |
| PowerShell 退出时间（UTC）及退出码 | 14:37:38.8638698，0 | 14:37:44.7969376，1 |
| `job/settled` | `completed / producer / producerReported=true` | `killed / kill / producerReported=true` |
| 持久化事件数、登记与结算 seq | 77，17 → 57 | 90，17 → 60 |
| 持久化工具结果与现场比对 | 5/5 一致 | 6/6 一致 |

- 两个进程样本都指向同一个 Host，PID 29112，创建于 14:37:06.098665 UTC。观察器核对了负载 PID 和精确启动时间，确认向上可追溯到该 Host，持有实际进程句柄直至退出。负载直接在 pwsh 中运行，每例仅一条启动记录。没有额外启动业务子进程。两次退出后均再观察 2.2 秒，心跳未增加。复查本轮记录的七个 PID 已无存活实例。
- T05-02 的 `job_kill` 返回 `requested cancellation of job pwsh-26fec3398e0f45f5`（工具结果 seq 57），随后结算事件 seq 60 记录 `killed before exit; T05 control`。独立观察到 PowerShell 退出，不能只靠该回执判断取消成功。源码 `packages/jobs/jobs-local/src/index.ts:500–509` 会发送实时 `stopping`，本轮 SDK 回执和所采 Session 事件没有直接记录该中间状态。退出码 1 仅为这个样本的实际观察。
- 两条进程链均含两个中间 node 进程。未发生已捕获的 fallback 告警，未单独验证每个中间进程的角色或 Win32 Job Object 成员关系。不能据此推断强退后果。输出序号分别按 stdout、stderr 核对，不推断两流的原始交错顺序。

## 环境与工具清单

Windows 10 x64 19045，PowerShell 7.7.0，Node.js 26.15.1（TS strip），工作区 pnpm 11.28.5，DSH CLI 0.3.0-rc.4。参考树 HEAD 与 `dsh-v0.3.0-rc.4` 一致，固定为 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。复用 T0.1 临时构建，CLI 的 SHA-256 为 `D35E3BD512C438FF509E4B0D0A39FC63D07076D340EA9D6A2A848C3A7C7E74CE`。比对清单、锁文件、工作区配置、Base 与 SDK 装配及关键源码等 10 个文件，均与参考树一致。未重新构建或安装依赖。

运行 `--profile sdk`，`initialize` 返回 `deepseek-harness-sdk-runtime 0.0.1`。使用独立空白 Home、测试工作区、工作区外的 TEMP/TMP、`workspace-write`、关闭遥测。没有修改默认 Job 通知策略。工具清单取自真实 SDK 首个模型请求的 `tools` 字段，后续请求也均带 32 个工具。清单仅表示暴露给该配置，实际调用了其中四个。

| 实际调用 | 首请求 schema 必填字段 | 本轮用途 |
|---|---|---|
| `pwsh` | `description`、`command` | 核验 `run_in_background` 为布尔参数并传 true，以实际登记事件和回执核对 Job ID |
| `job_list` | 无 | 运行中与终态各查一次 |
| `job_output` | `job_id` | 首次 `wait=false`，第二次 `wait=true, timeout_ms=30000` |
| `job_kill` | `job_id` | 只对 T05-02 的原 Job 调用一次，附带 reason |

其余 28 个工具为 `apply_patch`、`ask_user_question`、`cordis_inspect`、`create_goal`、`edit`、`get_goal`、`glob`、`grep`、`list_agents`、`plugin_manager`、`present`、`read`、`read_image`、`schedule_create`、`schedule_edit`、`schedule_list`、`schedule_view`、`send_message`、`skill`、`subagent`、`subagent_fork`、`todo_write`、`update_goal`、`wait_agent`、`web_fetch`、`web_search`、`workflow`、`write`。

## 实验方法与证据

- [控制器](../../experiments/t05/sdk-driver.mjs) 使用上游 SDK 集成测试的 `apps/cli/tests/profiles/sdk/fixtures/messages-response.ts:1–10`，在同一回环端口按步骤响应模型请求。独立 `mock:llm` 命令使用固定 `mock-call-1`，本实验改用上游这份响应夹具给每次调用分配独立 ID。23 个模拟响应涵盖一次工具清单探测及 11 次真实调用的请求与收尾。模型响应为模拟，Agent Loop、工具、Job、Windows 进程和 Session 存储均为真实实现。未使用真实模型或凭据。
- [回环限制](../../experiments/t05/loopback.mjs) 限制本轮 SDK 的 Node TCP 连接，只放行指定的 IPv4 回环端点和本地命名管道。其范围限于 Node Socket 接口，未验证系统级网络隔离。测试使用受控的[有限时长负载](../../experiments/t05/workload.ps1)，不依赖网络。没有沿用 T0.1 阻止启动子进程的 Node 参数。
- [外部观察器](../../experiments/t05/observe.ps1) 使用 `Get-CimInstance` 和进程句柄验证进程身份与退出。首次确认至少两次心跳才发起运行中查询。自然完成用原生 `job_output` 等待结算，主动取消由模型工具发出。依据上游 `packages/shell/tool-pwsh/src/index.ts:321–350,566–573`、`packages/jobs/tool-jobs/src/index.ts:461–617`。两例全部完成后才例行释放 SDK 和本地夹具，未采样有在途任务时的 Host 关闭行为。
- [只读检查](../../experiments/t05/inspect-session.mjs) 单独挂载 SessionStore、JSONL 和 PersistedSessionDataService，通过 `open(id,{mode:'read'})` 和 `readEvents(undefined,persistedEventCount)` 排除内存补齐事件。对比原 Job ID、owner、工具参数、调用关联、事件序号和结果文本。只读检查前后 3 个 Session 文件（含清单探测）的 SHA-256 一致。没有调用 `session/resume`。依据上游 `packages/session/session-data-persisted/src/index.ts:96–124` 和 `packages/core/session-data/src/data.ts:159–177`。

### 复现和核查命令

从本项目根目录使用 PowerShell 7。下例的 `$r` 指向按照 [T0.1](phase-0-baseline.md) 准备的独立构建目录。运行控制器会创建新样本。仅核查已有样本时跳过控制器，向检查器传入原样本目录。Windows 的进程管道、CIM 查询和独立工作区 ACL 需要在允许这些操作的环境中运行。

```powershell
$src = Join-Path $r src
$node = Join-Path $r tools/node-v26.15.1-win-x64/node.exe
$pwsh = (Get-Command pwsh.exe).Source
& $node --version
& $node "$src/node_modules/pnpm/bin/pnpm.mjs" --version
& $node "$src/apps/cli/lib/bin.js" --version
& $node experiments/t05/sdk-driver.mjs $src $pwsh
# 用控制器打印的 Evidence root 替换下行目录名
$sample = Join-Path $env:TEMP dsh-t05-yT3khF
& $node --permission --allow-fs-read=* --allow-addons experiments/t05/inspect-session.mjs $src $sample
```

控制器与只读检查退出码均为 0。Node 对 `--allow-addons` 给出权限模型警告，不据此声称安全隔离。原始证据仅保留在本机临时目录 `dsh-t05-yT3khF/evidence/`，可能被系统清理。仓库保留本页脱敏记录，未收录真实用户信息、完整请求、认证头或 Session 原文。

| 证据文件 | 本轮 SHA-256 |
|---|---|
| `tools.json` | `6319036BA3D5775A0C4A6CB6DDB4A22998A17D85CFA544586E06461DDF9B0662` |
| `timeline.jsonl` | `746AC6881D2F3DB0CE7677C88DA69EC460021D739C7FA2DBD944BD49A895272F` |
| `process.jsonl` | `1C5559E775ED324B0234D9AE83D7825B809925A04292E036BF08A1AED4D6E50F` |
| `session-events.jsonl` | `3C0848DE9F9ABF2634AAB8520A08238A0F9781526419DCFF0C8AD415AD802B92` |
| `tool-results.jsonl` | `0BE3A9D0B724F1AB461FEA0674ADEBFFD52AF193F1E43F511A9D690CD8EBCBE5` |

T05-01 和 T05-02 在 `research/phase-0` 上完成，起始与结束 HEAD 都是 `f918b3c84191900002c1930f01edd05316bc2664`。当时本页与五份实验脚本均未跟踪，既有四份文档原样保留，暂存区为空。未检查远端。参考仓库仍干净，Git 配置、hooks 和锁文件与实验前的只读快照一致。

## T05-03 和 T05-05 · 正常退出与重启

2026-12-18，Windows 10 x64。沿用上述固定 SHA、CLI 构建和运行环境。两个 profile 各执行一组，每组一条真实后台命令和两次 Host 启动。两个样本均满足退出前的观测条件，无准备失败样本。以下时间为 UTC。

| 观测 | 一次性 headless | 常驻 SDK |
|---|---|---|
| 原 Session ID | `session-0b9dad3b-6e7d-4c0e-bfed-b161096c898e` | `t05-3-39ded387a800` |
| 原 Job ID | `pwsh-c47f782b25304b06` | `pwsh-ff7afa044adb46f4` |
| 进程链，Host → 中间 node → 中间 node → pwsh | 21976 → 12948 → 27088 → 20504 | 16492 → 23600 → 27428 → 15576 |
| 退出前的原生查询 | running，stdout、stderr 各 1–3 | running，stdout、stderr 各 1–3 |
| 退出动作 | 14:47:38.257 放行最后的模型响应，CLI 完成该轮 | 14:48:11.337 在 `session/wait` 后发送 `shutdown` |
| pwsh 退出，退出码 | 14:47:38.2790069，1 | 14:48:11.3443818，1 |
| 首个 Host 退出，退出码 | 14:47:38.3582176，0 | 14:48:11.4247153，0 |
| 控制器从退出动作到收到 Host exit 的耗时 | 103 ms | 107 ms |
| 重启前已落盘的登记 → 结算 seq | 16 → 33 | 17 → 34 |
| 新 Host PID，恢复入口 | 8248，`--session-id` | 3736，`session/resume` |
| 恢复前 → 查询后持久化事件数 | 34 → 54 | 35 → 55 |
| 恢复后 `job_list` | seq 43，`(no background jobs)` | seq 44，`(no background jobs)` |
| 恢复后 `job_output` | seq 48，`JOB_NOT_FOUND` | seq 49，`JOB_NOT_FOUND` |

### T05-03 · 进程与结算

1. [控制器](../../experiments/t05/normal-exit.mjs) 在独立的临时工作区启动 `pwsh(run_in_background=true)`，上限 45 次心跳，每秒一次。两例均在第 3 次心跳时确认进程链和原 Job 的运行状态，读取两个输出流，等到出现第 4 次心跳才结束这一轮。headless 的模型请求带 24 个工具，SDK 带 32 个。沿用回环响应夹具，headless 仅用临时 patch 禁用 `session-title-llm`，避免额外模型请求。两种配置均保留默认 Job 通知策略。没有真实模型调用、`job_kill`、外部进程终止或信号注入。
2. [观察器](../../experiments/t05/observe.ps1) 的 `-TrackChain` 模式在关闭前校验创建时间，持有从被测 PowerShell 到首个 Host 的全部进程句柄。表中进程时间取自 Windows 的 `ExitTime`，控制器耗时包含事件传递延迟。两组进程按表内从左到右的顺序，退出码都是 0、0、1、1。两个中间进程和负载均早于原 Host 退出。退出当时及约 1、3、5、10 秒后，心跳都停在 4，没有完成标记。恢复查询后再次检查，启动记录仍各 1 条，两个新 Host 均以 0 退出。最终复查 10 个 PID，均无存活实例。
3. 两例重启前都已读到 `job/settled`，记录为 `status=killed`、`cause=teardown`、`producerReported=true`、`detail=killed before exit`，原 jobId、owner 和登记调用对应。对照 T05-02 的 `cause=kill` 可区分主动取消。SDK 的实时事件文件仅捕获 `job/registered`，结算由独立磁盘读取确认。headless 的 JSON 输出只用于核对 Session 和工具回执，未用它推断结算是否落盘。
4. 两例观测耗时均低于 5 秒。CLI 的清理窗口见 `apps/cli/src/process-shutdown.ts:3–4,52–67`，SDK 的 RPC 有自己的关闭路径。退出码和耗时不足以证明每个插件的清理函数均成功。未判定具体 Windows Job Object 成员关系，也未单独识别哪条清理路径最终停止进程。

### T05-05 · 历史恢复与原 ID 查询

- 首个 Host 退出后、启动新 Host 前，[独立读取器](../../experiments/t05/read-history.mjs) 仅装配存储服务，使用 `open(id,{mode:'read'})` 和 `readEvents(undefined,persistedEventCount)` 生成 `before.json`。恢复沿用各自的工作区、DSH_HOME、配置、权限和回环服务。headless 首次不指定 Session，第二次显式传原 ID。SDK 第二次先 `initialize → session/resume`，成功后才发送查询。新 Host 只调用 `job_list` 和 `job_output({job_id:原ID,wait:false})`，没有重新提交命令。
- 第二次正常退出后生成 `after.json`。两例的 header.id、createdAt 和 cwd 均一致，恢复后前 34 / 35 个事件经 JSON 序列化后的 SHA-256 与各自恢复前一致。每例 5 次调用及 5 份工具结果均与现场对应，只有一次 `pwsh` 和一次 Job 登记。恢复后的两个 `job_output` 都返回 `Error: unknown job <原ID>`，错误码为 `JOB_NOT_FOUND`。两轮 SDK RPC 成功与工具查询失败可同时成立。
- 另对持久化事件逐条检查，两例均没有来源为 `tool-jobs` 的 `user/message` 通知。两流的第 3 条标记仍可在历史工具结果中找到（seq 27 / 28）。第 4 次心跳已写出，同序号的 stdout、stderr 标记没有出现在这两份 Session 事件中。无法用原 ID 补读，也无法仅凭心跳断言该部分已进入输出环或在其他位置落盘。
- **PB-01 / B01 的本轮观察**　原 Session 恢复 2/2，原负载存活 0/2，重启后原 ID 可查 0/2，观察到重复启动 0/2。Session 保留了停止原因与已读输出，恢复后实时注册表无法提供原 Job。每例仅一次实际启动，未引入 Runtime Attempt。样本范围仅限本版本、本机和受控 PowerShell 命令，不推算可靠性概率或完整日志持久率。强制退出及其恢复见下节。

### 调用链核对

下列行号相对上游 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。源码用于解释实测路径，未对上游插桩。

- **启动与清理**　`packages/shell/tool-pwsh/src/index.ts:566–573,321–350` 的后台分支调用 `startJob → registry.start → processJob`。`packages/jobs/jobs-local/src/index.ts:661–731` 在 owner 或服务释放时执行 `disposeOwned / disposeAll → cancelForTeardown → job.cancel`，等待 settled 后 drop。`packages/shell/tool-pwsh/src/background.ts:112–145` 在取消时 abort 并调用进程的 kill。另有 `packages/subprocess/subprocess-local/src/index.ts:118–152` 管理退出和进程范围清理。
- **headless**　`packages/bundle/headless/src/index.ts:224–265,357–381,403–428` 在有原 ID 时走 `resolveAgent → agents.resume`，轮次结束后等待空闲与子 Agent，调用 `sessions.flush → projection.finish → io.exit`。CLI 的退出服务见 `apps/cli/src/profile-boot.ts:293–308,346–349`，走 `shutdown → dispose → fiber.dispose`。JSON 字段见 `packages/bundle/headless/src/json-stream.ts:290–327`。
- **SDK**　`packages/sdk/server/src/server.ts:223–231,596–624,699–700` 的 `performShutdown` 先移除包括 Session 转发在内的监听器，再释放 Agent 句柄。这与现场只捕获登记事件一致。`packages/sdk/server/src/index.ts:79–105` 负责 RPC 收尾、flush、根 Fiber 释放和退出。新进程的 `session/resume → resume → openSession → agents.resume` 见 `server.ts:669–681,449–466,716–718,749–757`。
- **历史与查询**　`packages/jobs/jobs-local/src/index.ts:172,289–290,460–478,637–641` 分别维护内存 Map 和追加 Session 事件。`packages/jobs/tool-jobs/src/index.ts:372–394,527,550–569` 跳过 teardown 通知，查询分别转给 `jobs.read` 和 `jobs.list`。注册表的 `list` 筛选当前 Map，`read → expect` 先查 Map，再校验归属（`jobs-local/src/index.ts:325–336,412–428`）。本轮错误发生在查找阶段，未触发 `JOB_FOREIGN_SESSION`。上游 `packages/jobs/jobs-local/README.md:142–144` 明确指出关闭期间可能缺少最终结算事件，不能把本轮两次成功落盘当作保证。

### 复现与留证

沿用上文 PowerShell 7 中的 `$src`、`$node`、`$pwsh`。以下两条控制器命令各生成一组新的临时样本，均已执行，退出码均为 0。控制器成功表示采集和交叉核对完成。原 ID 查询失败是本轮的实测结果。

```powershell
& $node experiments/t05/normal-exit.mjs $src $pwsh headless
& $node experiments/t05/normal-exit.mjs $src $pwsh sdk
```

本次样本目录为 `$env:TEMP` 下的 `dsh-t05-normal-headless-EoGaiy` 和 `dsh-t05-normal-sdk-2WT7va`。复核已有样本只运行下面的读取命令，无需启动 DSH Host。示例用本轮目录名，复跑时替换为新的 Evidence root。

```powershell
foreach ($name in @('dsh-t05-normal-headless-EoGaiy','dsh-t05-normal-sdk-2WT7va')) {
    $sample = Join-Path $env:TEMP $name
    $summary = Get-Content -LiteralPath (Join-Path $sample 'evidence/summary.json') -Raw | ConvertFrom-Json
    & $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $summary.id $summary.before
}
```

`evidence/` 中的 `process.jsonl` 保存句柄观测，`timeline.jsonl` 保存退出与恢复时序，`tool-results.jsonl` 保存现场工具返回。以下 SHA-256 对应两次独立读取的摘要和最终汇总。原始事件在各样本的 `home/sessions/`，心跳及启动标记在 `workspace/`，临时文件可能被系统清理。

| 证据 | headless | SDK |
|---|---|---|
| `before.json` | `B20219ACD03EB310E9D039B9C60F15E23CF0A4C8FADCF01AE171D267411D6880` | `ABC09B13CBA49C0601A09F9AD9CACF5C4B37DEB207643A8E56DA87E607D901CA` |
| `after.json` | `1C93C53B09E27CDC845F422FF251CFD1864745BAE093515D085D1B9520C1D51B` | `BCB7627514052535DFC59E8828FC52C3932F7B8D82A89791DD27132CB7DA6231` |
| `summary.json` | `452B3613179FF5CD54FAF4268539DDC1465961D53BD383BD5C13FD8AB5503585` | `FD4EC16B48884F2C06C4DB2358FDF68495934E41A1D3E149AD1EDF6F10958739` |

Node 语法检查和 PowerShell 解析检查通过。额外复读时，沙箱阻止 PowerShell 建立接收 Node 输出的管道，改在获准的 Windows 宿主环境完成同一只读核查。复读结果与 `after.json` 分别一致，两个压缩 Session 文件各自的 SHA-256 在复读前后未变。`--allow-addons` 引发 Node 权限警告，未把该模式当作安全边界。实验只使用临时测试数据，未改动上游配置。

## T05-04 和 T05-06 · 单独强退 Host 与重启

2026-12-18，PRD §9 T0.5、PB-01、B01。固定 DSH `22a53e17f6b4c38096bfa655da76c46f2f9887b3`，复用 T0.1 构建，CLI 哈希与上文一致。本次抽查 12 份清单、锁文件、夹具和关键源码均与参考仓库相符。环境为 Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1（libuv 1.52.1）、pnpm 11.28.5。每个 profile 一组，串行执行，准备失败 0 例。仅模型响应来自本地回环夹具，故障施加在实际 DSH 进程上。以下时间为 UTC。

### T05-04 · 退出顺序与任务副作用

| 观测 | headless | SDK |
|---|---|---|
| 原 Session ID | `session-1a84144a-1164-481e-9b40-1d6509587e0f` | `t05-4-3f11ab19c68e` |
| 原 Job ID | `pwsh-066aca91a1e04166` | `pwsh-4fb84b57a73641a2` |
| 控制器 PID | 20232 | 25376 |
| Host → subprocess-local → sandbox-windows-acl → pwsh | 27688 → 12752 → 30076 → 26940 | 28268 → 20104 → 30436 → 17196 |
| 强退前 `job_list` 与 `job_output` | running，两流各 1–4 | running，两流各 1–3 |
| 首个 Host 退出 | 14:56:00.2985301 | 14:56:35.2289123 |
| 外层 runner 退出 | 14:56:00.3001466 | 14:56:35.2311014 |
| 内层 runner 退出 | 14:56:00.3023004 | 14:56:35.2333793 |
| PowerShell 退出 | 14:56:00.3034371 | 14:56:35.2344541 |
| PowerShell 比 Host 晚退出 | 4.9070 ms | 5.5418 ms |
| 最后心跳 / 计划总数 | 5 / 45 | 4 / 45 |
| 启动记录 / 完成标记 | 1 / 0 | 1 / 0 |

**注入范围**　[控制器](../../experiments/t05/normal-exit.mjs) 的 `--force-host-only` 仅作用于首个 Host。沿用正常退出组的工作区隔离、默认 Job 通知、`workspace-write` 和 headless 标题 patch。收到原 Job 的启动回执、运行中列表和两流输出后，等到新增一次心跳，扣住最后一条模型响应。核对本轮 Session、Job ID、负载 PID、创建时间、父子链、入口和控制器 PID。每例只对自己创建的首个 DSH ChildProcess 调用一次 `host.kill('SIGKILL')`。未向其发送 `shutdown`，没有调用 `job_kill`、按名称或 PID 终止进程、清理进程树或向子进程发信号。SDK 的 `session/wait` 随 Host 中断。控制器和观察器始终独立存活。

**实测**　[观察器](../../experiments/t05/observe.ps1) 提前持有四个原始进程句柄。按 Windows `ExitTime` 排序，两组依次为 Host、外层 runner、内层 runner、PowerShell。退出码均依次为 1、0、0、0。控制器读到 Host 的 Node 信号为 `SIGKILL`。不按 JSON 行写入顺序或控制器收到 close 的时点计算时间差。退出后约 1、3、5、10 秒及恢复后，心跳均未增长。两例均缺失只在跑满 45 次时写出的完成标记，PowerShell 退出码 0 不能证明负载执行完成。最终复查两条链和两个新 Host，共 10 个 PID，均无存活实例。

**为何只终止 Host 后其他进程也停止**　可以确认退出顺序和外部操作范围，具体清理机制仍有不确定性。

- Node.js 26.15.1 的 [ChildProcess.kill](https://raw.githubusercontent.com/nodejs/node/v26.15.1/lib/internal/child_process.js) 第 534 行调用进程句柄，[ProcessWrap](https://raw.githubusercontent.com/nodejs/node/v26.15.1/src/process_wrap.cc) 第 355 行调用 `uv_process_kill`。[该版本的 Windows libuv](https://raw.githubusercontent.com/nodejs/node/v26.15.1/deps/uv/src/win/process.c) 第 1217–1224、1278–1286 行对一个句柄执行 `TerminateProcess`。同文件第 68–102、1016–1034 行还显示，libuv 会尝试将非 detached 子进程加入带关闭清理标志的 Job Object。
- DSH 的 `packages/subprocess/subprocess-local/src/index.ts:210–225,265–270 → windows-job.ts:136–155` 选择 Windows 管理路径，启动带 IPC 的外层 runner。`spawn-runner.ts:240–247,271–275,415–453` 在收到 disconnect 后会尝试释放所管理的 Job 并设置退出码 127。两次外层 runner 的实际退出码均为 0，未证实这一回调执行完毕。
- `packages/subprocess/win32-process/src/process.ts:340–353,503–519` 建立带关闭清理标志的 Job，并在恢复线程前绑定进程。内层入口见 `packages/sandbox/sandbox-windows-acl/src/runner.ts:182–190 → spawn.ts:44–50`。Windows [Job Object 关闭规则](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) 允许最后一个句柄关闭时终止关联进程。[IsProcessInJob](https://learn.microsoft.com/en-us/windows/win32/api/jobapi/nf-jobapi-isprocessinjob) 的空 Job 参数只检查进程是否属于某个 Job。两例四个进程均返回 true，未取得各层 Job 的确切身份和嵌套关系，无法单独归因于 libuv、DSH 的 IPC 回调或句柄释放。

### T05-06 · 恢复的是哪些记录

先在 Host 退出后用[读取器](../../experiments/t05/read-history.mjs)独立打开只读快照，限定 `readEvents(undefined,persistedEventCount)`，另列只存在于内存中的事件。完成 10 秒观察后在相同 cwd、DSH_HOME、配置和权限下启动新进程，按原 Session ID 恢复。只发起 `job_list` 和 `job_output({job_id:原ID,wait:false})`。随后正常关闭新 Host，再次独立读取。

| 观测 | headless | SDK |
|---|---|---|
| 新 Host PID，恢复方式 | 24508，`--session-id` | 24628，`session/resume` |
| 强退后冷读 → 恢复查询后持久化事件数 | 30 → 52 | 31 → 53 |
| 唯一 `job/registered` | seq 16 | seq 17 |
| 恢复前最后一个持久化事件 | seq 29，`step/start` | seq 30，`step/start` |
| 读时仅在内存生成，恢复后才落盘 | seq 30–31，`step/end`、`turn/end(interrupted)` | seq 31–32，`step/end`、`turn/end(interrupted)` |
| `job/settled` 恢复前 → 后 | 0 → 0 | 0 → 0 |
| `job_list` | seq 41，`(no background jobs)` | seq 42，`(no background jobs)` |
| `job_output` | seq 46，`JOB_NOT_FOUND` | seq 47，`JOB_NOT_FOUND` |
| 查询轮次完成与新 Host 退出码 | seq 51，completed，0 | seq 52，completed，0 |

- 两例的 header.id、createdAt、cwd 均与恢复前一致，前 30 / 31 个事件的序列化 SHA-256 不变。每例 3 份原工具回执与 2 份查询回执均与现场一致。无 `tool-jobs` 通知。历史保留了退出前已读的两流输出，逐条检查持久化事件也未找到对应最后心跳的输出标记（headless 第 5 条，SDK 第 4 条）。未测量输出环实际接收的字节数。
- 读写差异见 `packages/session/session-data-persisted/src/index.ts:73–87,96–120`。只读 `openRead` 在内存补齐中断事件，恢复时 `packages/core/agent-loop/src/index.ts:585–597 → sessionData.open(mode: 'write') → openWrite` 才将补齐事件写入存储。`packages/core/session/src/repair.ts:85–97,209–211` 用上个事件的时间戳补齐轮次，故以恢复前的事件数量和前缀判定落盘边界。`interrupted` 属于原轮次，`completed` 属于新查询轮次。原 Job 的最终状态在 Session 中仍然未知，不能根据进程停止自行填为 `killed`。
- 新 Host 查询原 ID 时均返回 `Error: unknown job <原ID>`，与上节内存注册表的 `read → expect` 路径一致。未见写租约冲突、重复登记或第二次启动记录。仅本轮强退样本计，原 Session 恢复 2/2，原命令在退出 1 秒后存活 0/2，原 ID 可查 0/2，有持久化结算的原 Job 为 0/2。与正常退出的 2/2 结算形成对照。
- **边界**　六个已编号用例均有 Windows 实测记录，支持 PB-01 中关于历史与实时状态脱节的判断。一次性和常驻模式各一例强退，仅覆盖已收到工具回执、正在等待模型响应的窗口。未测其他写入窗口、仅客户端断开、Web/HTTP Host、其他平台或真实模型，不将小样本计数外推为可靠性指标。Phase 0 门禁仍待评审，未开始 T0.6。

### 复现与证据

沿用上文 PowerShell 7 的 `$node`、`$src`、`$pwsh`。以下两条实际命令**会创建新样本并强制终止各自的首个测试 Host**。只检查历史证据时跳过此代码块。执行环境需要允许 Windows 进程管道、CIM、只读 Job 成员查询和临时工作区 ACL。

```powershell
& $node experiments/t05/normal-exit.mjs $src $pwsh headless --force-host-only
& $node experiments/t05/normal-exit.mjs $src $pwsh sdk --force-host-only
```

两次控制器均返回 0，表示完成采集与交叉验证。只读复核如下，目录名对应当前机器的临时样本。该命令读取恢复后的 Session，原始冷读结果参见各自的 `evidence/before.json`。

```powershell
foreach ($name in @('dsh-t05-force-headless-gGG1iL','dsh-t05-force-sdk-A9KuvH')) {
    $sample = Join-Path $env:TEMP $name
    $summary = Get-Content -LiteralPath (Join-Path $sample 'evidence/summary.json') -Raw | ConvertFrom-Json
    & $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $summary.id $summary.before --turns
}
```

复读两例强退和两例正常退出样本，结果均与各自 `after.json` 一致，复读前后压缩 Session 文件哈希未变。Node 仍提示 `--allow-addons` 权限警告。临时目录可能被系统清理，下表只保留脱敏证据的 SHA-256。

| `evidence/` 文件 | headless | SDK |
|---|---|---|
| `timeline.jsonl` | `A0A84E7D991997034C3EDF24D819B686FD5FA0A6EDCE32D171293162291F5617` | `F4ACDBF2A187350568F7F2E566E7CFB06C0C32FDC8E699D3E0CA54B74A502E89` |
| `process.jsonl` | `84B941D4119B466BDEC9AA21E2CAA91AD7876D0BD01412BDA5A1C66BDD7ECFC0` | `93A1245FEDF82C7FF106B0DEE7F5F7D24D5886DB70E05F29789E67C0D65382A4` |
| `before.json` | `9960B02C7B7790C5FC6C3A5288CA56C60023911984CDBA90C9ADFB692F24F245` | `8FE7A4802A1AC79826F1767A20A9B1A939D191D82C9BFD1825967645FC63980E` |
| `after.json` | `7948AFD6D0612883EA1BF05B1328E889FE44EA27DFC55883BA179E254546FC61` | `00FEAF3D61888BB96A826068655F9C8BD8147F7AFA81BCEC8106AC875EAF1887` |
| `summary.json` | `4464EB2CA0BECF068434D8BFC5C75C4588BD3C9EB96AF5C5BD0DC8DF83D8C75E` | `F84729124D7E2B6332CA3922E4052E9051D9E4052925DA5B81BDD46FD65A6965` |
