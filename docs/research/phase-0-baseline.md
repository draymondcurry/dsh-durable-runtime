# T0.1 · DSH 源码与运行环境基线

2026-12-18（UTC+8） · [PRD v0.2 §0、§9、§15](../PRD.md) · [源码笔记](phase-0-source.md) · [ADR-001 草案](../adr/ADR-001-dsh-integration.md) · [下一步实验](phase-0-validation.md)

**T0.1 已在 Windows 10 x64 验证。** 固定源码、冻结安装、类型检查、构建和 `sdk-minimal` 初始化与正常退出均通过。实际命令及失败记录见[本轮验证](#windows-原生验证)。 本轮从相邻的只读仓库 `../deepseek-harness` 取证。所有上游行号相对该仓库根目录。链接按固定 SHA 生成，取证用本地文件，未用远端最新分支替代。

本项目写入文档前的基线是 `research/phase-0` 上的 `f918b3c84191900002c1930f01edd05316bc2664`，与当时的 `main` 相同，工作区干净。该提交仅包含初始化文件，不含本轮调研文档。

## 首次调研时的版本和环境

| 检查项 | 实际结果 | 要求或证据 |
|---|---|---|
| Git 基线 | detached HEAD，工作区干净。HEAD 与 `dsh-v0.3.0-rc.4^{commit}` 均为 `22a53e17f6b4c38096bfa655da76c46f2f9887b3` | 本地 `git log -1` 显示提交日期 2026-12-17。未 fetch 或切换版本 |
| DSH | 根包、CLI 和 `dsh-jobs`、`dsh-jobs-local`、`dsh-tool-jobs` 的 manifest 均为 `0.3.0-rc.4` | [`package.json:1-10`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/package.json#L1-L10)、`apps/cli/package.json:2-4`、`packages/jobs/jobs/package.json:2-4`、`packages/jobs/jobs-local/package.json:2-4`、`packages/jobs/tool-jobs/package.json:2-4` |
| 锁定依赖 | `pnpm-lock.yaml` 格式 9.0，Git blob `bf3fb01193f56793d6b540e2c0463288ffd777a1`。Cordis 4.2.1 在仓库内，tsx 4.23.13、TypeScript 6.0.3、Vitest 4.1.11 | `pnpm-lock.yaml:1-5`、`pnpm-lock.yaml:339-356`、`pnpm-lock.yaml:18212-18216`、`pnpm-lock.yaml:18233-18244`、`vendor/cordis/package.json:2-4`。这是锁文件与清单信息 |
| Node.js | 默认 `v24.14.1` 低于下限。另一个已安装的 Node `v24.24.0` 满足范围，已单独用于下方离线检查 | `^24.22.3 \|\| >=26.13.1`，还需要启用 TS 类型剥离。`apps/cli/package.json:194-196`、[`docs/development.md:9-23`](https://github.com/deepseek-ai/deepseek-harness/blob/22a53e17f6b4c38096bfa655da76c46f2f9887b3/docs/development.md#L9-L23) |
| 包管理器 | PATH 上的 `pnpm.cmd --version` 为 `11.25.0`，Corepack `0.34.6`，Git `2.49.0.windows.1` | 要求 pnpm `11.28.5`，Git ≥ 2.26。未切换全局版本 |
| 本机 | Windows 10 x64 build 19045，i7-9750H，12 逻辑处理器，内存约 16 GiB。当前 shell 的 Python 为 3.7.0，未检测到 PATH 上的 `psql` | 本轮未使用 Python 或 PostgreSQL。未验证 macOS、WSL 2 或 Linux 行为。没有 Benchmark 样本 |
| 安装状态 | 上游 `node_modules`、`apps/cli/lib`、`packages/jobs/jobs/lib` 均不存在，PATH 上未找到 `dsh` | `package.json:235-242` 的源码入口依赖 `tsx/esm`。根 `postinstall` 调用 `scripts/install-lefthook.mjs`，会配置 worktree 的 hooks，见 `docs/development.md:25-53`。未改动只读参考仓库或其 Git 配置 |

## 复核方法

本轮使用了以下只读检查。Git 命令可在 PowerShell、macOS、Linux 上从本项目根目录执行。若标签不存在、SHA 不同或参考树含修改，先核查差异，不能直接沿用本文行号。

```sh
git status --short --branch
git -C ../deepseek-harness status --short --branch
git -C ../deepseek-harness rev-parse HEAD
git -C ../deepseek-harness rev-parse --verify 'refs/tags/dsh-v0.3.0-rc.4^{commit}'
git -C ../deepseek-harness describe --tags --exact-match
git -C ../deepseek-harness rev-parse HEAD:pnpm-lock.yaml
```

进入参考仓库根目录后，本次以 `Get-Command -All node.exe,pnpm.cmd,dsh`、`node --version`、`pnpm.cmd --version`、`corepack --version`、`git --version`、`python --version` 和 `Test-Path` 检查可执行文件和构建目录。用 `rg -n` 定位符号，`Get-Content -Encoding utf8` 按行复读实现和相关测试。例如核对 Job 历史写入点可用以下命令。

```sh
rg -n 'job/(registered|settled)' packages -g '*.ts' -g '!**/tests/**' -g '!**/*.gen.ts'
rg -n 'extends JobRegistry|resolveOwner|recordSessionEvent|cancelForTeardown' packages/jobs
```

### 已执行的离线检查

在 DSH 根目录，使用现有 Node 24.24.0 从标准输入运行下列代码，直接导入固定版本的源文件。PowerShell 将代码放入单引号 here-string 变量 `$probe`，命令为 `$probe | & $node --input-type=module -`，其中 `$node` 指向经版本检查的可执行文件。macOS / Linux 在相同版本下可用 `node --input-type=module -` 从标准输入传入同一段代码。

```js
import assert from 'node:assert/strict'
import { OutputRing } from './packages/jobs/jobs-local/src/ring.ts'
import { startPump } from './packages/jobs/jobs-local/src/pump.ts'
import { resolveSessionResource } from './packages/api/session-controller/src/session-resource.ts'
const ring = new OutputRing()
ring.append('A中B', { channel: 'stdout' }, 3)
const read = ring.readFrom(0)
assert.deepEqual(read, { chunks: [{at: 4, text: 'B', channel: 'stdout', gapBefore: true}], next: 5, lossy: true })
assert.deepEqual(ring.readFrom(0), read)
assert.deepEqual(ring.readFrom(read.next).chunks, [])
assert.throws(() => startPump([], {}, 0, Promise.resolve()), /invalid pump pollMs/)
const resolve = request => resolveSessionResource({parameters: [{name: 'request', wire: 'request'}], args: {request}})
assert.equal(resolve({sessionId:'A'}), 'A')
assert.equal(resolve({jobId:'J'}), undefined)
assert.throws(() => resolve({sessionId:'A', address:{kind:'session',sessionId:'B'}}), /must not contain both/)
console.log(process.version, 'PASS ring / pump guard / session resource')
```

若使用 Windows PowerShell 5.1，管道输入应选 UTF-8，避免中文样本被替换。实测退出码 0，输出 `v24.24.0 PASS ring / pump guard / session resource`。7 条断言覆盖 UTF-8 截断和缺口、重复观察与续读、非法轮询间隔、Session 资源提取与歧义拒绝。只验证这三个模块的上述分支。未验证实际轮询、Gateway 授权、Cordis 装载、完整 Registry、Session 落盘或进程存亡。

## Windows 原生验证

**范围**　2026-12-18（UTC+8），沿用上文固定 SHA。仅在两仓库之外的临时目录进行安装、构建和 `sdk-minimal` 启动。前表描述初始环境。升级只作用于本次工具目录和子进程，系统默认 Node、Codex 自带 pnpm 及上游项目声明均保留。

| 工具 | 实测结果 | 选用理由 |
|---|---|---|
| Node.js Windows x64 | `v26.15.1`，`process.features.typescript === 'strip'` | 核查时的 [LTS 版本](https://nodejs.org/en/download)，满足上游 `engines.node`。使用[官方压缩包](https://nodejs.org/dist/v26.15.1/)和同版本 SHA-256 清单 |
| pnpm 最新稳定版 | 独立目录内配装同版 Windows x64 平台包并运行包内 `install.js`，`pnpm.exe --version` 输出 `12.30.1` | 仅做版本验证。[Windows 平台包](https://registry.npmjs.org/@pnpm%2fexe.win32-x64/12.30.1)与同版 npm 包分别核对 `dist.integrity` |
| pnpm 项目版 | `node …/pnpm-11.28.5/package/bin/pnpm.mjs --version` 输出 `11.28.5` | [固定包](https://registry.npmjs.org/pnpm/11.28.5)核对 SHA-512 后解压。上游 `package.json:7,319` 和 `pnpm-lock.yaml:310-311` 均指定该版本。安装及构建用此入口，未用 pnpm 12 改写锁文件 |

本机 `corepack.cmd` 优先选择同目录的旧 Node，PATH 中的 `pnpm.cmd` 也绑定了另一套 Node 和 pnpm。因此显式指定 Node 和包入口，且把选定的 Node 目录放在验证进程 PATH 首位。没有启用全局 Corepack 或更新系统 PATH。

### 复现安装

以下为 PowerShell 7.7.0 的复现步骤。使用全新临时目录，任一步退出码异常即停止。先检查参考树干净、HEAD 与 Tag 一致，再核对 `.git/config`、`.git/config.worktree`、`.git/hooks`、`.git/dsh-hooks` 和锁文件的存在性与 SHA-256。结束后重复比较，`git status` 不覆盖 Git 配置文件。

```powershell
# 从 dsh-durable-runtime 根目录开始
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$u = (Resolve-Path ../deepseek-harness).Path
$sha = '22a53e17f6b4c38096bfa655da76c46f2f9887b3'
if ((git -C $u rev-parse HEAD) -ne $sha -or
    (git -C $u rev-parse 'dsh-v0.3.0-rc.4^{commit}') -ne $sha -or
    (git -C $u --no-optional-locks status --porcelain)) { throw 'Check upstream' }
$r = Join-Path $env:TEMP ('dsh-t01-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$to = Join-Path $r tools
$src = Join-Path $r src
New-Item -ItemType Directory -Path $r,$to,$src | Out-Null
$zip = 'node-v26.15.1-win-x64.zip'
Invoke-WebRequest "https://nodejs.org/dist/v26.15.1/$zip" -OutFile "$to/$zip"
if ((Get-FileHash "$to/$zip").Hash -ne 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e') { throw 'Node SHA-256' }
tar.exe -xf "$to/$zip" -C $to
$nodeDir = Join-Path $to node-v26.15.1-win-x64
$node = Join-Path $nodeDir node.exe
$env:Path = "$nodeDir;$env:Path"
$tgz = Join-Path $to pnpm-11.28.5.tgz
Invoke-WebRequest 'https://registry.npmjs.org/pnpm/-/pnpm-11.28.5.tgz' -OutFile $tgz
$digest = [Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes($tgz)))
if ($digest -cne 'SEVj0wtMKtJ8tIqpT/KzAtvOvI/2vyiBbCWJiG4UbOf3bzVPO8GkOOb16XaMMCqgpvet2CMpA81M+BQmy8FNng==') { throw 'pnpm SHA-512' }
New-Item -ItemType Directory -Path "$to/pnpm-11.28.5" | Out-Null
tar.exe -xf $tgz -C "$to/pnpm-11.28.5"
$pm = Join-Path $to pnpm-11.28.5/package/bin/pnpm.mjs
& $node --version
& $node $pm --version
```

上游 `package.json:242` 的 `postinstall` 会调用 `scripts/install-lefthook.mjs`。该脚本在第 624 行遇到 `CI=true` 立即返回，常规路径第 286、711 行可能写入 `extensions.worktreeConfig`、`core.hooksPath`。`pnpm-workspace.yaml:32-55` 也允许第三方安装脚本。因此仅导出所需构建输入，在不属于任何 Git 工作树、无 `.git` 和 `.env` 的目录安装，保留上游构建白名单。

原生 Windows 上 `tar.exe` 首次解包无法创建四个符号链接。本机参考仓库 `core.symlinks=false`，四个路径均检出为保存链接目标名的普通文件。下面直接排除它们再从已核对的工作树补齐。实测逐字节比较 17,386 个构建输入文件，差异为 0。该处理仅适用于相同的 Windows 检出方式。

```powershell
$archive = Join-Path $r build-inputs.tar
git -C $u archive --format=tar --output=$archive $sha -- package.json pnpm-workspace.yaml pnpm-lock.yaml `
    'tsconfig*.json' tsdown.config.ts 'vitest*.ts' LICENSE patches native/system apps packages vendor scripts `
    benchmarks website/package.json 'website/*.ts' python/sdk-runtime/package.json `
    'snapshots/session/*.ts' 'snapshots/session/*.mts' 'snapshots/session/*.mjs'
$links = @('apps/cli/tests/profiles/acp/cordis.yml','apps/desktop/.env.linux.example','packages/CLAUDE.md','vendor/CLAUDE.md')
$exclude = $links | ForEach-Object { "--exclude=$_" }
tar.exe -xf $archive -C $src @exclude
foreach ($p in $links) {
    if ((Get-Item -Force "$u/$p").LinkType) { throw 'Check symlink handling' }
    Copy-Item -LiteralPath "$u/$p" -Destination "$src/$p"
}
Set-Location -LiteralPath $src
if ((Test-Path .git) -or (Test-Path .env) -or $env:GIT_DIR -or $env:GIT_WORK_TREE -or $env:GIT_COMMON_DIR) { throw 'Unsafe input' }
if ((Get-FileHash pnpm-lock.yaml).Hash -ne (Get-FileHash "$u/pnpm-lock.yaml").Hash) { throw 'Lockfile mismatch' }
$env:CI = 'true'
$env:PNPM_HOME = Join-Path $r pmhome
$env:COREPACK_HOME = Join-Path $r corepack
$env:npm_config_cache = Join-Path $r cache
$env:DSH_HOME = Join-Path $r home
$env:DSH_TELEMETRY_DISABLED = '1'
$env:DSH_CLIENT_COMMIT_HASH = $sha
$env:DSH_GATE_CONCURRENCY = '1'
$env:DSH_GATE_FAIL_FAST = '1'
& $node $pm install --frozen-lockfile --store-dir "$r/store" --reporter=append-only --fetch-retries=1
```

**实测安装通过。** Windows 原生，pnpm 11.28.5，`CI=true`。最终在官方源 `https://registry.npmjs.org/` 执行上面的冻结安装命令。477 个 workspace 项目，输出 `Lockfile passes supply-chain policies (1865 entries in 1m 2.5s)`、`resolved 1513, reused 1506, downloaded 0, added 1513, done`、`Done in 2m 4.5s using pnpm v11.28.5`，退出码 0。此耗时仅对应最后一次有缓存的安装。上游对 Darwin/Linux 组件给出平台不匹配提示，也报告了工作区循环依赖。未把其他系统的组件纳入 Windows 验收。

- 首次联网安装遇到大包持续低速，终止了本轮两个重复下载进程。用 PowerShell 从 npm 官方源补取 14 个归档，逐项验证锁文件中的 SHA-512。临时回环缓存实际提供 13 个包，缺少发布元数据导致该轮 `ERR_PNPM_FETCH_404`，退出码 1。缓存服务随该轮退出。没有将这次失败计作成功，也未禁用供应链策略。正常联网复现不需要开缓存服务。
- 已核对实际安装的 `lefthook@2.1.12`。其 `node_modules/lefthook/postinstall.js:4-13` 在启用 CI 且未强制启用 `LEFTHOOK` 时提前返回。根脚本和依赖的 postinstall 都显示 Done，仍需以配置和 hooks 的实际比对判定是否变化。
- 临时源码没有 Git 元数据。`scripts/client-build-environment.ts:53-64,92-100` 支持显式提供提交哈希，构建命令使用已核实的完整 SHA。Windows 上 `native/system/scripts/build.ts:27-30` 的 `--host-addon-only` 直接返回 0，不说明 Linux 或 macOS 原生模块可用。

### 类型、构建和 CLI

```powershell
$env:Path = "$(Join-Path $src 'node_modules/.bin');$env:Path"
& $node node_modules/pnpm/bin/pnpm.mjs --version
& $node $pm run typecheck
& $node --import tsx/esm apps/cli/src/bin.ts --version
& $node $pm run build:artifacts
& $node apps/cli/lib/bin.js --version
```

`apps/cli/package.json:14-16` 将 `dsh` 映射到 `lib/bin.js`。源码入口与构建入口分开检查。源码版本检查在沙箱内因 esbuild 创建子进程时返回 `EPERM` 失败，在允许启动子进程的临时环境中复跑返回 `0.3.0-rc.4`，退出码 0。

| 实测命令 | 本轮结果 |
|---|---|
| `pnpm run typecheck` | 退出码 0。TypeScript 6.0.3，Host Typert、Host/Client 编译和两项聚合检查，5 通过、0 失败、0 跳过 |
| `pnpm run build:artifacts` | 退出码 0。8 个已安排步骤通过，记录 463 份客户端产物。未安装 .NET SDK，构建计划未纳入可选的 Computer Use 动画组件 |
| `node apps/cli/lib/bin.js --version` | 退出码 0，`0.3.0-rc.4` |

### 真实启动验证

`apps/cli/src/bin.ts:29-45` 解析调用并进入 `runProfile`。`packages/util/official-bundles/src/bundles.ts:26-27` 选择 `sdk-minimal`，`packages/bundle/sdk-minimal/cordis.patch.yml:5-15` 装载 SDK 应用及 JSON-RPC 服务。`packages/sdk/server/src/index.ts:79-105` 在 `initialize` 时等待 Loader 完成，在 `shutdown` 响应后执行 flush、dispose 和 exit。`packages/sdk/server/src/server.ts:288-339,591-637` 给出响应结构。SDK 协议里的 `0.0.1` 是服务版本。

使用单独子进程，从空白环境只传入 Windows 运行所需的路径与系统变量。给用户目录、AppData、临时目录、`DSH_HOME` 和工作区分别分配本次探针目录下的新子目录。工作区与进程的 cwd 分开，后者为临时源码根目录。确认该根目录没有 `.env`。设置 `DSH_TELEMETRY_DISABLED=1`、`DEEPSEEK_BASE_URL=http://127.0.0.1:1/v1`，不传凭据。启动入口为 `node apps/cli/lib/bin.js --profile sdk-minimal`。

**实测结果**　最初额外加上 Node `--permission` 限制时，启动在 `node-addon-require-builtin-win32-x64-msvc` 加载处失败，退出码 1。单独加载同一模块可复现。补上 `--allow-addons` 后，模块加载成功，`process.permission.has('net')` 仍为 false。Node 会警告原生扩展可绕过其权限模型，此设置不能证明操作系统级网络隔离。

此后使用两个全新的 Home，分别运行诊断脚本和下面的复现脚本，均得到 `initialize → deepseek-harness-sdk-runtime 0.0.1 → shutdown {} → exit 0`。第一轮从进程启动到初始化响应约 3.7 秒，仅作诊断。只发送两条请求，不调用 `session/prompt`，未提交后台 Job。成功握手证明此 Profile 的 Loader 和 SDK 通道已就绪，不能推断 Web Host 或任务恢复行为。

<details>
<summary>复现脚本（保存为临时目录 $r 下的 smoke.mjs）</summary>

在上面的 PowerShell 环境里执行 `& $node "$r/smoke.mjs"`。使用 UTF-8 逐行传输 JSON-RPC，等初始化响应再发送关闭请求。不能提前关闭输入流，`packages/bundle/sdk-app/src/index.ts:55-61` 会处理 EOF。脚本在超时、协议错误、响应不全或子进程异常退出时返回非零。为避免泄漏诊断内容，丢弃标准错误流。

```js
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdirSync, mkdtempSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('.', import.meta.url))
const src = join(root, 'src')
const run = mkdtempSync(join(root, 'probe-'))
const dir = name => { const p = join(run, name); mkdirSync(p); return p }
const cwd = dir('workspace'), user = dir('user'), tmp = dir('temp')
const { SystemRoot, WINDIR, ComSpec, Path, PATHEXT } = process.env
const env = { SystemRoot, WINDIR, ComSpec, Path, PATHEXT, HOME:user, USERPROFILE:user,
  TEMP:tmp, TMP:tmp, APPDATA:dir('appdata'), LOCALAPPDATA:dir('local'), NO_COLOR:'1',
  DSH_HOME:dir('dsh'), DSH_TELEMETRY_DISABLED:'1', DEEPSEEK_BASE_URL:'http://127.0.0.1:1/v1' }
if (existsSync(join(src, '.env')) || existsSync(join(src, '.git'))) throw Error('Check input')
const p = spawn(process.execPath, ['--permission', '--allow-addons', '--allow-fs-read=*',
  '--allow-fs-write='+run, 'apps/cli/lib/bin.js', '--profile', 'sdk-minimal'],
  { cwd:src, env, windowsHide:true, stdio:'pipe' })
let phase = 0
const fail = () => { phase = -1; p.stdin.end() }
const timeout = setTimeout(fail, 90000)
const send = (id, method, params) => p.stdin.write(JSON.stringify({jsonrpc:'2.0', id, method, params})+'\n')
p.once('spawn', () => send(1, 'initialize', {cwd, provider:'deepseek-official', model:'deepseek-v4-flash'}))
p.stderr.resume()
p.stdin.once('error', fail)
createInterface({input:p.stdout}).on('line', line => {
  if (!line.trim()) return
  let m
  try { m = JSON.parse(line) } catch { return fail() }
  if (m.jsonrpc !== '2.0' || m.error) return fail()
  if (m.method && m.id === undefined) return
  if (phase === 0 && m.id === 1 && m.result?.serverInfo?.name === 'deepseek-harness-sdk-runtime') {
    console.log('initialize', m.result.serverInfo)
    phase = 1
    send(2, 'shutdown', {})
  } else if (phase === 1 && m.id === 2 && JSON.stringify(m.result) === '{}') {
    console.log('shutdown {}')
    phase = 2
  } else fail()
})
p.once('close', (code, signal) => {
  clearTimeout(timeout)
  console.log({code, signal, phase})
  process.exitCode = code === 0 && signal === null && phase === 2 ? 0 : 1
})
```

</details>

### 最终复查和边界

- `git -C ../deepseek-harness --no-optional-locks status --short --branch -uall` 仍是干净的 detached HEAD。上游 HEAD、`.git/config`、原有 14 个 hook 样例及锁文件的前后比对一致。两次均没有 `.git/config.worktree`、`.git/dsh-hooks` 或 Lefthook 安装锁。临时目录和上游锁文件 SHA-256 均为 `e2566702685d96e83685703a4f8e2fc0c28c812199432428169f238a97335f62`。
- 本项目仍在 `research/phase-0`，本轮开始与结束 HEAD 都是上文的 `f918b3c84191900002c1930f01edd05316bc2664`。仅更新本基线文档，四份调研文档仍未跟踪，暂存区为空。未执行 Git 写操作，未检查远端状态。
- 仅确认原生 Windows x64 的 T0.1 安装与启动，未验收 macOS、WSL 2、Linux、真实模型或 T0.5。未运行完整测试套件、完整发布构建、后台任务、故障注入或性能评测。

### 尚未执行的单项测试

以下候选命令仅供后续独立任务参考。上游 `test` 脚本先构建 native，再运行 Vitest。本次只读了这些测试，未执行。

```powershell
& $node $pm run test packages/jobs/jobs-local/tests/jobs.spec.ts packages/jobs/tool-jobs/tests/tool-jobs.spec.ts packages/shell/tool-bash/tests/background.spec.ts packages/core/agent-loop/tests/resume.spec.ts packages/api/job-controller/tests/kill.host.spec.ts packages/boot/app-boot/tests/user-patches.spec.ts
```

另以 `git ls-files --error-unmatch` 核对本轮四份文档引用的 99 个上游文件都受版本控制。用只读 Node 脚本按行检查 214 处显式引用范围，并抽查 46 个符号或语句与指定行匹配。此检查仅保证位置可定位，未测试运行行为。

本项目当前只有仓库配置与文档，没有 Python、TypeScript 或集成测试入口。未启动模型、执行真实命令任务或注入故障。T0.5–T0.8 及 Phase 0 Go/No-Go 保持待验。
