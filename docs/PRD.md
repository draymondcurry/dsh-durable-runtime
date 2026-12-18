# DSH Durable Runtime — 产品需求与工程实施规范（PRD）

- 文档版本：v0.2（对会话中 v0.1 PRD 的评审与工程化修订）
- 项目代号：`dsh-durable-runtime`（暂定，未完成名称查重）
- 文档状态：Proposed / 待技术预研验证
- 项目类型：独立第三方开源 Agent Infrastructure，非 DeepSeek 官方项目
- 首个接入对象：DeepSeek Harness（DSH）
- 目标：2026 年 12 月完成可独立使用的持久化 Job MVP；2027 年 1–2 月按门禁扩展 Workspace、Checkpoint 与 Branchable Execution。
- 适用读者：项目开发者、Codex 等 AI Coding 工具、代码审查者。

> 本文是产品与工程约束的来源，不是已实现功能的说明。除非仓库内有通过测试的实现和可复现证据，不得将任何设计、目标指标或假设写成已实现成果。若实际 DSH 源码与本文描述不一致，以固定版本源码为准，记录差异并更新 ADR；不得虚构接口。

## 0. AI Coding 执行规范

### 0.1 阅读与执行顺序

1. 先阅读仓库中的 `AGENTS.md`（若存在）、本 PRD、相关 ADR、现有代码和测试；以当前任务的明确范围为准。
2. 确认当前 Phase、依赖任务、验收条件、风险及非目标。对于新增 DSH 接口，先检查固定 Commit 的源码、类型定义和官方示例。
3. 每次仅实施明确指派的任务或一个可审查的最小纵切片；先给出实现计划，再修改代码。未经明确指派，不自动执行整个 PRD。
4. 优先复用已有模块，避免重复封装、无需求抽象、预建空目录、无关重构、过度防御式代码和技术栈堆砌。
5. 实现后运行相关单元测试、集成测试与必要的故障测试；报告实际命令、结果、未通过项、无法运行的原因、设计取舍和后续依赖。未执行的测试不得标记为通过。
6. 不擅自改变公开 API、数据库迁移历史、状态语义、权限边界、依赖版本或删除用户已有修改。必须变更时先记录原因、兼容性和迁移方式。
7. 禁止把未验证的第三方接口、模拟 Demo、理论性能估计当成真实 DSH 接入或真实 Benchmark。

### 0.2 需求优先级与阶段门禁

- `P0`：核心 MVP 必需；`P1`：MVP 之后的重要能力；`P2`：进阶探索。
- Phase 0–2 为最小产品闭环；Phase 3 为可靠执行 MVP 增强版；Phase 4–7 为后续独立里程碑。
- 阶段验收未通过时，先修复或缩减范围，不通过跳到后续 Phase 掩盖缺陷。
- 日期是计划窗口，不是完成承诺。2026 年 12 月预计每周额外项目时间约 10–15 小时（与每日 5–6 小时知识学习分开）；若时间不足，优先保证 Phase 2 的真实 DSH 接入和正确性，Phase 3 可以顺延。
- 每个开发任务必须具备：输入/输出契约、正常行为、必要失败行为、最小测试及完成定义（DoD）。

### 0.3 文档中的事实标签

| 标签 | 含义 |
|---|---|
| 上游待复核 | 前期公开资料调研的结论，尚未在固定版本本地验证 |
| Proposed | 本文建议实现的功能或协议，并非现有接口 |
| Target | 预设验收目标，不是测量结果 |
| Verified | 只有在仓库中附有版本、测试命令和结果时才能使用 |

目前没有 Verified 实现或测量数据。初始 DSH 上游 Commit、Node.js 版本、插件契约、依赖版本及 Benchmark 环境均由 Phase 0 填写，不得臆造。

## 1. 项目背景与问题定义

### 1.1 背景

Coding Agent、Computer Use Agent 等工具型 Agent 的任务经常包含代码分析、依赖安装、构建、测试、数据处理、文件修改和子任务委派。此类任务可能运行数分钟乃至更久，并产生可观察的环境状态及外部副作用。普通的对话持久化并不能自动保证后台任务仍可执行、可查询或可恢复。

前期调研指出（上游待复核）：DSH 已具备 Cordis 插件化 Harness、Session Persistence 和 Background Job Registry；原生 Local Job Registry 的实时任务状态及输出缓冲与 Harness 进程生命周期关联。现有 Job 契约涉及进程内回调和 Agent 对象，不能直接序列化为跨进程执行请求。官方文档将跨重启持久化执行描述为需要独立后端的能力边界，并非官方承诺的开发任务。

本项目从 DSH 的这一具体问题出发，提供独立的持久化 Job 执行服务与第三方插件，让任务执行脱离 DSH Host 生命周期，再逐步加入分布式可靠性和环境状态管理。

### 1.2 现实痛点

| ID | 痛点 | 目标能力 |
|---|---|---|
| PB-01 | Host 退出或重启后，Session 历史与实时 Job 记录可能不一致 | 独立 Worker、稳定 Job ID、持久化状态和日志、重连 |
| PB-02 | Worker 崩溃、网络异常、结果回传丢失可能导致重复执行或进度丢失 | Attempt、Lease、Fencing、UNKNOWN、对账及安全重试 |
| PB-03 | 多 Agent/子 Agent 并发任务存在资源竞争与排队压力 | 原子领取、并发配额、背压、超时与取消 |
| PB-04 | Agent 逻辑状态与工作空间文件版本可能错位 | Workspace、任务边界 Checkpoint、明确的恢复协议 |
| PB-05 | 多方案探索重复准备环境，失败分支可能污染其他分支 | 可分叉工作空间、独立执行、结果比较及安全发布 |

前两个问题是 MVP 的产品驱动；后续问题用于指导长期演进，不作为首个版本发布的必要条件。

### 1.3 用户与用户故事

- U1：作为 DSH 用户，我希望关闭或重启 DSH 后，仍能查询同一个后台构建/测试任务及其历史输出，而不需要重新启动它。
- U2：作为 Agent 开发者，我希望明确哪些任务可重试、哪些任务需要人工确认，防止自动恢复造成重复副作用。
- U3：作为系统维护者，我希望能观察任务、Attempt、Worker、队列及故障原因，并在执行节点异常时安全接管。
- U4（后续）：作为 Coding Agent 用户，我希望不同任务使用独立工作空间，并能恢复到明确的文件快照边界。
- U5（远期）：作为 Agent Evaluation 或 Agentic RL 开发者，我希望从可验证的历史状态创建独立分支，比较执行结果和成本。

第一阶段主要服务 U1/U2/U3；U4/U5 不扩大 MVP 范围。

## 2. 竞品、定位与立项依据

前期 PRD 的调研筛选口径为约 1,000 GitHub Stars 以上的项目。下表保留其技术定位，不把会话中的历史 Star 数当成实时数据。具体版本与能力应在 Phase 0 固定并复核。

| 项目 | 仓库 | 定位及参考价值 |
|---|---|---|
| Temporal | https://github.com/temporalio/temporal | 通用持久化 Workflow、事件历史、恢复与重试 |
| Hatchet | https://github.com/hatchet-dev/hatchet | 分布式后台任务、Worker、调度及并发控制；首选技术对照 |
| Trigger.dev | https://github.com/triggerdotdev/trigger.dev | 后台任务与 AI Workflow，开发者体验和任务观测参考 |
| OpenSandbox | https://github.com/opensandbox-group/OpenSandbox | 隔离执行环境与生命周期管理，候选执行后端 |
| E2B | https://github.com/e2b-dev/E2B | Agent Sandbox，候选环境后端 |
| Background Agents | https://github.com/open-inspect/background-agents | 后台 Coding Agent 平台，系统集成参考 |
| DSH Workloads（相关小型项目） | https://github.com/yewenyell-lang/dsh-workloads | 前期调研显示以 Workspace 长驻服务管理为主；须区分服务生命周期与有明确终点的 Job |
| DSH Time Machine（后续能力参考） | https://github.com/GeoSyntax/dsh-plugin-time-machine | Session/Workspace 历史恢复与分支相关；不是 MVP 的主要对标对象 |
| Ephemeral Sandbox / LayerFS | https://github.com/Ephemeral-AI-Lab/ephemeral-sandbox / https://github.com/Ephemeral-AI-Lab/layerfs | Workspace 隔离、快照、存储及版本发布参考 |

### 2.1 差异化定位

- 对 DSH 原生 Jobs：拟提供独立于 Host 的持久化任务生命周期、日志重连、可靠性与故障治理。
- 对通用任务队列/Workflow Engine：关注 DSH Session 所有权、Agent 工具调用契约、可序列化任务描述和工作空间状态关联；不是为了重新实现完整 Temporal/Hatchet。
- 对 E2B/OpenSandbox：聚焦任务执行语义、状态协调、恢复与治理；可以复用现有 Sandbox，不自研虚拟化。
- 对工作空间快照工具：第一阶段解决 Job 持久化，而非直接竞争完整文件系统、Session Rewind 或 Agent Time Travel。

