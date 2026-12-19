# T0.9 · DSH 后台任务与执行引擎对比

2026-12-19（UTC+8） · [PRD v0.2 §2、§5–6、§8–10、§11.1](../PRD.md) · PB-01、PB-02、PB-03 · [ADR-001 草案](../adr/ADR-001-dsh-integration.md) · [ADR-002 初稿](../adr/ADR-002-execution-backend.md)

**如果构建或测试必须在 DSH Host 重启期间继续运行，建议自建最小 Job 后端。** 只需关闭客户端时，优先保留 DSH Host，用原生 Remote 重连。需要复用调度时，优先对照 Hatchet 普通任务和 Temporal Standalone Activity。两者都能独立派发工作，也都留下两个需要项目回答的问题。

1. 谁能在新 Host 上读到或取消原 Job，尤其当两个 Session 共用同一目录时？
2. 命令已启动、结果尚未记录时 Worker 失联，需要哪些证据才能决定是否重试？

调研范围见 [PRD §9 T0.9](../PRD.md#L516)。固定 DSH 以本地源码为准，运行数据引用既有 Windows 报告。引擎调研以指定发布版和 SDK 源码为依据，在线手册可能随版本变化，未逐项证明与所选版本一致。没有安装或运行候选引擎，没有测量成本或性能。下表的“需补”表示所查证据不足以直接满足本项目契约。

## 竞品对比矩阵

各方案都以一次已批准的构建为例。Host 重启场景假定执行侧与存储存活。Worker 失联单列，不能用重新执行成功代替原任务续查。

| 判据 | 固定 DSH · Local Jobs / Remote | Hatchet · 普通任务 | Temporal · Standalone Activity / Workflow | 最小自建 · Proposed |
|---|---|---|---|---|
| 提交与 Host 重启（FR-01–05、08） | Host 内的生产者启动任务。Remote 可重连仍在运行的 Host，T0.5 重启后原 ID 可查 0/4 | 独立 Worker，异步取得 run 引用，可按 ID 查结果 | Client 可直接提交 Activity 并重新取得句柄。多步协调可选 Workflow | 独立 Worker 继续运行。新 Host 经重新授权查询原逻辑 Job，不补发命令 |
| 身份与执行批准（FR-01、09） | 注册表按 owner 隔离有主 Job，无主 Job 对注册表调用者可见 | API token 权限可限制调用，需补 DSH 绑定与命令批准 | Namespace、队列和执行 ID 均不能证明当前 DSH 调用者有权执行 | 服务端核验可信主体、Session、操作及命令范围，证据不足拒绝。T0.8 尚有缺口 |
| 提交响应丢失（FR-10） | 每次 start 分配新 ID，历史登记不能用于幂等提交 | 键冲突可找回已有 run，受 TTL 或终态释放规则约束 | 运行中 ID 冲突和关闭后 ID 复用分别处理，受保留期约束 | 按主体、Session、键查原 Job，再比规范化载荷。相同返回原资源，不同拒绝并按 PRD 候选契约返回 409 |
| 输出、事件与审计（FR-06、07、24） | 内存环按字节读，可能有溢出文件。Session 留有登记、已落盘的结算和工具结果 | 任务日志，另有 Labs 持久流。单发布者保序，需补状态与事件原子性 | Standalone Activity 无 Workflow 历史。Workflow 历史用于重放，不逐次记录重试，命令输出需另收集 | 同事务写状态与事件。按单 Job 序号续读，保留 Attempt、stdout/stderr、截断和过期提示 |
| 取消与超时（FR-03、04） | kill 先调生产者，返回 requested 时状态为 stopping | 调度和执行超时分开。任务响应取消，需自行清理进程 | 运行中取消依赖心跳传递。Terminate 可关闭执行记录 | 排队且确认未启动可取消。运行中先请求停止。若已正常完成则记录真实结果，无法确认转 UNKNOWN |
| 执行失联与重试（FR-12–14） | 无跨 Host Attempt 接管。缺结算时结果未知 | 失败重试与失联重派可分别关闭。达到重派上限可判任务失败 | Activity 默认重试，可限制为一次。超时后迟到结果被丢弃，旧代码仍可能运行 | 默认不自动重试。Phase 1 不承诺接管，Phase 3 对账后仅允许安全重试，拒绝过期写入 |
| 调度与容量（FR-11、15） | 按活跃 owner 限制并发 | Worker slots，按键或整个工作流限制并发 | Worker 有容量时轮询，Activity 队列可限制派发速率 | 先限制单个 Worker 的并发。多 Worker 竞争领取、全局配额均需另证 |
| 运行与维护成本 | 保持 Host 存活即可沿用现有能力 | 自托管可仅用 PostgreSQL 作存储，另管 Hatchet API、Engine、Worker 和状态映射 | 小部署可合并 Server 服务并用 PostgreSQL，另管应用 Worker、版本与状态映射 | 沿用 PRD 的 PostgreSQL 候选，少一次向外部引擎交接，自负进程管理、调度和故障验证成本 |

**选型的关键**在于能否同时核实命令的执行权和每次执行的实际结果。两种通用引擎都能减轻调度工作。保留 PRD 的 PostgreSQL Job 事实来源时，即使共用数据库，也没有证据表明调用引擎的 RPC 能加入本项目的状态与事件事务。

## 固定 DSH 复核

[本地基线](phase-0-baseline.md) `dsh-v0.3.0-rc.4`，Tag 解引用与上游 HEAD 均为 [`22a53e17f6b4c38096bfa655da76c46f2f9887b3`](https://github.com/deepseek-ai/deepseek-harness/tree/22a53e17f6b4c38096bfa655da76c46f2f9887b3)。以下路径从该仓库根目录算起。以 `packages` 和 `apps` 下 TypeScript 显式继承或实现 `JobRegistry` 的类为检索边界，命中 5 处。4 处为测试，生产代码只有 `LocalJobRegistry`。`packages/bundle/base/cordis.patch.yml:97` 和 `packages/bundle/sdk-minimal/cordis.patch.yml:140` 均装配 `dsh-jobs-local`。这个结果不排除动态注入或仓库外插件。

### 原生注册表与历史

- **创建和所有权。** `packages/jobs/jobs/src/index.ts:89–114` 的 `JobRegistry.start` 同步返回 ID。[`JobSpec`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs/src/types.ts#L185-L219) 的 `owner` 是可选 SessionId，`run` 返回 `cancel/done`，还可带输出读取函数。`packages/jobs/jobs-local/src/index.ts:140,172,217–255,376–387` 的 `resolveOwner` 解析活 Agent，`start` 创建内存环并调用 `spec.run`。省略 owner 会放宽注册表内的可见性，服务释放仍会清理。见同文件 325–345、420–428、661–731 行及 [上游契约限制](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs/README.md#L126)。替换 provider 需要改造具体生产者，无法直接传输闭包、进程句柄或 Agent。
- **控制和结算。** `packages/shell/tool-pwsh/src/index.ts:321–350,566–573` 的 `startJob` 交给 `processJob`（同目录 `background.ts:112–145`）。`packages/jobs/tool-jobs/src/index.ts:509–527,550–610` 用当前 Agent 访问 `wait/read/list/kill`。`LocalJobRegistry.expect` 只查本实例 Map，`killJob` 先调用取消再标记停止中，`recordSessionEvent` 写入失败可仅记录警告（`packages/jobs/jobs-local/src/index.ts:413–418,460–479,500–510,637–645`）。[上游说明](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/docs/subsystems/jobs.md#L25-L31) 明确缺少结算应保留为未完记录。
- **实际重启。** [T05-03/05](phase-0-t05-lifecycle.md#L100) 和 [T05-04/06](phase-0-t05-lifecycle.md#L152) 在 Windows 10 的 headless 和 SDK 各做一次正常退出和一次只强退 Host。4/4 原 Session 恢复，4/4 原 PowerShell 停止，4/4 原 ID 查询返回 `JOB_NOT_FOUND`。正常两例有 `killed / teardown`，强退两例均无 `job/settled`。已读输出片段仍可见。不能仅凭缺结算推断进程停止，也不能把这四次进程观察外推到其他系统、远端命令或所有退出方式。

### 还能复用哪些路径

| 路径 | 固定源码与符号 | 适用场景及不足 |
|---|---|---|
| 保留 Host，客户端重连 | `packages/api/job-controller/src/index.ts:79–99,113–128` 的 `JobController.list/follow/kill`，[限制](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/api/job-controller/README.md#L56) | 按字节偏移非消费读取保留输出，仍访问同一 `ctx.jobs`。Host 重启会失去名单和环 |
| 从文件补看输出 | `packages/jobs/jobs/src/view.ts:91–100` 的 `JobView.output.spillPaths`，`packages/jobs/tool-jobs/src/render.ts:75–82` 的 `renderModelDelta` | 内存丢弃输出时，若生产者保留了完整流文件，工具可提示路径。路径可缺失，不能保证重启后按原 ID 续读和控制。T0.5 未验证溢出文件的保留 |
| 显式恢复与自动续聊 | `packages/core/agent-loop/src/index.ts:554–612` 的 `resume/resumeWith`，`packages/core/session/src/repair.ts:85–97,209–211` 的 `interruptedTurnClosers`，`packages/experimental/session-auto-resume/src/index.ts:287–311` 的 `SessionAutoResume.resume` | 恢复事件、修补轮次或发 followup 继续对话。未重建原 Job 的控制句柄，续聊后重发命令可能重复副作用 |
| Schedule 持久任务 | `packages/schedule/schedule/src/runtime.ts:199–207,385–395` 的 `ScheduleRuntime.deliverNow/send`，[回执和崩溃窗口](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/docs/subsystems/schedule.md#L125-L140) | 可持久化提醒。Host 在线时先写 Session 收件箱，再记回执，两次写之间崩溃可重复投递。回执只确认消息投递 |
| 远端执行与 SSH | `packages/shell/tool-bash/src/index.ts:351–359` 的 `jobs.start`、同目录 `exec-host.ts:429–456` 的 `execHostBashRunners.start`，`packages/experimental/exec-host/src/index.ts:436–457` 的 `ExecHostRegistry.call` | 远端返回后追加输出，控制回调留在本地。发送前断线有一次重连机会，分区时远端进程可能残留。SSH 新通道启动新 daemon，未提供接管。见 `packages/experimental/exec-host/README.md:209` 和 `packages/experimental/exec-host-ssh/README.md:113,163` |
| 持久 Shell 与 PTY | `packages/shell/tool-bash-persistent/src/index.ts:225–243` 的 `persistentShells`，`packages/terminal/terminal/src/index.ts:88–100,301–315` 的 `TerminalSessionService`，`docs/subsystems/terminal.md:91–93` | 可复用交互上下文，部分插件重载可保留 PTY。活 owner、会话表和原始字节仍受进程生命周期限制 |
| Workflow 与子 Agent | `packages/workflow/workflow-ptc/src/index.ts:136–163` 的 `PtcWorkflowEngine.start`，`packages/workflow/workflow/README.md:126–130`，`packages/subagent/subagent/README.md:63,268` | 可协调子任务或恢复本地子会话。前台脚本没有跨进程进度恢复，子 Agent 的归属图也只在本进程内 |

**仓库外的相邻方案。** 另按 [PRD §2](../PRD.md#L76) 复核两个社区项目，依据为项目自述，未验证固定 DSH 兼容性。未能从线上读取两者对应提交的完整源码，以下不作源码或运行保证。

- [DSH Workloads](https://github.com/yewenyell-lang/dsh-workloads#readme)（[v0.3.0 标签](https://github.com/yewenyell-lang/dsh-workloads/tags)）最接近独立执行。提供分离的 runner、稳定 workloadId、每轮 runId/generation、写前检查和轮转日志。适合管理开发服务器。相同工作区的不同会话共享 Workloads，文档限定单 Host 协调和 Windows 本地进程，且明确把构建、测试留给 Job。可借鉴代次检查，无法据此证明同目录跨 Session 隔离或分区下拒绝旧写。
- [DSH Time Machine v0.2.0](https://github.com/GeoSyntax/dsh-plugin-time-machine/releases/tag/v0.2.0) 的[项目说明](https://github.com/GeoSyntax/dsh-plugin-time-machine#readme)聚焦会话分叉和文件快照恢复。恢复文件不能给出仍在运行的命令、输出游标或可信退出结果。

**接入证据适用于所有后端。** [T0.6 的 file: 安装](phase-0-t06-plugin.md#L295)与 [T0.7 的 23 项 HTTP 探针](phase-0-t07-http.md#L576) 支持独立插件路径。[T0.8 第二批](phase-0-t08-identity.md#L314) 在服务持续存活时重新关联无害内存记录。[第三批](phase-0-t08-identity.md#L614) T08-17–24 只有两份失败样本，人工放行仅允许继续第四批，未证实越权也未排除越权。[第四批](phase-0-t08-identity.md#L625) 的六项审批预检不涵盖实际命令。跨 Session 隔离、持久授权与原生 Shell 审批兼容性仍未通过完整验收。

## Hatchet

以 [引擎 v0.123.4](https://github.com/hatchet-dev/hatchet/releases/tag/v0.123.4)（[`14a4124792c571edbaff20ba95ad2e3187597667`](https://github.com/hatchet-dev/hatchet/commit/14a4124792c571edbaff20ba95ad2e3187597667)）和 [Python SDK 2.1.1](https://github.com/hatchet-dev/hatchet/releases/tag/py%2F2.1.1)（[`d66ece0c0840470669d3e38f67b44082a476f738`](https://github.com/hatchet-dev/hatchet/commit/d66ece0c0840470669d3e38f67b44082a476f738)）为阅读基线。选择前者是因为发布说明明确给出逐任务重派限制。[v0.124.6](https://github.com/hatchet-dev/hatchet/releases/tag/v0.124.6) 标为仅更新 CLI。

**可复用的执行路径。** [API 和 Engine](https://docs.hatchet.run/v1/architecture-and-guarantees) 用 PostgreSQL 持久化状态并以事务更新，通过双向 gRPC 向独立 Worker 派发任务，起步可不加消息中间件。官方给出的通用保证为至少一次执行，不能假设外部副作用只发生一次。[非阻塞提交](https://docs.hatchet.run/v1/running-your-task)可返回 `WorkflowRunRef`，[Runs API](https://docs.hatchet.run/reference/python/feature-clients/runs) 可查状态、列表、取消和取结果。普通任务足以对照一次构建。[Durable Task](https://docs.hatchet.run/v1/durable-execution) 通过记录等待和派生子任务等操作支持重放，无法恢复任意子进程内存。[Embedded](https://docs.hatchet.run/v1/embedded) 在 Python 和 TypeScript 下的 sidecar 随父进程关闭，不宜挂在要退出的 DSH Host 下。

**两种重复执行来源。** [`Hatchet.task` 签名及参数](https://github.com/hatchet-dev/hatchet/blob/d66ece0c0840470669d3e38f67b44082a476f738/sdks/python/hatchet_sdk/hatchet.py#L545-L616) 和[转交参数](https://github.com/hatchet-dev/hatchet/blob/d66ece0c0840470669d3e38f67b44082a476f738/sdks/python/hatchet_sdk/hatchet.py#L646-L661) 可核对两个开关。

| 场景 | 引擎设计 | 对本项目的影响 |
|---|---|---|
| 任务已报告失败 | [`retries`](https://docs.hatchet.run/v1/retry-policies) 默认 0，计额外重试次数 | 仅就此策略，最多 N 次对应 N−1 次重试。不能据此限制失联重派 |
| Worker 心跳消失或未确认派发 | [重派上限](https://docs.hatchet.run/reference/python/client) `max_reassignments_allowed` 未设置时用服务端默认值，0 禁止重派，达到上限可判任务失败。[心跳说明](https://docs.hatchet.run/v1/faq) 还区分引擎无法记录心跳的情形 | 默认禁止自动再执行的任务需同时约束两个开关。若无法确认进程是否已启动或结束，保留 UNKNOWN，不能直接照搬引擎失败结论 |

**去重与控制。** [幂等键](https://docs.hatchet.run/v1/idempotency) 由输入或元数据的 CEL 表达式计算，可设 TTL 或在结束时释放。直接触发碰撞时可从 `IdempotencyCollisionError.existing_run_external_id` 找回原运行。只比较键无法识别同键异载荷，把载荷哈希拼进键又可能让两份请求都被接受。仍需独立比较请求。[Worker slots](https://docs.hatchet.run/v1/workers) 限制单个 Worker 的并发，[并发规则](https://docs.hatchet.run/v1/concurrency) 可按键排队或限制整个工作流的并发。[超时](https://docs.hatchet.run/v1/timeouts)区分排队与执行，[取消](https://docs.hatchet.run/v1/cancellation)可由同步任务检查 `ctx.is_cancelled`，需要另行停止和核查受管进程。

**输出。** [任务日志](https://docs.hatchet.run/v1/logging)可用于定位某次运行。[Durable Streams](https://docs.hatchet.run/v1/durable-streams) 在所读手册中标为 Labs，保留期内可凭游标续读，只保证同一发布者的消息顺序。若状态和日志由不同发布者写入，不能据此推出单 Job 提交顺序。未确认选定自托管版本的启用条件或与本项目事件的原子提交能力。

## Temporal

以 [Server v1.32.0](https://github.com/temporalio/temporal/releases/tag/v1.32.0)（[`d94e34a1ebba5410a2e7d07119a76896909591aa`](https://github.com/temporalio/temporal/commit/d94e34a1ebba5410a2e7d07119a76896909591aa)）和 [Python SDK 1.33.0](https://github.com/temporalio/sdk-python/releases/tag/1.33.0)（[`ab52fdde33ee8ed193402625bfdba25d240a762d`](https://github.com/temporalio/sdk-python/commit/ab52fdde33ee8ed193402625bfdba25d240a762d)）为阅读基线。两份发布说明均把 Standalone Activity 列为正式可用。未把其他实验性操作纳入判断。

**两条复用路径。**

- **单任务优先比较 [Standalone Activity](https://docs.temporal.io/standalone-activity)。** [Python Client](https://docs.temporal.io/develop/python/activities/standalone-activities) 可直接提交、取回句柄、查询、列举和请求取消。服务先持久化任务，应用 Worker 按容量轮询 [Task Queue](https://docs.temporal.io/task-queue)。队列派发速率限制不能证明实际进程全局并发上限。无需编写 Workflow，也没有 Workflow Event History 或确定性重放。
- **多步流程比较 [Workflow + Activity](https://docs.temporal.io/encyclopedia/architecture/temporal-sdks)。** Worker 根据历史重放确定性协调代码，已记录的 Activity 结果可复用，外部命令放在 Activity。重放不恢复执行中的操作系统进程。[Workflow ID 与 Run ID](https://docs.temporal.io/workflow-execution/workflowid-runid) 分别标识工作流身份与具体运行，一次运行内可能有多次 Activity 尝试。[小型自托管](https://docs.temporal.io/self-hosted-guide/small-deployment) 可让四个 Server 服务共用一个进程，PostgreSQL 同时承担持久化与 Visibility。应用 Worker 仍须另行运行。

**身份与幂等。** [`Client.start_activity`](https://github.com/temporalio/sdk-python/blob/ab52fdde33ee8ed193402625bfdba25d240a762d/temporalio/client/_client.py#L1382-L1424) 对运行中重复 ID 默认 `FAIL`，可选 `USE_EXISTING`。关闭后默认 `ALLOW_DUPLICATE`，拒绝重复的策略只覆盖 Namespace 保留期。[`get_activity_handle`](https://github.com/temporalio/sdk-python/blob/ab52fdde33ee8ed193402625bfdba25d240a762d/temporalio/client/_client.py#L2404-L2429) 省略 `run_id` 时指向最近一次运行。若采用，应保存精确的 Activity ID 和 Run ID，防止旧 Job 的取消操作命中复用 ID 的新运行。二者都不能替代业务 Attempt ID 或主体授权。

**超时与重试。** [重试策略](https://docs.temporal.io/encyclopedia/retry-policies)区分默认不重试的 Workflow Execution 与默认指数退避重试的 Activity。两种 Activity 的 [`maximum_attempts`](https://github.com/temporalio/sdk-python/blob/ab52fdde33ee8ed193402625bfdba25d240a762d/temporalio/common.py#L35-L57) 默认 0 表示不限制次数，受超时等条件约束。设为 1 表示只允许首次尝试。即使限制了次数，也不能推断该次外部副作用是否完成。

[失败检测](https://docs.temporal.io/encyclopedia/detecting-activity-failures)分单次 Start-to-Close、总体 Schedule-to-Close 和 Heartbeat Timeout。超时后的迟到完成会被服务以 `NOT_FOUND` 拒绝，原代码却可能与下一次尝试并行。心跳能保存最近进度，传递取消存在延迟。Terminate 也不能证明进程组已停。Workflow 历史不逐次记录 Activity 重试，项目仍需保存实际 Attempt 和有界双流日志，并隔离过期写入。

## 用同一故障窗口检验建议

以下为 [PRD §10.1–10.3](../PRD.md#L685) 的选型判据，均未作为本次运行结果。判断依据包括实际启动次数、进程事实和持久化事件。

| 故障窗口 | 复用时特别要查的风险 | 任一方案均需满足 |
|---|---|---|
| Job 已落库但调用引擎前崩溃，或引擎接受后回包丢失 | 前者可能漏派，后者可能重复派发。Hatchet 的键可释放，Temporal 的关闭 ID 可复用 | 按原作用域和键找回唯一 Job，异载荷冲突。先查明派发结果，不能因查不到回执就重启命令（AC-02、B05） |
| Host 退出后，另一个同目录 Session 要求输出或取消 | 直接开放引擎查询或只按工作区过滤可能绕过归属校验 | 原绑定恢复后可查原 ID、输出和终态，执行侧存活时不增加 Attempt。其他 Session 无权访问（AC-01、04、B01） |
| 命令已启动，执行标识或退出结果未落库 | 引擎超时、失联重派、用户再次触发都可能产生第二次副作用 | 不能确认时 UNKNOWN，对账前不盲重跑。Phase 3 校验当前 Attempt、epoch、执行权和状态，拒绝过期写。外部系统仍可能被旧进程修改（AC-03、08、B02、B04） |
| 取消和成功并发，或数据库暂不可用 | 引擎接受取消时进程可能已正常退出。存储不可用时两边的记录可能暂时分歧 | 按实际结果决定唯一终态并原子记录事件。数据库不可用时暂停新领取和受保护提交，恢复后对账（§10.3） |
| 读历史时来了新输出，期间 SSE 重连 | 引擎日志游标与业务事件序号无法直接互换 | 保留期内已提交事件不漏读，按 `(job_id, seq)` 去重。超限、游标失效和未持久化缓冲区可能丢失均需明示（AC-07、B06） |

## 复核方法与限制

以下为本次执行的核心只读命令。前两条在本项目根目录运行，后两条在 `../deepseek-harness` 运行。手动核对上表符号、行号和 [T0.2–T0.4 调用链](phase-0-source.md)。可对照 `packages/jobs/jobs-local/tests/jobs.spec.ts:1590–1626,1648–1682` 中的生命周期、取消、强制结算与新注册表 ID 用例。

```text
git -C ../deepseek-harness rev-parse HEAD
git -C ../deepseek-harness rev-parse "dsh-v0.3.0-rc.4^{commit}"
rg -n 'extends JobRegistry\b|implements JobRegistry\b' packages apps -g '*.ts'
rg -n 'jobs-local' packages/bundle/base/cordis.patch.yml packages/bundle/sdk-minimal/cordis.patch.yml
```

本轮未重跑上游套件或 T0.5–T0.8，未验证引擎与 SDK 配对、部署、真实 PostgreSQL、多进程故障、跨平台行为或性能。外部资料不构成固定 DSH 的运行证据，检索范围也不足以证明市场空白。最终取舍和复审条件见 [ADR-002](../adr/ADR-002-execution-backend.md)。

**文档验收。** 对本报告与 ADR-002 以 `node -` 执行内联只读检查，5 张表列数一致，28 处相对链接目标存在，20 个本地行号锚点及 40 段 DSH 源码、文档和测试行号均在范围内。另核对 5 处固定 SHA 的 DSH 文件链接及其本地行号。检查只验证定位，语义按上文逐项复核。初次脚本把代码块结束标记误判为未配对的行内标记，修正脚本后通过。

**交接。** 分支 `research/phase-0`，任务起始与复核时 HEAD 均为 `f918b3c84191900002c1930f01edd05316bc2664`，仅标识基线。两份新增文档未提交。用 `Get-FileHash -Algorithm SHA256` 比较现有 `docs/` 与 `experiments/` 的 50 个文件，内容均未改变。`git diff --check` 和 `git diff --cached --check` 仅检查已跟踪差异。工作区保留原有未跟踪文件，上游干净，未核验远端。未执行 Git 写操作，未进入 T0.10。
