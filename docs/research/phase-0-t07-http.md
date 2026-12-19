# T0.7 · 独立 Cordis 插件调用 HTTP 测试服务

**T0.7 通过，T07-01 至 T07-23 共 23 项均已验证。** Windows 固定版 DSH 上，第一批 4 次正常调用和第二批 26 次异常调用回归通过。第三批 9 种服务端故障解除后下一轮均成功。原 Host 退出后，控制器和新 Host 都取得了同一服务的有效回执。卸载后旧名返回 `UNKNOWN_TOOL`，服务未收到新增请求。

最新结果见[第三批实测](#第三批实测)、[同期回归](#第三批同期回归)、[复现命令与证据](#本轮复现与证据)及[整体验收结论](#t07-整体验收结论)。前两批原始样本、历史失败与当时的验证边界保留在下文。

## 第一批初测

**T07-01 至 T07-06 均通过。** 2026-12-18 UTC，Windows 原生，关联 [PRD §9 T0.7 / FR-01](../PRD.md#L514)、[验证计划](phase-0-validation.md#L50) 和 [ADR-001 草案](../adr/ADR-001-dsh-integration.md#L22)。本批只验证正常链路。

固定版 DSH 的同一 Agent Session 连续完成四轮调用。每次独立进程收到一次认证请求，现场生成一个随机回执。四个回执都出现在插件响应、SDK 事件、下一次模型请求和已落盘的 Session 中。模型响应由本地夹具指定，未测试真实模型自主选用工具。没有创建 Job、执行 Shell 工具或调用付费 API。

### 主样本与验收

主样本为 `dsh-t07-AHNH3R`，控制器 PID **6284**。它在 `127.0.0.1:65472` 提供模型夹具，用独立子进程提供 HTTP 回显。两次 SDK 启动分别用于无插件基线和安装后的新 Session。并发为 1，第一轮单独验证正常调用，后面三轮连续调用，全程无额外探针请求。

| 用例 | 实际检查 | 结果 |
|---|---|---|
| T07-01 无插件基线 | 普通 SDK profile，Host PID 22636，Session `t07-0cbc31a7160c802d` | 首个模型请求有 32 个工具，无探针、无工具调用、无插件激活记录。落盘 18 个事件 |
| T07-02 独立安装 | 临时 profile `t07-http` 仅初始化一次，离线安装 `file:<sample>/packages/probe`，无外置 overlay | CLI 退出 0。实体目录中的入口与编译产物哈希相同。配置 126 → 127 项，工具 32 → 33 个，逐名比对唯一增量为 `durable_http_probe` |
| T07-03 加载与进程 | Host PID 14884，服务 PID 30048，回显端口 65499 | 探针 apply 和注册各一次。插件实际入口及 `@deepseek-ai/dsh-tools` 解析路径均符合预期。两个回环端口不同 |
| T07-04 单次调用 | 第 1 轮，真实 Agent 触发 `POST /t07/echo` | 一次执行、一次请求、一次认证通过、一次 HTTP 200。SDK 回执 seq 17 指向调用 seq 16 |
| T07-05 连续调用 | 同一 Host、同一 Session 的第 2～4 轮 | 3/3 成功。四轮的 callId、marker、receipt 各自唯一，服务端计数为 4 |
| T07-06 回传与落盘 | 逐轮检查 SDK、后续模型请求、压缩文件及独立读取器 | 4/4 一致，安装后落盘 62 个事件。两份 Session 共 80 个事件，无内存补齐事件、无 Job 事件，复读前后文件哈希不变 |

安装后 Session 为 `t07-e27b0fb6ef1d8ef8`。以下四轮均在 step 1 调用，`sourceEventSeqs` 仅包含对应的调用序号。每轮有两次模型请求，加上一次基线共 9 次。五轮均以 `completed` 结束，另外逐次核对 SDK 的 `isError=false`、模型请求的 `is_error=false` 和结果文本。

| 轮次 | callId | 请求 marker | 独立服务生成的 receipt | 调用 → 结果 seq |
|---:|---|---|---|---|
| 1 | `t07-aec8a67ea11c162a` | `t07-25764d2c65481535` | `r07-44e96832b1d6e0c1` | 16 → 17 |
| 2 | `t07-94a8c3b2f18471ea` | `t07-6ee4ccbb0b0092ab` | `r07-2e3f10f566611d75` | 29 → 30 |
| 3 | `t07-3b1d7d4ef5c3f347` | `t07-5a3643bade445d4e` | `r07-ed4c3218e9762aed` | 42 → 43 |
| 4 | `t07-46c0c1ef9e1ef7e7` | `t07-d3fdd58243a8c86a` | `r07-9ee90b610b08eb43` | 55 → 56 |

### 首轮脱敏记录

以下依调用链排列，依次取自 `plugin-lifecycle.jsonl`、`http-audit.jsonl`、插件响应、`sdk-results.jsonl` 和 `model-results.jsonl`。插件与服务各自标记 UTC。控制器在解析后续模型请求时记录模型结果，在 `session/wait` 返回后汇总 SDK 事件。跨通道用 callId、marker 和 receipt 关联，时间戳只作辅助。

```jsonl
{"utc":"2026-12-18T16:07:05.652Z","sessionId":"t07-e27b0fb6ef1d8ef8","event":"apply","pid":14884,"hostToolsMatch":true,"entryMatches":true}
{"utc":"2026-12-18T16:07:05.652Z","sessionId":"t07-e27b0fb6ef1d8ef8","event":"registered","pid":14884}
{"utc":"2026-12-18T16:07:05.922Z","sessionId":"t07-e27b0fb6ef1d8ef8","event":"execute","pid":14884,"callId":"t07-aec8a67ea11c162a","marker":"t07-25764d2c65481535","agent":true}
{"utc":"2026-12-18T16:07:05.922Z","sessionId":"t07-e27b0fb6ef1d8ef8","event":"request","pid":14884,"callId":"t07-aec8a67ea11c162a","marker":"t07-25764d2c65481535","port":65499}
{"utc":"2026-12-18T16:07:05.930Z","event":"audit","pid":30048,"ordinal":1,"method":"POST","path":"/t07/echo","authenticated":true,"marker":"t07-25764d2c65481535","receipt":"r07-44e96832b1d6e0c1","status":200}
{"utc":"2026-12-18T16:07:05.930Z","sessionId":"t07-e27b0fb6ef1d8ef8","event":"response","pid":14884,"callId":"t07-aec8a67ea11c162a","marker":"t07-25764d2c65481535","status":200,"receipt":"r07-44e96832b1d6e0c1"}
{"utc":"2026-12-18T16:07:05.966Z","sessionId":"t07-e27b0fb6ef1d8ef8","callId":"t07-aec8a67ea11c162a","turn":1,"step":1,"name":"durable_http_probe","marker":"t07-25764d2c65481535","call":16,"result":17,"sourceEventSeqs":[16],"error":false,"text":"{\"ok\":true,\"marker\":\"t07-25764d2c65481535\",\"receipt\":\"r07-44e96832b1d6e0c1\"}"}
{"utc":"2026-12-18T16:07:05.960Z","sessionId":"t07-e27b0fb6ef1d8ef8","callId":"t07-aec8a67ea11c162a","marker":"t07-25764d2c65481535","error":false,"text":"{\"ok\":true,\"marker\":\"t07-25764d2c65481535\",\"receipt\":\"r07-44e96832b1d6e0c1\"}"}
```

### 第一批实现与判定方法

- **版本和安装。** 本项目分支 `research/phase-0`，任务起始与交付时 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`，改动未提交。相邻 DSH 仓库为干净的 detached HEAD，`dsh-v0.3.0-rc.4` 和 HEAD 都指向 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1、pnpm 11.28.5、TypeScript 6.0.3、Cordis 4.2.1、DSH 0.3.0-rc.4。复用 [T0.1 隔离构建](phase-0-baseline.md#L66) 和 [T06-13-R1 安装方式](phase-0-t06-plugin.md#L295)。驱动比对 23 份源码、清单和夹具，以及 CLI 和 pnpm 的固定哈希。Git 基线在驱动外只读核对。
- **独立插件。** [清单](../../experiments/t07/probe/package.json) 指向 [包内配置层](../../experiments/t07/probe/cordis.patch.yml)。[编译配置](../../experiments/t07/probe/tsconfig.json) 由控制器在临时目录继承，声明定位到已有构建，运行时按包名解析。[工具](../../experiments/t07/probe/src/index.ts) 只注入 `tools`，要求存在 Agent，只接受 `t07-` 加 16 位小写十六进制的单一 marker。模型无法指定目标或凭据。成功值仅含 `ok`、`marker`、`receipt`，渲染成一个 JSON 文本块。诊断走 stderr，stdout 留给 JSON-RPC。
- **HTTP 事实来源。** [独立服务](../../experiments/t07/http-service.mjs) 只监听 IPv4 回环动态端口。控制器通过 IPC 获取服务 PID、端口和审计记录。插件使用 Node 原生 HTTP 发送 JSON，服务先验证本轮凭据，再校验请求、生成 8 字节随机回执并返回。请求和响应各限 4096 字节。客户端不跟随重定向、不自动重试，传递 `exec.signal`。工具期限 2000 ms，HTTP 兜底 10000 ms，SDK RPC 看门狗 90000 ms。本批未触发超时。
- **证据独立性。** [控制器](../../experiments/t07/sdk-driver.mjs) 发送 `initialize → session/prompt → session/wait`。本地模型夹具只给出 `tool_use` 和结束文本，不生成回执。服务只收到 marker，控制器按 marker 将独立审计关联至插件 callId，并核对总数。正常 `shutdown` 后先逐条比对解压得到的 8 条原始工具事件与 SDK 事件，再由 [T0.5 只读进程](../../experiments/t05/read-history.mjs) 读取持久化前缀，核对调用、结果、轮次和文件哈希。两个 Host 和服务进程退出码均为 0。
- **隔离。** 每次运行新建临时 Home、工作区、profile 和证据目录，关闭遥测，使用 `workspace-write` 和最小子进程环境。[网络限制](../../experiments/t07/loopback.mjs) 在 CLI 与基线 Host 只放行模型端口，在安装后 Host 额外放行回显端口，保留本地命名管道。限制覆盖 Node Socket，未验证系统级网络隔离。两枚随运行生成的测试凭据彼此独立，HTTP 凭据只传给回显服务和已安装探针的 Host。检查了模型请求正文、SDK 输出、写入的证据和解压后的 Session，未发现两枚凭据的原文。未保存完整环境、认证头或原始对话到仓库。

### 固定 DSH 源码依据

以下路径均相对于上述 DSH SHA。

| 环节 | 文件、符号与行号 |
|---|---|
| 安装与 SDK 入口 | `packages/boot/plugin-manager/src/install-spec.ts:70–77` 的 `parseInstallSpec` 识别绝对本地路径。`packages/bundle/sdk-app/cordis.patch.yml:1–26` 装配 SDK。`packages/sdk/server/src/index.ts:79–105` 在 initialize 等待 Loader，shutdown 后释放根 Fiber |
| 工具注册及真实分派 | `packages/core/tools/src/index.ts:168–179,556–575` 的 register 和 execute。`packages/core/agent-loop/src/agent.ts:295,568–579` 捕获工具步骤并传入 Agent、signal 和日志上下文 |
| 参数与返回 | `packages/core/tools/src/schema.ts:445–470,601–608` 的参数根对象开放，插件另查额外字段。`packages/core/tools/src/pipeline.ts:392–405,670–700` 调用工具并校验、渲染返回值 |
| 事件关联 | `packages/core/tools/src/batch.ts:243–265` 的 BatchSettlement 写入调用及结果。`packages/sdk/server/src/server.ts:223–231` 转发 session.event |
| 模型回传 | `apps/cli/tests/profiles/sdk/fixtures/messages-response.ts:1–10` 的 messagesResponse 生成脚本化响应。`packages/llm/llm-deepseek/src/serialize.ts:118–146` 序列化并匹配 tool_use 与 tool_result |

### 第一批复现与只读复核

从本项目根目录使用 PowerShell 7。先核对相邻参考树干净且 HEAD、Tag 与上文一致。下面的 `$r` 指向本机已准备的 T0.1 隔离构建，其他机器按实际临时构建目录替换。若构建缺失或哈希不同，应先核对版本。复跑第一批时指定 `--batch-1`，在全新的临时 profile 中仅执行一次 `--from-default-profile sdk --dump-config`。不要将初始化选项用于已有个人 profile。

```powershell
git -C ../deepseek-harness --no-optional-locks status --short --branch
git -C ../deepseek-harness rev-parse HEAD 'dsh-v0.3.0-rc.4^{commit}'
$r=Join-Path $env:TEMP 'dsh-t01-2eadee97'
$src=Join-Path $r 'src'
$node=Join-Path $r 'tools/node-v26.15.1-win-x64/node.exe'
$pwsh=(Get-Command pwsh.exe).Source
foreach ($f in 'experiments/t07/http-service.mjs','experiments/t07/loopback.mjs','experiments/t07/sdk-driver.mjs') {
    & $node --check $f
    if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $f" }
}
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-1
if ($LASTEXITCODE -ne 0) { throw 'T07 batch 1 failed' }
```

三个语法检查均退出 0。驱动使用已有 TypeScript 编译器执行 `tsc --project <临时配置> --pretty false`，通过构建版 CLI 执行 `plugin --profile t07-http add "file:<临时包绝对目录>" --offline --ignore-scripts`。编译、安装、两次配置转储、两个 SDK Host、服务及独立读取器均退出 0。安装时有 peer 依赖警告，已核对插件入口和共享 dsh-tools 实际路径，未验证所有 peer 的实例一致性。

仅复核已有 Session 时可跳过控制器，沿用上述 `$src` 和 `$node`。下列命令在主样本与初次成功样本各执行一次，复读摘要一致。Node 对 `--allow-addons` 发出 PERM0001 警告，不能将该权限选项视作安全隔离。

```powershell
$sample=Join-Path $env:TEMP 'dsh-t07-AHNH3R'
$ErrorActionPreference='Stop'
foreach ($mode in 'baseline','installed') {
    $saved=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $sample "evidence/$mode-history.json") | ConvertFrom-Json
    $sessionFiles=@(Get-ChildItem -LiteralPath (Join-Path $sample 'home/sessions') -Recurse -File -Filter 'session.v4.jsonl.zstd' | Where-Object { $_.Directory.Name -eq $saved.id })
    if ($sessionFiles.Count -ne 1) { throw 'Expected one session file' }
    $before=(Get-FileHash -LiteralPath $sessionFiles[0].FullName).Hash
    $raw=& $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id '' --turns
    if ($LASTEXITCODE -ne 0) { throw 'Read failed' }
    $disk=$raw | ConvertFrom-Json
    if (($saved | ConvertTo-Json -Compress -Depth 20) -cne ($disk | ConvertTo-Json -Compress -Depth 20)) { throw 'History mismatch' }
    if ((Get-FileHash -LiteralPath $sessionFiles[0].FullName).Hash -ne $before) { throw 'Session changed' }
    "$mode $($disk.id) events=$($disk.count) receipts=$($disk.receipts.Count) SHA256=$before"
}
```

### 运行记录和限制

| 样本 | 实际结果 |
|---|---|
| `dsh-t07-9hr35m` | 首次在 Windows 沙箱内创建子进程时遇到 `spawnSync EPERM`，驱动退出 1。保留准备失败的 verdict，未进入 Agent 调用 |
| `dsh-t07-bx4XhI` | 获准的宿主环境中首次跑通，退出 0。基线 PID 31012、插件 Host PID 18588、服务 PID 30820，4/4 一致。单独复读时沙箱拒绝 PowerShell 命名管道，在宿主环境复核通过 |
| `dsh-t07-AHNH3R` | 收紧实际安装路径、显式成功标志及完整落盘工具事件比对后，在新目录复跑第一批，退出 0。探针及 HTTP 服务未变。本页逐轮结果和下表哈希取自此样本 |

第一批初测没有请求真实模型、故障注入、错误映射验收、独立服务在 Host 退出后的访问、重连或插件卸载。原生 `job_list`、`job_output`、`job_kill` 仅核对声明。实验服务和 Host 已正常关闭，隔离 profile 和本地包保留在样本目录中。未验证跨 Session 身份绑定、命令授权、持久化 Job、macOS、WSL 或 Linux。第一批初测时，T0.7 整体、FR-01 和 Phase 0 门禁均未验收。

### 第一批初测证据索引

主样本在 `%TEMP%\dsh-t07-AHNH3R\evidence\`。临时文件可能被系统清理，仓库保留本页脱敏记录和复现脚本。每次复跑都会生成新的 PID、端口和随机标识。主样本编译入口 SHA-256 为 `1524be3ab3f88c15fcddc9e45307b26fe5a80c9bb17952b49121b7eadb617265`。环境和输入文件哈希见 `environment.json`，驱动、服务、探针及读取器哈希见 `build.json`。

| 主样本文件 | SHA-256 |
|---|---|
| `baseline-history.json` | `6529D684DB8791CF62353A169D1B36880A08DDA17CA9BEEC7BEBFC5F0D72ED5A` |
| `baseline-profile.json` | `F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6` |
| `baseline-tools.json` | `637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB` |
| `build.json` | `A193F271CF8128346356982FDEFB6976FA99EE8264F1C0FA2B2DE8101D5CE9BD` |
| `environment.json` | `631E6F02A2008165BB8D8D394EAA24587C58941E2969B112536062648B18FD10` |
| `http-audit.jsonl` | `F1145855AD290C168405535DE2367DB330BCD0E40972344982C36B5B0D90DEA9` |
| `installed-history.json` | `AB4B95C4148B3CD4B6AB3B95418615B51DA7A8D579E7FE3940C11388F60E696E` |
| `installed-profile.json` | `2D294CF3CEDF14D0C7B9EC11AEB5ACF5F406F942126788BD51876699FC5205AD` |
| `installed-tools.json` | `83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF` |
| `model-results.jsonl` | `5FE81ED4F493738008A56839B3F9F1884346A64A7316AEEB3D50378F8198C1F3` |
| `plugin-lifecycle.jsonl` | `0E6E8552779258FA6F077E2CA70D558130D0F978968CE3F5B33374E71919F5AA` |
| `sdk-results.jsonl` | `6F7137C6C84B9694E8D7EAB9BED3D76B4F3926775A0FF1DF254D9C1B7DE634CB` |
| `timeline.jsonl` | `F317DF9C0869D6950D537397AB3D74F0D3E8FC441ADE4EDE9FB40E2E9C9D3758` |
| `verdict.json` | `44C6B7A31A6754B9990B34C73DC010B6FDDC5143E37725D8A3156BE683C9B593` |

## 第二批实测

**T07-07 至 T07-17 的 11 项验收均通过。** 2026-12-18 UTC，在真实 DSH SDK 轮次中执行 26 次负向调用。16 次在参数校验阶段被拒绝，剩余 10 次各发起一次 TCP 连接，其中 9 次抵达独立 HTTP 服务，另一次在无监听端口收到 `ECONNREFUSED`。未观察到重复请求、重定向目标访问或意外成功。

环境沿用第一批 Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1、pnpm 11.28.5、TypeScript 6.0.3、Cordis 4.2.1、DSH 0.3.0-rc.4。相邻 DSH 的 HEAD 与 `dsh-v0.3.0-rc.4` 均为 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。本项目分支 `research/phase-0` 的起始和交付 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`，工作区保留未提交改动。本轮将 `json-schema.ts` 纳入比对，共 24 份输入和固定构建一致。

第二批样本 `dsh-t07-iXguWn` 使用模型端口 50397，服务 PID 28844，服务端口 50405。每轮只安排一个工具调用。独立服务由控制器在轮次前通过 IPC 选择故障，确认用例 ID、模式及此前请求数后再发 prompt。主动构造的错误仅作用于本轮测试进程和已知回环端口。模型由本地 Messages 夹具驱动，工具执行、TCP 通信、SDK 和持久化使用真实实现。

### 用例与判定

表中 HTTP 标签是探针生成的安全错误文本，完整形式为 `Error: HTTP_…`。只有 `INVALID_ARGS` 和 `TOOL_TIMEOUT` 是本批观测到的 DSH 结构化错误码。

| 用例 | 实际输入或故障 | 实测结果 |
|---|---|---|
| T07-07 | 缺少 marker、数字 42、17 位十六进制后缀 | 3/3 为 `ToolArgsError / INVALID_ARGS`。前两次在 DSH 校验时拒绝，最后一次由插件拒绝，0 次请求 |
| T07-08 | 各自附加 url、host、port、path、headers、token、owner、principal、session_id、command、timeout、retry、fault | 13/13 由插件拒绝，均为 `INVALID_ARGS`，0 次请求。只使用无秘密的合成参数 |
| T07-09 | 控制器让服务临时更换期望凭据，客户端仍携带原测试凭据 | 一次 401，`HTTP_UNAUTHORIZED`。凭据格式存在但验证不通过，服务未解析 marker 或生成回执 |
| T07-10 | 专用 Host 使用新临时凭据。控制器在 prompt 前关闭预留端口 50432，该端口从未启动 HTTP 服务 | 一次 TCP 尝试，5 ms 后插件记录 `HTTP_CONNECTION_REFUSED`，无 HTTP 接收。以实际 Socket 错误为依据 |
| T07-11 | 服务延迟 6000 ms，DSH 工具预算 2000 ms，HTTP 兜底 10000 ms | 服务已认证接收，2006 ms 时连接关闭，未发响应头。插件在 2007 ms 记录信号中止，SDK 和磁盘均为 `ToolTimeoutError / TOOL_TIMEOUT` |
| T07-12 | HTTP 503，正文含独立测试标记 | `HTTP_STATUS_503`。服务发送 29 字节，插件看到状态即关闭，未读正文 |
| T07-13 | HTTP 200，完整传送 27 字节非法 JSON | `HTTP_INVALID_RESPONSE`，服务正常结束响应 |
| T07-14 | HTTP 200，分别篡改合法格式 marker 的最后一位、缺失 receipt | 两次均为 `HTTP_INVALID_RESPONSE`，分别读取 76 和 43 字节 |
| T07-15 | HTTP 200，声明 29 字节，发送 27 字节后断开该响应 | 插件已收到响应头和部分正文，122 ms 后报 `HTTP_DISCONNECTED`。服务记录响应未完成 |
| T07-16 | 分块传输 4096 + 1 字节，不提供 Content-Length | 累计 4097 字节时拒绝，`HTTP_RESPONSE_TOO_LARGE` |
| T07-17 | HTTP 307，Location 指向同一服务的 `/t07/redirect-target` | `HTTP_REDIRECT_REJECTED`，服务累计 `redirectHits=0`，未跟随跳转 |

26 轮都有一次 `tool/call`、一次关联的 `tool/result` 和一次 `turn/end`。轮次均为 `completed`，每个工具结果均为失败。SDK 的 `isError` 和模型请求中的 `is_error` 都是 true，错误文本逐字匹配。16 次参数错误和 1 次超时有结构码，其余 9 次只返回安全文本。五份 Session 的所有工具事件与原始落盘事件逐条相等，独立读取器复核摘要一致，未出现内存补齐或 Job 事件。

### 如何区分超时、无效 JSON 和断连

T07-11 的服务端审计、插件 trace、SDK 结果、下一次模型请求和独立读取摘要如下。各进程独立计时，毫秒数来自本样本。审计中的 `status: 0` 表示响应没有完整结束，插件中的 0 表示未收到响应头。两者都是内部记号。

```jsonl
{"utc":"2026-12-18T16:18:00.154Z","event":"audit","pid":28844,"ordinal":2,"method":"POST","path":"/t07/echo","authenticated":true,"marker":"t07-dc9ad329f240cac4","caseId":"T07-11","mode":"delay","credentialPresent":true,"bytes":0,"finished":false,"headersSent":false,"elapsedMs":2006,"status":0}
{"utc":"2026-12-18T16:18:00.154Z","sessionId":"t07-3eb19376798abb93","event":"failure","pid":28296,"callId":"t07-c336699b1e8bd6b0","marker":"t07-dc9ad329f240cac4","label":"ABORTED","elapsedMs":2007,"status":0,"bytes":0,"aborted":true}
{"utc":"2026-12-18T16:18:00.192Z","sessionId":"t07-3eb19376798abb93","caseId":"T07-11","callId":"t07-c336699b1e8bd6b0","turn":18,"step":1,"name":"durable_http_probe","marker":"t07-dc9ad329f240cac4","call":237,"result":238,"sourceEventSeqs":[237],"error":true,"info":{"name":"ToolTimeoutError","code":"TOOL_TIMEOUT"},"text":"Error: tool call timed out after 2000ms"}
{"utc":"2026-12-18T16:18:00.188Z","sessionId":"t07-3eb19376798abb93","caseId":"T07-11","callId":"t07-c336699b1e8bd6b0","marker":"t07-dc9ad329f240cac4","error":true,"text":"Error: tool call timed out after 2000ms"}
{"seq":238,"callId":"t07-c336699b1e8bd6b0","error":true,"code":"TOOL_TIMEOUT","text":"Error: tool call timed out after 2000ms"}
```

超时样本已经到达服务，不能推断服务未处理请求。T07-13 和 T07-15 返回相同的 27 字节片段，但前者完整传输后才解析 JSON，后者在正文收齐前断连。探针分别给出格式错误与传输错误，避免两者被同一解析异常掩盖。

<details>
<summary>第二批 26 次调用的关联记录</summary>

第 1～25 行来自 `t07-3eb19376798abb93`。最后一行 T07-10 来自独立 Session `t07-25b471fa673fb52e`，其序号从新 Session 起算。表内次数为探针发起请求数和服务接收数。未启动样本由 TCP 拒绝及无监听事实验证。

| 用例 | callId | 调用 → 结果 seq | 尝试 / 接收 | 结构码或安全文本标签 |
|---|---|---|---|---|
| T07-07.missing | `t07-64841594448f8bfe` | 16 → 17 | 0 / 0 | `INVALID_ARGS` |
| T07-07.type | `t07-7e0568db432b0310` | 29 → 30 | 0 / 0 | `INVALID_ARGS` |
| T07-07.format | `t07-a323413239cb0161` | 42 → 43 | 0 / 0 | `INVALID_ARGS` |
| T07-08.url | `t07-f4611576b2ab3a48` | 55 → 56 | 0 / 0 | `INVALID_ARGS` |
| T07-08.host | `t07-f04d411fea0329ff` | 68 → 69 | 0 / 0 | `INVALID_ARGS` |
| T07-08.port | `t07-7f5a5a1a26cb1272` | 81 → 82 | 0 / 0 | `INVALID_ARGS` |
| T07-08.path | `t07-9f940eb2bbcc42cd` | 94 → 95 | 0 / 0 | `INVALID_ARGS` |
| T07-08.headers | `t07-94754eef59cfa3b9` | 107 → 108 | 0 / 0 | `INVALID_ARGS` |
| T07-08.token | `t07-0b99997c94e452e5` | 120 → 121 | 0 / 0 | `INVALID_ARGS` |
| T07-08.owner | `t07-ace4be9fc00b6059` | 133 → 134 | 0 / 0 | `INVALID_ARGS` |
| T07-08.principal | `t07-0d70d6aa9a29bf91` | 146 → 147 | 0 / 0 | `INVALID_ARGS` |
| T07-08.session_id | `t07-5e7cbd15eea4d9ed` | 159 → 160 | 0 / 0 | `INVALID_ARGS` |
| T07-08.command | `t07-be6395f8bf6fd95b` | 172 → 173 | 0 / 0 | `INVALID_ARGS` |
| T07-08.timeout | `t07-d30d96d72f1d2602` | 185 → 186 | 0 / 0 | `INVALID_ARGS` |
| T07-08.retry | `t07-397cc3b5554b1d89` | 198 → 199 | 0 / 0 | `INVALID_ARGS` |
| T07-08.fault | `t07-720e721f97bd9271` | 211 → 212 | 0 / 0 | `INVALID_ARGS` |
| T07-09 | `t07-61f776f078c97608` | 224 → 225 | 1 / 1 | `HTTP_UNAUTHORIZED` |
| T07-11 | `t07-c336699b1e8bd6b0` | 237 → 238 | 1 / 1 | `TOOL_TIMEOUT` |
| T07-12 | `t07-8b83efdcb125c38f` | 250 → 251 | 1 / 1 | `HTTP_STATUS_503` |
| T07-13 | `t07-3447e14101670cac` | 263 → 264 | 1 / 1 | `HTTP_INVALID_RESPONSE` |
| T07-14.marker | `t07-362f20733ada5c94` | 276 → 277 | 1 / 1 | `HTTP_INVALID_RESPONSE` |
| T07-14.receipt | `t07-768fd279a67a73bb` | 289 → 290 | 1 / 1 | `HTTP_INVALID_RESPONSE` |
| T07-15 | `t07-f51e28d93f095294` | 302 → 303 | 1 / 1 | `HTTP_DISCONNECTED` |
| T07-16 | `t07-c0184678e4db1aee` | 315 → 316 | 1 / 1 | `HTTP_RESPONSE_TOO_LARGE` |
| T07-17 | `t07-b656a2969741c24e` | 328 → 329 | 1 / 1 | `HTTP_REDIRECT_REJECTED` |
| T07-10 | `t07-8109879e3956c552` | 16 → 17 | 1 / 0 | `HTTP_CONNECTION_REFUSED` |

</details>

### 代码与固定版本依据

- [第二批用例与断言](../../experiments/t07/batch-2.mjs) 逐项指定模型输入、故障条件、错误文本、可选结构码、请求次数与字节边界。[驱动](../../experiments/t07/sdk-driver.mjs) 在 SDK、模型回传、服务审计与独立读盘之间匹配 callId、marker 和事件来源。认证失败用 IPC 的 caseId 与请求序号匹配，服务端不依赖未认证的输入。
- [探针](../../experiments/t07/probe/src/index.ts) 通过真实状态码、连接错误、流完成状态、累计字节及回执字段校验生成短错误文本。错误时等待本地请求关闭，不返回原始响应或异常堆栈。[回环限制](../../experiments/t07/loopback.mjs) 为第二批单独记录目标端口的连接尝试、接通与拒绝，地址白名单不变。[独立服务](../../experiments/t07/http-service.mjs) 只允许父进程通过 IPC 指定故障，没有对外开放故障控制接口。
- 固定上游 `packages/core/tools/src/json-schema.ts:561–564,607` 和 `schema.ts:462–469,604–607` 对应参数校验与 `INVALID_ARGS`。`packages/core/tools/src/pipeline.ts:789–795,840–847` 的 errorInfo 和 toolErrorResult 将普通 Error 转成失败文本。`packages/core/tools/src/batch.ts:243–265` 在执行前记录参数，故负例从不使用实际令牌作为工具输入。
- `packages/guard/timeout-policy/src/index.ts:41–80` 读取声明的 timeoutMs，通过 exec.signal 中止工具，等待工具结束后映射为 `TOOL_TIMEOUT`。该结果与 `packages/guard/timeout-policy/tests/timeout-policy.spec.ts:109–127,139–153` 的预期一致。本轮未执行上游单元测试，验收来自真实 6 秒延迟配置与 SDK 回执。

## 第一批回归

使用全新目录 `dsh-t07-uqdC4e` 执行 `--batch-1`。回归样本的服务 PID 为 25220，模型和服务端口分别为 50483 和 50494。实测配置 126 → 127 项，工具 32 → 33 个，唯一新增工具仍为 `durable_http_probe`。加载和注册各一次，四次调用各获得一枚唯一回执，服务四次认证通过并返回 200。与第二批使用相同源码和编译入口，`build.json` 的 SHA-256 相同。

| 轮次 | callId | marker | receipt | 调用 → 结果 seq |
|---:|---|---|---|---|
| 1 | `t07-2690f9b937d77a64` | `t07-51c9d9c3f5f0dbb8` | `r07-77eca09b340b0de1` | 16 → 17 |
| 2 | `t07-f603aad9501be5ed` | `t07-e112f13e9bf37f06` | `r07-4ed50881c9cf6e1c` | 29 → 30 |
| 3 | `t07-55cbbfe0be9c1def` | `t07-251c18af1cbb0358` | `r07-b738603821426270` | 42 → 43 |
| 4 | `t07-cabaa85d14a53386` | `t07-1cfb44879aef8503` | `r07-b4d1671b5410dc4e` | 55 → 56 |

两批分别有 53 和 9 次模型夹具请求。第二批已持久化 376 个事件，第一批回归 80 个。独立复读这五份 Session 后，压缩文件 SHA-256 均未改变。

| 批次与样本 | Host PID | Session | 事件数 | 工具回执 |
|---|---:|---|---:|---:|
| 第二批 · baseline | 4504 | `t07-a88b3428088b8b14` | 18 | 0 |
| 第二批 · installed | 28296 | `t07-3eb19376798abb93` | 335 | 25 |
| 第二批 · refused | 21256 | `t07-25b471fa673fb52e` | 23 | 1 |
| 第一批回归 · baseline | 19976 | `t07-d37257d47f383b5c` | 18 | 0 |
| 第一批回归 · installed | 20592 | `t07-e79966a3a0cb2ec9` | 62 | 4 |

## 第二批复现与证据

沿用上文 PowerShell 7 的 `$node`、`$src` 和 `$pwsh`，使用同一固定构建。在允许创建子进程与命名管道的 Windows 环境执行。每次生成新目录，各批独立运行，不复用故障现场。

```powershell
foreach ($file in 'batch-2.mjs','http-service.mjs','loopback.mjs','sdk-driver.mjs') {
    & $node --check "experiments/t07/$file"
    if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $file" }
}
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-2
if ($LASTEXITCODE -ne 0) { throw 'T07 batch 2 failed' }
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-1
if ($LASTEXITCODE -ne 0) { throw 'T07 regression failed' }
```

首次检查服务脚本时发现请求与响应计数字段同名，已分开命名。最终四项语法检查、两批编译和安装、两个控制器、五个 SDK Host、两个独立服务和五份 Session 的额外只读复核均退出 0。两个批次均有 pnpm peer 警告，运行时入口与共享 dsh-tools 路径检查通过。只读复核仍出现 Node PERM0001 警告。

仅复核磁盘时，使用上文只读复核代码。第二批把 `$sample` 指向 `Join-Path $env:TEMP 'dsh-t07-iXguWn'`，循环模式改为 `'baseline','installed','refused'`。第一批回归指向 `Join-Path $env:TEMP 'dsh-t07-uqdC4e'`，循环模式仍为 `'baseline','installed'`。原始文件在各自临时目录的 `evidence/` 下，系统清理后可通过上面的命令生成新样本。两批的编译入口 SHA-256 为 `6a73319b49fd4fa9314f26906bdff5193933b56ebdbfbafb2bdf930f510bd922`。

<details>
<summary>两批证据文件 SHA-256</summary>

**第二批 · `dsh-t07-iXguWn/evidence/`**

| 文件 | SHA-256 |
|---|---|
| `baseline-history.json` | `6F4E63BD3339D36A90C49DFD13233D623CB55E345475BE886975F466A0FB2880` |
| `baseline-profile.json` | `F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6` |
| `baseline-tools.json` | `637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB` |
| `build.json` | `9D688DB4FF8BBDA892D386C0816045D0B28F3A5D5F7280A7673972081D60DB80` |
| `case-results.jsonl` | `DB8259DBB08FCEC2D4C97F067DCC813813F1C1E0908A093A76631B96278C84F7` |
| `environment.json` | `321F0778D295052BD3DFACE569741D87AB2B26FB43A73CF6BCED984764DFEEA3` |
| `http-audit.jsonl` | `30009B0879217134400DF444A3EF7CAB26F5A8D0A9CDF6779BEEE757BCB7D32D` |
| `installed-history.json` | `D5C118F5F221ACF81E73E97396D74005090981FE723F344099A68DA7BFF70A34` |
| `installed-profile.json` | `2D294CF3CEDF14D0C7B9EC11AEB5ACF5F406F942126788BD51876699FC5205AD` |
| `installed-tools.json` | `83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF` |
| `model-results.jsonl` | `F0D1BF9AC45F4ADD252193D4AC94C0E49E7B1486BE97B6C8E2990F45E070EB7D` |
| `plugin-lifecycle.jsonl` | `9A905A54F7174805BD3E71B2D7A117C209A2268A3D2B204E15F13DB4A8DBE59A` |
| `refused-history.json` | `A8059E5EA63AC780A95F5689FF2D6F04D761090E597ABD1F6C800B74DCD62DF6` |
| `sdk-results.jsonl` | `0846F86FADE8F2F5C4C54D354B557A9C53CD3E7270C4EB5C0D2ADF39494C679F` |
| `tcp.jsonl` | `B365D050C109941E7B33D80BF9E1C2053DAC0AA9EAA35045E4151BDBFFEDF658` |
| `timeline.jsonl` | `E83224D49AEB07E9B72158E654630D9040C4C51CC694FF3C61C4E2024C5535E2` |
| `verdict.json` | `316D7AB04BD78605F651F4E857A71F9A47ED286B56298FC42A66C2165DFDE417` |

**第一批回归 · `dsh-t07-uqdC4e/evidence/`**

| 文件 | SHA-256 |
|---|---|
| `baseline-history.json` | `8E7CB3CD7A5F297E3511FD9C5CA4DD94F9CF35339CF8B23F333D7672C465BEF6` |
| `baseline-profile.json` | `F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6` |
| `baseline-tools.json` | `637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB` |
| `build.json` | `9D688DB4FF8BBDA892D386C0816045D0B28F3A5D5F7280A7673972081D60DB80` |
| `environment.json` | `49AA629049A994C12EE2D58F2DFCAEB4643A8C976BC8A557D06BCB4DF3BE3B40` |
| `http-audit.jsonl` | `ADE622AE15F23930919B1CE9245D49A0980321824751BC2512503498C6C716E2` |
| `installed-history.json` | `A5316EADE31B6B6896CCCAE65C0243469F16308FD0E1945E21CB8FF52B4FAAAF` |
| `installed-profile.json` | `2D294CF3CEDF14D0C7B9EC11AEB5ACF5F406F942126788BD51876699FC5205AD` |
| `installed-tools.json` | `83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF` |
| `model-results.jsonl` | `6576B97CD4334F37D91544AB2D47F7FFB2F25C36CFD0CFA7EE48039DC6A11818` |
| `plugin-lifecycle.jsonl` | `82EE0E143DD59C8601C79BEC4A30E2CF579065265F54A5A6C7FAD2A641C1EA94` |
| `sdk-results.jsonl` | `C21A4C21A5029ABADDA157DD79C57706C3440388C71444D75C61A6024B5D5E34` |
| `timeline.jsonl` | `96C7474E1329294B1BA7C903FB65A4A13C03742CB1F2BC178300A83DF69CEDDA` |
| `verdict.json` | `379CBC84562C6D0D6F65AD59165DDEAAC9302BF403E5C231807BDA84DE61B8C4` |

</details>

### 第二批交付时的边界

- 模型请求正文、SDK 输出、插件日志、完整解压 Session 及写入的证据均检查本轮临时凭据原文和测试服务的受限正文标记，未检出泄漏。日志只保存认证判定，没有认证头。该检查限于本轮已知值和受测通道，无法证明任意日志均可脱敏。
- 第二批结束后，第一批回归在新环境内进行。T07-10 使用独立端口和专用 Host，仅验证无监听连接。没有在故障后复用同一 Session 验证成功恢复，没有操作原生 Jobs、在 Host 退出后访问原服务、重连或卸载插件。测试进程均已正常关闭，临时 profile 保留供复核。
- 第二批交付时，第三批与 T0.7 整体验收仍待执行。下文记录后续实测。

## 第三批实测

**T07-18 至 T07-23 全部通过。** 2026-12-18 UTC，样本 `dsh-t07-43jJVe`，控制器 PID 24476。本轮三批均使用 Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1、pnpm 11.28.5、TypeScript 6.0.3、Cordis 4.2.1 和 DSH 0.3.0-rc.4。固定 Tag `dsh-v0.3.0-rc.4` 和相邻参考树 HEAD 均指向 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。24 份输入与 T0.1 构建逐文件匹配，CLI 和 pnpm 入口哈希通过固定值检查。

| 验收项 | 判定依据 | 实测 |
|---|---|---|
| T07-18 故障后恢复 | 同一 Host 和 Session，错误的紧接下一轮用新 marker 请求回显 | PID 31680 的 `t07-415d11117ebc4964` 中 9/9 恢复，另有一次初始成功。19 次探针调用对应 19 次接收 |
| T07-19 原生 Jobs 共存 | 故障前后各实际调用一次 `job_list({})`，重连及卸载后各追加一次 | 4 次均成功返回 `(no background jobs)`，均未访问 HTTP 服务 |
| T07-20 Host 正常退出 | 收到 SDK 响应，等进程关闭，再检查服务 | 31680 退出码 0、无信号。服务仍监听原端口，请求数 19 |
| T07-21 Host 间独立访问 | 控制器单独发出认证 POST，校验完整响应及服务审计 | 第 20 个请求返回 200，marker `t07-f47fdbe1039784b2`，receipt `r07-6a11b39e40bfcb95` |
| T07-22 新 Host 接入 | 用同一 profile 启动不同 PID、新 Session，验证插件重新加载且能访问原实例 | PID 14700 得到第 21 个请求的回执，服务 PID、端口、启动时间和实例标识未变 |
| T07-23 卸载 | 关停新 Host，执行官方 remove，重启后强制请求旧工具名 | PID 28536 仅见基线 32 个工具。旧名返回 `UNKNOWN_TOOL`，零插件轨迹、零服务端口 TCP 尝试、零新增 HTTP 请求 |

### 同一 Session 的恢复证据

[故障列表](../../experiments/t07/batch-2.mjs)由第二、三批共用。[第三批用例](../../experiments/t07/batch-3.mjs)在每次错误后将服务切回 echo，发起独立的新一轮。每轮只调用一次，不复用失败请求的 marker 或 callId。拒连使用专用无监听端口，单独在第二批回归中验证。第三批只在持续存活的服务上切换故障。

括号内是 Session 的调用 seq → 结果 seq。错误列记录 DSH 的 `TOOL_TIMEOUT` 或插件返回文本中的错误标签。各恢复轮均为 HTTP 200，服务审计、插件、SDK、模型后续请求和落盘文本中的成功回执一致。

| 轮次 | 故障 | 失败 callId (seq) | 错误 | 下一轮 callId (seq) | 新 marker / receipt |
|---|---|---|---|---|---|
| 3 / 4 | `unauthorized` | `t07-d0b095397e722a73` (42 → 43) | `HTTP_UNAUTHORIZED` | `t07-29f0c8c3d3e8c148` (55 → 56) | `t07-b1f112a92ad662a1` / `r07-a5331a3a33f2b6c6` |
| 5 / 6 | `delay` | `t07-637b8a2ce50520b1` (68 → 69) | `TOOL_TIMEOUT` | `t07-181fc6937ed0cd4b` (81 → 82) | `t07-03ea83ef7f6e5278` / `r07-ef2d6875a4d2640b` |
| 7 / 8 | `unavailable` | `t07-d3fcf54cfbe79600` (94 → 95) | `HTTP_STATUS_503` | `t07-ccb24641765de7db` (107 → 108) | `t07-180fc058876e0c2f` / `r07-89a06780c085b000` |
| 9 / 10 | `bad-json` | `t07-d8ba875fe4590345` (120 → 121) | `HTTP_INVALID_RESPONSE` | `t07-7391c37a48212f48` (133 → 134) | `t07-2ef5504bf2669551` / `r07-84c11d8a09b45a1a` |
| 11 / 12 | `wrong-marker` | `t07-aea24107c6a186a2` (146 → 147) | `HTTP_INVALID_RESPONSE` | `t07-11c6723c05a6a610` (159 → 160) | `t07-0dc620971710234a` / `r07-32ec61e3e5b90e3f` |
| 13 / 14 | `missing-receipt` | `t07-5f3e8891328ff2f3` (172 → 173) | `HTTP_INVALID_RESPONSE` | `t07-15fb966116b0db26` (185 → 186) | `t07-9ec571f54dce1c73` / `r07-e58660188fcaeeda` |
| 15 / 16 | `disconnect` | `t07-fb06183156668f76` (198 → 199) | `HTTP_DISCONNECTED` | `t07-8585e4458b93ce1a` (211 → 212) | `t07-db76e9c64ef84bf2` / `r07-e867a906c574eb8a` |
| 17 / 18 | `oversize` | `t07-fbf805377b38c8b9` (224 → 225) | `HTTP_RESPONSE_TOO_LARGE` | `t07-2470527a08a5a9bb` (237 → 238) | `t07-77992fd380a1de06` / `r07-61ea8481fd87d0cc` |
| 19 / 20 | `redirect` | `t07-0cde7779236f9b59` (250 → 251) | `HTTP_REDIRECT_REJECTED` | `t07-e2ca5e04bfb7e02d` (263 → 264) | `t07-b9fd2e9313bf028c` / `r07-5707a5954fb7631d` |

401 在读取请求体前被拒绝，服务只记录存在凭据且认证失败，按用例、请求序号和数量核对。超时轮插件在 2010 ms 记录 `ABORTED`，服务未发送响应头。断连轮服务已发送响应头和 27 字节，105 ms 后未完成即关闭。这两轮审计中的 0 表示未完成响应。超限轮收到 4097 字节，307 的目标命中数为 0。

| 其余 SDK 调用 | Host PID | callId (seq) | 结果或 marker / receipt |
|---|---|---|---|
| T07-19.before | 31680 | `t07-05822ce799e6a7c9` (16 → 17) | `(no background jobs)` |
| T07-18.before | 31680 | `t07-b17419a066c44aef` (29 → 30) | `t07-d8a94db2648a30b9` / `r07-8c679e8e8e1d984d` |
| T07-19.after | 31680 | `t07-4b24c9aae4a08541` (276 → 277) | `(no background jobs)` |
| T07-22 | 14700 | `t07-4909e9506332223b` (16 → 17) | `t07-06e3b38ba66c9c32` / `r07-99d4ff51ae65765c` |
| T07-19.new-host | 14700 | `t07-e1ba5c223c982f43` (29 → 30) | `(no background jobs)` |
| T07-23 | 28536 | `t07-385e613996d0d08f` (16 → 17) | `UNKNOWN_TOOL` |
| T07-19.removed | 28536 | `t07-c0704510dcae1cc7` (29 → 30) | `(no background jobs)` |

### Host 退出与独立服务

[测试服务](../../experiments/t07/http-service.mjs)由控制器单独启动，PID **15300**，实例 `svc-cfb74d2087992f1b`，启动时间 `2026-12-18T16:27:51.463Z`，端点 `127.0.0.1:51211`。模型夹具使用另一端口 51205。六次 IPC 快照均确认原服务正在监听。计数只包含实际 HTTP 接收，快照本身不增加计数。

| UTC | 事件 | PID | 快照请求数 |
|---|---|---|---|
| 16:27:51.478 | 服务快照 before-host | 15300 | 0 |
| 16:27:51.483 | 启动 Host installed | 31680 | — |
| 16:28:00.518 | 收到 shutdown 响应 installed | 31680 | — |
| 16:28:00.583 | Host 退出 0 installed | 31680 | — |
| 16:28:00.894 | 服务快照 after-host-exit | 15300 | 19 |
| 16:28:00.903 | 控制器收到 HTTP 200 echo | 24476 | — |
| 16:28:00.906 | 服务快照 after-controller | 15300 | 20 |
| 16:28:00.913 | 启动 Host reconnected | 14700 | — |
| 16:28:07.159 | 收到 shutdown 响应 reconnected | 14700 | — |
| 16:28:07.229 | Host 退出 0 reconnected | 14700 | — |
| 16:28:07.524 | 服务快照 after-new-host | 15300 | 21 |
| 16:28:08.660 | CLI 移除包，退出 0 | — | — |
| 16:28:09.053 | 服务快照 after-remove | 15300 | 21 |
| 16:28:09.058 | 启动 Host removed | 28536 | — |
| 16:28:15.094 | 收到 shutdown 响应 removed | 28536 | — |
| 16:28:15.160 | Host 退出 0 removed | 28536 | — |
| 16:28:15.527 | 服务快照 after-removed-host | 15300 | 21 |
| 16:28:15.937 | 服务退出 0 | 15300 | — |

[驱动](../../experiments/t07/sdk-driver.mjs)在每个 Host 关闭后核对原始持久化事件。第 20 次请求由控制器用 Node 原生 HTTP 客户端在两个 Host 之间发送，独立核对响应完整性、4096 字节上限、原标记和回执。它没有 SDK callId。第 21 次来自新 Host 的真实工具执行。20 次插件 TCP 连接加一次控制器直连，服务共接收 21 次，得到 12 个互异的有效回执。卸载检查全部结束后，控制器才通过 IPC 通知服务正常停止。

### 卸载后的正反对照

在临时 profile `t07-http` 上运行 `plugin --profile t07-http remove dsh-durable-http-probe`。保留原测试包和服务，把有效服务地址与临时凭据同样提供给卸载后的 Host。模型夹具在工具列表已恢复基线时仍指定旧名并传入有效 marker。SDK 给出 `ToolNotFoundError / UNKNOWN_TOOL`，模型和磁盘均得到 `Error: unknown tool "durable_http_probe"`，随后原生工具调用成功。

[包检查](../../experiments/t07/package-check.mjs)用 lstat 检查包目录及悬空 Junction，用全新 Node 进程从 profile 清单位置解析包名。下表配置比较的是有序的 id、name、disabled 三元组，工具按名称集合比较。卸载后的两个时点还逐项比较了包状态和文件哈希。

| 阶段 | 配置 / bundle / 工具数 | 探针依赖与锁文件 | 包目录 / 独立解析 |
|---|---|---|---|
| 初始化 | 126 / 2 / 32 | 无依赖，尚无锁文件 | 不存在 / `MODULE_NOT_FOUND` |
| 离线安装 | 127 / 3 / 33 | 唯一新增探针，清单和锁文件均有记录 | 实体目录 / `dist/index.js`，与编译入口同哈希 |
| 移除后及验证 Host 退出后 | 126 / 2 / 32 | 依赖、bundle 和锁文件中均无探针引用 | 不存在 / `MODULE_NOT_FOUND` |

卸载后 `package.json` 哈希与初始化时不同，pnpm 留下根 importer 为空的 `pnpm-lock.yaml`。验收覆盖 profile 中的包引用、有效配置、工具可见性及执行行为。未要求目录逐字节还原、清除全局缓存或在运行中的 Host 热卸载。

固定版本的关停处理见 `packages/sdk/server/src/index.ts:77–105`、`server.ts:591–628`，收到响应后仍需等待清理和退出。原生空列表见 `packages/jobs/tool-jobs/src/index.ts:550–571`。旧工具名错误见 `packages/core/tools/src/contracts.ts:397–413`、`pipeline.ts:127–143`。移除和 bundle 对账见 `packages/boot/plugin-manager/src/operations.ts:96–126,566–567,597–609`。沿用 [T0.6 的卸载复核方法](phase-0-t06-plugin.md#L295)，独立验证包解析与实际工具行为。

## 第三批同期回归

先完成第三批，再用同一套脚本、相同的探针编译入口和两个新的临时目录分别回归第一、二批。本节与上面两批的历史样本分开计数。每批并发为 1。

| 本轮样本 | 结论 | 真实调用及接收 |
|---|---|---|
| 第一批 `dsh-t07-PxWRF3`，控制器 17220 | T07-01 至 T07-06，6/6 | 基线 32 个工具，安装后 33 个。服务 12296 监听端口 51309，4 次认证请求各得到一个不同的有效回执 |
| 第二批 `dsh-t07-Zplegj`，控制器 30864 | T07-07 至 T07-17，11/11 | 26 次预期错误。16 次参数拒绝无探针连接，9 次到达服务 31644 的端口 51339，1 次在单独释放的端口 51357 观察到 `ECONNREFUSED` |
| 第三批 `dsh-t07-43jJVe`，控制器 24476 | T07-18 至 T07-23，6/6 | 25 次工具调用含 11 次有效回显、9 次预期 HTTP 异常、4 次原生工具成功及 1 次旧名拒绝。另有 1 次控制器独立访问 |

三批共 **55 次 SDK 工具调用，34 次服务接收**（4 + 9 + 21，含控制器直连）。三个服务的重定向目标命中均为 0。9 个 SDK Host 和 3 个独立服务均正常退出，未强制结束进程。通过逐条比对 callId、来源 seq、结果正文、错误标志和可用的原生错误码，核对 SDK、模型后续请求和 Session 之间的对应关系。模型请求中只有工具结果文本和错误标志，不要求模型持有 SDK 的 seq 或原生错误码。

<details>
<summary>本轮回归的 4 次正常调用及 26 次负向调用</summary>

| 轮次 | callId | 调用 → 结果 | marker | receipt |
|---|---|---|---|---|
| 1 | `t07-f7a306ea2a886ae8` | 16 → 17 | `t07-23a1d8c623aeee6d` | `r07-deaeba8f44c9ec43` |
| 2 | `t07-4df43d63b6919747` | 29 → 30 | `t07-59446b7024fd846e` | `r07-a0e1d0d934a768bc` |
| 3 | `t07-ef3c437661d47edd` | 42 → 43 | `t07-a2de46088993cfdf` | `r07-02f6315de37e8ea2` |
| 4 | `t07-e7a8a6b92fc5561b` | 55 → 56 | `t07-1e5822c479a8455d` | `r07-e381b840721af119` |

| 子用例 | callId | 调用 → 结果 | 原生码或错误标签 | TCP 尝试 / HTTP 接收 |
|---|---|---|---|---|
| T07-07.missing | `t07-aa9462a1c18d7c5e` | 16 → 17 | `INVALID_ARGS` | 0 / 0 |
| T07-07.type | `t07-7433bd42b7776ece` | 29 → 30 | `INVALID_ARGS` | 0 / 0 |
| T07-07.format | `t07-c68a9221b6f8e268` | 42 → 43 | `INVALID_ARGS` | 0 / 0 |
| T07-08.url | `t07-72541f61c3e417c4` | 55 → 56 | `INVALID_ARGS` | 0 / 0 |
| T07-08.host | `t07-9573f1be5f308d09` | 68 → 69 | `INVALID_ARGS` | 0 / 0 |
| T07-08.port | `t07-fdd5943a2857af7a` | 81 → 82 | `INVALID_ARGS` | 0 / 0 |
| T07-08.path | `t07-486c60c018c5687d` | 94 → 95 | `INVALID_ARGS` | 0 / 0 |
| T07-08.headers | `t07-8e711e7f01c609da` | 107 → 108 | `INVALID_ARGS` | 0 / 0 |
| T07-08.token | `t07-85d3b126e129854a` | 120 → 121 | `INVALID_ARGS` | 0 / 0 |
| T07-08.owner | `t07-11efe6bf600c95a0` | 133 → 134 | `INVALID_ARGS` | 0 / 0 |
| T07-08.principal | `t07-5608f82ff3729f23` | 146 → 147 | `INVALID_ARGS` | 0 / 0 |
| T07-08.session_id | `t07-7527d4749344e9f3` | 159 → 160 | `INVALID_ARGS` | 0 / 0 |
| T07-08.command | `t07-77726cbfd5de92c7` | 172 → 173 | `INVALID_ARGS` | 0 / 0 |
| T07-08.timeout | `t07-64b23501c312705c` | 185 → 186 | `INVALID_ARGS` | 0 / 0 |
| T07-08.retry | `t07-a0542dfad4d1ccba` | 198 → 199 | `INVALID_ARGS` | 0 / 0 |
| T07-08.fault | `t07-53e4da25b3bc8e96` | 211 → 212 | `INVALID_ARGS` | 0 / 0 |
| T07-09 | `t07-85ffa1e54b3b4c6d` | 224 → 225 | `HTTP_UNAUTHORIZED` | 1 / 1 |
| T07-11 | `t07-0ee10bc85b0c24c2` | 237 → 238 | `TOOL_TIMEOUT` | 1 / 1 |
| T07-12 | `t07-5111e36ff9d4c725` | 250 → 251 | `HTTP_STATUS_503` | 1 / 1 |
| T07-13 | `t07-a4ae9fb77e74c91e` | 263 → 264 | `HTTP_INVALID_RESPONSE` | 1 / 1 |
| T07-14.marker | `t07-adde7ad1c1ba2d4b` | 276 → 277 | `HTTP_INVALID_RESPONSE` | 1 / 1 |
| T07-14.receipt | `t07-cdb23de97837085a` | 289 → 290 | `HTTP_INVALID_RESPONSE` | 1 / 1 |
| T07-15 | `t07-e525c090f02448be` | 302 → 303 | `HTTP_DISCONNECTED` | 1 / 1 |
| T07-16 | `t07-c3fca30953947bf3` | 315 → 316 | `HTTP_RESPONSE_TOO_LARGE` | 1 / 1 |
| T07-17 | `t07-c4021a5b9cdaabb3` | 328 → 329 | `HTTP_REDIRECT_REJECTED` | 1 / 1 |
| T07-10 | `t07-08d907c704b780c1` | 16 → 17 | `HTTP_CONNECTION_REFUSED` | 1 / 0 |

第二批回归的插件超时耗时 2004 ms，断连耗时 110 ms。超时通过 DSH 的 `exec.signal` 传播，插件记录 `ABORTED`。其他错误映射与[第二批实测](#第二批实测)一致。拒连在单独的 Host 和 Session 中执行，其 seq 独立计数。

</details>

## 本轮复现与证据

从本项目根目录、在允许创建子进程和命名管道的 Windows 环境中使用 PowerShell 7执行。沿用[第一批复现与只读复核](#第一批复现与只读复核)的 T0.1 构建路径和版本预检。运行器只在新临时 Home 初始化一次 SDK profile。第三批仅移除该样本内的探针，前两批的独立回归目录保留安装状态。

```powershell
$r=Join-Path $env:TEMP 'dsh-t01-2eadee97'
$src=Join-Path $r 'src'
$node=Join-Path $r 'tools/node-v26.15.1-win-x64/node.exe'
$pwsh=(Get-Command pwsh.exe).Source
foreach ($f in 'batch-3.mjs','package-check.mjs','batch-2.mjs','http-service.mjs','loopback.mjs','sdk-driver.mjs') {
    & $node --check "experiments/t07/$f"
    if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $f" }
}
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-3
if ($LASTEXITCODE -ne 0) { throw 'T07 batch 3 failed' }
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-1
if ($LASTEXITCODE -ne 0) { throw 'T07 batch 1 regression failed' }
& $node experiments/t07/sdk-driver.mjs $src $pwsh --batch-2
if ($LASTEXITCODE -ne 0) { throw 'T07 batch 2 regression failed' }
```

六个语法检查、三次 TypeScript 编译、三次 CLI 离线安装、一次 CLI 卸载及三次控制器运行均退出 0。每批安装出现 pnpm peer 警告，运行时入口和共享 dsh-tools 路径一致，未穷举所有 peer 实例。三批的 `build.json` 哈希一致，均含 11 份输入。编译入口 SHA-256 为 `6a73319b49fd4fa9314f26906bdff5193933b56ebdbfbafb2bdf930f510bd922`。

独立复核另执行 9 次 `& $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id '' --turns`。按上文只读循环将 `$sample` 指向对应批次的 `%TEMP%/<样本名>`，模式见下表。所有摘要与驱动保存值一致，压缩文件哈希与驱动记录一致，复读前后未变。Node 发出 `PERM0001` 提示，允许 native addons 会影响权限模型的隔离保证。

<details>
<summary>9 份压缩 Session 的独立复读结果</summary>

| 批次 / 模式 | Host PID | Session | 事件 / 工具结果 | SHA-256 |
|---|---|---|---|---|
| 3 / baseline | 18228 | `t07-f444a867e9b2bfef` | 18 / 0 | `0F98FF63BD82BFEFE03B3CE67084CFDC5040A99ED4848BD64656DA043132DF57` |
| 3 / installed | 31680 | `t07-415d11117ebc4964` | 283 / 21 | `BC2BE194C41158FD915321BEA3E6A4F6D00B8C8E3FE8A8FEE46A441D9BF5E715` |
| 3 / reconnected | 14700 | `t07-9efe496d25cd1bb1` | 36 / 2 | `018EF4597C2F88A69FE7E92912A60ADD007E9B4EDBE608A02C424FDF24552DC0` |
| 3 / removed | 28536 | `t07-a949a43ac1e0218e` | 36 / 2 | `DA4B2EECD89DDDFBA5C1D7041F0354EE4D1A96BF62D13AE2207D7755BAF7BDBC` |
| 1 / baseline | 14384 | `t07-42089d1ad260bdc3` | 18 / 0 | `E0DDC2B1395C83F3AC130D9D284AF842F5F74FD8B2838B90E71161247551A7EB` |
| 1 / installed | 572 | `t07-89bbffdda558df78` | 62 / 4 | `8C851233966F426F701CAA874A9077F4DA731E2FE995EF0BCB64164BA2DE0ECC` |
| 2 / baseline | 19372 | `t07-98ff21c029cb8db6` | 18 / 0 | `9331969896F17639CDCA847DA9F00FDB78C95AD0583D47AEE20B37156EFF20D4` |
| 2 / installed | 27516 | `t07-26bcb7d8e21fdc80` | 335 / 25 | `BD9AA72C5F05F07AE760B961382D365E60E5E2CDF476E4FDC0D0F2903402D4FE` |
| 2 / refused | 29180 | `t07-b7749b2ac30b0f2e` | 23 / 1 | `E04B119A458B5B14F48AE12B8DA413329E1C069DAD7D3DB0B07696A15C83C581` |

</details>

本机原始证据保留在各样本的 `evidence/` 中。第三批可从 `verdict.json` 和 `recovery.json` 定位用例，用 `timeline.jsonl`、`service-snapshots.jsonl`、`controller-echo.json`、`http-audit.jsonl` 核对生命周期，再与 `*-package.json`、`*-profile.json`、`*-tools.json`、`tcp.jsonl` 和结果记录交叉验证。临时目录可能随系统清理消失。本页保留脱敏实测记录和哈希，重跑会生成新 PID、端口、标记及回执。

<details>
<summary>本轮三批 60 份证据的 SHA-256 清单</summary>

```text
# dsh-t07-43jJVe/evidence/
FFE952906D5BAE48F68BE1A9EC157FBB0498181F5A5719C1B7D01D078835AE44  after-removed-package.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  after-removed-profile.json
634030E45E18A6EF8B9350788DDAF271B23C7D5DB42966EA6BD31B82F28CD354  baseline-history.json
9856967D1C52F49CFC1EE5BC7F76B800C58C4965F4A74AD4AAFDBC0148F2BDEC  baseline-package.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  baseline-profile.json
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
9F6E33D579615767B1EF77889F56EA9206E4D4E952A2981CBD99644D0AF326A5  build.json
2F27372E9D82AEEB4D246E5412D37AC0F7A95A8E4E670A7FF4769F942E28FF7E  controller-echo.json
150A592A606F96B62E5F7796C785C73E5DC79333B19FBBE8CDB4974215F0A386  environment.json
6D4E6EDA2AF96779E830F5634CC5FC1A5AA758AB03B0EE3797646C08531331B4  http-audit.jsonl
C66482E895EC2A7281D17204995D29037DA169EA83AEB054B9ABC7030E6B40F6  installed-history.json
9DFAFE70DB7A9C3FC1AFF6210080778F81583EF50BB3FB3C1A763B3BE2391A34  installed-package.json
2D294CF3CEDF14D0C7B9EC11AEB5ACF5F406F942126788BD51876699FC5205AD  installed-profile.json
83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF  installed-tools.json
382991F3435364FB1C3459615F14AB1378D8070E7FED11DDEF24BAB0C9C843A2  model-results.jsonl
7F69AFDF80200BE173A61B9379DDEB803DB8791528E18C6818BFDFC14CFCFC7E  plugin-lifecycle.jsonl
A24303A5C98675C4710B30193C7072CBB78B8BA28BE84ADC44BB9A0C5076EAD7  reconnected-history.json
83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF  reconnected-tools.json
5DCDA97003B200FAED2A7A7704E450664DB31F55692F140DD4D962B9CEE293B3  recovery.json
178FBB55FEE05C90BCDDDA8F58BA76542157C8EF63B357D40E11915A177764BE  removed-history.json
FFE952906D5BAE48F68BE1A9EC157FBB0498181F5A5719C1B7D01D078835AE44  removed-package.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  removed-profile.json
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  removed-tools.json
E89E67AF9614F6301F8265474ECB6656AE592C1871ECFA6920D2DC58A54D3496  sdk-results.jsonl
A837DB55309B9FFCCA0FB86BFFC35BCD1E234BE86871A2EAA9A36779FF8FF4DF  service-snapshots.jsonl
D1A91850B8FB51B348BE97DD145B03EC29B26371F38B0BF2E5D68D93751DFA59  tcp.jsonl
1D121E8D514FF0407410DD585997961D912070BF2B83D5095353BDD14F976A3E  timeline.jsonl
B75A446B72F220001F088F0841C2B9767A1E4AC891EE1D3302B25DCAEBED2CCF  verdict.json

# dsh-t07-PxWRF3/evidence/
31F0876984EE48F29027DFD5DD90867F3E0148B16B13E3B825A6486DC18874BC  baseline-history.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  baseline-profile.json
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
9F6E33D579615767B1EF77889F56EA9206E4D4E952A2981CBD99644D0AF326A5  build.json
D66FE9530234701A95D96FE317012C51F4DC46029D9B030DD3EF6EE98BE99B60  environment.json
3CD55A54DBDB1644669DB51D0EFB0D5FDCD1BC7153AE395CC31306C44630C2EF  http-audit.jsonl
C768A8990D6BCDAE9C6CEDB07DD4A9D20B76AFF39E76951D78602CDFAB6CE9A4  installed-history.json
2D294CF3CEDF14D0C7B9EC11AEB5ACF5F406F942126788BD51876699FC5205AD  installed-profile.json
83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF  installed-tools.json
422F49F2B143D9783DF4B7934BC96AF4048B4621E674B6105119B8E426A0A3EB  model-results.jsonl
B38A9466208E3D1A4C6271556D9D45094F7C189BAFE789667A4E29FF028FCBCB  plugin-lifecycle.jsonl
B729298F14128547A16A714F5B2974BF1347DB3D4AE53048548B9821FC89EE0D  sdk-results.jsonl
5EA98567A7EF7C093C3B09A50E447212D83D4C2EFC805AE3A2A225F675BDE650  timeline.jsonl
39ABB03B13BA8EA01D4364C6672A4A5EC72B1020CD835D568804D3936747DA5B  verdict.json

# dsh-t07-Zplegj/evidence/
15B11A2EBC2257354B73F1ED421D742040AB4026E66415187FC4C2A0B6EADCD4  baseline-history.json
F4E915E901B7138BD0ECF28CBBF5AFC9844BC29EA1ECA50477DC94C10B8A3CE6  baseline-profile.json
637224F6387AE83A04DF08BE5B04ED4212A78E09999708AEDEAF1B717B37D3FB  baseline-tools.json
9F6E33D579615767B1EF77889F56EA9206E4D4E952A2981CBD99644D0AF326A5  build.json
5DDBE437AF116B2D88F36E7C6BF6EFF42E18FC466D493CD85E153EC2A1C5CEC4  case-results.jsonl
3D7609D2EBB9D5C1179510F88C813276AADC3229EF320E74C982D51BA5957977  environment.json
2B352CF3B87E9CA554CDA0A21B3DBF3913651F94A6A0EE4C5D4DBB2A04287E4E  http-audit.jsonl
F3E0E53B36DE9D6F2F05BEA00910AC327F4A716AFF0EDCDBF931A362113BBE5D  installed-history.json
2D294CF3CEDF14D0C7B9EC11AEB5ACF5F406F942126788BD51876699FC5205AD  installed-profile.json
83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF  installed-tools.json
F28EDF4921711406BECB7995CE70B26E74F72C37BB0F1BA7E99261593FB8A006  model-results.jsonl
DD339FC90FAA828EF2257738BA9F8510AE71055274028B1EAD92C5F629D3267B  plugin-lifecycle.jsonl
9818A08E75B9E64AABF9EF21101EBE894A34A824FC9CBB0111D51915EE9425E9  refused-history.json
83A4488B06BAABBD9C48EFE35133E95826A10CBD662C4EA06E0CAD9B64C684BF  refused-tools.json
38442906DCC98703028AF42F7541EEF66B8BE18076E0992702E129CEEBDA2B84  sdk-results.jsonl
9FA4D0F16245D6907683893BBEE0284FEE374BD804197CEF09BD785B7325A2A7  tcp.jsonl
0D99300F5D05DC4EE4D5E19729BF370D700D1DFFD973D3792C523D62641155F6  timeline.jsonl
AAFDA2890F7C49FCFD5130E84841216D07A8DBEFA156DE8C7FFA694165C2DA88  verdict.json
```

</details>

## T0.7 整体验收结论

**通过 [T0.7 技术预研验收](phase-0-validation.md#L50)，共 23/23 项。** 在上述固定 Windows 环境，独立 Cordis 插件能通过真实 DSH Agent 工具执行链路调用受信配置指定的进程外 HTTP 服务，错误可见且有界。故障解除后同一 Session 的新请求成功。Host 正常退出后服务仍可用，重启的 Host 能重新接入。卸载后工具不可见且旧调用被明确拒绝。

- **范围与限制**　使用本地 Messages 夹具确定性指定工具，未调用外部模型或付费 API。观测限于回环 HTTP 固定回显、单并发和正常关停。没有验证服务崩溃恢复、Host 强制退出、原 Session 恢复、持久化 Job 接管或跨平台行为。原生共存检查限定为实际调用空列表，未执行原生后台任务。故障后发起的是新调用，不能据此推断自动重试安全或副作用只执行一次。
- **凭据与网络**　探针只接受测试 marker，目标和临时凭据由控制器传递。对受测模型请求正文、SDK 输出、插件跟踪、解压历史及写入证据检查本轮凭据原文和受限正文标记，未检出泄漏。Node Socket 限制仅用于本地测试。没有验证生产鉴权、可信 Session 绑定或命令授权。
- **交接**　本轮仅修改上述 [SDK 驱动](../../experiments/t07/sdk-driver.mjs)、[服务](../../experiments/t07/http-service.mjs)、[共用故障列表](../../experiments/t07/batch-2.mjs)及本报告，新增 [第三批用例](../../experiments/t07/batch-3.mjs)与[包检查](../../experiments/t07/package-check.mjs)。探针、依赖、上游、PRD 与 ADR 未改。分支 `research/phase-0`，起始与当前 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`。工作区保留未提交文件，未执行 Git 写操作，未核验远端。该 SHA 仅标识起始基线。
- **门禁**　本轮三批无失败或跳过项，未运行上游完整测试套件。沿用 T0.6 的实体目录安装路径，未变更既定验收标准。结论限于 [PRD §9 T0.7](../PRD.md#L514) 的进程外调用证据。FR-01 完整产品验收及 Phase 0 Go/No-Go 仍需其他任务的证据。未进入 T0.8。