前期调研未发现满足上述定位的高 Star DSH 专用直接竞品；该结论并非穷尽式搜索或商业空白证明，也不能替代实际需求验证。若发现成熟实现，优先评估复用或贡献上游，并记录是否继续独立开发的理由。

## 3. 产品范围、版本与非目标

### 3.1 版本规划

| 版本 | 对应阶段 | 最小独立价值 |
|---|---|---|
| v0.0 / Spike | Phase 0 | 验证真实痛点、DSH 接入与身份契约 |
| v0.1 / Durable Jobs | Phase 1–2 | 独立执行、持久化、日志重连、真实 DSH 插件 |
| v0.2 / Distributed Execution | Phase 3 | 多 Worker、租约、Fencing、安全重试、故障注入报告 |
| v0.3 / Durable Workspace | Phase 4–5 | Docker 后端、工作空间、产物、任务边界快照恢复 |
| v0.4 / Branchable Execution | Phase 6 | 工作空间分支、可选联合 Checkpoint、结果验证与发布 |
| v1.0 / Stable Scoped Release | Phase 7 | 在已声明范围内稳定交付、文档、兼容性及可复现实验 |

`v1.0` 不自动代表企业级生产可用、任意恶意代码安全或 SLA 承诺。

### 3.2 功能需求追踪表

| ID | 功能 | 优先级 | Phase | 最低验收 |
|---|---|---|---|---|
| FR-01 | DSH Adapter | P0 | 0,2 | 固定版本真实插件可安装并调用后端 |
| FR-02 | 可序列化 Job Contract | P0 | 1 | 无效请求拒绝，不序列化任意闭包 |
| FR-03 | 异步 Job API | P0 | 1 | 提交、查询、列表、取消；提交后可独立执行 |
| FR-04 | Job 状态持久化 | P0 | 1 | 合法状态转换、服务重启后可查询 |
| FR-05 | 独立 Worker | P0 | 1 | 客户端/Host 断开不影响已运行任务（Worker 存活） |
| FR-06 | Event Journal | P0 | 1 | 可重读的单 Job 有序事件 |
| FR-07 | Log Streaming | P0 | 1 | 历史输出与游标续读 |
| FR-08 | Session Recovery | P0 | 2 | 重启后使用相同身份重新关联原 Job |
| FR-09 | Authorization | P0 | 1,2 | 未授权身份无法提交/查询/取消他人任务 |
| FR-10 | Idempotency | P0 | 1,3 | 重复请求不产生重复逻辑 Job；终态不被覆盖 |
| FR-11 | Scheduler | P0 | 3 | 多 Worker 原子领取 |
| FR-12 | Lease / Heartbeat | P0 | 3 | 检测失效 Attempt 并回收执行权 |
| FR-13 | Fencing | P0 | 3 | 失效 Attempt 写入被拒绝 |
| FR-14 | Retry / Reconciliation | P0 | 3 | 仅安全任务按策略重试；不确定任务对账或 UNKNOWN |
| FR-15 | Resource Control | P1 | 3,4 | 有界并发、队列和资源配额；Phase 1 已有最小安全上限 |
| FR-16 | Sandbox | P1 | 4 | Docker 后端，声明隔离边界 |
| FR-17 | Workspace | P1 | 4 | 独立可管理工作空间 |
| FR-18 | Artifact Store | P1 | 4 | 持久化、校验、权限和回收 |
| FR-19 | Checkpoint | P1 | 5 | 受管理任务边界的文件恢复 |
| FR-20 | Joint Checkpoint | P2 | 6 | 有条件绑定 Agent Session 版本与环境快照 |
| FR-21 | Branch Manager | P2 | 6 | 从 READY 快照创建独立分支 |
| FR-22 | Publication | P2 | 6 | 版本校验、冲突拒绝、人工确认 |
| FR-23 | Recorded Replay | P2 | 6 | 回放已记录事件，不重新触发副作用 |
| FR-24 | Observability | P0/P1 | 1,3,7 | 结构化日志与 IDs / 完整跨服务观测 |
| FR-25 | Benchmark | P0 | 0–7 | 阶段级可重复实验及真实结果 |
| FR-26 | SDK | P1 | 7 | Python SDK 调用稳定 HTTP 接口 |
| FR-27 | Dashboard | P2 | 可选 | 非核心交付，不阻塞 CLI/API |

### 3.3 非目标

- 不重新实现 DSH Agent Loop、模型推理、RAG、通用 Agent Orchestration 或业务 Agent。
- 不承诺无修改替换 DSH 原生 `ctx.jobs`，不序列化任意 JS 回调或进程内对象。
- 不在 MVP 引入 Redis、Kafka、Kubernetes、Rust、自研文件系统、分布式共识或完整 Workflow DSL。
- 不承诺任意 Shell 任务的 Exactly-once、任意进程指令级恢复、外部数据库或网络副作用回滚。
- 不将本地可信执行或普通 Docker 容器宣传为可安全运行任意恶意代码的多租户沙箱。
- 不将 LLM 自动评测、复杂 UI、Agent Team 调度、Tree-RL 等作为 MVP 必选功能。

## 4. 架构与技术选型

### 4.1 逻辑架构（plain-text）

```text
 User / Agent Developer
           |
 DeepSeek Harness (Agent Loop / Session / Tools)
           |
 DSH Adapter (TypeScript / Cordis)
           | HTTP / SSE
           v
 +---------------- Control Plane -----------------+
 | Job API | Auth/Policy | Events | Scheduler      |
 | Lease/Reconciliation | Checkpoint/Branch (later)|
 +--------------------+----------------------------+
                      | claim / heartbeat / commit
                      v
 +---------------- Execution Plane ----------------+
 | Worker A      Worker B      Worker N             |
 | ExecutionBackend: LocalProcess -> Docker        |
 +--------------------+----------------------------+
                      |
 +---------------- Persistence --------------------+
 | PostgreSQL: jobs/attempts/events/identity        |
 | Log/Artifact Store | Snapshot Store (later)      |
 +-------------------------------------------------+

 Observability / Benchmark span API, Adapter, Workers and Storage.
 API and Workers may access PostgreSQL through scoped repositories.
 Logical modules are NOT separate microservices by default.
```

### 4.2 技术选型（Proposed）

| 模块 | 默认方案 | 约束 |
|---|---|---|
| DSH Adapter | TypeScript、Cordis | 固定 DSH Commit；以实际 API 为准 |
| 后端 | Python、FastAPI | HTTP JSON API + SSE |
| 执行 | asyncio、受控 subprocess | 进程组/生命周期；不默认启用 shell 拼接 |
| 持久化 | PostgreSQL、SQLAlchemy、Alembic | 数据库是真实状态来源；所有迁移可复现 |
| 队列 | PostgreSQL Job Table | 不额外引入 MQ；后续按基准瓶颈评估 |
| 日志 | MVP 小规模有界持久化日志块，可先存 PostgreSQL；大日志后续持久化文件/对象存储 | 多 Worker 可读、游标稳定、限额和保留策略；不得依赖临时本地文件跨主机可用 |
| Sandbox | LocalProcess（可信单用户）→ Docker | 第一阶段不对公网开放；隔离策略见 §8 |
| Workspace | Git + 显式文件快照 | 不把 Git tracked 文件视为完整环境 |
| Artifact/Snapshot | 持久化本地目录，按需求扩展 MinIO | 跨节点需共享或对象存储；不可假定各节点本地盘共享 |
| 观测 | 结构化日志，后续 OpenTelemetry/Prometheus | 跨边界关联 request/job/attempt ID |
| 测试/交付 | Pytest、Vitest、GitHub Actions、Docker Compose | 固定依赖、可重复运行；真实 DSH 测试和模拟测试区分 |

日志存储策略是本次评审调整：为了让 MVP 的持久化、游标和多 Worker 语义简单可验证，允许先使用有界数据库日志块，而非从第一天维护文件与数据库的双写协议。最终方案由 Phase 0 ADR 确定。

### 4.3 DSH 接入策略

前期调研指出原生 `JobSpec` 可能含进程内回调与 Agent 对象，且生命周期与 Agent 销毁事件有关。Phase 0 必须通过固定源码复核。

- A（MVP 默认）：独立 Cordis 插件注册 `durable_job_*` 工具，与原生 Local Jobs 并存；显式提交可序列化任务。
- B（可选）：在明确 Producer Contract 兼容边界后，接入或适配部分 `ctx.jobs`。
- C（长期）：根据实际接口限制与社区反馈提交 RFC/PR，而非直接假设上游接受。

如果 Session 身份没有稳定的公开接口，禁止伪造 `sessionId`。可在 ADR 中选择经用户授权的持久化绑定或限制功能范围；若无法安全绑定，则不能发布声称支持跨重启 Session 恢复的版本。

