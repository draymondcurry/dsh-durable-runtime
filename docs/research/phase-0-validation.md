# Phase 0 · 最小可行性验证计划（T0.5–T0.8）

**Proposed，以下步骤均未运行。** 依据 [PRD §9、§10、§12](../PRD.md)、[源码笔记](phase-0-source.md) 和 [ADR-001 草案](../adr/ADR-001-dsh-integration.md)。固定 DSH `22a53e17f6b4c38096bfa655da76c46f2f9887b3`。每项先跑一个可判读样本，记录失败样本再决定是否扩大。此处不验收 Phase 2 的 AC-01，也不开发 Job API、Worker 或数据库。

## 共同前置与记录

- 先补齐 [T0.1 安装及启动](phase-0-baseline.md)。首轮选 macOS 原生或 WSL 2 的 Linux 用户目录，记录实际平台、Node、pnpm、Git、DSH、硬件、profile、根工具表、Shell provider 和进程托管模式。Windows 原生单列，用 `pwsh` 核对同类路径；不能代替 Linux 证据。
- 使用新的测试专用 `DSH_HOME`、受管临时目录、无个人配置的隔离运行环境。模型和 HTTP 探针只走 loopback，禁止公网出站及真实密钥。启动前核对最终配置和环境来源，防止 profile、根 `.env` 或代理覆盖。`packages/llm/llm-deepseek/src/config.ts:335-341` 的显式 baseURL 优先于环境，缺省可能指向公网。无法确认时停止。
- 每例一个独立样本号。拟在隔离证据目录按 `<case>/<run>/` 留存 `environment.json`、`timeline.jsonl`、`process.jsonl`、`session-events.jsonl`、`tool-results.jsonl`、`verdict.md`，HTTP 用例另存服务端审计摘要。记录命令、退出码、UTC 与相对耗时、PID 和启动时间、负载、超时、真实副作用、失败原因。原始数据留在隔离环境，入库只用脱敏样本。不得记录认证头、密钥、真实对话或整份环境。
- 不把 Home、日志、凭据或服务状态放在被测命令可任意改写的工作区中。脚本只输出样本号和计数。故障注入只针对本轮启动、已校验标识的测试实例。若涉及宿主破坏性操作或真实 API，须另获明确授权。不能安全隔离的用例标为未运行。

## T0.5 · 原生 Local Jobs 对照（PB-01、B01 基线）

**问题**　同一 Session 恢复后，能否用原 jobId 继续查询、续读和控制同一次任务？Host 退出后，原任务的子进程是否仍然存活？

**驱动**　优先使用真实 DSH + 上游脚本化模型服务 + 真实 Shell。模拟范围只限模型响应。首轮用 headless 验证一次性 DSH 进程退出；它没有 HTTP Host，见 `packages/bundle/headless/cordis.patch.yml:1-7`。另用长驻 profile 验证断开客户端与结束 Host 的差别，结果分开记录。不可把关闭页面当作 Host 重启。

