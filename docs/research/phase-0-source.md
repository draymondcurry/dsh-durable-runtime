# T0.2–T0.4 · DSH 后台任务源码阅读笔记

2026-12-18 · `dsh-v0.3.0-rc.4` · `22a53e17f6b4c38096bfa655da76c46f2f9887b3`

[环境和离线检查](phase-0-baseline.md) · [ADR-001](../adr/ADR-001-dsh-integration.md) · [T0.5–T0.8 实验计划](phase-0-validation.md) · [PRD v0.2](../PRD.md)

**PB-01 的关键在于重启后还能否控制同一次执行。** 该版本已经能保留原 Job ID 和部分历史事实。实时查询、输出游标和取消仍依赖当前进程中的记录。原生后台 Shell 对这个缺口有明确的源码证据。尚未观察实际重启、受管进程去留或第三方插件的有效权限。

## PRD 假设核对

“已确认”指固定版本的代码路径。运行证据仅限[基线中的七项断言](phase-0-baseline.md)。下文路径从 `../deepseek-harness/` 起算，表中链接指向同一提交。

| PRD 假设 | 判定 | 证据与影响 |
|---|---|---|
| §1.1、§4.3 可独立注册工具 | 已确认扩展点，安装未确认 | [`packages/jobs/tool-jobs/src/index.ts:33-34`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/tool-jobs/src/index.ts#L33-L34) 和 `packages/jobs/tool-jobs/src/index.ts:434-445` 展示真实插件。能否在目标 Agent 下调用仍取决于 profile、作用域与根工具表 |
| §4.3 原生 JobSpec 含回调和 Agent | 部分冲突 | [`packages/jobs/jobs/src/types.ts:185-219`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs/src/types.ts#L185-L219) 中有 `run` 和可选 `output`，`owner` 为可选 SessionId。[`packages/jobs/jobs-local/src/index.ts:376-387`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs-local/src/index.ts#L376-L387) 才取活 Agent。即使只传 owner 字符串也无法迁移执行 |
| §1.1 实时 Job 与 Host 同生共死 | 已确认 Local 的存储与清理路径，进程事实未确认 | `packages/jobs/jobs-local/src/index.ts:164-203` 保存内存 Map 并注册卸载。[`packages/jobs/jobs/README.md:126`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs/README.md#L126) 明示跨进程实现需重设身份、重启、所有权和观察语义 |
| §1.1、PB-01 重启会丢失 Job | 需限定丢失对象 | [`docs/subsystems/jobs.md:25-31`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/docs/subsystems/jobs.md#L25-L31) 和 `packages/jobs/jobs-local/README.md:59-67` 区分持久化的注册/结算与未恢复的 live job/ring。正常退出也可能缺终态，不能断言历史全丢或进程已停 |
| §5.1、FR-08、FR-09 有稳定且可授权的身份 | 存在显式恢复路径，授权绑定未确认 | [`packages/core/agent-loop/src/index.ts:554-612`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/core/agent-loop/src/index.ts#L554-L612) 用原 ID 恢复。`packages/core/tools/src/contracts.ts:249-280` 给可选 Agent，未承诺稳定用户标识。新建、恢复、分叉必须分开测 |
| §5.5 第三方命令能沿用审批和完成通知 | 未确认 | [`packages/core/tools/src/pipeline.ts:313-329`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/core/tools/src/pipeline.ts#L313-L329) 的通用策略末端允许，原生 Shell 另行处理提权。原生通知依赖 live Agent，未见给外部 Job 用的可靠投递承诺 |
| §6.3 原生终态可直接映射 | 语义冲突 | [`packages/shell/tool-bash/src/background.ts:54-68`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/shell/tool-bash/src/background.ts#L54-L68) 把正常非零退出也记作 `completed`。本项目候选策略将普通非零退出判为 `FAILED`，不能按名字直译 |

## T0.2 · Cordis 从配置到一次工具调用

上游 `docs/architecture.md:9` 说明插件组成。能力表 `docs/capability-seams.md:868`、`docs/capability-seams.md:880`、`docs/capability-seams.md:903`、`docs/capability-seams.md:922-927`、`docs/capability-seams.md:938` 区分工具注册服务、Shell 执行、Jobs、Session 持久化和 Remote 控制器。具体依赖以装配文件为准。

```text
dsh --profile … [--patch …]
  runCli → runProfile → composeProfile → readProfilePatches
  boot → new Context → ctx.plugin(Loader) → prepare → mountRootInclude
    Entry._init → import → unwrapExports → ctx.registry.plugin
    new Fiber(…, Inject.resolve(plugin.inject), …)
      依赖齐备 → 构造 Service 或调用 apply(ctx, config)
      loader.await → auditStartupEntries → appReady.commit
  工具贡献 → ctx.tools.register(defineTool(…)) → 当前 scope 选择的 root
  卸载 → 等依赖方释放 → 清理该 Fiber 的 effects 和订阅
```

- **加载。** `apps/cli/src/bin.ts:26-45`、`apps/cli/src/profile-boot.ts:281-357`、`packages/boot/app-boot/src/profile-context.ts:75-85`。bundle 按顺序叠加，再读 profile、home、命令行 overlay，最后可追加 telemetry patch。`packages/boot/app-boot/src/index.ts:1353-1400` 等待并审计启动，失败时释放根 Fiber。
- **激活与释放。** `vendor/loader/src/config/entry.ts:263-275`、`vendor/cordis/src/registry.ts:322-335`、`vendor/cordis/src/fiber.ts:275-325`、`vendor/cordis/src/fiber.ts:639-649`、`vendor/cordis/src/fiber.ts:703-757`。缺少必要服务使 Fiber 不激活。卸载会等待依赖方，再并行处理自身清理函数，不能按 YAML 行顺序推断所有清理先后。`vendor/cordis/src/service.ts:45-61` 通过 `reflect.provide` 暴露服务。
- **实际组合。** `packages/bundle/base/cordis.patch.yml:96-97` 加载 `dsh-jobs-local`。同文件 142–150、248–309、541–561 行分别配置 JSONL、子进程/沙箱/审批与工具、原生工具根和 Agent Loop。非 Windows 默认 Bash，Windows 默认 PowerShell。Web 将工具移到 preset，Host 留 Registry，见 `packages/bundle/web-app/cordis.patch.yml:612-629`、`packages/bundle/web-app/presets/standard.patch.yml:21-34`。只检查 Host 层配置会误判工具可见性。
- **注册。** `packages/core/tools/src/index.ts:113-115`、`packages/core/tools/src/index.ts:143-197` 的 `ToolsService` 提供 `ctx.tools`，按当前作用域登记并返回 disposer，拒绝同作用域重名。近层可以遮蔽远层。`packages/core/tool-registry-native/src/index.ts:31-44` 通过 `setRoot` 选择根并可过滤名字。PTC 专属绑定直接调用可返回 `UNKNOWN_TOOL`，见 `packages/core/tools/src/contracts.ts:269-275`。
- **第三方入口。** 先用独立 overlay 做短实验。长期安装方式见 `docs/user/develop/basic/publish.md:33-66` 和 `docs/user/develop/basic/publish.md:75-118`，本地包需要 `dsh.bundle.patch` 才能自动加入配置层。共享实例的依赖按上游示例设 peer/dev。`packages/boot/app-boot/src/plugin-compatibility.ts:51-70` 优先检查 `engines.dsh`，否则检查 DSH peer。`packages/boot/app-boot/src/profile.ts:781-815` 可跳过不兼容 bundle。退出码或 `--dump-config` 都无法单独证明工具生效。
- **上游资料差异。** `docs/user/develop/basic/index.md:46-61` 要求绝对路径。`packages/boot/app-boot/src/index.ts:555-575`、`packages/boot/app-boot/src/index.ts:590-607` 的 `anchorInsertedPluginNames` 会对插入行的 `./`、`../` 以 patch 所在目录为基准转 file URL。`apps/cli/reference/README.md:42-47` 与实现一致。实验先用动态解析出的绝对路径，另测相对路径，不把此规则推广到所有包名。

### 分派与审批

```text
ReactLoopAgent 从 assistant message 取 tool-call
  → ctx.tools.execute({ calls, agent: this, signal, log, toolStep })
  → selectRoot(agent) → executeToolBatch → prepare
  → tools/pre-execute → 若 ask 则 serviceAsk → guards
  → tools/execute → dispatchToolBody → tool.execute(exec.arguments, exec)
  → defineTool 校验 → 插件 execute → 后处理和结果记录
```

真实入口见 `packages/core/agent-loop/src/agent.ts:568-575`，根选择见 `packages/core/tools/src/index.ts:556-575`。流水线见 `packages/core/tools/src/pipeline.ts:305-345`、`packages/core/tools/src/pipeline.ts:378-398`、`packages/core/tools/src/pipeline.ts:421-435`、`packages/core/tools/src/schema.ts:604-608`。模型参数和 Host 提供的 Agent 分开传递。`packages/core/tools/src/registry.ts:51-82` 允许轮次外无 `log` 的调用，此时省略根工具调用和结果事件。

通用前置策略无拦截时默认 `allow`。只有 `ask` 进入 `serviceAsk`，缺 Agent、缺服务或未获授权均不得继续，见 `packages/core/tools/src/pipeline.ts:568-608`。`packages/interaction/user-approval/src/index.ts:243-261` 要求已有开放轮次，写 `approval/asked` 和 `approval/decided`。同文件 294–319 行中 `never` 拒绝 ask，无应答通道为 `unavailable`。因此轮次外调用能验证工具分派，不能验证轮次内审批。

## T0.3 · 谁拥有 Job，谁负责执行

### 服务契约和生产者

`packages/jobs/jobs/src/index.ts:45-101` 扩展 Cordis Context。`JobRegistry` 为抽象类，直接装载会抛错，子类经 `super(ctx, 'jobs')` 注册同一服务，同一上下文不能并排加载两个实现。`packages/jobs/jobs/src/index.ts:103-196` 定义同步 `start(spec): JobId`、`list/get/read/readAt/kill/remove`，异步 `wait`，以及 `events`、`attachController`。替换必须连同 owner 销毁、取消、等待、输出和控制器可见性一起兼容。

| 值 | 真实来源 | 跨进程边界 |
|---|---|---|
| `kind`、`label`、可选 `owner`、`toolCall`、`outputLimitBytes` | `packages/jobs/jobs/src/types.ts:15-37`、`packages/jobs/jobs/src/types.ts:185-204` | 可表示为数据。label 可能是原始命令，不能据此重建参数或授权。callId/rootCallId 仅关联调用 |
| `output[].read(fromByte)`、`run(job)` | `packages/jobs/jobs/src/types.ts:93-123`、`packages/jobs/jobs/src/types.ts:205-219` | 闭包持有进程、读取器和上下文，JSON 无法表达其行为 |
| `JobHandle.append/updateProgress`、`JobHooks.cancel/done` | `packages/jobs/jobs/src/types.ts:137-177` | 同步方法和 Promise 连接实际资源与 Registry。序列化结果 DTO 不能还原执行权 |
| `TrackedJob.owner`、`ring`、`modelCursor`、waiters、pump | `packages/jobs/jobs-local/src/index.ts:77-121` | 依赖具体 Agent 实例和内存，生命周期由 Host 管理 |

### 创建、结束与取消的实际调用链

以 Base 的本地 Bash 为例，分支细节见下节。下图中 `registered/settled` 是 live 事件，带 `job/` 前缀的两个同名事件写入 Session。

```text
bash.execute(run_in_background=true)
  → startJob → LocalJobRegistry.start(spec)
    → resolveOwner → servesOwner → 校验 → ensureOwnerCleanup → activeJobCount
    → 分配 id、ring 和 JobHandle → 同步 spec.run(handle)
       → processJob → 异步准备和 ctx.shell.execute → 受管子进程
       ← 立即返回 {cancel, done}
    → store.set(running) → recordSessionEvent(job/registered) → emit(registered)
    → startPump → 返回 JobId（进程此时可能仍在准备）
         observed.stdout/stderr.readFrom → ring.append → emit(output)
         job_list → list               job_output → [wait] → read
         job_kill → kill → cancel → abort / process.kill → stopping
    → hooks.done → 等 pump 最后一次读取 → settle（第一个终态胜出）
    → recordSessionEvent(job/settled) → trim → 释放 waiters、markSettled
    → emit(settled) → emit(output) → 按条件通知活 Agent
    → 已结算记录继续可见，直至显式 remove 或 owner / service 清理
```

**准入。** [`packages/jobs/jobs-local/src/index.ts:217-255`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs-local/src/index.ts#L217-L255)、`packages/jobs/jobs-local/src/index.ts:376-409`。指定 Session 时通过 `agents.get(session)` 要求活 Agent，无服务或无实例分别报 `JOB_OWNER_REGISTRY_UNAVAILABLE`、`JOB_OWNER_NOT_LIVE`。全局或 owner 作用域链上须有 controller，否则 `JOB_CONTROLLER_UNAVAILABLE`。默认每个确切 Agent 最多 10 个 running + stopping，无 owner 共享一组。超限 `JOB_LIMIT_REACHED`，不排队。ID 为 kind 加连字符和 UUID 的前 16 个十六进制字符，在当前 Map 内避碰。`run` 同步抛错时没有登记，已部分启动的资源由生产者清理。

**提交和失败窗口。** `packages/jobs/jobs-local/src/index.ts:255-322` 同步取得 hooks 后才 `store.set`，再记 Session 和发 live 事件。`done` 拒绝被归为 failed 且 `producerReported=false`。注册不等于命令已执行，内存提交、外部副作用与 Session 落盘也没有共同事务。`packages/jobs/jobs-local/src/index.ts:619-654` 在首个终态后忽略迟到结果。`cause`（producer/kill/teardown）记录触发来源，和 status 分开，kill 也可能赶不上正常完成。

**读取与隔离。** `packages/jobs/jobs-local/src/index.ts:325-369`、`packages/jobs/jobs-local/src/index.ts:413-429`。`list(caller)` 返回自己的和无主 Job，指定 ID 的操作经 `expect → assertAccess`，查不到为 `JOB_NOT_FOUND`，不匹配为 `JOB_FOREIGN_SESSION`。无主 Job 对所有调用者开放。权限检查比较 Session ID，清理按 Agent 对象相等性，两个维度不同。外部插件缺 Agent 应拒绝。

**输出。** `packages/jobs/jobs-local/src/index.ts:34-62`、`packages/jobs/jobs-local/src/pump.ts:53-105`、`packages/jobs/jobs-local/src/ring.ts:55-112`。默认 150 ms 按源顺序拉取，结束再排空一次，也可主动 `handle.append`。活动环默认 256 KiB，按 UTF-8 字节计数。溢出可丢旧块，单块超长保留字符边界完整的尾部。越过保留窗口用 `lossy`，源丢失可用 `gapBefore`，可选 `spillPath` 是源当前报告的文件线索，不能保证重启后可取。源抛错会告警并停止读取该源，见 `packages/jobs/jobs-local/src/index.ts:553-595`。

- `read` 消费共享模型游标，首次终态读才带可选 result。结算暂保尚存的未读字节，终态读后裁到默认 16 KiB，见 `packages/jobs/jobs-local/src/index.ts:486-498`、`packages/jobs/jobs-local/src/index.ts:641-653`。
- `readAt(id, from, caller)` 不消费模型游标。块内偏移返回整个相交块，续读使用 `next`。这是有界字节偏移，不能充当 PRD §5.3 的持久化事件序号。多源顺序也仅代表采集顺序。

### 模型工具、通知与 Remote 控制

| 入口 | 调用与失败行为 | 证据 |
|---|---|---|
| `tool-jobs.apply` | 注入 tools、jobs、systemPrompt，挂 `attachController('tool-jobs')`。负责管理任务，创建由各 producer 发起 | `packages/jobs/tool-jobs/src/index.ts:33-34`、`packages/jobs/tool-jobs/src/index.ts:313-322` |
| `job_list` | 用 `exec.agent?.id` 列表，publicJob 去掉 owner、offset、limit 等，不移动游标 | `packages/jobs/tool-jobs/src/index.ts:550-571`、`packages/jobs/tool-jobs/src/render.ts:34-49` |
| `job_output` | 可选 wait，默认 30 s、封顶 600 s。超时返回当前视图，打断等待不会自动杀 Job。随后 read，可撤回待送通知并合并已取输出 | `packages/jobs/tool-jobs/src/index.ts:69-75`、`packages/jobs/tool-jobs/src/index.ts:461-545`、`packages/jobs/jobs-local/src/index.ts:512-544` |
| `job_kill` | `kill → killJob` 先调用 cancel，抛错不推进状态；成功请求仅为 stopping，终态返回 already-finished | `packages/jobs/tool-jobs/src/index.ts:573-617`、`packages/jobs/jobs-local/src/index.ts:500-510` |
| 结算通知 | 按作用域订阅，跳过 teardown、无主、无活 owner、模型自己 kill 和结算时仍有等待者的情况；提前结束等待的读另行协调。短输出可先消费内联。默认 wakeup 对空闲 Agent 用 followup，忙碌或 quiet 时 inject。pending 在内存中 | `packages/jobs/jobs-local/src/events.ts:62-99`、`packages/jobs/tool-jobs/src/index.ts:261-284`、[`packages/jobs/tool-jobs/src/index.ts:372-432`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/tool-jobs/src/index.ts#L372-L432) |
| 人工 Remote | Typert `job.list` 取整表帧，`job.follow` 先订阅再 get/readAt，`job.kill` 先 get 再 kill，将未知/外部 Session 的查找失败都报 job/not-found。人工 kill 不加入模型 kill 去重集合 | [`packages/api/job-controller/src/index.ts:58-130`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/api/job-controller/src/index.ts#L58-L130)、`packages/api/job-controller/src/rows.ts:26-48`、`packages/api/job-controller/src/observe.ts:41-93` |

Remote 使用当前 `ctx.jobs`。其 list/follow/kill 与 PRD §5.2 的 HTTP 提交、持久事件及 SSE 契约不能互换。归档另有路径，`packages/jobs/jobs/src/archive-admission.ts:24-48` 对 `workspace/session-activity` 报告本 Session 的活动 Job，收到 `workspace/session-stop` 会尝试逐个 kill。独立插件不会自动出现在该列表中。

## T0.4 · Shell 执行、退出与资源边界

### 生产者的三个分支

1. **显式后台。** `packages/shell/tool-bash/src/index.ts:248-255`、`packages/shell/tool-bash/src/index.ts:384-412`、[`packages/shell/tool-bash/src/index.ts:598-650`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/shell/tool-bash/src/index.ts#L598-L650)。本地请求解析策略、cwd 和环境，`run_in_background=true` 走 `ctx.shell.resolve({…, onExpiry: 'none'})`。`jobIdentity` 用命令字符串作 label，用 `exec.agent.id` 作可选 owner，携带两个调用 ID。`startJob` 捕获 `proc`、spec 和 ctx，返回 `{kind: 'background', jobId, cwd}`。没有 Registry 或准入被拒时不能把它静默改为前台成功。
2. **前台转后台。** 同文件 273–277、414–486、627–650、659–677 行。默认启用后台和超时提升，Registry 存在且允许提升时前台也先登记。等待期内完成就移除，已启动但等待到期则读一次并返回 `promoted` 和同一 ID，不重启命令。准备期超时或调用被中止会请求停止。没有启用提升或前台注册被拒时，走带期限的直接执行。不能用 Session 中的每条 `job/registered` 统计显式后台提交。
3. **其他路径。** `packages/shell/tool-pwsh/src/index.ts:321-350`、`packages/shell/tool-pwsh/src/index.ts:549-599` 是 Windows 对照。远程 exec host 在 `packages/shell/tool-bash/src/index.ts:336-367`、`packages/shell/tool-bash/src/exec-host.ts:432-456` 绑定目标并在结果返回后推入输出。实验性 PTY 在 `packages/experimental/tool-terminal/src/index.ts:262-290` 捕获 `startSend` 操作。不能将本地 Bash 的流式路径套用到所有 producer。

**执行与取消。** `packages/shell/tool-bash/src/background.ts:80-89` 的 `processSources` 在进程发布前返回空增量，此后读取 observed 流。`processJob` 在同文件 113–147 行创建独立 AbortController，cancel 触发 abort 和已发布进程的 kill，准备结束时再检查取消并等待 `process.done`。`packages/shell/bash-local/src/index.ts:256-265`、`packages/shell/bash-local/src/index.ts:307-346`、`packages/shell/bash-local/src/index.ts:369-374` 展示 spawn、完成和 terminate。provider 失败也可能显示 killed 并附 stderr 说明，不能据此推断用户取消成功。

**命令授权。** `packages/shell/tool-bash/src/index.ts:278-316`、`packages/sandbox/sandbox/src/escalation.ts:223-278` 只在请求严格扩大权限时要求相应批准，拒绝、无 Agent 或无审批通道都不能获得扩权。`packages/shell/bash-sandbox/src/index.ts:85-115`、`packages/shell/bash-sandbox/src/index.ts:187-189` 在受限模式下把 `['bash','-c',command]` 交给 `ctx.sandbox.confine`。插件调用外部 HTTP 没有自动经过此处的依据。PRD 的 argv 需要独立、显式的授权边界，不能从 Shell 字符串按空格拆分得到。

### 退出链

```text
一次性 headless 结束 → whenIdle / waitForTreeWork → sessions.flush → io.exit
或 CLI 收到 SIGINT / SIGTERM → shutdown.interrupt
  → createProcessShutdown → 根 ctx.fiber.dispose()
    ├─ AgentLoop 工厂释放 AgentHandle
    │    → machine.cancel(disposed) → whenIdle → scope.dispose
    │       → owner.ctx.effect → disposeOwned(精确 Agent)
    │    → data.close → detachAgent / detachSession
    ├─ jobs 服务 effect → disposeAll（包括无主记录）
    │    两条 Job 清理路径都调用 cancelForTeardown
    │    → 等待 settled → drop → removed
    └─ subprocess-local 服务释放 → terminate → 等待 done 与 waitForExit
另有 Node exit 监听器 → terminateForHostExit（同步尽力清理）
强制终止 Host → 不可依赖上述 JS 清理函数运行
```

- `packages/bundle/headless/src/index.ts:403-449`、`packages/boot/cmdline/src/index.ts:84-89`、`apps/cli/src/profile-boot.ts:293-323`、`apps/cli/src/profile-boot.ts:344-350`、`apps/cli/src/process-shutdown.ts:3-75`。CLI 的默认清理窗口为 5 秒，重复中断可提前强退。结束一次模型 turn、断开客户端和销毁 Host 要分别观察。
- `packages/core/agent-loop/src/index.ts:80-87`、`packages/core/agent-loop/src/index.ts:213-220`、`packages/core/agent-loop/src/index.ts:260-325` 和 [`packages/jobs/jobs-local/src/index.ts:661-731`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs-local/src/index.ts#L661-L731)。精确 owner 的清理挂在其上下文 effect，生产者或控制器卸载本身不会触发它。销毁时 cancel 抛错只会强记 failed、`producerReported=false`，工作可能残留。cancel 返回但 done 永不兑现则可能卡住。上图分支不承诺跨服务的固定完成顺序。
- `packages/subprocess/subprocess-local/src/index.ts:103-165`、`packages/subprocess/subprocess-local/src/spawn.ts:345-388`。普通受管进程按终止请求、宽限和强制信号处理，另观察受管范围退出。`packages/subprocess/subprocess-local/src/index.ts:250-289` 按环境选择 Linux scope、Windows Job 或较弱的回退。macOS、WSL 2 和原生 Windows 要记录实际选择。无法仅凭 Registry 消失推断 OS 子进程是否已停。

## T0.4 · Session 如何留下历史，又如何恢复

```text
有主 Job 的注册 / 结算
  → recordSessionEvent → owner.session.append('job/registered' | 'job/settled')
  → Session.commit → 内存 log 和 data.append → session/event
    ├─ JSONL writer.enqueueLive → 定时 drainLive / 显式 session/flush
    └─ SDK 如已挂载则发 session.event 通知
下一进程显式恢复同一 Session
  → ctx.agents.resume → AgentLoop.resumeWith → sessionData.open(id, write)
  → persistence.open → 取得写权，读取历史，修复未闭合的 turn
  → sessions.prepare(restore) → initializeAgent → 新 Agent，沿用原 Session.id
  → job_list / job_output 仍访问新进程的 LocalJobRegistry.store
```

1. **留下什么。** `packages/jobs/jobs/src/types.ts:23-65`、[`packages/jobs/jobs-local/src/index.ts:460-479`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs-local/src/index.ts#L460-L479)。注册事件含 jobId、原 owner、kind、label、startedAt 和可选 toolCall。结算再加 finishedAt、status、cause、producerReported、可选 detail。两者为 log-only，时间是登记和结算时间。未包含完整输出、进程句柄、模型游标或独立的 exitCode 字段。无主任务跳过；append 异常只告警。`packages/core/tools/src/batch.ts:243-265` 可能另记参数与呈现后的结果，通知也可能带输出片段。避免把凭据放进命令、参数或 label。
2. **何时可读。** `packages/core/session-store/src/index.ts:367-380`、`packages/core/session-store/src/index.ts:481-501` 是单事件提交，`packages/sdk/server/src/server.ts:223-231` 转发实时事件。Base 的根为 `dshHomePath('sessions')`，见 `packages/bundle/base/cordis.patch.yml:142-150`。`packages/session/session-persistence-jsonl/src/index.ts:82`、`packages/session/session-persistence-jsonl/src/index.ts:397-400` 默认 zstd。`packages/session/session-persistence-jsonl/src/storage.ts:37`、`packages/session/session-persistence-jsonl/src/storage.ts:278-319`、`packages/session/session-persistence-jsonl/src/storage.ts:562-581` 的 200 ms 是批处理定时参数。`ctx.sessions.flush` 返回布尔值表示是否有监听器并传播失败，见 `packages/core/session-store/src/index.ts:757-774`。即便看到实时事件或调用 flush，也应冷读核实持久化事实。
3. **恢复什么。** `packages/core/agent/src/index.ts:454-479` 委托工厂，`packages/core/agent-loop/src/index.ts:478-507` 新建，554–612 行恢复。新建缺后端可仅驻内存，resume 缺后端会失败。`packages/session/session-data-persisted/src/index.ts:48-87`、`packages/session/session-persistence-jsonl/src/index.ts:536-550` 先取得写权再读取并校验历史。`packages/core/session/src/repair.ts:88-97`、`packages/core/session/src/repair.ts:163-193`、`packages/core/session/src/repair.ts:209-211` 对未闭合轮次补保守的 tool/result、step/end、turn/end，没有补 job/settled，也没有重放 producer。只读打开的修复留在内存，见 `packages/session/session-data-persisted/src/index.ts:96-120`。
4. **为什么查不到实时记录。** `packages/jobs/jobs-local/src/index.ts:172` 每实例新建 Map，`list/get/readAt` 只用该 Map；上述恢复链中没有重建 hooks、ring 或 Map 的步骤。按固定实现推断，新进程用旧 ID 调原生 get 会得到 `JOB_NOT_FOUND`。这项预测留给 T0.5 实测，不能从缺少结算推断成功、失败或可重跑。

### 身份证据和边界

| 问题 | 固定版本上的事实 | 对独立插件的含义 |
|---|---|---|
| 工具从哪里得知当前 Session | `packages/core/session-store/src/index.ts:232-234` 返回 header.id。`packages/core/agent-loop/src/index.ts:233-239`、`packages/core/agent-loop/src/index.ts:342-347` 用 session.id 实例化 Agent。循环再传 `agent: this`，见 `packages/core/agent-loop/src/agent.ts:568-575`。`packages/core/tools/src/contracts.ts:259-263` 中 Agent 可缺 | 候选关联键为当前 `exec.agent.id`，可与会话 header 及活实例交叉检查。工具参数、日志、命令环境中的 `DSH_SESSION_ID` 不能决定授权。后者可传给子进程，见 `packages/shell/shell-env/src/index.ts:164-175` |
| ID 是否稳定 | `packages/sdk/client/src/api.ts:100-121` 支持显式传 ID 或调用 `resumeSession`。`packages/sdk/server/src/server.ts:669-682`、`packages/sdk/server/src/server.ts:726-772` 区分 resume 和 create。`packages/bundle/headless/src/index.ts:191-208`、`packages/bundle/headless/src/index.ts:224-276` 要求恢复已有 Session，校验 cwd、preset、子会话和占用情况 | 成功恢复同一存储的原 Session 时沿用 ID。不能用同名新建、自选字符串或相同目录证明延续性。Web create 还可能换 ID，见 `packages/api/session-controller/src/agent.ts:333-374` |
| 分叉会得到原权限吗 | `packages/api/session-controller/src/commands.ts:298-336` 新建 childId 并 fork。`packages/jobs/jobs/src/types.ts:23-29` 明定复制历史不转移原 owner。`packages/core/session/src/types.ts:97-147` 的 header 有来源信息、创建时间和 preset，无认证主体字段 | 不能继承父 Session 的外部任务授权。即使看见原 jobId，仍需按当前绑定授权 |
| DSH 是否有认证主体 | [`packages/typert/protocol/src/types.ts:450-475`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/typert/protocol/src/types.ts#L450-L475) 有可扩展 Principal，Peer 创建时由 Host 指定。例 `packages/host/authentication-token/src/login-peers.ts:186-189` 设置 `{kind:'owner'}`。`packages/api/gateway/src/index.ts:770-803` 校验参数后，对非 owner 解析资源并做 Remote 访问决策。`packages/api/session-controller/src/index.ts:122-126` 注册 `packages/api/session-controller/src/session-resource.ts:22-38` 的解析器 | 请求里的 sessionId 指出目标资源，不承担认证。owner 这个种类本身不能唯一标识不同 Host 的用户。Remote 的规则也不能直接移植到独立服务 |
| 能否从环境还原每次调用的 principal | `packages/typert/protocol/src/principal.ts:8-17` 的 `principalOf` 在 owner 和没有 Remote invocation 时都可返回 undefined。`packages/api/session-controller/src/index.ts:297-305` 仅在有值时加入消息 source。`packages/api/remote-access/src/index.ts:235-243` 的 allows 在这两种情况下返回 true。`packages/core/agent/src/index.ts:281-288` 说明 initiator 只做进程内因果归因 | 未在所查工具契约中确认跨重启且经认证的 principalId。不得从缺失值、消息历史、默认允许或 Job ID 反推调用者。T0.8 必须证明绑定及拒绝路径 |

## 已找到的上游测试（只读，未执行）

- 插件相对路径与控制器装卸见 `packages/boot/app-boot/tests/user-patches.spec.ts:104-127`、`packages/jobs/tool-jobs/tests/tool-jobs.spec.ts:195-219`。通知与人工 kill 见同一工具测试 768–855 行。
- 读游标、越权、同 Session 新旧 Agent、强制失败及结算元数据分别见 `packages/jobs/jobs-local/tests/jobs.spec.ts:369-405`、`packages/jobs/jobs-local/tests/jobs.spec.ts:755-760`、`packages/jobs/jobs-local/tests/jobs.spec.ts:911-926`、`packages/jobs/jobs-local/tests/jobs.spec.ts:970-1041`、`packages/jobs/jobs-local/tests/jobs.spec.ts:1590-1626`。
- Shell 后台、取消、超时提升、前台移除见 `packages/shell/tool-bash/tests/background.spec.ts:90-127` 和同文件 211–271 行。`packages/subprocess/subprocess-local/tests/process-exit.spec.ts:140-174` 有进程退出和卸载场景，未据此认定 Host 被强制终止后所有后代都会退出。
- 恢复与 Remote 隔离见 `packages/core/agent-loop/tests/resume.spec.ts:157-176`、`packages/core/agent-loop/tests/resume.spec.ts:254-271`、`packages/api/job-controller/tests/kill.host.spec.ts:134-174`、同文件 207–225 行及 `packages/api/session-controller/tests/remote-access.host.spec.ts:112-131`。这些用例没有验证第三方 Runtime 身份绑定。

**阶段判断。** 继续 T0.5–T0.8 有依据。仅靠历史时间线不足以证明产品价值，只要无法复现实时查询缺口、无法安全绑定主体或无法协调命令审批，就应按 PRD §9、§12 复审范围。Phase 1 尚未放行。