## 5. 核心接口与数据模型（Proposed）

### 5.1 Job Contract

以下是本项目内部契约示意，**不是 DSH 上游现有类型定义**。Phase 0 决定最终命名、字段和序列化格式；使用 OpenAPI/Pydantic Schema 作为跨语言契约来源，TypeScript 端保持一致。

```typescript
interface DurableJobRequest {
  kind: "shell" | "test" | "build";
  command: string[];             // argv, 非任意字符串拼接
  workspaceId?: string;         // 受授权的资源标识
  cwd?: string;                 // 相对受管理 workspace 的目录
  environmentRef?: string;      // 受允许的环境/镜像版本
  timeoutMs: number;
  maxAttempts: number;          // 包含第一次执行
  retryMode: "never" | "safe"; // 默认 never, safe 需满足策略
  idempotencyKey: string;
}

interface JobIdentity {
  principalId: string;
  sessionId: string;
}
```

- `JobIdentity` 由可信认证上下文及经过验证的 DSH Session 绑定获得，不信任模型提供的 owner/session ID。请求体不能决定授权主体。
- `jobId` 由服务端生成；逻辑 Job ID 在重试、Host 重启后保持稳定；每次实际执行生成不同 `attemptId`。
- 默认 `maxAttempts=1`、`retryMode=never`；安全重试需要明确的任务契约和执行策略，不仅凭模型声明。
- 校验 argv 非空、类型、长度、超时/尝试次数上限、cwd 边界、环境参数白名单；任务类型不是安全认证。
- 同一 `(principal_id, session_id, idempotency_key)` 和相同规范化请求 Hash 返回已有 Job；同键不同请求拒绝（HTTP 409）。数据库唯一约束防止并发重复创建。
- 环境引用、Job spec 在提交后固定；如需改变执行内容，创建新 Job，并使用新的幂等键。

### 5.2 HTTP API（v1 候选契约）

| 方法与路径 | 行为 | 成功结果 |
|---|---|---|
| `POST /v1/jobs` | 异步创建 Job | 202 + Job ID / 状态 / created_at；同请求重放返回原资源，可用 200 表示 |
| `GET /v1/jobs` | 当前授权范围内的任务列表；分页、状态过滤 | 200 + items、next_cursor |
| `GET /v1/jobs/{job_id}` | 查询逻辑 Job 与当前 Attempt | 200 + Job View |
| `GET /v1/jobs/{job_id}/events` | 按游标读取或 SSE 订阅持久化事件 | 200 + 事件流 |
| `GET /v1/jobs/{job_id}/logs` | 分页查询 stdout/stderr，包含 Attempt 信息 | 200 + 日志块、next_cursor |
| `POST /v1/jobs/{job_id}/cancel` | 幂等请求取消；返回实际当前状态 | 202 或 200 |
| `GET /health/live` | 进程存活检查 | 200 |
| `GET /health/ready` | 数据库和必要依赖可用性 | 200 或 503 |

通用错误：400/422（无效参数）、401（未认证）、403 或统一 404（越权访问策略须固定）、404（不存在）、409（幂等冲突/状态冲突）、429（限额）、503（不可用）。不要在错误响应中返回凭据或完整内部堆栈。

API 只做提交、状态查询与控制请求，禁止在 HTTP 请求生命周期内同步运行长任务。任务写入成功后才返回已接受；响应丢失时由幂等重试找回原任务。

### 5.3 Event / Log Contract

```json
{
  "job_id": "job_example",
  "attempt_id": "attempt_example",
  "seq": 42,
  "type": "job.started",
  "timestamp": "2026-12-01T00:00:00Z",
  "payload": {}
}
```

示例值不代表实际执行。候选事件类型：`job.queued`、`job.claimed`、`job.started`、`job.log`（或日志引用）、`job.retry_scheduled`、`job.cancel_requested`、`job.unknown`、`job.succeeded`、`job.failed`、`job.cancelled`。

约束：

- `seq` 为单个 Job 内稳定、严格递增的事件序号，不承诺全局顺序；唯一约束 `(job_id, seq)`。
- 同一事务内写入状态转换和相应状态事件，避免状态更新成功而事件丢失。并发写入时使用 Job 行锁或等价机制分配序号，避免晚提交的低序号事件被游标跳过。
- SSE 使用持久化事件序号作为 `id`；重连使用 `Last-Event-ID` 或显式 `after_seq`，二者冲突时拒绝或按文档确定优先级。先读取历史记录再订阅/轮询新记录，不得遗漏两者交界处的事件。
- SSE 是可重复交付的传输，不是 Exactly-once；客户端按 `(job_id, seq)` 去重。连接中断不触发 Job 取消。
- 日志分别标识 `stdout`、`stderr`、Attempt、顺序及编码；二者合并顺序只代表采集顺序，不宣称操作系统级精确因果顺序。
- 已持久化日志可重读；Worker 崩溃前尚未持久化的缓冲区可能丢失。若存储超限、日志截断或游标超出保留范围，显式返回对应状态及可用范围，不静默伪造连续性。
- MVP 对日志大小、事件载荷、读取批次、并发连接和保留期设定可配置上限；Phase 0 确定默认值。

### 5.4 核心数据模型

八张表为目标模型，按 Phase 增量建表，不要求一次性建齐。以下字段为最低设计参考；DDL、索引、迁移由实现及 ADR 决定。

| 表 | 最低字段 / 约束 | 职责 |
|---|---|---|
| `sessions` | `session_id`, `principal_id`, `host_id`, `created_at`；作用域内唯一 | 可信身份与 DSH Session 映射；host_id 不是授权主体 |
| `jobs` | `job_id`, owner/session, `spec`, `request_hash`, `idempotency_key`, `status`, `active_attempt_id`, `epoch`, `next_run_at`, `cancel_requested_at`, timestamps | 逻辑 Job；幂等唯一约束、调度索引 |
| `job_attempts` | `attempt_id`, `job_id`, `attempt_no`, `worker_id`, `epoch`, `lease_expires_at`, status, `execution_ref`, `exit_code`, error, timestamps；unique(job_id, attempt_no) | 实际执行、租约、进程/容器标识与退出结果 |
| `workers` | `worker_id`, `heartbeat_at`, `capacity`, status, backend | Worker 心跳和能力；重启实例身份避免混淆 |
| `job_events` | `job_id`, `seq`, `attempt_id`, type, payload, timestamp；unique(job_id, seq) | 追加式持久化事件流；有界日志块可复用此表或独立表 |
| `workspaces` | `workspace_id`, owner, `version`, `backend_ref`, status, timestamps | 受管工作空间与当前版本 |
| `checkpoints` | `checkpoint_id`, `parent_id`, job/session/version, event_cursor, state_ref, snapshot_ref, checksum, status | PENDING/READY/FAILED 快照引用与版本关系 |
| `artifacts` | `artifact_id`, owner/job/attempt, storage_ref, checksum, size, status, timestamps | 持久化产物与生命周期 |

`jobs` 保存逻辑状态，`job_attempts` 保存每次执行的独立事实；旧 Attempt 的信息不能覆盖新 Attempt 的逻辑结果。跨节点持久化使用共享存储或数据库，Worker 本地路径仅是临时执行资源。

### 5.5 DSH Agent 工具（MVP 候选名称）

| 工具 | 参数概要 | 结果 / 约束 |
|---|---|---|
| `durable_job_submit` | command、workspace、timeout、retry policy、idempotency key | 返回 Job ID；仅可提交已获授权的执行 |
| `durable_job_list` | 可选状态与分页游标 | 当前 Session 授权范围内的 Jobs |
| `durable_job_output` | job_id、after_seq、limit | 当前状态、带游标的有界日志、是否截断 |
| `durable_job_cancel` | job_id | 取消请求结果；不伪造已停止的终态 |

工具审批必须与 DSH 当前授权规则协调；如果无法安全复用原生审批，使用显式用户批准的独立执行配置，禁止通过插件绕过原生 Shell 权限。完成通知使用稳定事件 ID 去重；若 DSH 缺少可持久化通知接口，允许 MVP 采用主动查询，并记录限制。

## 6. 状态机与可靠性协议（Proposed）

### 6.1 Job 状态与转换

```text
 QUEUED -> CLAIMED -> RUNNING -> SUCCEEDED
    |         |         |   \-> FAILED
    |         |         |   \-> RETRY_WAIT -> QUEUED
    |         |         |   \-> UNKNOWN (outcome uncertain)
    |         |         |                -> reconciled result
    |         |         |                -> RETRY_WAIT (only if safe)
    |         |         v
    |         +----> CANCELLING -> CANCELLED / confirmed result
    |                         \-> UNKNOWN (cannot verify stop)
    +---------------------------> CANCELLED (not started)
```