1. 上游入口为 `package.json:235-238`。在隔离环境中按 `packages/test-support/llm-mock-server/README.md:30-68` 和 `packages/test-support/llm-mock-server/src/cli.ts:39-61` 启动本地模型夹具。设 `DEEPSEEK_BASE_URL` 为 ready 记录中的本地 `/v1`，使用无效测试占位值，确认请求确实到达夹具。一次只脚本化一个工具名与 JSON 参数。`tool_call_success` 产生固定 `mock-call-1`，变更调用时重置夹具并检查关联，不能把 mock callId 当成 jobId。
2. 先核对有效配置。离线对照可在单独 overlay 将实际生效的 `tool-jobs` 设为 `completionDelivery: quiet` 和 `inlineOutputBytes: 0`，避免空闲唤醒及小输出被通知提前消费。记录这个与默认配置的差异，另保留默认配置对照。Web standard 需核查 preset 内的工具行。
3. 用安全测试脚本和本地 Shell 的 `run_in_background: true`，提供 description、command。建议并发 1，每个样本每秒向 stdout、stderr 和本例独占的心跳文件写带序号的标记，收到释放标记或最多 60 秒后退出。启动时写唯一 run ID 和自身 PID，正常退出另写结束标记。Host 外观察器记录进程创建时间和后代。收到启动回执、至少两个心跳且仍在运行，才进入故障窗口。未满足条件的样本保留为准备失败。
4. 首次 headless 不传 `--session-id`，从 `--json` 的 session 行取原 ID，从 tool_result 取真正的 Job ID。可用 `tool_call_success,slow_success` 配合分块延迟留出观测窗口，强退例可用 `tool_call_success,stall`。只在现场核实窗口后触发。见 `packages/test-support/llm-mock-server/src/index.ts:456-464`、同文件 586–594 行、`packages/bundle/headless/src/json-stream.ts:293-327` 与 `packages/shell/tool-bash/src/index.ts:588-591`。
5. 重启前先用独立观察器调用 `ctx.sessionData.open(id, {mode: 'read'})`。确认 `persistedEventCount` 有值后，限定 `readEvents(undefined, persistedEventCount)` 只读已落盘部分，按原 jobId 配对 `job/registered` 和 `job/settled`。保留这份读数，避免随后 resume 写入合成的轮次结束事件干扰判断。见 `packages/core/session-data/src/data.ts:159-177`、`packages/core/session-data/src/data.ts:586-594`。不能只 grep JSONL 或只看 headless 的 stdout。
6. 重启时保持相同存储、cwd、配置及权限，显式 `--session-id` 恢复，禁止重提原命令。单独驱动 `job_list`、`job_output(job_id)`。若原记录还在且任务仍活，另用独立样本验证 `job_kill` 及实际停止结果。核对恢复后的 header.id、工具结果和通知，单列恢复失败、写租约占用等情况。

命令形态如下，尖括号是待实验脚本传入的参数，不能原样执行。源码启动器从已准备的 DSH 根运行，工作目录及脚本路径需按隔离环境设置并保持前后一致，避免把参考仓库当测试任务工作区。

```text
corepack pnpm run mock:llm --host 127.0.0.1 --port <port> --sequence <sequence> --tool-name <tool> --tool-arguments <json>
corepack pnpm dsh --profile headless --patch <overlay> --dump-config
corepack pnpm dsh --profile headless --patch <overlay> --json <test-input>
corepack pnpm dsh --profile headless --patch <overlay> --json --session-id <original-id> <query-input>
```

| 用例 | 操作 | 必须观察 |
|---|---|---|
| 同进程正对照 | 长驻实例中启动，观察实时列表及输出，释放脚本正常完成。另一次请求取消 | 原 ID 可查，标记与实际输出一致，分别记录请求取消、终态和进程停止。若此项失败，先排查装配 |
| 仅客户端断开 | 保持 Host PID 与启动时间不变，断开后重连 | Agent 有没有随连接释放、原任务能否续读、心跳有无继续 |
| 正常退出 | 一次性退出和长驻 Host 正常关闭分别测试，记录是否超过 5 秒清理窗口 | 清理路径、停止时间、重启后原 Session 及 jobId 查询结果 |
| 强制退出 | 只终止隔离的 DSH 进程，不能把整棵进程树连同被测命令一起结束。记录 OS 实际托管范围 | Host 死亡、原命令/后代存亡、心跳、结束副作用与冷读结算事件分别取证。无法排除 PID 复用或丢写时标为未知 |

**判读**　按三列给每例下结论，即持久历史、实时 Registry、OS 事实。能恢复 Session 且对照可查，但原 Job 在新进程不可控，才支持 PB-01 的对应缺口。若子进程存活但无法控制，记录为失去控制。若进程已停，记录实际的停止依据。Session 本身未恢复时不能判定 Job 查询。若原生已满足重启续查与控制，先复核独立立项理由。测试后核查所有已登记的隔离执行和后代，不对无关 PID 操作。

