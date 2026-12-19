# T0.6 · 独立 Cordis 插件加载、调用、释放与本地包管理

2026-12-18，Windows。对应 [PRD §9 T0.6 / FR-01](../PRD.md)、[实验计划](phase-0-validation.md) 和 [ADR-001 草案](../adr/ADR-001-dsh-integration.md)。

**建议按当前 Windows 固定版本的 `file:` 路径验收 T0.6。** [第二批](#第二批实测结果) 验证异常、共存和同进程注销。[第三批](#第三批实测结果) 的普通目录安装仍有 Junction 残留。[T06-13-R1](#t06-13-r1) 已验证推荐安装方式的初装、三轮重装、物理清理与版本拒绝。

第一批在普通 SDK 的原生工具注册表中，经两种路径加载同一份独立编译的探针后，模型请求中的工具从 32 个变为 33 个，唯一新增项为 `durable_probe`。两个插件 Host 各完成两轮真实 Agent 调用，四次结果均进入下一次模型请求并持久化。模型使用本地脚本化响应，未测试真实模型自主选择工具的能力。

## 第一批实测结果

| 用例 | 验收依据 | 结果 |
|---|---|---|
| T06-01 无插件基线 | 启动时尚未编译探针，取首个模型请求的工具列表 | 32 个，无探针，无调用，无插件日志 |
| T06-02 Overlay 合成 | 两次解析 `--dump-config` | 各 127 行配置项，探针各出现一次，均指向同一入口。tools、tool-registry-native、tool-jobs 和 sdk-jsonrpc-server 均在 |
| T06-03 Cordis 加载 | 在插件自己的 `apply` 和注册成功后分别输出诊断，比较进程和模块真实路径 | 两个 SDK Host 分别激活一次、注册一次，插件入口与宿主工具模块均匹配 |
| T06-04 Agent 可见性 | 每次请求按名称逐项比较，并检查描述、输入类型及必填字段 | 两个样本各 4 次请求，均仅增加 `durable_probe`，要求一个字符串字段 `marker` |
| T06-05 真实调用 | 用独立 callId 和 marker 对照插件、SDK、下一次模型请求及磁盘记录 | 4/4 一致，每个 callId 只执行一次，无失败样本 |

| 样本 | Host PID | Session ID | 完成轮数 | 持久化事件 | 工具调用 |
|---|---|---|---|---|---|
| 无插件 | 1400 | `t06-59dd09b92eb71cad` | 1 | 18 | 0 |
| 绝对路径 | 4232 | `t06-5b88e7f17b1f03a8` | 2 | 36 | 2 |
| 相对路径 | 31032 | `t06-cfd9848b694f8feb` | 2 | 36 | 2 |

| 路径 / 轮次 | callId | marker | tool/call → tool/result 的 seq |
|---|---|---|---|
| 绝对 / 1 | `t06-ab668967d5e5dcd2` | `t06-3d72e8e5d88998f8` | 16 → 17 |
| 绝对 / 2 | `t06-1709c74f07e756ff` | `t06-d25f3c228fa1537c` | 29 → 30 |
| 相对 / 1 | `t06-2807f8a051b8113d` | `t06-6aa81d627ec1b8e3` | 16 → 17 |
| 相对 / 2 | `t06-fca23649da2521cb` | `t06-2c39eafeb6500da6` | 29 → 30 |

### 一次完整调用的证据

以下是绝对路径样本的脱敏日志节选。时间为控制器接收时的 UTC，各通道异步到达，依靠 callId 关联。

```jsonl
{"utc":"2026-12-18T15:11:15.787Z","mode":"absolute","event":"apply","pid":4232,"hostToolsMatch":true,"entryMatches":true}
{"utc":"2026-12-18T15:11:15.788Z","mode":"absolute","event":"registered","pid":4232}
{"utc":"2026-12-18T15:11:16.078Z","mode":"absolute","event":"execute","pid":4232,"callId":"t06-ab668967d5e5dcd2","marker":"t06-3d72e8e5d88998f8","agent":true,"count":1}
{"utc":"2026-12-18T15:11:16.108Z","mode":"absolute","callId":"t06-ab668967d5e5dcd2","text":"{\"ok\":true,\"marker\":\"t06-3d72e8e5d88998f8\",\"source\":\"durable_probe\"}"}
{"utc":"2026-12-18T15:11:16.114Z","mode":"absolute","sessionId":"t06-5b88e7f17b1f03a8","callId":"t06-ab668967d5e5dcd2","marker":"t06-3d72e8e5d88998f8","call":16,"result":17,"turn":1,"step":1,"text":"{\"ok\":true,\"marker\":\"t06-3d72e8e5d88998f8\",\"source\":\"durable_probe\"}"}
```

插件注册后，DSH 在模型请求中实际提供的工具声明如下。

```json
{
  "name": "durable_probe",
  "description": "Echo a non-sensitive T06 test marker.",
  "input_schema": {
    "type": "object",
    "properties": {
      "marker": {
        "type": "string"
      }
    },
    "required": [
      "marker"
    ]
  }
}
```

## 设计和调用链

- 使用 [T0.1 独立构建](phase-0-baseline.md) 和 [T0.5 普通 SDK 对照](phase-0-t05-lifecycle.md)。Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1、pnpm 11.28.5、TypeScript 6.0.3、Cordis 4.2.1、DSH 0.3.0-rc.4。参考仓库 `dsh-v0.3.0-rc.4` 和 HEAD 均为 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。复核了 12 份清单、配置、源码和测试夹具。下列上游行号均相对该 SHA。
- [探针](../../experiments/t06/probe/src/index.ts) 只注入 `tools`，调用 `ctx.tools.register(defineTool(...))`。输入是 `t06-` 加 16 位小写十六进制标记，输出为 `ok`、`marker`、`source`，通过 `output.render` 形成单个 JSON 文本块。工具不启动命令、不调用外部服务、不创建 Job。仅检查执行上下文存在 Agent，未推断身份或权限。
- [控制器](../../experiments/t06/sdk-driver.mjs) 在两仓库之外新建空白 Home、工作区及临时目录。3 个 Host 依次使用同一隔离环境、不同 Session，权限为 `workspace-write`，遥测关闭。复用 [Node 回环限制](../../experiments/t05/loopback.mjs) 和上游 `apps/cli/tests/profiles/sdk/fixtures/messages-response.ts:1–10`。9 个模型请求包含基线的 1 个及四次调用各 2 个。夹具仅发起 `tool_use` 并在看到真实结果后返回固定结束文本。没有真实 API、模型密钥或付费请求。
- **编译与解析**　复用上游构建中的 tsc，临时配置继承 [tsconfig.json](../../experiments/t06/probe/tsconfig.json)，仅为类型检查定位固定构建的声明文件。运行时 ESM 保留 `@deepseek-ai/dsh-tools` 包名。产物位于临时 `DSH_HOME/profiles/sdk/t06/probe/`，未在插件目录安装依赖。绝对路径由控制器生成，[相对路径](../../experiments/t06/overlay.patch.yml) 以临时 patch 所在目录为基准。插件中 `import.meta.resolve` 的真实路径与 CLI 依赖的 `dsh-tools/lib/index.js` 相同。仅验证了 profile 内暂存的产物，未验证任意外部目录或已安装包的解析。
- **加载**　`packages/boot/app-boot/src/profile-context.ts:75–85 → index.ts:555–575,1378–1390` 组合配置、转换文件 URL、挂载并审计 Loader。`vendor/loader/src/config/entry.ts:263–275 → vendor/cordis/src/fiber.ts:275–287` 导入并执行插件。SDK 的 stdout 专供 JSON-RPC，插件诊断只写 stderr。`apps/cli/src/dump-config.ts:1–6` 表明配置合成本身不会启动插件。
- **注册与分派**　`packages/core/tools/src/index.ts:168–179` 登记作用域内的工具。`packages/core/agent-loop/src/agent.ts:295–296,568–575 → packages/core/tools/src/index.ts:556–575 → pipeline.ts:392–395,670–683` 捕获声明、选择根、执行并渲染。`packages/core/tools/src/schema.ts:97–107,604–608` 显示根参数开放，探针额外限定字段和标记格式。本批只验证合法输入。
- **验收**　`packages/core/tools/src/batch.ts:243–265` 写入调用及回执，`packages/sdk/server/src/server.ts:223–231` 转发事件。核对 Session、turn、step、`sourceEventSeqs`、callId 和返回文本。对照 `packages/llm/llm-deepseek/src/serialize.ts:118–146` 在下一次请求中匹配相同 ID 的 `tool_use` 与 `tool_result`。正常关闭后由 [T0.5 独立读取器](../../experiments/t05/read-history.mjs) 读取已落盘部分，3 个 Session 均无内存补齐事件和 Job 事件。

## 复现与复核

在本项目根目录运行 PowerShell 7。以下 `$r` 指向现有 T0.1 隔离构建，控制器会核对 CLI 文件哈希，使用不同产物应先复核构建基线。Windows 需要允许 Node 创建子进程及管道。本轮已在获准的宿主环境运行控制器，退出码 0，三个 SDK 进程均正常退出。

```powershell
$src = Join-Path $r src
$node = Join-Path $r tools/node-v26.15.1-win-x64/node.exe
$pwsh = (Get-Command pwsh.exe).Source
& $node --check experiments/t06/sdk-driver.mjs
& $node "$src/node_modules/typescript/bin/tsc" --version
& $node experiments/t06/sdk-driver.mjs $src $pwsh
```

只读复核已有样本时，跳过控制器。按本次 Evidence root 读取如下，复跑时替换样本目录。独立复读的结果与 3 份 history 摘要一致，压缩 Session 文件在复读前后 SHA-256 不变。Node 对 `--allow-addons` 发出权限警告，未将它作为安全边界。

```powershell
$sample = Join-Path $env:TEMP dsh-t06-hDtkfb
foreach ($mode in @('baseline','absolute','relative')) {
    $saved = Get-Content -LiteralPath (Join-Path $sample "evidence/$mode-history.json") -Raw | ConvertFrom-Json
    & $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id '' --turns
}
```

原始证据在本机临时样本的 `evidence/`，可能被系统清理。配置摘要只保留选定行，工具摘要保留名称及探针声明。仓库中只保存上述脱敏记录、代码和复现方法。

| 文件 | SHA-256 |
|---|---|
| DSH CLI 入口 | `d35e3bd512c438ff509e4b0d0a39fc63d07076d340ea9d6a2a848c3a7c7e74ce` |
| 编译后的探针 | `db263d8649c51cec5bab0c54980fd138c16fa57f20fffc70312736d87cb68f34` |
| `baseline-tools.json` | `C6A4CD111C34260BAF5761EE5E5C95EEDF51254658E68E9CE6FE5166D314DA03` |
| `absolute-tools.json` | `517E886999048BA158B11E32816ABBF1BDE575D000F8602D4BC5299E713D011C` |
| `relative-tools.json` | `517E886999048BA158B11E32816ABBF1BDE575D000F8602D4BC5299E713D011C` |
| `plugin-lifecycle.jsonl` | `0EC39A06203B0657359EFA27C585FDB71A2A752DD59C670A00AF875B4F91AF81` |
| `sdk-results.jsonl` | `9073B72C2B33C381739A88BFC782C7789794D1915665AA7F7A6BE81043F8558E` |
| `model-results.jsonl` | `138A732D786521076BAEF0358B2120FE9F8B17A6AB20866460F904AC84BCD04C` |
| `absolute-history.json` | `77C6F905EA5453516E2DF4E3702738CBCFE897DD6F98C9D1CC148F10CA5C82CA` |
| `relative-history.json` | `AB7C719555101C50D3FAE75C54525B835156D24A40A00A44541B6B3B78B3AEE4` |

## 第二批实测结果

**六项通过。** 2026-12-18 在上述 Windows 环境复用固定 DSH 构建。当前项目起始 HEAD 为 `f918b3c84191900002c1930f01edd05316bc2664`，分支 `research/phase-0`，本次改动未提交。在第一批的 12 份输入之外，复核 Cordis、工具定义及分派、Scope、原生 Job 工具、SDK、Agent 和模型序列化的 10 份源码，均与固定 SHA 相符。模型仍由回环夹具控制，DSH、Cordis、Agent Loop、工具分派及 Session 持久化真实运行。

| 样本 | Host PID | Session ID | 完成轮数 | 落盘事件 | 工具调用 | 预期拒绝 |
|---|---|---|---:|---:|---:|---:|
| 基线 `baseline` | 30824 | `t06-72fdf59b94632758` | 1 | 18 | 0 | 0 |
| 异常与共存 `errors` | 30836 | `t06-a1c41c9c856e1b51` | 9 | 127 | 9 | 6 |
| 同进程生命周期 `lifecycle` | 25972 | `t06-e81e0759517fb473` | 6 | 94 | 6 | 2 |

共 31 次本地模型请求。15 组 Agent 调用的 SDK 事件、后续模型请求和磁盘回执逐一相符，含 4 次探针成功、3 次原生工具成功和 8 次预期拒绝。全部轮次均为 `completed`，工具失败由 `isError` 和错误码确认。无额外执行、无 Job 事件、无内存补齐事件。另有两次无 `log` 的直接分派，单独核对返回对象，不计入 15 次。

### 异常和共存

| 用例 | 操作与实测结果 | 判定依据 |
|---|---|---|
| T06-06 参数校验 | 6/6 返回 `ToolArgsError / INVALID_ARGS`。DSH 拒绝缺少 `marker` 和传入 `marker: 42` 的请求。探针拒绝 17 位十六进制后缀及分别附加 `owner`、`command`、`session_id` 的请求 | `errors` 第 2～7 轮的回执 seq 依次为 30、43、56、69、82、95。仅后四次进入探针参数检查。六次均未增加成功计数。第 8 轮合法请求成功，seq 107 → 108，计数 1 |
| T06-07 缺少 tools | 在同一 SDK 进程中新建没有 `tools` 的 Cordis Context，挂载同一探针。等待加载返回后 Fiber 为 `PENDING(0)`，释放后为 `DISPOSED(4)` | 该 Context 中 `get('tools')` 为 undefined，无探针 apply 或注册。只测了依赖缺失的 Cordis 行为，未移除运行中 SDK 的核心服务 |
| T06-08 同作用域重名 | 第二个 Fiber 进入 apply，报 `tool "durable_probe" is already registered`，状态 `FAILED(3)`，随后释放 | 原定义对象引用未变，Agent 可见同名项恰好一个，第 2 轮调用延续计数 |
| T06-09 无 Agent | 向 `ctx.tools.execute` 传合法标记和 signal，省略 agent 与 log。探针主动拒绝，返回 `isError=true`，消息为 `An Agent is required for this probe`，无结构化错误码 | `t06-no-agent` 仅有拒绝记录。DSH 允许独立分派，普通 Error 不携带 HarnessError 的 code。此检查不证明身份绑定 |
| T06-10 原生工具共存 | 对每次请求逐名比较基线。注册后 32 → 33，唯一增量为探针，撤销后精确回到 32。异常前后及最终释放后实调 `job_list({})` 均返回 `(no background jobs)` | `errors` 的 seq 16 → 17、120 → 121，`lifecycle` 的 87 → 88。`job_output`、`job_kill` 仅核对声明。本批没有创建、读取输出或取消 Job |

### T06-11 同一进程的注销与释放

[测试辅助插件](../../experiments/t06/registry-checks.mjs) 通过临时 overlay 加载，在每轮 `turn/end` 后等待 Agent 空闲。测试动作按固定轮次执行，向控制器确认后才允许下一轮。每次都检查同一 Agent 与 Session 对象、`get`、`getAll` 和原生 `job_list` 的可见性。PID **25972** 及 Session 全程不变。表内工具数同时核对该轮首次请求与结果回传请求。

| 轮次 | 工具数 | callId | 调用 → 回执 seq | 结果及轮后操作 |
|---:|---:|---|---|---|
| 1 | 33 | `t06-565b7c42c417a46d` | 16 → 17 | 原注册成功，计数 1。随后验证重名和无 Agent |
| 2 | 33 | `t06-5e403457a5f09071` | 29 → 30 | 原注册仍成功，计数 2。保留旧 ToolStep 并执行注销函数 |
| 3 | 32 | `t06-327b328f4bae9d98` | 44 → 45 | `UNKNOWN_TOOL`。随后释放旧 Fiber，重新挂载，验证旧 ToolStep 被拒绝 |
| 4 | 33 | `t06-f6aa8d3310c2288c` | 59 → 60 | 新注册成功，计数 1。只释放新 Fiber |
| 5 | 32 | `t06-24956359037b54e1` | 74 → 75 | `UNKNOWN_TOOL`。探针未执行 |
| 6 | 32 | `t06-43d79cc27c7d004e` | 87 → 88 | `job_list` 成功，返回空列表 |

- **显式注销**　[探针](../../experiments/t06/probe/src/index.ts) 的 `registerProbe` 将 `ctx.tools.register` 返回值交给测试辅助插件。第 2 轮后调用它，Fiber 仍为 `ACTIVE(2)`，注册已消失。
- **旧步骤**　第 3 轮后挂载正常的 `probe.apply`，创建不同的工具定义。注销前捕获的 `ToolStep` 不承认新定义。经 `agent.runMaintenance → ctx.agents.withInitiator → ctx.tools.execute` 对新注册名发起 `t06-stale-step`，返回 `UNKNOWN_TOOL`，无成功计数。下一轮使用新声明可正常调用。
- **释放 Fiber**　正常的 `apply` 未保存或返回注销函数。第 4 轮后仅调用 `await fiber.dispose()`，实测 `DISPOSED(4)`、`uid=null`，工具消失。第 3、5 轮夹具刻意请求已经撤下的工具，结果均为 `ToolNotFoundError / UNKNOWN_TOOL`，均未进入探针。这里只验证空闲轮次间的清理，不推断正在执行的调用会被中止，亦未测 CLI 包卸载。

### 固定源码依据

以下路径相对上游 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。

- **参数及异常**　`packages/core/tools/src/schema.ts:445–470,604–608` 的参数根对象默认开放，类型与必填项先检查，再调用插件。额外字段由本探针显式拒绝。`packages/core/tools/src/pipeline.ts:789–795,840–846` 构造错误对象，`packages/core/tools/src/batch.ts:243–265` 仅在有 log 时写入调用和回执。
- **挂载与状态**　`vendor/cordis/src/registry.ts:316–335` 创建 Fiber，等待走 `vendor/cordis/src/fiber.ts:776–782`。状态枚举、缺依赖和释放见同文件 177–184、602–606、639–649、292–320。等待返回本身不能证明插件已激活。
- **重名与撤销**　`packages/core/tools/src/index.ts:60–64,168–179` → `packages/core/scope/src/store.ts:226–265,43–53`。同层重名被拒绝，成功插入的撤销动作绑定到 Cordis effect。可见性查询见 `packages/core/tools/src/index.ts:373–389`。
- **失效步骤与共存**　`packages/core/tools/src/step.ts:7–45` 记录定义引用，`packages/core/tools/src/index.ts:556–575` 以当前根和旧步骤共同判定，`packages/core/tools/src/pipeline.ts:127–143` 及 `contracts.ts:397–414` 对应未知工具错误。`packages/jobs/tool-jobs/src/index.ts:550–571` 的 `job_list` 读取 `ctx.jobs.list(exec.agent?.id)` 并渲染空列表。

### 第二批复现与证据

沿用上文的 PowerShell 环境和变量。两次控制器运行分别使用新临时目录。语法检查、独立 TypeScript 编译、第二批与第一批回归均退出 0。第一批回归样本为 `dsh-t06-YIB1q1`，两种路径共 4 次调用全部通过。第一批上文表格与哈希保留初次运行结果。第二批和回归使用增加诊断的探针，编译产物 SHA-256 均为 `552742dd1890bd385a9ca6670d3086a4caf4467296eed3f46e36a983012101d9`。

```powershell
& $node --check experiments/t06/sdk-driver.mjs
& $node --check experiments/t06/registry-checks.mjs
& $node experiments/t06/sdk-driver.mjs $src $pwsh --batch-2
& $node experiments/t06/sdk-driver.mjs $src $pwsh
```

本次第二批原始证据在本机临时目录 `dsh-t06-3hRYQ1/evidence/`，复跑时按输出的 Evidence root 替换。两批 6 个 Host 均正常退出，6 份 Session 均经独立进程复读，与控制器摘要一致，复读前后 Session 文件 SHA-256 不变。

```powershell
$sample = Join-Path $env:TEMP dsh-t06-3hRYQ1
foreach ($mode in @('baseline','errors','lifecycle')) {
    $saved = Get-Content -LiteralPath (Join-Path $sample "evidence/$mode-history.json") -Raw | ConvertFrom-Json
    & $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id '' --turns
}
```

| 第二批文件 | SHA-256 |
|---|---|
| `timeline.jsonl` | `A34CDA8DC952A4887B55BF6723759869A8156218AB037BE6F437EB3A2E6DC69E` |
| `plugin-lifecycle.jsonl` | `C5EB27FC097C7FE9490FCD1D4F055768BFB42E7835B7A8ECD0BEEBBCF9AE3B4C` |
| `sdk-results.jsonl` | `9B376186752F4ED11ACB16B54BAEFAFA65D915A422B37564F092DD9CAEE0E080` |
| `model-results.jsonl` | `92532A74B75C98AC34D976400F4FED18ACEE114F35DA7BBDAA37A2BAB04C1916` |
| `errors-history.json` | `60E6798DD031B84162610C7A122632F12ABD0BF2398F5CAEA8670D4474DD991A` |
| `lifecycle-history.json` | `C9F97AB87987937E65F0DCDBAED10D29A1A9427851E374BAEA76EFAF5E6462C4` |

## 第三批实测结果

**T06-12 和 T06-14 通过。T06-13 的工具撤销通过，普通目录安装的物理清理失败。** 2026-12-18，沿用上文 Windows 环境、项目 HEAD 和 DSH 固定 SHA。第三批驱动最终退出 1，保留卸载残留断言。额外对照的显式 `file:` 本地安装可正常调用，卸载后包目录和按名称解析的入口均消失。

### T06-12 本地包安装与 T06-13 卸载

使用 [探针包清单](../../experiments/t06/probe/package.json) 的 `main: ./dist/index.js` 和 `dsh.bundle.patch`。包内 [cordis.patch.yml](../../experiments/t06/probe/cordis.patch.yml) 按包名插入插件。控制器只把编译产物、清单和配置层放入临时包目录。在新建的 `DSH_HOME` 内从 SDK 模板创建独立 profile，均未传入 `--patch`。每次检查使用新 Host，上一轮 SDK 已正常退出。

| 检查 | `t06-package` 普通目录 | `t06-file` 显式 `file:` 对照 |
|---|---|---|
| CLI add 与依赖记录 | 退出 0，`link:`，Windows Junction | 退出 0，`file:`，profile 内实体目录 |
| 配置与 Agent | 126 → 127 行，32 → 33 个工具 | 同左 |
| 真实调用 | 两次探针、一次 `job_list` 成功 | 同左 |
| CLI remove | 退出 0，依赖、bundle 和锁文件中的探针条目均消失 | 同左 |
| 新 Host | 126 行、32 个工具，无探针 apply。强制请求旧名返回 `UNKNOWN_TOOL`，`job_list` 正常 | 同左 |
| 卸载后文件系统 | `node_modules/dsh-durable-probe` 仍是 Junction，目标为临时包。按包名可解析到 `dist/index.js` | 包目录已移除，按包名解析为 `MODULE_NOT_FOUND` |

两种安装均收到 pnpm 的 peer 警告。实测 `import.meta.url` 对应各自的安装入口，`import.meta.resolve('@deepseek-ai/dsh-tools')` 与 Host 所用模块的真实路径相同。仅验证 DSH 内运行。两个 profile 的工具声明摘要相同，均为第一批的 33 项。原生 `job_list` 在所有调用中均返回 `(no background jobs)`。

**残留复核。** 另一独立 profile `t06-compat` 在完成兼容性测试后卸载普通目录包，也留下指向其独立临时包的 Junction。两个链接经 PowerShell `Get-Item` 确认为 Junction，Node `lstat` 的 `isSymbolicLink()` 为 true、`isDirectory()` 为 false。通过链接读取的入口 SHA-256 均与原始编译产物相同。用 `createRequire(profileManifest).resolve('dsh-durable-probe')` 只读复核路径，没有加载残留代码。普通 Node 解析与 DSH 工具注册须分别判定。实验没有手工移除链接或清理 pnpm 缓存。

**建议。** 在此 Windows 基线上，需要卸载后清除 profile 包目录的场景优先验证和使用显式 `file:`。普通目录安装适合验证链接行为，不能承诺完整清理。此结论限于下述本地目录实验，未修改上游、pnpm 或既定 ADR。

### T06-14 不兼容版本的安装与启动

为避免卸载残留干扰，在未安装过探针的 `t06-compat` 中使用另一份临时包，仍为 `dsh-durable-probe@0.0.0`。只有该临时副本的清单在测试中改变，退出负例时恢复原字节。

| 场景 | 真实诊断与结果 |
|---|---|
| `engines.dsh = 999.0.0`，保留兼容 peer | add 退出 1，`installation rejected`，要求字段为 `engines.dsh`，`nothing was installed` |
| 移除 engines，将 `@deepseek-ai/dsh-tools` peer 设为 `999.0.0` | add 退出 1，诊断指明该 peer，`nothing was installed` |
| 先正常安装，随后使链接源的 `engines.dsh` 不兼容 | 配置转储和 SDK 都提示 `skipping profile bundle`。依赖、锁文件、bundle 选择和链接仍在，配置从 127 行降至 126 行。SDK 可启动，Agent 无探针，调用旧名返回 `UNKNOWN_TOOL` |
| 恢复临时清单 | 配置恢复至 127 行，恢复前后两份兼容状态摘要完全一致。随后用 CLI 卸载 |

两次安装拒绝后分别和初始状态逐项比较。三份 profile 摘要 SHA-256 均为 `988545E8061D8961743BC8E39111AE1AE66B62BBC63340B51A6DD01BB1877998`。无新增依赖、安装入口或锁文件，保留诊断日志。两次拒绝后共启动一个 SDK 核实不可调用。三个 profile 的 `version-exemptions` 均为 `{}`，未授予豁免。未覆盖安装后才发现子组件冲突时的回滚分支。

### 进程与调用证据

最终样本 `dsh-t06-yk4cwQ` 共 7 个 SDK Host、15 个完成轮次、29 次本地模型请求。14 次 Agent 调用包括 4 次探针成功、6 次原生工具成功和 4 次预期拒绝。逐项比对 SDK、下次模型请求和持久化回执，7 份 Session 独立复读一致，文件哈希未变，无补齐或 Job 事件。所有 SDK Host 都正常退出。

| 样本 | PID | Session ID | 工具数 | 持久化事件 | 探针结果 |
|---|---:|---|---:|---:|---|
| `baseline` | 1104 | `t06-00e988a234c0b2ef` | 32 | 18 | 无调用 |
| `installed` | 13768 | `t06-ff495e1ed43c26d9` | 33 | 49 | 成功 × 2 |
| `removed` | 29680 | `t06-dda8434191a0a60b` | 32 | 36 | `UNKNOWN_TOOL` |
| `denied` | 28392 | `t06-678c9f304acb2e02` | 32 | 36 | `UNKNOWN_TOOL` |
| `skipped` | 13608 | `t06-bb5f0c6e9728f76e` | 32 | 36 | `UNKNOWN_TOOL` |
| `file-installed` | 23972 | `t06-c62f0b44fad535c0` | 33 | 49 | 成功 × 2 |
| `file-removed` | 15852 | `t06-5ea1734b6fbfae1f` | 32 | 36 | `UNKNOWN_TOOL` |

例如 `installed` 的 callId `t06-ae8be647045e6424` 在 seq 16 → 17 回传标记 `t06-73a022259c479706`。卸载后 `removed` 的 `t06-3248551aca45edfd` 在新 Session 的 seq 16 → 17 收到 `ToolNotFoundError / UNKNOWN_TOOL`，随后 seq 29 → 30 的原生调用成功。

### 第三批源码依据

DSH 路径均相对 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。本次复核此前 12 份构建输入及本批另 10 份 CLI、包管理与 profile 相关源码，均与隔离构建输入一致。

- **安装和移除**　`docs/user/develop/basic/publish.md:33–66,75–118` 给出本地包格式。调用链为 `apps/cli/src/args.ts:197–212` → `bin.ts:55` → `plugin.ts:71–107` → `packages/boot/plugin-manager/src/operations.ts:597–609,305–395`。pnpm 在 profile 目录运行。成功后 `operations.ts:496–567,96–126` 的 `reconcile` 根据依赖清单维护 bundle 选择。
- **版本拒绝**　`packages/boot/plugin-manager/src/install-spec.ts:70–77` 识别本地路径。`operations.ts:164–191,353–386` 在调用 pnpm 前读取目录清单。`packages/boot/app-boot/src/plugin-compatibility.ts:51–100` 优先使用 `engines.dsh`，缺省才检查 DSH peer，匹配包含预发布版本。启动时 `profile.ts:781–816,116–119` 收集并报告跳过项，见 `apps/cli/src/profile-boot.ts:193–198`。链接包共享模块的查找顺序见 `packages/boot/app-boot/src/profile-resolution/resolver.ts:638–676`。
- **残留机制推断**　`packages/boot/app-boot/src/profile.ts:210–219` 配置 `nodeLinker: hoisted` 和 `autoInstallPeers: false`。T0.1 隔离构建的 `src/node_modules/pnpm/dist/pnpm.mjs`（11.28.5，SHA-256 `E3738FDA08262F74611D7A1FFC11B3E87FA52B466C07EB73211D179EBCB98810`）在 150857–150864 区分普通目录和 `file:`，213747–213781、213617–213629 对外部链接单独处理。214677–214680 对 hoisted 跳过常规 prune。213222–213234、213423–213444 的计划外目录检查要求 `lstat().isDirectory()` 为真。这和实测差异一致，未对 pnpm 内部逐分支插桩。

### 第三批复现与失败样本

[SDK 驱动](../../experiments/t06/sdk-driver.mjs) 使用 T0.1 已构建的 CLI 和 `node_modules/.bin/pnpm.CMD`，临时设置进程 PATH、Home 和 pnpm 目录，使用离线模式及本地模型夹具。以下命令沿用上文 PowerShell 变量。

```powershell
& $node --check experiments/t06/sdk-driver.mjs
& $node experiments/t06/sdk-driver.mjs $src $pwsh --batch-3
& $node experiments/t06/sdk-driver.mjs $src $pwsh
& $node experiments/t06/sdk-driver.mjs $src $pwsh --batch-2
```

驱动只对本次新建的 profile 执行一次 `--from-default-profile sdk --dump-config`。该选项会替换同名自定义 profile，切勿直接对已有 profile 使用。关键 CLI 参数为 `plugin --profile <name> add <临时绝对目录> --offline --ignore-scripts`，对照组将目录写成 `file:<临时绝对目录>`。卸载使用 `plugin --profile <name> remove dsh-durable-probe`。新 Host 不再传初始化选项。

- `dsh-t06-eacrUF` 首次运行在检查卸载残留时退出 1，未继续负例。将物理清理断言移至其他独立检查之后，以便收集完整结果。
- `dsh-t06-jTyzM2` 复测完成普通目录安装、卸载后调用和独立版本拒绝，两个 profile 残留链接，退出 1。
- `dsh-t06-yk4cwQ` 增加 `file:` 对照。第三批仍退出 1，唯一未通过的最终断言是 `T06-13: node_modules entry remains after CLI remove`。两个残留均为普通目录安装。第一批回归 `dsh-t06-UUQtYx` 和第二批回归 `dsh-t06-flqCcq` 均退出 0。

只读复核本次主样本时使用以下命令。原始证据保留在本机临时目录，系统清理后可重新运行驱动。重跑时替换 Evidence root。

```powershell
$sample = Join-Path $env:TEMP dsh-t06-yk4cwQ
foreach ($mode in @('baseline','installed','removed','denied','skipped','file-installed','file-removed')) {
    $saved = Get-Content -LiteralPath (Join-Path $sample "evidence/$mode-history.json") -Raw | ConvertFrom-Json
    & $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id '' --turns
}
foreach ($p in @('t06-package','t06-compat','t06-file')) {
    $path = Join-Path $sample "home/profiles/$p/node_modules/dsh-durable-probe"
    if (Test-Path -LiteralPath $path) { Get-Item -LiteralPath $path -Force | Select-Object FullName,LinkType,Target }
    else { "$p absent" }
}
```

| 第三批 `evidence/` 文件 | SHA-256 |
|---|---|
| `package-cli.jsonl` | `4A3FAB7BBFBCF280B43F7684372263AFDB4B277F6D0CE1E81840C3C31E0F4E9E` |
| `uninstall-check.json` | `786309EB6B3EF56AF234EB4B66F2F4D52764D414C486519F1E7650B8EC50784D` |
| `plugin-lifecycle.jsonl` | `494B3E28D76634561D920278F7C500006269333B8E10666D3BDEC3CCEF77BB23` |
| `sdk-results.jsonl` | `F1A1067E7C42D3E8B7C5D35423D7803E5EE445DC60A1CB1FB9C0D98BBB9BE27A` |
| `model-results.jsonl` | `430CC8984E497284F2C4858600AA3DA25DC96B36D63AA94B648756178F7B0895` |
| `removed-profile.json` | `ADEA658D1A47F311C4F57BF1B671970B51823CF4A545480346241ADF4F684391` |
| `file-removed-profile.json` | `A50F78C108E43273620A5D072AD0B9B4FCA4EF28484931FAE0DAA6C281CEB9FD` |
| `skipped-profile.json` | `6977A18BD4D1AD4FA20305E2AF2789F755D0E48CE876EBCEBCCB714AB3F4E94B` |

**第三批结束时的范围**　仅验证 Windows 固定版本的独立本地包。未发布 npm 包、未测试真实付费模型、未修改日常 profile 或上游仓库。当时 T0.6 整体、FR-01 与 Phase 0 门禁均未标记通过。

## T06-13-R1

**七项通过，建议按当前 Windows 固定基线和显式 `file:` 安装范围正式验收 T0.6。** 2026-12-18，分支 `research/phase-0`，本次起始 HEAD `f918b3c84191900002c1930f01edd05316bc2664`。默认目录安装的 `link:` 清理仍失败。两条路径独立执行、独立报告，原第三批断言继续生效。

### 实验范围与结果

Windows 10 x64 19045、PowerShell 7.7.0、Node.js 26.15.1、pnpm 11.28.5、Cordis 4.2.1、DSH 0.3.0-rc.4。固定 SHA 为 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。复核了 22 份输入和 CLI、pnpm 的哈希。探针源码、包清单、包内 patch 不变，编译入口 SHA-256 为 `552742dd1890bd385a9ca6670d3086a4caf4467296eed3f46e36a983012101d9`，与第三批一致。

[驱动](../../experiments/t06/sdk-driver.mjs) 仅初始化各临时 profile 一次。主 profile `t06-file-r1` 执行初装及三轮重装，每次安装后实调两次探针和一次 `job_list`。正常关闭后执行 CLI remove，再用新 Host 请求旧工具名及 `job_list`。另一干净 profile `t06-file-reject` 对两种不兼容清单分别验证拒绝及后续调用。未使用 `--patch`、外部模型服务或版本豁免。

| 检查 | 实测判定 |
|---|---|
| R1-01 初装 | `file:` 目录包安装退出 0，profile 内为实体目录，加入一个 bundle，配置 126 → 127 行，Agent 工具 32 → 33 |
| R1-02 真实调用 | 4 个安装后 Host 各有一次 apply、一次注册、两次成功执行。8 个标记逐一匹配插件、SDK、下一次模型请求和 Session |
| R1-03 卸载与重启 | 4 次 remove 均退出 0，依赖、bundle 和锁文件内的探针条目消失。配置回到 126 行，工具逐名回到 32 项。新 Host 无探针激活，旧名 4/4 返回 `UNKNOWN_TOOL` |
| R1-04 文件与解析 | 每次卸载后和新 Host 关闭后各检查一次。8/8 次 `lstat` 无入口，无 Junction。独立只读 Node 进程从 profile 清单调用 `createRequire(...).resolve`，均返回 `MODULE_NOT_FOUND` |
| R1-05 连续装卸 | 同一 profile、同一路径、同一包版本，初装一次加三次重装完整通过。未重置 profile，未清空缓存，无重复注册。卸载和重启后的 8 份状态摘要 SHA-256 均为 `D11458153162502DFAD9FB552AEC7FD5A87BC0822817EC183BA55F91A5FFADFE` |
| R1-06 版本拒绝 | `engines.dsh=999.0.0` 及移除 engines 后 `@deepseek-ai/dsh-tools` peer 为 `999.0.0`，两次 CLI add 均退出 1，指明对应要求和 `nothing was installed`。各自新 Host 均拒绝旧工具名。初始、两次拒绝及两次重启后共 5 份摘要 SHA-256 均为 `AF4BFD22F49F6E06C7483510C4632B1069F3C33C62BA27C82F33FE29CE7BF09E` |
| R1-07 原生工具与共享依赖 | `job_list` 10/10 返回 `(no background jobs)`。`job_output`、`job_kill` 仅核对声明。四次激活的探针入口及 `@deepseek-ai/dsh-tools` 实际解析路径均符合预期。pnpm 每次成功安装都提示 peer 警告，Cordis 在探针中仅作为类型导入，未逐一验证全部 peer 实例 |

### 逐轮证据

最终样本 `dsh-t06-hVjwSV`，共 11 个 SDK Host、25 个完成轮次、49 次回环模型请求、24 个独立 callId。8 次探针成功、10 次原生调用成功、6 次预期工具拒绝。SDK、回传和磁盘记录一致。11 个 Host 均正常退出，独立复读 430 个持久化事件，无内存补齐或 Job 事件，复读前后文件哈希未变。

| 同一 profile | 安装后 PID / Session | 卸载后 PID / Session | 卸载后被拒绝的 callId |
|---|---|---|---|
| 初装 | 29760 / `t06-2481251aa640317b` | 632 / `t06-fbfbcd80833df4d7` | `t06-8a5130b2dd110f96` |
| 重装 1 | 20444 / `t06-e94b971bda7d0b06` | 31116 / `t06-d230b0938dc942db` | `t06-2f87ccb182b86c61` |
| 重装 2 | 3696 / `t06-edefd59d73812973` | 21180 / `t06-824d2053a5d881b9` | `t06-f792b486f6e866a7` |
| 重装 3 | 10616 / `t06-346c1bf0d8d973e7` | 26024 / `t06-8bdb9b55dde8481f` | `t06-6859a58e687f3e14` |

安装后各 Session 的 seq 16 → 17、42 → 43 为探针，29 → 30 为原生列表。卸载后各 Session 的 16 → 17 为旧工具拒绝，29 → 30 为原生列表。无插件基线为 `t06-aa1c513304cddcec`。独立负例的两个 Session 分别为 `t06-35f7e564050caf35` 和 `t06-6e5184da131cd27b`。

### 失败样本和回归

- **首次 R1 中断**　`dsh-t06-54UMDk` 在首次重装时退出 1。驱动额外要求跨轮 profile 清单字节完全一致。pnpm 移除最后一个依赖后，重装时将 `dependencies` 放到 `dsh` 之后。只交换这两个顶层键即可把重装哈希 `03380dd0…` 还原为初装哈希 `9355a6cf…`。其余状态相同。保留 `timeline.jsonl`、`interrupted-order.json` 和 `interrupted-cleanup.json`，已通过离线 CLI 卸载中断样本，确认包名无法解析。
- **复核方式**　跨轮比较完整解析后的清单，所有键值、数组顺序、其余文件哈希、工具清单、路径和物理清理检查均保留。每个 profile 快照保存原始清单哈希，`r1-manifests.jsonl` 记录脱敏内容及键顺序。首次卸载后允许存在无探针条目的锁文件，每次卸载后的摘要逐字节一致。
- **旧用例**　`--batch-3` 独立复跑于 `dsh-t06-G1YdUs`，退出 1。原断言仍报告 `t06-package` 与 `t06-compat` 的 Junction 残留，`t06-file` 无安装目录。其 `uninstall-check.json` 与原始 `dsh-t06-yk4cwQ` 哈希一致。未清理旧链接。第一、二批回归分别为 `dsh-t06-lXzYRB`、`dsh-t06-9NVHJq`，均退出 0。

### 复现与验收边界

使用上文 T0.1 隔离构建变量。每条命令单独检查退出码。R1 的正常结果为 0，旧第三批在本环境仍会报告清理失败。

```powershell
& $node --check experiments/t06/sdk-driver.mjs
& $node experiments/t06/sdk-driver.mjs $src $pwsh --t06-13-r1
& $node experiments/t06/sdk-driver.mjs $src $pwsh --batch-3
& $node experiments/t06/sdk-driver.mjs $src $pwsh
& $node experiments/t06/sdk-driver.mjs $src $pwsh --batch-2
```

只读复核时以此次 Evidence root 为例。临时文件可能被系统清理。

```powershell
$sample = Join-Path $env:TEMP dsh-t06-hVjwSV
foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $sample evidence) -Filter '*-history.json')) {
    $saved = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    & $node --permission --allow-fs-read=* --allow-addons experiments/t05/read-history.mjs $src $sample $saved.id '' --turns
}
```

| R1 主样本 `evidence/` 文件 | SHA-256 |
|---|---|
| `package-cli.jsonl` | `03D853C16D5F74F287025987D74351A5B406523F12A96A697BD33454EFFBB0CD` |
| `r1-manifests.jsonl` | `1453A3A766AE4E7364C91577619B252BB73F0967AF2AA654E03A3C4D84056BFA` |
| `plugin-lifecycle.jsonl` | `AE87363247ACCD16D48C4F23103A7112A18288AB43E6BDA0FC298D0A75E00C33` |
| `sdk-results.jsonl` | `E91AC20FC1284207103539A0BB91D8828B575F40DBB5FE850D465ECF782E2F9F` |
| `model-results.jsonl` | `6C1CA084167590EFAF17F153F09805EE3C62FC8A12C53663A51762D4079E05DF` |
| `timeline.jsonl` | `4042ABEE7714F0D5303BF190F7C47CE9B6C5017AA14972FD8C1560A0DF9DDF09` |

[PRD §9 T0.6](../PRD.md) 要求真实插件注册及识别日志，[验证计划](phase-0-validation.md) 还要求独立装卸、撤销后不可调用及原生工具共存。推荐的 `file:` 路径已有这些证据，且通过额外的物理清理检查。依据 [ADR-001](../adr/ADR-001-dsh-integration.md)，验收结论限定于 Windows 固定版本和独立 SDK profile。普通目录安装的完整清理仍未通过。未验证旧 Junction 原地迁移、其他平台、发布包、缓存清除或生产环境。未启动 T0.7，未验收 FR-01、身份授权或 Phase 0 整体门禁。