| 状态 | 含义 | 允许的关键转换 |
|---|---|---|
| QUEUED | 已持久化，等待调度 | CLAIMED、CANCELLED |
| CLAIMED | 已获得执行权，尚未确认启动 | RUNNING、RETRY_WAIT、UNKNOWN、CANCELLING、FAILED（确定未启动且不可重试） |
| RUNNING | 已确认执行启动 | SUCCEEDED、FAILED、RETRY_WAIT、CANCELLING、UNKNOWN |
| RETRY_WAIT | 确认可安全重试，等待退避 | QUEUED、CANCELLED |
| CANCELLING | 已请求停止，尚未确认结果 | CANCELLED、SUCCEEDED、FAILED、UNKNOWN（依据实际结果） |
| UNKNOWN | 启动、执行结果或停止结果不确定，等待对账 | SUCCEEDED、FAILED、CANCELLED（有证据）、RETRY_WAIT（安全且未取消） |
| SUCCEEDED / FAILED / CANCELLED | 终态 | 不允许普通状态回退或被旧 Attempt 覆盖 |

补充约束：

- `UNKNOWN` 不是普通 FAILED，也不自动等同于可重试。需要明确的对账或人工处置记录；仅对受支持的安全任务可重新调度。
- `CANCELLED` 仅表示未启动或已确认受管理执行停止，不代表已撤销外部副作用。取消与正常结束竞态应以可验证实际结果和原子条件更新处理。
- 超时不是必然可重试错误。仅在确定终止并符合策略时才可重试；否则 UNKNOWN。
- Phase 1 可实现状态子集；失去 Worker 时不声称自动接管。Phase 3 补齐完整状态机及非法转换测试。

### 6.2 原子领取、租约与 Fencing

```text
 Worker A: claim(job_1) -> attempt_1, epoch=1
             heartbeat/lease renew
             lost connection
 Database: lease expired -> reconcile / eligible retry
 Worker B: claim(job_1) -> attempt_2, epoch=2
 Worker A: late write(epoch=1) -> rejected
 Worker B: current commit(epoch=2) -> accepted
```

- 在短数据库事务中原子领取满足条件的任务：可用 `SELECT ... FOR UPDATE SKIP LOCKED` 或等价条件更新；创建 Attempt、增加 epoch、写入有效租约和事件后提交。不得在等待 Shell 执行时持有数据库事务或锁。
- 租约及可调度时间以数据库时间为准；Worker Heartbeat 和 Attempt Lease 分开记录，不能因 Worker 存活就推断某个 Job 必然正常。
- 所有受保护的 Attempt 写入（状态、心跳、终态、可发布产物和相关事件）均验证 active_attempt、epoch、允许状态及有效执行权；过期写入返回明确拒绝。取消请求须保持可见。
- 过期租约不代表旧进程已经停止。先按 backend 对账，尝试终止旧执行；若未确认，不对非安全任务创建新 Attempt。旧进程可能仍然产生副作用，Fencing 不能保护不支持它的外部系统。
- 对允许安全重试的任务，使用独立 Attempt 工作目录或可控环境，避免两个执行者写入同一共享文件。MVP 如无法满足该条件，限制重试范围并明确披露。
- PostgreSQL 不可用时停止新增领取/受保护提交；恢复后按执行标识、状态和租约对账。不得在无法验证执行权时继续发布共享状态。
- 并发上限区分单 Worker 与全局。Phase 1 最小有界执行；Phase 3 如宣称全局上限，必须通过数据库原子配额/slot 等机制和竞争测试验证。

### 6.3 Retry、取消与副作用

| 情况 | 默认行为 |
|---|---|
| 提交 HTTP 响应丢失 | 使用相同幂等键重试提交，找回原 Job |
| 确定未启动的临时基础设施错误 | 在允许策略和尝试上限内重试 |
| 普通命令非零退出 | 默认 FAILED，非零退出并非天然可重试 |
| 可安全重试的受管测试/构建 | 退避后创建新 Attempt，保留旧 Attempt 记录 |
| 不确定是否执行成功、外部副作用未知 | UNKNOWN / 查询对账，不盲目重跑 |
| 用户取消 | 禁止新 Attempt；停止受管进程组或容器，依据确认结果终结 |
| 达到任务总预算或尝试上限 | 停止自动重试，记录明确原因 |

采用可安全重试任务的 At-least-once Attempt + Idempotent Effect 思路，不宣称任意任务 Exactly-once。对账只能确认受管理后端可提供证据的事实；不能把“找不到进程”直接解释为“任务未执行”。重试使用指数退避、jitter、最大延迟和总尝试上限，参数由 Phase 0/3 记录。

## 7. 环境状态、Checkpoint 与分叉（Phase 4–6）

### 7.1 ExecutionBackend 抽象

以下为候选协议，不要求 Phase 1 就引入全部方法；在 Phase 4 根据已有 LocalProcess 真实需求抽取接口。

```python
class ExecutionBackend(Protocol):
    async def create(self, spec): ...
    async def execute(self, execution_ref, command): ...
    async def inspect(self, execution_ref): ...
    async def cancel(self, execution_ref): ...
    async def collect_artifacts(self, execution_ref): ...
    async def destroy(self, execution_ref): ...
```

- 使用稳定的 execution_ref 或 backend 可查询标记，处理创建容器/进程成功但元数据提交失败的情况。
- LocalProcessBackend 仅面向可信单用户、批准的命令。DockerBackend 提供显式挂载、资源上限、网络策略、终止及清理。
- 不向执行环境默认注入 API Token、宿主凭据、Docker Socket 或未授权的宿主目录。
- Artifact 引用包含大小、Hash、所有者和来源 Attempt；受保护的发布需要有效执行权。

### 7.2 Checkpoint 一致性边界

第一版只恢复受管理文件和明确的 Job 执行边界，不保存任意进程内存、活跃 TCP 连接、外部数据库或云服务状态。恢复不是继续原机器指令。

```text
  reach supported job/step boundary
          |
  quiesce managed writers / capture version & cursor
          |
  create PENDING checkpoint
          |
  persist immutable snapshot + manifest + state references
          |
  verify checksums and boundary / fencing
          |
  commit READY metadata atomically
          |
  restore/fork is permitted only from READY
```

- Checkpoint 状态：PENDING / READY / FAILED。READY 之后引用不可变；快照损坏或缺失时恢复明确失败，不以空目录替代。
- 快照 Manifest 至少包含文件路径、类型、内容校验值、镜像/环境版本、Job/Attempt、事件游标、父 Checkpoint。若支持联合 Agent 状态，增加真实 Session 版本引用、模型/工具契约版本。
- 需要暂停或隔离所有受管理写者以形成一致性边界；无法确认没有写入时不得标记为一致快照。
- 数据库与外部文件/对象存储不是天然同一事务。先持久化不可变数据，再提交 READY 元数据；恢复只消费 READY。失败后对账并回收孤儿对象，回收前确认没有 READY 引用或活动恢复/分支使用。
- 恢复到独立工作空间，验证路径、权限、Hash 和环境版本；不默认覆盖正在使用的原 Workspace。

### 7.3 Branch 与 Replay

```text
 DSH Session (only if verified fork API available)
             |
 Joint Checkpoint C0 / Job+Workspace Checkpoint
       /             |             \
 Branch A         Branch B         Branch C
 private FS       private FS       private FS
 independent jobs independent jobs independent jobs
       \             |             /
        compare tests, artifacts, cost
                     |
           human review + version check
                     |
               publish or reject
```

- Branch 记录父 Checkpoint、独立 Workspace、owner、当前版本及关联 Jobs；父快照不可变。分支之间不共享可写目录或未授权凭据。
- 若 DSH 不提供可靠的 Session Fork/版本接口，只实现 Job+Workspace 分叉，并明确不支持完整 Agent 状态回滚。
- 发布需要人工确认、预期目标版本校验、冲突检测；存在不可解决冲突时整体拒绝或生成待审查变更集，不默默覆盖。第一版可发布 Git commit/patch 和 Artifact，不承诺任意文件系统跨资源原子合并。
- Recorded Replay 读取历史事件，不重新调用模型或工具、不产生副作用；Resume 为后续实际执行；Counterfactual Fork 为从历史快照启动的新执行，使用独立环境和权限策略。不得混淆三者。
- 外部工具副作用默认不回放；需要实际执行时重新经过授权、幂等策略和必要的人工确认。

## 8. 安全边界与非功能性要求

### 8.1 MVP 威胁模型

MVP 是可信单用户/受控开发环境的开源工具，不是公共多租户执行服务。身份隔离是资源授权测试，不是任意不可信代码的宿主安全保证。