## T0.6 · 真实 Cordis 探针（FR-01）

- **输入**　独立最小插件及 overlay，拟名 `durable_probe`，只接受有界非敏感标记。通过 `inject` 取得工具服务，用 `ctx.tools.register(defineTool(…))` 登记。无 Shell、无网络、无模型提供的 owner。先挂到隔离 native root，核对 `--dump-config` 再真实启动，保留激活和实际调用记录。
- **正例**　使用上面的脚本化模型在真实轮次返回本工具调用。证据应相互对应，包括 plugin apply、实际 Agent 可见的工具、`tool/call`、探针返回值、`tool/result`、卸载后不可调用和原 `job_*` 未被替换。另做一次独立 profile 下本地包的 `dsh plugin --profile <name> add <path>` 与 remove 验证，区分 overlay 与可安装包。依据 `docs/user/develop/basic/publish.md:75-118`。
- **失败**　缺必需服务、重名或配置不兼容、非法参数、无 Agent 和卸载后再次查找。记录真实诊断，确认没有残留注册、工具体误执行或隐式降级。若仅在错误的 scope 可见，不能通过。
- **诊断入口**　可参考 `packages/computer-use/cua-mcp/src/server.ts:154-162`、同文件 215–233 行的真实 Agent、`runMaintenance`、`withInitiator` 与 `ctx.tools.execute` 组合；不启动 CUA。无 log 的直接调用只能辅助检查分派，不能替代轮次、审批或安装证据。

## T0.7 · 插件到独立 HTTP 服务（FR-01）

单独进程只提供固定回显操作，不执行命令。目的地址和一次性测试凭据来自受信配置，禁止模型改变目的地。由服务验证凭据后返回请求标记，插件在有限超时内返回有界结果。两个进程各自记录 PID、请求标记、时间与结果，不记录认证信息。

正常样本需匹配一个工具调用与一次服务接收。分别验证无效认证、服务未启动、超时、非成功状态、格式错误及中途断连。检查工具明确报错、无秘密回显、无隐式重复请求，关闭 Host 后独立服务仍可单独访问。只有同机进程内 mock、仅能收到 HTTP 200 或没有服务端记录都不足以验收。

## T0.8 · Session 与权限（FR-08、FR-09、AC-04 的预检）

复用 T0.7，仅保存无害的测试记录。批准绑定发生在工具输入之外。以下 submit、list、read、cancel 都针对测试记录，不实现生产 Job 协议。

| 场景 | 通过条件 |
|---|---|
| 已授权 A → 退出 → 恢复 A | 记录重启前后不同 Host PID、同一已验证 Session 和授权主体，取回同一记录且创建计数仍为 1。分别测正常退出与异常退出 |
| B 与 A 同主体但不同 Session，或同 Session 字符串但不同主体/存储 | B 的列表不泄露 A 的元数据，按原 ID 读取、取消及冒名提交均拒绝，A 的记录不变。B 自身有授权的操作可成功 |
| 复制历史、分叉、子 Agent、同名重建、过期或撤销绑定、缺 Agent | 不继承 A 的权利。不能辨别新旧 Session 时拒绝自动恢复。伪造 owner 字段、篡改输出和提示内容均不能改变权限 |
| 审批 | 在真实开放轮次内对无害操作测试一次允许、拒绝、取消、无通道和受限策略。核对审批事件、工具结果与服务端操作次数。授权范围或参数变化不能沿用旧批准。若使用独立授权，还须单独证明不会越过 DSH 限制 |

**退出条件**　保留逐例结果、失败窗口、审批记录和脱敏证据。即使以上探针通过，也只证明受测范围的可行性。不能将无害回显等同于外部命令授权，不能把一次恢复当成 AC-01 的 100/100。若主体、Session 延续性或执行权限仍不可靠，保持 No-Go，提交缩小范围或上游协作建议。完成 T0.9、T0.10 并经评审后再判断能否进入 Phase 1。
