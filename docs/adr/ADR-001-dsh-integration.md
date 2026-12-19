# ADR-001 · 固定 DSH 基线与第三方插件的身份边界

**整体状态为 Proposed，待 T0.7、T0.8 实测及开发者审查。** 2026-12-18。适用 [PRD v0.2](../PRD.md) §4.3、§5.1、§5.5、§8、§9，涉及 PB-01、FR-01、FR-02、FR-08、FR-09、FR-25。已确认的 Windows 本地安装建议见下文，不批准生产接口、授权策略或 Phase 1 开发。

## 问题和事实

用户关闭 DSH 后，希望继续查询同一后台构建的状态和历史输出。判断是否需要独立执行，必须分别考察 Session 历史、实时控制和实际进程。

- 固定本地 `dsh-v0.3.0-rc.4` → `22a53e17f6b4c38096bfa655da76c46f2f9887b3`，DSH 0.3.0-rc.4，Cordis 4.2.1，Node `^24.22.3 || >=26.13.1`，pnpm 11.28.5。此处只冻结源码阅读基线。默认 Node 和 pnpm 与要求不匹配，另有合规的 Node 24.24.0 用于模块检查。详见[环境、命令与结果](../research/phase-0-baseline.md)。
- 原生 Job 通过可选 SessionId 解析为活 Agent，生命周期依赖当前进程的回调、输出源和所有者清理。已落盘的注册、结算和对话片段仍可见。没有足够信息重造执行资源。依据 [`packages/jobs/jobs/src/types.ts:185-219`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs/src/types.ts#L185-L219)、[`packages/jobs/jobs-local/src/index.ts:661-731`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/packages/jobs/jobs-local/src/index.ts#L661-L731)、[`docs/subsystems/jobs.md:25-31`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/docs/subsystems/jobs.md#L25-L31)。
- 工具可由 Host 获得当前 Agent。显式 resume 可以沿用 Session ID。Remote Peer 的 Principal 与工具执行上下文属于不同调用路径，未发现后者保证每次都有经过认证、可持久映射的用户标识。依据 `packages/core/tools/src/contracts.ts:249-280`、`packages/core/agent-loop/src/index.ts:554-612`、`packages/typert/protocol/src/principal.ts:8-17`。
- 通用工具管线、原生 Shell 提权、外部执行授权是三处不同的检查。工具能调用 HTTP 不能证明执行已获批准。依据 `packages/core/tools/src/pipeline.ts:305-345`、`packages/interaction/user-approval/src/index.ts:243-261`、`packages/shell/tool-bash/src/index.ts:598-625`。完整调用链见[源码笔记](../research/phase-0-source.md)。

## 拟议选择

优先验证 PRD 方案 A，单独的 TypeScript/Cordis 插件与原生 Jobs 并存。第一支探针只回显非敏感标记，之后只访问本地无执行能力的测试服务。成立条件如下。

1. **独立任务入口。** 仅对显式提交的受支持任务提供持久化语义。后续由 Adapter 生成可校验的数据请求，外部服务负责授权、逻辑 Job ID 和执行事实。命令必须来自批准的 argv 或受限任务模板。禁止从原生 label 还原命令，也不传递 Agent、闭包、进程句柄、原始 Shell 环境或取消信号。协议字段仍是 PRD 草案。
2. **受限身份试验。** 先限制为可信本地单用户、明确授权的 DSH 安装及 Session 存储。候选方案由独立服务认证受信 Adapter，并经用户在模型之外批准初次绑定。服务端保存授权主体、受信存储作用域和实际 Session 的对应关系。工具只使用当前活 Agent 的 Session 上下文，不能把自报的身份、目录、同名 ID、历史消息或命令环境作为凭证。每次操作都在服务端复核绑定。缺失、歧义、撤销、换存储或无法排除同 ID 新建时拒绝自动关联，要求重新确认。凭据与确认流程尚未选定。若允许多个 Peer 驱动同一 Agent，必须另证调用者归属，否则不支持该场景。
3. **权限与通知。** 不因本地运行、通过工具 Schema 或成功发出 HTTP 就放行命令。须证明当前 Session 的限制、目标环境和具体命令批准能被外部执行侧遵守；不确定时拒绝。先验证主动查询，暂不依赖原生 wakeup、模型游标、归档或通知去重。Host 卸载可以断开本地连接，不能隐式把外部任务标记为取消成功。

## Windows 本地包安装建议

**T06-13-R1 已验证。** 在 Windows 10 x64、Node.js 26.15.1、pnpm 11.28.5、DSH `0.3.0-rc.4` 的普通 SDK profile 中，推荐把编译好的独立探针包以显式 `file:<绝对目录>` 交给 DSH CLI。实验使用 `dsh plugin --profile <name> add "file:<绝对目录>" --offline --ignore-scripts`，卸载使用 `dsh plugin --profile <name> remove dsh-durable-probe`。目录包含编译入口、package.json 和包内配置层。使用已初始化的独立 profile，不附加 overlay。

依据 [T06-13-R1 实测](../research/phase-0-t06-plugin.md#t06-13-r1)，同一 profile 初装后重装三轮，每次卸载都撤下工具、移除包目录并使 Node 按包名解析失败。两种不兼容清单均在安装前被拒绝。pnpm 仍有 peer 警告，运行时已核对探针使用的 `@deepseek-ai/dsh-tools` 与 Host 路径相同。

普通目录默认按 `link:` 安装。[第三批对照](../research/phase-0-t06-plugin.md#第三批实测结果) 在两个 profile 中均留下可解析的 Junction。保留原断言及失败证据，不承诺这种方式的物理清理，也不自动删除既有链接。上述推荐仅覆盖新建隔离 profile 的本地包实验。未验证从旧链接原地迁移、其他系统或生产发行包。更换基线、包管理器或 profile 布局时复核这一选择。

## 方案取舍

| 方案 | 可保留的能力 | 代价和复审条件 |
|---|---|---|
| A · 独立工具，优先验证 | 不改动原生 Shell、Registry、工具或 Session 格式。独立选择支持的任务 | 原生 `job_*` 和界面不会自动列出外部任务。需要另证授权、跨重启关联和用户可发现性 |
| B · 实现 `ctx.jobs` provider | 理论上可复用已有控制面 | 同一上下文只能有一个实现。同步 start、producer 持有资源、owner 销毁取消、通知与游标均要兼容。仅在有可适配的具体 producer 和兼容性测试后复审 |
| C · 上游协作，或缩至独立 CLI | 如果原生已满足需求，可避免重复实现。若缺公开身份接口，可先缩小承诺 | 需要单独决定范围。CLI 验证不能作为 DSH 恢复验收，不自动发起 RFC 或 PR |

## 影响与接受条件

本轮不变更上游接口、数据格式、依赖、数据库或迁移。原生 Job 和已存 Session 无需转换。未来停用插件只应移除其工具和连接；外部任务如何查询、取消和回收需要另定，卸载前须有明确处置方式。

依据[最小实验](../research/phase-0-validation.md)再评审。T0.5 需证明原生缺口，T0.6–T0.7 需证明真实插件被调用并在故障时安全失败，T0.8 需证明同一授权绑定可恢复、其他主体或 Session 不能访问，并验证审批限制。任一证据不足均不放行相应能力。若原生已满足目标、绑定不安全或权限不兼容，停止当前接入方案并提交范围复审。T0.9 的复用判断归 ADR-002，T0.10 另定 MVP 范围，均未在此预决。