- Phase 1 就必须限制 API 访问：默认绑定 loopback 或受控私有网络，验证调用方身份，凭据不写入仓库；外部访问需独立安全设计。
- 由可信 adapter 绑定 principal 与 Session。普通模型输入、工具返回内容、日志文本不得改变授权范围。
- 命令执行必须遵循显式批准的执行策略，使用 argv，禁止将不可信输入直接拼成 Shell 字符串；如允许 `sh -c` 等任意命令，视为已授权的可信代码执行，不将参数校验描述成安全沙箱。
- 路径限制考虑绝对路径、`..`、符号链接等；应用层 cwd 校验不能阻止任意宿主命令读写其他路径，因此 LocalProcess 禁止处理不可信代码。
- 不在日志中主动打印凭据、环境密钥、认证头；持久化日志和 Artifact 需要权限、限额和清理策略。已输出的任意敏感内容不能保证自动脱敏，文档需说明。
- Docker 采用非特权执行、最小必要能力、受限挂载和资源上限；不挂载 Docker Socket 给任务容器。其共享宿主内核，不宣传 microVM 级强隔离。
- 取消必须处理进程组或容器生命周期，明确无法确认停止的状态。定期对账孤儿执行资源与临时目录。

### 8.2 可靠性承诺矩阵

| 故障 | 预期行为及条件 | 不承诺 |
|---|---|---|
| DSH Host 崩溃/退出 | 独立 Worker 和存储仍可用时任务继续；重启后身份绑定成功即可查询 | 整机断电后原进程无损继续 |
| API 进程重启 | 已提交 Job 可重新查询；不重新创建逻辑 Job | 未持久化请求必然成功 |
| Worker 退出 | Phase 3 对账、可安全重试任务接管 | 原进程内存恢复、任意副作用去重 |
| Worker 网络分区 | 过期执行者不能提交受保护状态 | 外部无 Fencing 支持的系统停止被写入 |
| PostgreSQL 暂不可用 | 停止依赖数据库协调的新增操作，恢复后对账 | 数据库磁盘损坏无数据损失；MVP 不是高可用数据库 |
| SSE 断开 | 已持久化且仍在保留范围的事件可续读 | 未提交日志或无限历史必然可恢复 |
| Sandbox 文件状态丢失 | Phase 5 从可用 READY 快照恢复受管理文件 | 自动回滚外部数据库/网络资源 |

## 9. 分阶段实施计划

### 9.1 总体计划表

| Phase | 建议日期 | 依赖 | 主要交付 | 预期效果 / 门禁 |
|---|---|---|---|---|
| 0 技术预研 | 2026-11-29 至 12-04 | 无 | 固定 DSH 版本、源码分析、故障复现、最小插件、ADR | 真实问题及身份/API 接入可行 |
| 1 最小执行引擎 | 2026-12-05 至 12-10 | 0 | API、PG、单 Worker、状态机、日志、取消、幂等 | 独立后台执行与 API 重启查询 |
| 2 DSH 接入 | 2026-12-11 至 12-16 | 0,1 | Cordis 插件、Session 绑定、工具、真实 Demo | Host 重启后查询原任务（首个可发布闭环） |
| 3 分布式可靠性 | 2026-12-17 至 12-31 | 1,2 | 多 Worker、Lease、Fencing、重试、对账、Benchmark | 安全接管、旧执行者拒写、受控并发 |
| 4 Sandbox / Workspace | 2027-01-01 至 01-10 | 3 | DockerBackend、资源隔离、Artifact、清理 | 独立受管环境和可回收资源 |
| 5 Checkpoint | 2027-01-11 至 01-21 | 4 | Snapshot、Manifest、一致性提交、恢复 API | 任务边界文件状态恢复 |
| 6 Branchable Execution | 2027-01-22 至 02-05 | 5 | Branch DAG、独立 Job、验证与发布、Replay | 历史工作空间分叉；联合 Session 能力按实际接口决定 |
| 7 开源工程化 | 2027-02-06 至 02-15 | 3；4–6 按发布范围 | 文档、CI、SDK、观测、Release | 第三方能安装并复现实验；可向社区提交 RFC/PR |

该计划沿用 v0.1 的日期安排，但开发窗口是初步估计。12 月优先 Phase 0–2，Phase 3 为进阶 MVP；后续日期根据完成度滚动调整。最小 README、测试、威胁模型和部署文件从 Phase 1 开始维护，不推迟至 Phase 7。

### Phase 0 — 技术预研与可行性验证

**目标**：证明项目问题存在、插件可接入、安全身份可绑定。不要先开发完整后端。

| ID | 开发/研究任务 | 预期产出 / 验收 |
|---|---|---|
| T0.1 | 安装 DSH，固定 Commit、版本、Node.js 及运行环境 | 版本记录、可重复安装命令 |
| T0.2 | 阅读 Cordis 与 Capability Seams | 插件入口、服务注册和生命周期笔记 |
| T0.3 | 阅读 dsh-jobs / jobs-local / tool-jobs | JobSpec、执行回调、取消、通知及所有权调用链（实际文件路径与行号） |
| T0.4 | 阅读 Shell Producer、Session Persistence、API | 确认可序列化边界与身份稳定性 |
| T0.5 | 运行原生后台任务；分别测试正常退出、Host 强制退出与重启 | 原始日志、进程事实、Session/Job 查询结果；区分 Job 记录丢失与实际进程停止 |
| T0.6 | 开发最小真实 Cordis 插件并注册测试工具 | DSH 可识别工具的真实日志 |
| T0.7 | 插件调用独立 HTTP 测试服务 | 端到端调用证据 |
| T0.8 | 验证 Session ID、身份授权与重启稳定性 | 实测身份绑定方案；跨 Session 负向测试 |
| T0.9 | 阅读 Hatchet/Temporal 相关设计，复核 DSH 现有替代实现 | 竞品矩阵及自建/复用决策 |
| T0.10 | 确定 MVP Scope、API/存储/威胁模型、测试环境和工期 | ADR、实验脚本、基线、阶段任务列表 |

**预期产出**：`docs/research/` 下的源码调研、故障复现、最小插件、竞品记录、ADR 与验收基线；此时可生成初始 `AGENTS.md`，明确实际开发约定。

**预期效果**：真实复现跨重启问题，证明 DSH 插件可调用独立服务，并确定哪些任务可脱离原生生命周期执行。

**Go / No-Go**：如果原生 DSH 已满足需求、无法通过公开接口安全绑定身份、独立任务与原生 Shell 授权无法兼容，先调整项目范围（例如独立 CLI/受信任绑定）或改为上游贡献。不得伪造成功。

### Phase 1 — 最小持久化执行引擎

**目标**：完成不依赖 DSH 的可信本地后台任务系统。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T1.1 | Python 工程、配置、PostgreSQL、迁移、Compose | 干净环境可初始化；认证及访问边界先配置 |
| T1.2 | Job / Attempt / Event / Identity 最小数据模型 | 唯一约束、索引、数据迁移测试 |
| T1.3 | 状态机及 repository 条件写入 | 合法/非法状态转换测试 |
| T1.4 | 异步提交、参数校验、幂等键 | 202；并发重复提交只有一个逻辑 Job；不同载荷冲突 |
| T1.5 | 独立单 Worker、有界执行、原子任务领取基础 | API 与 Worker 为独立进程；无阻塞请求 |
| T1.6 | 受控命令执行、工作目录与超时 | 可运行可信测试/构建命令，默认禁止不可信执行 |
| T1.7 | stdout/stderr、退出码、持久化有界日志 | 正常/非零退出及日志测试 |
| T1.8 | 查询、列表、取消、等待语义 | 排队取消、运行取消、竞态、权限测试 |
| T1.9 | 持久化事件及 SSE 游标 | 断线重连、重复事件去重、历史到实时无遗漏 |
| T1.10 | 集成测试、基本结构化日志和 README | API 重启、客户端退出、权限边界可复现 |

**预期产出**：FastAPI、PostgreSQL、单 Worker、LocalProcess 执行、日志/事件 API、Compose、基础测试。

**预期效果**：后台任务提交后立即获得 Job ID；客户端或 API 退出时独立 Worker 不受影响（依赖仍可用）；相同 Job 可查询、取消、续读日志。此阶段不承诺 Worker 崩溃自动接管。

**阶段门禁**：所有 P0 API 和基本授权测试通过，重复请求、API 重启及 SSE 断线实验通过；文档能复现，不依赖 DSH 模拟身份作为生产认证。

### Phase 2 — DSH 插件与跨重启恢复

