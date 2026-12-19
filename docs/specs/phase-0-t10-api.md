# T0.10 · v0.1 Job API 与 DSH 工具规格草案

**Proposed，供 Phase 0 评审。** 依据 [PRD §5–6](../PRD.md#L218)、[范围与门禁](../research/phase-0-t10-mvp.md)、[ADR-003](../adr/ADR-003-postgresql-journal.md) 和 [ADR-004](../adr/ADR-004-local-process.md)。本页固定本轮建议，尚无服务、OpenAPI 发布物或生产凭据。获准实现后由 Pydantic 生成 OpenAPI，TypeScript 客户端按同一份契约校验。涉及 FR-01–10、FR-24。

## 角色与兼容性

独立 Cordis Adapter 或受信本地客户端提交 JSON。服务端验证权限、持久化并派给独立 Worker。Adapter 读取状态和有界输出，不持有执行权。新路径与原生 `ctx.jobs` 并存，不接管历史任务、不改变 Session 格式。T0.7 回显和 T0.8 内存记录协议不升级为 v1，二者均没有可迁移的生产数据。

- 固定的回环地址，禁用重定向和环境代理。除两个仅返回健康状态的探针，均需 `Authorization: Bearer <短期操作凭据>`。凭据由受信通道取得，仅对应一个已验证绑定与获准操作，具体任务或查询范围见 ADR-004。不得放在 URL、模型参数或日志中。
- 请求体采用 PRD §5.1 的 camelCase，响应及查询参数采用 §5.2–5.3 的 snake_case。JSON 为 UTF-8，时间为 UTC RFC 3339。ID 由服务端生成，作为不透明字符串处理。`seq` 为单 Job 的正整数，游标 0 表示从头开始。数值均在 JavaScript 安全整数范围内。
- 所有执行入口都受命令策略限制。先认证、校验绑定和操作，再按授权范围查找资源。列表先过滤再分页。客户端不得自报 principal、Session、owner、授权代次、Job ID 或 Attempt ID 以创建任务。

## 提交

`POST /v1/jobs` 使用 `Content-Type: application/json`。下面是一个**假设已获准**的测试模板实例，示例本身不授予执行权限。

```json
{
  "kind": "test",
  "command": ["python", "-m", "pytest", "tests/unit", "-q"],
  "workspaceId": "local-v1",
  "cwd": ".",
  "environmentRef": "tools-v1",
  "timeoutMs": 120000,
  "maxAttempts": 1,
  "retryMode": "never",
  "idempotencyKey": "intent-000000000001"
}
```

| 字段 | v0.1 判定 |
|---|---|
| `kind` | 必填，`test`、`build`、`shell`。仅描述用途，三者均须匹配批准模板。`shell` 不启用 Shell 解释 |
| `command` | 必填 argv，1–64 个字符串，首项非空，每项至多 4096 UTF-8 字节。禁止 NUL。首项按固定环境的许可清单解析，未批准的程序或参数拒绝 |
| `workspaceId`、`environmentRef` | 可省略，分别补 `local-v1`、`tools-v1`。仅接受这两个已登记的单机版本引用，无法解析、变更或越权则拒绝。它们不提供 Workspace 管理 API |
| `cwd` | 省略或单独的 `.` 表示批准的根目录。其他值为至多 512 字节、以 `/` 分段的相对目录，禁止空段、`.` 或 `..` 分段、绝对路径、盘符、反斜杠和逃逸。还需核实实际目录和链接 |
| `timeoutMs` | 整数，默认 300000，范围 1000–3600000。只计受管执行时间，不含排队和停止确认 |
| `maxAttempts`、`retryMode` | 默认且仅接受 `1`、`never`。拒绝 `safe` 或增加次数，不静默改写。超时、断连、非零退出均不自动重跑 |
| `idempotencyKey` | 必填，16–128 个 ASCII 字符，匹配 `^[A-Za-z0-9_-]{16,128}$`。由受信客户端对一次明确提交意图生成并在发请求前可恢复地保存。不能用 callId、命令文本或模型声明代替 |

请求体最大 32 KiB。拒绝重复 JSON 键、未知字段、无效 Unicode、显式 null、隐式类型转换和额外环境变量。规范化只补上述默认值。按固定顺序把 `["v1", kind, command, workspaceId, cwd, environmentRef, timeoutMs, maxAttempts, retryMode]` 编为紧凑 UTF-8 JSON 数组，字符串按 JSON.stringify 转义，原样保留大小写、空白、Unicode 和 argv 顺序。服务端计算 SHA-256 并保存规范化内容。键单独索引，不包含请求 ID、临时凭据或批准代次。

同一稳定内部 `(principal_id, session_id, idempotency_key)` 下先核对现有受理事实。相同载荷且仍有权访问返回 200 和原 Job，载荷不同返回 409。并发首次提交由数据库唯一约束仲裁，冲突方重查。**只有新建才占队列额度并消费本次执行批准**，与受理同事务完成。提交成功后才返回 202。重放不得占第二个名额、改变终态或绕过权限。示例首次响应如下。

```json
{"job_id":"job_example","kind":"test","status":"QUEUED","created_at":"2026-12-19T04:00:00Z","updated_at":"2026-12-19T04:00:00Z"}
```

回包丢失时，客户端恢复原键与规范化输入，经当前绑定取得仅限该键和载荷的查回凭据，向同一提交入口重放。服务端按凭据区分查回与新建权限。已受理则返回原资源，尚无已提交记录则返回 404，不插入或消费批准。404 也可能是首次事务尚未提交，不可换键或凭列表猜测结果。若仍需执行，须有有效的新建批准并保持原键。无法恢复原键，不得因缺回执自动换键提交。显式再次运行要使用新的意图、键和批准。

## 查询、取消与健康检查

下表 `{job_id}` 均指获准的逻辑 Job，响应默认 200。Job 摘要含 `job_id, kind, status, created_at, updated_at`。详情另含 `current_attempt`（未领取为 null，否则包含 `attempt_id, attempt_no, status, exit_code`，未知退出码为 null）、`cancel_requested_at`、`reason_code`、`last_seq`、`history_expires_at`、`truncated`、`output_complete`。时间和原因未产生时为 null。禁止返回原始命令、私有路径、凭据或内部堆栈。

| 方法与路径 | 输入与结果 |
|---|---|
| `GET /v1/jobs` | 可选单一 `status`、`cursor`、`limit`。按 `(created_at, job_id)` 倒序，以末项为排他边界，返回 `items` 与 `next_cursor`，末页为 null。游标绑定作用域和过滤条件，不能据此扩权。并发新建可从首页刷新 |
| `GET /v1/jobs/{job_id}` | 返回详情。终态与历史是否过期分开表示 |
| `GET /v1/jobs/{job_id}/events` | 默认 JSON 分页。`Accept: text/event-stream` 开启 SSE，读取同一持久化序列 |
| `GET /v1/jobs/{job_id}/logs` | 仅 JSON。筛选 `job.log`，每项保留原 `seq`、`attempt_id`、时间及日志载荷。返回同一读取快照的 Job 状态和截断信息 |
| `POST /v1/jobs/{job_id}/cancel` | 空请求体。排队且确认未启动时写 `job.cancelled`，返回 200 CANCELLED。CLAIMED / RUNNING 持久记录意图并进入 CANCELLING，返回 202。已在 CANCELLING 时返回 202 和原状态，不重复记事件。已终结返回 200 和原结果。UNKNOWN 仅记录尚未记录的取消意图并保持 UNKNOWN，返回 202 等待核实。响应含 Job 详情 |
| `GET /health/live` | API 进程可响应时 `{"status":"live"}`。不检查业务数据 |
| `GET /health/ready` | 数据库可达、迁移匹配、鉴权和策略已加载时 `{"status":"ready"}`，否则 503。仅表示 API 可受理，不声称 Worker 存活 |

采用 [PRD §6.1](../PRD.md#L322) 的 v0.1 子集 `QUEUED → CLAIMED → RUNNING → SUCCEEDED / FAILED`，另有 `CANCELLING`、`CANCELLED`、`UNKNOWN`。确定未启动且不可执行可从 CLAIMED 失败。`RETRY_WAIT` 仅留给后续阶段。普通非零退出为 FAILED。原子保留首个停止请求的来源和时间，后到请求不得覆盖。核实由超时终止后记 FAILED 与 `TIMEOUT`，用户或策略取消且确认未启动或已停止才记 CANCELLED。正常结束与停止请求竞争时按可核实的结果原子结算。无法确认启动、退出或停止时保留 UNKNOWN，禁止自行重排。UNKNOWN 未对账前不承诺最终完成。v0.1 不提供人工改终态或重试接口。

## 事件、日志与等待

```json
{"job_id":"job_example","attempt_id":"attempt_example","seq":4,"type":"job.log","timestamp":"2026-12-19T04:00:03Z","payload":{"stream":"stdout","encoding":"base64","data":"b2sK"}}
```

- 使用 `job.queued`、`job.claimed`、`job.started`、`job.log`、`job.log_truncated`、`job.cancel_requested`、`job.unknown`、`job.succeeded`、`job.failed`、`job.cancelled`。无 Attempt 时 `attempt_id` 为 null。状态事件载荷包含转换后的 `status` 及可空的 `reason_code`。日志流区分 `stdout`、`stderr`，字节按流拼接后再解码，合并顺序仅反映采集顺序。
- 两种 JSON 读取都取 `seq > after_seq`，缺省 0，升序。返回 `items, next_cursor, has_more, last_seq, earliest_seq, status, truncated, output_complete`。`next_cursor` 是该页最后一项序号，空页沿用输入值，下一次作为 `after_seq`。`has_more` 仅指同一快照还有符合过滤条件的项。日志跳号正常，用日志游标切换到事件流会错过非日志事件，客户端分别保存进度。
- SSE 使用独立的带认证 HTTP 客户端。初次可传 `after_seq`，重连可用 [`Last-Event-ID`](https://html.spec.whatwg.org/multipage/server-sent-events.html#the-last-event-id-header)。两值同时出现须相等，否则 400。非十进制、负数或超出最新序号一律 400。历史已清除返回 410 `HISTORY_EXPIRED`，含 `earliest_seq=null` 和 `last_seq`，不伪造空历史。JSON 读取同样适用。
- 从持久表按同一条件分批读取，追平后继续按游标轮询。每个 SSE 帧以十进制 `seq` 作 `id`、事件类型作 `event`、完整事件 JSON 作 `data`，空行分隔。心跳为注释，不推进游标。客户端处理成功后保存位置，按 `(job_id, seq)` 去重。读完终态事件即结束。已终结且 `after_seq` 或重连位置等于 `last_seq` 时立即结束空流，客户端不再自动重连。连接中途过期、撤权或存储失败时停止发送业务数据并关闭，重连重新鉴权并返回对应 HTTP 状态。断开不取消 Job。
- `limit` 默认 50、范围 1–100，JSON 还受 [ADR-003 的字节预算](../adr/ADR-003-postgresql-journal.md) 限制，先到者为准。等待由客户端在有限时间内消费事件或轮询详情实现，默认 30 秒，到期返回最近状态，不修改 Job。终态后须读完剩余页，不能因状态已终结丢掉尾部。

## 工具和错误

| Phase 2 工具 | 映射与边界 |
|---|---|
| `durable_job_submit` | 用受限任务参数填充已批准模板，Adapter 补幂等键和受信上下文。返回原或新 Job 摘要，不接受身份参数 |
| `durable_job_list` | 映射列表，仅返回当前绑定可见的资源 |
| `durable_job_output` | 接受 `job_id, after_seq, limit`，使用日志页，返回状态、分流输出、下一游标及截断标记。工具预算不足时按完整块缩页，不推进未展示项 |
| `durable_job_cancel` | 只提交取消请求并显示实际状态。主动查询作为默认完成通知方式，不依赖原生 wakeup |

失败体使用 `{"error":{"code":"NOT_FOUND","request_id":"req_example"}}`。400 格式或游标错误，401 无有效认证，403 已认证但无绑定、操作范围或批准，404 不存在与跨资源访问统一响应，409 同键异载荷或状态冲突，410 历史过期，413 请求体过大，415 非 JSON 提交，422 参数或枚举无效，429 队列、保留记录或连接限额，503 数据库或必要依赖不可用。错误不回显请求内容。未认证方不得通过 409、410 或列表计数推断他人资源。503 和网络超时不表明提交一定未生效。验收场景见 [T0.10 测试计划](../research/phase-0-t10-mvp.md)。