**目标**：完成真实 DSH 端到端产品闭环，发布候选 v0.1。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T2.1 | 初始化 TypeScript/Cordis 插件 | 可在固定版本 DSH 安装/卸载 |
| T2.2 | HTTP Client、错误及超时映射 | 类型与 API 契约一致；请求丢失幂等重试 |
| T2.3 | Session 身份绑定与授权 | 重启后稳定；跨 Session 访问被拒绝 |
| T2.4 | durable_job_submit | 真实 DSH 工具调用产生 Job |
| T2.5 | durable_job_list | 仅列出授权 Jobs |
| T2.6 | durable_job_output | 续读历史及新增日志，输出有界 |
| T2.7 | durable_job_cancel | 真实任务取消；无越权、无虚假终态 |
| T2.8 | Host 重启后的 Job 重连 | 同一身份、同一 Job ID，不重复提交 |
| T2.9 | 完成通知及去重 | 原生接口支持时实现；否则主动查询并记录限制 |
| T2.10 | 权限映射、端到端测试、安装说明及录屏 | 使用真实 DSH（非仅 mock）验证，不破坏 Local Jobs |

**预期产出**：可安装第三方插件、真实 DSH Demo、身份绑定、API Client、端到端测试及版本兼容说明。

**预期效果**：DSH 用户可提交长任务，重启 Host 后查询相同 Job、已持久化输出和最终结果；独立 Worker 未重启的情况下不重复运行。

**阶段门禁**：真实 DSH 固定版本通过 `submit -> host exit/restart -> list/output -> complete` 及跨 Session 越权测试。无法做到即不能声称完成 DSH 持久化执行。此阶段通过后可独立发布。

### Phase 3 — 分布式调度与可靠性

**目标**：将单 Worker 系统扩展为多 Worker 可靠执行引擎，候选 v0.2。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T3.1 | 两个及以上独立 Worker 实例 | 共享 PG、独立进程，统一 Job 视图 |
| T3.2 | 完善 PostgreSQL 原子领取 | 并发领取只有一个有效 Attempt |
| T3.3 | Worker Heartbeat | Worker 状态及健康观测 |
| T3.4 | Attempt Lease | 有效续租；过期任务可检测 |
| T3.5 | Fencing Token / Epoch | 旧 Worker 的所有受保护写入被拒绝 |
| T3.6 | Lease 到期回收及安全接管 | 对账后只接管可安全重试任务 |
| T3.7 | Retry Policy、退避及 jitter | 尝试次数、预算、取消与错误分类正确 |
| T3.8 | UNKNOWN 状态、对账与人工处置 | 不确定外部结果不盲目重试 |
| T3.9 | 单 Worker 与全局并发上限 | 并发压力下实际上限符合文档 |
| T3.10 | 背压、队列限额、任务超时 | 过载可解释、资源有界 |
| T3.11 | 状态、终态及事件事务一致性 | 事务故障注入后无矛盾状态或遗漏已提交状态事件 |
| T3.12 | Trace/Metric 基础及故障注入 | 记录延迟、RTO、Attempt、失败类别；可重复报告 |

**预期产出**：多 Worker 调度、Lease/Fencing、恢复策略、对账、并发控制、故障注入套件、Benchmark 报告。

**预期效果**：安全任务可在 Worker 故障后重试；过期 Worker 无法写入受保护状态；非安全不确定任务保留 UNKNOWN；DSH 与 Runtime 重启后可重连已提交状态。

**阶段门禁**：并发领取、网络失联/迟到写入、重复提交、Worker 崩溃、取消竞态及数据库暂时不可用测试通过。不能仅用单元测试替代真实多进程集成验证。

### Phase 4 — Sandbox 与持久化 Workspace

**目标**：建立受控、隔离、可回收的执行环境。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T4.1 | 从已有实现提炼 ExecutionBackend | LocalProcess 与 Docker 共用真实契约，不为假设扩展预建大量接口 |
| T4.2 | 重构 LocalProcessBackend | 原有核心回归全部通过 |
| T4.3 | 实现 DockerExecutionBackend | 可运行受控任务，稳定 execution_ref |
| T4.4 | Create / Execute / Inspect / Cancel / Destroy | 生命周期、重复销毁及故障对账 |
| T4.5 | CPU、内存、PID、时间限制 | 受控资源测试通过 |
| T4.6 | Workspace 独立目录及挂载 | 不同 Job/Attempt 的可写工作区隔离 |
| T4.7 | 网络策略、非特权、凭据白名单 | 测试网络/凭据/未授权挂载行为 |
| T4.8 | Artifact 导出与完整性校验 | 权限、校验值、持久化可读 |
| T4.9 | TTL 与资源回收 | 活动资源不误删；孤儿资源可回收 |
| T4.10 | Worker/容器对账 | 创建成功但状态写入失败等故障可检测和处理 |

**预期产出**：Docker Backend、Workspace Manager、Artifact Store、资源监控、安全边界说明与测试报告。

**预期效果**：不同任务在独立的受管环境运行，资源可限、产物可保存、环境可清理。普通容器不等同强多租户隔离。

### Phase 5 — Checkpoint 与环境恢复

**目标**：实现定义明确的任务边界文件状态恢复。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T5.1 | Snapshot / Checkpoint 数据契约 | Schema、状态机、版本定义 |
| T5.2 | Workspace Snapshot | 受管文件完整保存；明确忽略规则 |
| T5.3 | Manifest、Hash、路径及类型校验 | 篡改或缺失快照明确失败 |
| T5.4 | 记录环境镜像、依赖及版本 | 可验证恢复前提，非任意依赖确定性承诺 |
| T5.5 | 关联 Job、Attempt、Event Cursor | 不错配执行边界 |
| T5.6 | PENDING/READY 提交协议与写者隔离 | 快照中途崩溃不会产生可用假快照 |
| T5.7 | 从 READY 恢复到独立 Workspace | 内容校验与受控观测等价测试 |
| T5.8 | 孤儿快照检测和清理 | 不回收活动引用 |
| T5.9 | Artifact/Snapshot 保留策略 | 容量、TTL、引用保护 |
| T5.10 | 故障恢复及一致性 Benchmark | 对照从头执行；报告快照/恢复开销 |

**预期产出**：Checkpoint Coordinator、Snapshot Store、恢复接口、协议文档、故障测试报告。

**预期效果**：失败后恢复至最近已验证的受管任务边界，减少重复环境准备；不声称恢复任意进程或外部副作用。

### Phase 6 — Branchable Execution

**目标**：从同一历史状态分叉，运行独立 Job，并比较结果。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T6.1 | 验证 DSH Session Fork 扩展契约 | 真实 API、限制及是否支持联合恢复的 ADR |
| T6.2 | 在可行时关联 Session 版本与 Checkpoint | 真实版本映射；不可行则仅 Job+Workspace |
| T6.3 | Branch DAG 模型 | 父引用、owner、版本与生命周期 |
| T6.4 | 从同一快照创建多个 Workspace | 初始状态一致、后续修改独立 |
| T6.5 | 分支独立提交 Job | 分支归属和状态可追踪 |
| T6.6 | 分支资源隔离及限额 | 无跨分支写入污染 |
| T6.7 | 比较测试结果、耗时、资源与成本 | 报告同预算对照指标，不伪造 Token 成本 |
| T6.8 | Git Diff / Artifact Diff | 可审查变更 |
| T6.9 | 版本校验与冲突检测 | 过期版本拒绝覆盖 |
| T6.10 | 人工确认发布 | 成功/冲突/取消/重复请求测试 |
| T6.11 | Recorded Replay | 不调用真实工具，不产生副作用 |
| T6.12 | 小规模公开 Coding Agent Benchmark | 固定任务、版本、预算、环境、基线与真实结果 |

**预期产出**：Branch Manager、Workspace/可选 Session 版本管理、并行 Demo、结果比较及分支实验报告。

**预期效果**：从相同历史状态尝试不同方案，分支互不污染；结果经过比较和人工审查后发布。无可靠 Session Fork 则不承诺 Agent 对话联合恢复。

### Phase 7 — 工程化与开源交付

**目标**：以已实现的功能范围为准，交付可安装、可测试、可复现的开源组件。

| ID | 实现任务 | 验收 / 产出 |
|---|---|---|
| T7.1 | 完善 OpenTelemetry 跨服务 Trace | request/job/attempt 相关联 |
| T7.2 | Prometheus 指标和可选 Grafana 示例 | 不使用 job_id 等高基数指标标签；Trace/日志用于逐 Job 追踪 |
| T7.3 | Python SDK | 与 v1 API 契约一致 |
| T7.4 | DSH 安装及版本兼容矩阵 | 明确支持的 Commit/版本 |
| T7.5 | Compose 一键部署 | 干净环境端到端复现，数据库持久化配置明确 |
| T7.6 | 自动 Benchmark 脚本 | 输入、环境、指标及原始结果可复现 |
| T7.7 | CI、集成、并发、故障和安全回归 | 不把跳过测试报告成通过 |
| T7.8 | 中英文 README | Quickstart、真实使用场景、非目标与已知限制 |
| T7.9 | Architecture、Security、Recovery 等文档 | 协议、威胁模型、恢复语义与 ADR |
| T7.10 | GitHub Release、Demo 视频 | 可安装产物、版本说明、兼容性 |
| T7.11 | DSH 社区介绍、RFC 或 PR | 依据实际成果与社区规则；不承诺接受或 Star 数量 |

**预期产出**：正式开源 Release、插件/SDK、完整技术文档、可靠性与性能报告、Demo；开源许可证选择需检查上游及依赖许可。

**预期效果**：第三方可按 README 安装、提交任务并复现已支持的跨重启恢复、故障治理及可选工作空间能力。

## 10. 验收、测试与 Benchmark

### 10.1 核心验收指标（Target）

所有数字是受控实验的预设门禁，非项目成果。Phase 0 记录硬件、操作系统、DSH Commit、Python/Node/PostgreSQL 版本、任务负载、并发数、超时和采样方法；性能目标按基线校准。不得通过改变对照组负载或忽略失败样本来满足指标。

| ID | 指标 | 初步目标 | 适用阶段 / 条件 |
|---|---|---|---|
| AC-01 | Host 重启恢复 | 100/100 次受控测试通过 | Phase 2；真实 DSH，Worker 和存储存活，原 Job ID 可查且无额外 Attempt；先运行小样本再扩展 |
| AC-02 | 重复逻辑 Job | 0 个 | Phase 1；同作用域同键同载荷的并发提交；另测同键不同载荷 409 |
| AC-03 | 过期 Worker 受保护写入 | 0 次被错误接受 | Phase 3；包括状态、终态、事件、心跳和发布产物 |
| AC-04 | 越权访问 | 0 次未授权成功 | Phase 1–2；伪造 Session、跨 Session 读取/取消/提交；不是对所有安全漏洞的保证 |
| AC-05 | 多 Worker | 2–4 个独立 Worker | Phase 3；记录每实例与全局并发峰值 |
| AC-06 | Job 提交延迟 | 本地 p95 < 200 ms（暂定） | Phase 3；计量持久化提交 API 而非任务执行时间，说明并发负载 |
| AC-07 | 已提交事件续读 | 0 条遗漏；重复可识别并去重 | Phase 1；事件仍在保留范围，包含历史到实时过渡 |
| AC-08 | 安全重试与不确定状态 | 指定故障用例全部满足策略 | Phase 3；不允许非安全任务自动重跑；UNKNOWN 可解释 |

性能报告必须包含样本量、成功/失败数、p50/p95、测试条件和原始结果路径；如未达目标，报告实际数据和原因，而非改写为已达成。

### 10.2 Benchmark 矩阵

| ID | 实验 | 对照组 | 指标 / 必要断言 |
|---|---|---|---|
| B01 | DSH Host 退出与重启 | 原生 Local Jobs | 原 Job ID 可查询率、已持久化日志完整性、Attempt 数、原生进程是否存活 |
| B02 | Worker 崩溃/失联 | 单 Worker 无接管的受控实现 | RTO（故障到接管/恢复终点分别报告）、成功率、重复 Attempt、UNKNOWN |
| B03 | 并发领取 | 受控非原子领取示例或单 Worker 基线 | 有效领取者数量、重复领取、状态正确性 |
| B04 | 旧 Worker 迟到写入 | 受控无 Fencing 实现 | 旧写入拒绝率、终态与事件一致性 |
| B05 | 请求重复/响应丢失 | 无幂等键的受控基线 | 逻辑 Job 数、重复请求命中率 |
| B06 | SSE 断线续读 | 仅实时输出、无历史游标 | 已提交事件遗漏、重复、恢复延迟 |
| B07 | 队列吞吐量及背压 | 单 Worker vs 多 Worker | tasks/s、排队 p95、执行 p95、并发峰值、失败/重试数、CPU/内存 |
| B08 | Sandbox 资源限制与隔离 | 可信普通进程 | CPU/内存/PID/超时、挂载、网络策略和资源回收的受控测试 |
| B09 | Checkpoint Restore | 从头执行 | 快照创建/恢复延迟、存储量、重复步骤、文件完整性、受控观测等价性 |
| B10 | 分支探索 | 独立 Pass@K（同任务、同计算/Token 预算） | 成功率、工具调用、端到端延迟、资源消耗及可用时的 Token/费用 |

B01–B07 优先，B08–B10 不阻塞 MVP。先使用确定性的测试脚本，减少模型随机性；再做真实 DSH Agent 集成验证。模拟故障、真实模型执行、真实故障注入应分别标注。

### 10.3 必做故障注入场景

| 场景 | 检查点 |
|---|---|
| DB 已提交 Job，但 HTTP 响应丢失 | 相同幂等键找回原 Job，不重复创建 |
| 提交后关闭客户端、重启 API | Worker 仍执行，Job 可查 |
| DSH Host 退出或被终止 | 持久化 Session 重连原 Job，实际进程事实可核查 |
| Worker 领取后、进程启动前崩溃 | 确认未启动或进入 UNKNOWN，按安全策略处理 |
| 进程启动后、execution_ref 写入前崩溃 | 尽可能对账；不能证明时 UNKNOWN，不自动重跑非安全任务 |
| 命令结束但终态未提交 | 对账，不将响应丢失直接判为执行失败 |
| 旧 Worker 暂停、租约失效后恢复 | epoch 不匹配写入被拒绝；外部副作用限制有记录 |
| 取消与成功提交同时发生 | 单一可解释终态，不虚构取消成功 |
| DB 临时不可用 | 停止新增协调写入；恢复后对账 |
| SSE 读历史时有新事件写入 | 无已提交事件遗漏；重复可去重 |
| 日志超过上限 | 有界存储、显式截断或保留范围提示 |
| Checkpoint 写完对象但未 READY 就崩溃 | 不允许恢复未完成引用，孤儿对象可安全回收（Phase 5） |
| 并发分支发布目标版本发生变化 | 不默默覆盖新版本（Phase 6） |

所有异常注入均在自有测试环境执行。测试应检查状态和副作用，而不仅检查 HTTP 状态码或日志文本。对多进程竞争使用真实 PostgreSQL 集成测试，不以 SQLite/mock 代替事务语义验证。

### 10.4 Definition of Done（通用）

- 需求 ID 与任务 ID 可追踪，代码改动在指派范围内。
- 正常路径和关键异常路径均有可执行测试，涉及并发/崩溃时有真实集成测试。
- API、Schema、迁移、配置、权限及日志行为一致；无明文凭据进入仓库。
- README、ADR 或接口文档与实际实现同步，明确非目标、故障边界与未解决问题。
- 执行必要测试并记录真实结果；所有阻塞性测试通过才可标记完成。
- 无依据的额外重构或未使用抽象不得混入功能提交；测试数量不作为单独质量指标。

## 11. 仓库规划与文档约定

采用 Monorepo；目录按实际功能创建，不提前生成全套空模块。

```text
 dsh-durable-runtime/
 ├── runtime/
 │   ├── api/
 │   ├── models/
 │   ├── scheduler/
 │   ├── worker/
 │   ├── execution/
 │   ├── persistence/
 │   ├── events/
 │   ├── recovery/
 │   ├── security/
 │   ├── workspace/       # later
 │   ├── checkpoint/      # later
 │   ├── branch/          # later
 │   └── observability/
 ├── plugins/dsh/
 │   ├── src/
 │   │   ├── index.ts
 │   │   ├── client.ts
 │   │   ├── tools.ts
 │   │   ├── identity.ts
 │   │   └── events.ts
 │   ├── tests/
 │   └── package.json
 ├── sdk/python/           # later
 ├── migrations/
 ├── tests/
 │   ├── unit/
 │   ├── integration/
 │   ├── e2e/
 │   ├── concurrency/
 │   ├── fault_injection/
 │   └── security/
 ├── benchmarks/
 │   ├── host_restart/
 │   ├── worker_recovery/
 │   ├── throughput/
 │   ├── snapshot/        # later
 │   └── branching/       # later
 ├── examples/
 ├── docs/
 │   ├── PRD.md
 │   ├── ARCHITECTURE.md
 │   ├── RECOVERY.md
 │   ├── SECURITY.md
 │   ├── BENCHMARK.md
 │   ├── ROADMAP.md
 │   ├── research/
 │   └── adr/
 ├── .github/workflows/
 ├── AGENTS.md
 ├── docker-compose.yml
 ├── pyproject.toml
 ├── README.md
 ├── README.zh-CN.md
 └── LICENSE
```

建议将本文保存为 `docs/PRD.md`，实际仓库初始化后在 `AGENTS.md` 中引用该路径，并注明当前 Phase。`AGENTS.md` 不需要重复整份 PRD，仅记录执行规则、项目结构、测试命令、代码规范和当前工作范围。技术决策变更以 ADR 记录，不静默覆盖需求。

### 11.1 待填写的 ADR / 基线

| ID | 主题 | 决策时点 |
|---|---|---|
| ADR-001 | DSH 固定 Commit、Cordis 插件接口、Session 身份与权限 | Phase 0 |
| ADR-002 | 自研最小执行后端 vs 复用 Hatchet/Temporal | Phase 0 |
| ADR-003 | PostgreSQL 队列与事件日志、日志存储选择 | Phase 0–1 |
| ADR-004 | LocalProcess 威胁模型、允许的命令和执行环境 | Phase 0–1 |
| ADR-005 | Job/Attempt 状态机、取消与幂等契约 | Phase 1 |
| ADR-006 | Lease、Fencing、UNKNOWN、安全重试与全局并发 | Phase 3 |
| ADR-007 | Docker 执行后端与共享 Artifact 存储 | Phase 4 |
| ADR-008 | Checkpoint 一致性边界、提交协议及 GC | Phase 5 |
| ADR-009 | DSH Session Fork 能力与分支发布契约 | Phase 6 |

## 12. 风险、取舍与停止条件

| 风险 | 级别 | 应对 |
|---|---|---|
| DSH 版本变化、上游已有同类实现 | 高 | 固定 Commit、兼容矩阵、重新评估复用/贡献上游 |
| JobSpec 不可序列化、原生生命周期冲突 | 高 | 显式插件 Producer，不承诺透明替换 |
| Session 身份不稳定或权限绕过 | 高 | Phase 0 门禁，可信身份绑定；失败则缩小范围 |
| 远程命令执行危及宿主 | 高 | 可信本地环境、鉴权及明确威胁模型；后续 Docker，不公开不安全 API |
| Worker 故障导致重复副作用 | 高 | 默认不重试、UNKNOWN、对账、隔离 Attempt、Fencing 限定范围 |
| 日志与事件双写不一致、容量膨胀 | 高 | 持久化游标、有界日志、事务或明确对账协议 |
| Checkpoint 错配或孤儿资源 | 高 | 写者隔离、PENDING/READY、Hash 校验、引用保护 |
| 范围过大与知识学习冲突 | 高 | Phase 2 即可发布，Phase 3 进阶；后续按证据调整 |
| TypeScript 学习成本 | 中 | 插件保持薄层，核心后端使用 Python |
| 缺少真实用户 | 中 | 自用、真实 DSH Demo、可复现实验、社区反馈 |
| AI Coding 隐蔽可靠性缺陷 | 高 | 人工审查核心协议、真实 PG/多进程测试、故障注入 |

不继续开发的条件：无法证明 DSH 痛点；已有方案足够解决核心需求且独立实现没有明确学习/工程收益；无法安全完成身份和权限绑定；核心恢复语义在可接受时间内无法验证。此时优先重定向到上游贡献或范围更小的组件。

## 13. 里程碑与知识学习映射

### 13.1 里程碑跟踪清单

- [ ] M0（12-04）：固定 DSH 版本；真实故障复现；最小插件；身份契约及 ADR。
- [ ] M1（12-10）：独立后端、持久化状态、日志、取消、幂等和基本授权。
- [ ] M2（12-16）：真实 DSH 接入；Host 重启后查询原 Job；可独立发布 v0.1。
- [ ] M3（12-31）：多 Worker、Lease、Fencing、安全重试、UNKNOWN、基础 Benchmark；目标 v0.2。
- [ ] M4（01-21）：Docker、Workspace、Artifact、Checkpoint、恢复测试；目标 v0.3。
- [ ] M5（02-15）：分叉、可观测性、自动 Benchmark、文档和 scoped release；可选社区贡献。

### 13.2 与学习计划映射

| 学习内容 | 项目应用 |
|---|---|
| Agent Runtime、Tool Calling、MCP | DSH 执行链、工具契约；MCP 不是 MVP 必须接入方式 |
| Context / State | Session 与 Job 状态关联 |
| Process / Thread / Async | Worker、子进程生命周期、取消 |
| HTTP / RPC / SSE | API、事件重连、Adapter |
| Transaction / MVCC / WAL / Lock | PG 持久化、任务领取、状态事件原子提交 |
| Queue / PubSub | PG Job Table、排队和事件流 |
| Timeout / Retry / Idempotency | 执行预算、安全重试、请求去重 |
| Lease / Heartbeat / Fencing | Worker 故障检测、过期写入控制 |
| Authorization / Audit | Session 身份、所有权与权限 |
| Docker / Namespace / cgroups / seccomp | 后续 Sandbox 隔离与资源治理 |
| Checkpoint / Orchestration | 环境恢复、分支执行 |
| Observability / Evaluation / CI | Trace、故障测试、Benchmark、版本回归 |

开发者必须亲自掌握 Job 状态机、原子领取、Lease/Fencing、Retry/Idempotency、DSH Adapter 调用链和后续 Checkpoint 协调协议；AI Coding 可辅助实现，但不得代替对这些机制的理解和验证。

## 14. 参考资料与待核验来源

以下为前期 PRD 与讨论中的公开参考链接，本次整理未重新联网核验 URL、当前 Star 数或源码版本。Phase 0 应优先在真实 Git 仓库中定位文件，并记录 Commit、路径、行号与访问日期。如链接失效，以实际仓库历史及当前源码为准，不推测接口。

- DeepSeek Harness: https://github.com/deepseek-ai/deepseek-harness
- Architecture: https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md
- Capability Seams: https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/capability-seams.md
- Jobs docs: https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/jobs
- Jobs package: https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/jobs/jobs
- Local Jobs package: https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/jobs/jobs-local
- Tool Jobs package: https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/jobs/tool-jobs
- Sandbox docs: https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sandbox.md
- 其他竞品及参考项目见 §2。

## 15. 项目成功标准与第一条开发指令

| 层次 | 成果 |
|---|---|
| 最低成功 | 可独立使用的后端 + 真实 DSH 插件 + Host 重启后原 Job 及日志可查 + 安装和测试说明 |
| 理想成功 | 多 Worker + Lease/Fencing + 安全重试/UNKNOWN + 可重复故障与性能实验 + v0.2 开源交付 |
| 进阶成功 | Docker Workspace + Checkpoint + Branchable Execution + 可选上游贡献 |

**第一条建议交给 AI Coding 工具的任务（仅启动 Phase 0，不自动开发 Phase 1–7）：**

```text
请先阅读 docs/PRD.md 与仓库已有 AGENTS.md（如果存在）。
当前只执行 Phase 0 的 T0.1–T0.4：核查 DSH 固定版本源码和插件契约。

1. 检查本地项目与依赖，确认 DSH 源码 Commit 和运行要求。
2. 定位 Cordis 插件注册、JobSpec、Local Job Registry、Shell Producer、
   Job 工具、Session 持久化及身份授权的真实代码。
3. 画出后台 Job 从创建、执行、输出、取消到 Host 销毁的 plain-text 调用链。
4. 对照 PRD 的上游假设，逐条标注证据、实际文件路径与行号；区分
   已确认、未确认和冲突项。不要虚构 API，不要先写 Runtime 后端。
5. 输出源码调研笔记及 ADR-001 的初稿，并列出 T0.5–T0.8
   的最小复现实验与插件验证计划。

只修改本次任务相关文档或必要的最小验证文件；若缺少源码、权限或依赖，
说明阻塞，不以模拟接口代替真实证据。报告实际执行命令、测试结果和未完成项。
```

## 16. v0.2 评审修订记录

相比会话中 v0.1 PRD，本次整理保留项目背景、27 项功能需求、八个实施阶段、预期产出、验收指标、技术选型及参考项目，并进行了以下显式修订：

1. 将 DSH 上游行为与插件接口标记为待固定版本验证，而非已完成的可行性证明；新增 Phase 0 Go/No-Go 门禁。
2. 明确 Phase 2 即可发布最小独立闭环；Phase 3 为年底进阶目标，避免学习任务与开发工期冲突。将 v1.0 改为限定范围的稳定版本，不宣称生产级 SLA。
3. 补齐身份来源、授权、命令执行威胁模型、日志上限、API 参数及幂等冲突语义；安全要求提前到 Phase 1，不等 Sandbox 开发完再处理。
4. 明确 Job 与 Attempt、SSE 事件顺序、日志持久化、取消竞态、UNKNOWN、Lease 与 Fencing 的边界，区分受保护状态一致性和任意外部副作用。
5. 明确 Checkpoint 的写者隔离、两阶段元数据提交、孤儿对象回收、独立恢复与分支发布约束；不承诺任意进程级恢复或完整 Session Fork。
6. 将日志存储改为允许 MVP 先使用有界 PostgreSQL 日志块，后续按真实吞吐量引入文件/对象存储；这是候选设计，需 ADR 确认。
7. 补充需求 ID、任务 ID、阶段门禁、DoD、故障注入矩阵、ADR 列表和首条 AI Coding 指令；全部示意图使用 plain-text，文档可直接作为仓库需求文件。
8. 不复用历史 Star 数作为实时数据，不把之前的公开资料调研当作本地源码或运行验证；指标、日期、接口草案均明确为目标/候选方案。

---

End of PRD.
