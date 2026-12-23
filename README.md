# ActionOS

> 把目标变成今天可以完成的行动，把已经发生的行动保存为可信的事实。

ActionOS 是一个**本地优先、单用户、离线可用**的个人行动管理系统 MVP。它按照仓库 `docs/` 中的 v0.2/v0.3 技术规范，实现从“目标 → 正式计划 → 日常安排 → 执行确认 → 阶段验收 → 目标验收”的完整闭环，并把正式计划定义、Working Plan 草稿、运行时状态、执行事实与验收事实严格分开保存。

## 功能范围

- **Goal**：创建、查询、修改运行时优先级、暂停 / 恢复 / 终止、软删除与恢复；创建 Goal 时在同一事务中生成 V1、Workspace 和 Working Plan。
- **Phase**：正式阶段结构、阶段顺序、开始 / 暂停 / 恢复、独立阶段验收、重新验收历史；已验收阶段只能通过正式计划提交重新打开。
- **Task**：稳定 Task ID、重复安排、软删除 / 恢复、生命周期状态机、前置依赖、当前计划移除与重新加入。
- **Working Plan**：完整 JSON 草稿、自动保存、撤销本地步骤、校验、差异预览、并发令牌、正式提交、放弃草稿、历史版本恢复到工作区。
- **PlanVersion**：线性版本历史、完整正式快照、只读快照查看；历史版本只可复制到工作区，不会直接回退 HEAD。
- **ExecutionRecord**：安排生成 `PENDING`、确认 30 / 60 / 100 / 0 / 未执行、0% blocker 必填、同 Task 每条独立结果的批量确认、手动补录、软删除与恢复。
- **Feedback**：独立于执行记录的反馈对象，可关联 Goal / Task / ExecutionRecord，可编辑、软删除与恢复。
- **Acceptance**：阶段验收与目标验收是两个独立命令和两类独立事实；有阶段目标与无阶段目标均闭环。
- **AI 计划辅助（第一阶段 · 手动交换）**：内置 `docs/17` 提示词库（SYS-001 通用规则 + 9 个场景模板，PLAN-001/002/003 输出 JSON 草稿，其余输出文本建议）；按场景填写结构化输入后生成完整提示词并弹窗预览、一键复制；通过「JSON 导入」粘贴外部 LLM 返回的文本 / JSON，后端完成提取、语法、严格 Schema、禁止字段、业务规则与版本基准校验，生成可审阅的 AI 草稿（保留 / 放弃 / 与 Working Plan 的 Diff / 应用到工作区）。不联网、不调用模型 API；应用草稿不会创建正式版本。
- **WorkPlan 全量审阅可视化**：点击「审查整个 WorkPlan」进入只读审阅页（`/goals/:goalId/review`）：纵向展示 Goal → Phase → Task 归属并可展开 / 折叠、缩放 / 适应宽度 / 滚动；仅按 `taskDependencies` 绘制真实依赖箭头；支持生成只读 AI 审查提示词并导入 `WORKPLAN_REVIEW` 审查结果，把问题标记在对应节点上，点击可查看审查依据与修改建议。只读模式不提供计划编辑入口。
- **Settings**：IANA 业务时区、只读数据目录与应用信息。
- **Backup**：SQLite WAL 一致性备份、SHA-256 校验、完整性/外键/Schema 校验、上传校验、安全恢复、恢复前自动安全备份。
- **前端**：Vue 3 + Pinia + Vue Router 中文界面，总览、今日、目标、阶段、任务、行动记录、记录详情、Working Plan、版本历史、AI 计划辅助、设置；统一上下文导航与层级展示，支持桌面、平板和手机布局。
- **测试**：110 个后端单元 / 集成 / API 测试 + 345 个前端组件与工具测试 + 62 个真实浏览器端到端流程（含分页边界与响应式检查）。

不在当前范围内、因此没有提前实现：AI 第二阶段（应用内 LLM API 调用 / Provider Adapter）与分析型 AI 操作（执行分析、验收辅助等）、RecurrenceRule、独立 Environment 管理、InboxItem、复杂分析、时间轴 / 完整日历、Electron / Tauri、多用户、云同步。

AI 手动交换的协议细节、场景与 docs/17 提示词库对应关系、错误码与使用步骤见 [docs/16-AI 手动交换协议与使用说明.md](<docs/16-AI 手动交换协议与使用说明.md>)。

## 快速开始

### 环境要求

- Node.js **≥ 22**（本仓库在 Node.js 24.11 上验证）
- pnpm **11.x**（仓库通过 `packageManager` 声明 pnpm 11.21）
- 现代浏览器（Chrome / Edge / Firefox）

### 开发模式

```powershell
pnpm install
pnpm dev
```

打开 <http://127.0.0.1:5173>。Vite 开发服务器会把 `/api` 代理到 `http://127.0.0.1:3000` 上的 Fastify 服务。

### 生产构建与本地运行

```powershell
pnpm build
pnpm start
```

打开 <http://127.0.0.1:3000>。生产模式由 Fastify 直接提供构建后的前端静态资源和 API；Vite 不参与正式业务服务。

### 数据目录

默认数据目录：

- Windows：`%LOCALAPPDATA%\ActionOS`
- macOS：`~/Library/Application Support/ActionOS`
- Linux：`$XDG_DATA_HOME/action-os` 或 `~/.local/share/action-os`

目录内包含 `action-os.sqlite`、`backups/` 等。数据库和备份与程序代码、构建产物分离，升级程序文件不会覆盖用户数据。

也可以在设置页的「应用信息与数据目录」中直接修改本地数据目录：填写本机绝对路径（目标需为空文件夹或尚不存在），系统会在线备份当前数据库（包含 WAL 内容）、复制 `backups/`、`exports/`、`imports/`、`logs/` 到新目录，校验通过后立即切换并写入用户配置文件（Windows `%APPDATA%\ActionOS\config.json`、macOS `~/Library/Preferences/ActionOS/config.json`、Linux `~/.config/action-os/config.json`），下次启动继续使用新目录；原目录数据保留作为回退副本。

数据目录优先级：环境变量 `ACTIONOS_DATA_DIR`（此时设置页只读，不可覆盖）> 设置页保存的数据目录 > 平台默认目录。

开发或演示时可以用独立数据目录：

```powershell
$env:ACTIONOS_DATA_DIR = "$env:TEMP\actionos-demo"
$env:ACTIONOS_PORT = "3000"
pnpm start
```

更多环境变量见 [.env.example](<.env.example>)。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 并行启动 Fastify 开发服务与 Vite 前端 |
| `pnpm build` | 构建 Fastify 生产包并复制 Drizzle 迁移；再用 vue-tsc + Vite 构建前端 |
| `pnpm start` | 运行生产构建，默认 `http://127.0.0.1:3000` |
| `pnpm typecheck` | 对 shared、schemas、server、web 做完整类型检查 |
| `pnpm lint` | ESLint 检查（TypeScript + Vue） |
| `pnpm test` | 运行后端与前端测试 |
| `pnpm test:e2e` | 启动隔离的测试服务器（端口 3210、临时数据目录）运行 Playwright 流程 |
| `pnpm db:generate` | 当前 Schema 无变化时仅检查 Drizzle Schema；有变化时生成新迁移 |
| `pnpm db:migrate` | 对默认 / `ACTIONOS_DATA_DIR` 指定数据库执行迁移并校验 |
| `pnpm check` | `typecheck + lint + test + build` |

### 端到端测试浏览器

默认使用本机已安装的 Google Chrome。也可以用 Edge：

```powershell
$env:ACTIONOS_E2E_CHANNEL = "msedge"
pnpm test:e2e
```

如果机器上没有 Chrome/Edge：

```powershell
pnpm exec playwright install chromium
$env:ACTIONOS_E2E_CHANNEL = "chromium"
pnpm test:e2e
```

端到端测试服务器使用端口 `3210` 和系统临时目录中的独立数据库，不会读写你的日常 ActionOS 数据。需要已经执行过 `pnpm build`（`pnpm test:e2e` 使用生产构建验证真实产品）。

## 工程结构

```text
ActionOS/
├─ apps/
│  ├─ server/
│  │  ├─ src/
│  │  │  ├─ db/             Drizzle Schema、数据库连接、迁移入口
│  │  │  ├─ domain/         纯领域规则（计划校验、依赖环检测、差异）
│  │  │  ├─ repositories/   Repository 数据访问层（Drizzle 查询集中于此）
│  │  │  ├─ services/       Application Services 与事务边界
│  │  │  ├─ services/ai/    AI 手动交换：上下文、提示词、导入校验、草稿、Diff
│  │  │  ├─ routes.ts       Fastify API 路由与 Zod 边界校验
│  │  │  ├─ dto.ts          数据库行 → API camelCase DTO
│  │  │  ├─ errors.ts       统一 AppError 与错误码
│  │  │  ├─ config.ts       本地配置与回环访问约束
│  │  │  └─ app.ts          安全钩子、错误处理、静态资源与生命周期
│  │  ├─ drizzle/           Drizzle 迁移 SQL 与元数据
│  │  └─ test/              后端单元 / 集成 / API / 安全测试
│  └─ web/
│     └─ src/
│        ├─ app/            路由、布局
│        ├─ modules/        today / goals / phases / tasks / records / ai / settings
│        ├─ shared/         统一 API Client、DTO 类型、组件、日期与格式化工具
│        └─ stores/         Pinia app store（通知、服务状态、设置）
├─ packages/
│  ├─ shared/               枚举、中文标签、错误码、API 前缀
│  └─ schemas/              前后端共享 Zod Schema 与 Working Plan 类型
├─ tests/e2e/               Playwright 端到端测试与隔离测试服务器
├─ docs/                    00—13 技术规范 + 14 实现说明与契约补充
├─ design-system/           UI 设计系统（由 ui-ux-pro-max 生成）
└─ playwright.config.ts
```

## 架构与数据边界

后端是**模块化单体**：Fastify Route（API Layer）→ Zod → Application Service → Domain Rules → Repository → Drizzle ORM → SQLite。路由不直接写 SQL，Service 通过 Repository 访问数据库；关键写操作在 SQLite 事务内完成。

数据库的四层边界：

1. **正式计划定义**：Goal / Phase / Task 的正式字段、TaskDependency、TaskEnvironment。
2. **运行时与日常安排**：生命周期状态、优先级、当前计划日期 / 时间 / 预计耗时、`status_before_hold`、`removed_from_plan_at`、`deleted_at`。
3. **执行与验收事实**：ExecutionRecord、Feedback、PhaseAcceptance、GoalAcceptance。
4. **工作区与历史**：PlanWorkspace 完整 JSON 草稿、PlanVersion 不可覆盖快照。

重要行为：

- 正式计划提交只更新正式定义字段，**不覆盖**运行时状态、日常安排、执行记录、反馈和验收事实。
- 从当前计划移出 = `removed_from_plan_at`；软删除 = `deleted_at`，两者独立。
- 历史版本恢复只写入 Working Plan；HEAD 不变，再次提交才产生新的线性版本。
- ExecutionRecord 只有 `PENDING` 与 `CONFIRMED` 两种状态；时间经过不会让 PENDING 自动变成未执行。
- `record_date` 是计算值：`COALESCE(actual_date, planned_date)`，不持久化冗余列。
- 单次执行达到 100% 不会自动完成 Task；Task 完成不会自动通过 Phase；Phase 通过不会自动完成 Goal。
- 无阶段 Goal 合法，而且不展示虚构阶段百分比。
- 正式版本、Task 快照和已确认执行事实由 SQLite 触发器、CHECK 与 Service 三层共同保护。

更细的字段、约束与业务规则以 `docs/03`、`docs/04`、`docs/06` 为准。实现中为冻结待决项作出的选择、新增的内部表和补充契约见 [docs/14-实现说明与契约补充.md](<docs/14-实现说明与契约补充.md>)。

## API 概览

所有业务接口使用 `/api/v1`，JSON 字段 camelCase，数据库字段 snake_case；成功与错误均采用统一信封，并带 `meta.requestId`。

```json
{
  "success": true,
  "data": {},
  "meta": { "requestId": "..." }
}
```

```json
{
  "success": false,
  "error": {
    "code": "BUSINESS_RULE_VIOLATION",
    "message": "面向用户的中文说明",
    "details": [{ "path": "plannedDate", "message": "..." }]
  },
  "meta": { "requestId": "..." }
}
```

主要资源：

| 范围 | 路径 |
| --- | --- |
| 健康检查 | `GET /api/v1/health` |
| Goals | `POST/GET /goals`、`GET /goals/:goalId`、`GET /goals/:goalId/overview`、`PATCH /goals/:goalId/runtime`、`POST /goals/:goalId/actions`、`DELETE /goals/:goalId`、`POST /goals/:goalId/restore` |
| Working Plan | `GET/PUT /goals/:goalId/working-plan`、`POST .../validate`、`POST .../commit`、`POST .../restore`、`GET .../diff` |
| PlanVersion | `GET /goals/:goalId/plan-versions`、`GET /plan-versions/:versionId`、`GET /plan-versions/:versionId/snapshot` |
| AI 手动交换 | `GET /ai/scenes`、`POST /goals/:goalId/ai/exchanges`、`POST .../ai/import`、`GET .../ai/drafts`、`GET/PATCH .../ai/drafts/:draftId`、`POST .../discard`、`POST .../apply` |
| WorkPlan 全量审阅 | `GET /goals/:goalId/workplan-review`、`POST .../workplan-review/prompt`、`POST .../workplan-review/import` |
| Phases | `GET /goals/:goalId/phases`、`GET/PATCH/DELETE /phases/:phaseId`、`POST /phases/:phaseId/actions`、`POST/GET .../acceptance(s)`、`POST .../restore` |
| Tasks | `GET /tasks`、`GET /goals/:goalId/tasks`、`GET /tasks/:taskId`、`PATCH .../runtime`、`POST .../actions`、`PUT .../schedule`、`DELETE`、`POST .../restore` |
| Schedule | `GET /schedule?date=YYYY-MM-DD` |
| Execution Records | `GET /execution-records`、`GET /execution-records/:recordId`、`POST .../:recordId/confirm`、`POST .../batch-confirm`、`POST /tasks/:taskId/execution-records/manual`、`DELETE`、`POST .../restore` |
| Feedback | `POST/GET /feedback`、`GET/PATCH/DELETE /feedback/:feedbackId`、`POST .../restore` |
| Goal Acceptance | `POST/GET /goals/:goalId/acceptance(s)` |
| Settings | `GET/PATCH /settings`、`GET/PUT /settings/time-zone` |
| Backups | `POST/GET /backups`、`GET /backups/:backupId/download`、`POST /backups/validate`、`POST /backups/restore` |

以下是实现时必须了解的补充约定（完整解释在 docs/14）：

- 更新 Working Plan 需要同时带 `baseVersionId` 和 `expectedRevision`，或带 `If-Match: <ETag>`。GET Working Plan 返回 `revision`、`etag` 与响应头 `ETag` / `X-Workspace-Revision`。
- 创建日常安排需要 `Idempotency-Key` 请求头。相同键 + 相同 Task / 相同请求体返回原记录（`replayed: true`）；相同键不同请求返回 `409 IDEMPOTENCY_KEY_CONFLICT`。
- 新计划对象在 Working Plan 中使用草稿身份；**正式提交时由服务端为新增 Phase / Task 分配正式 UUIDv7**，并重写快照、依赖与环境关联中的引用。已有对象 ID 保持稳定。
- 单个 Goal 进入待验收的额外业务命令是 `POST /goals/:goalId/actions`，`action: "REQUEST_ACCEPTANCE"`。这是对 docs/07 只列生命周期动作的必要补充，使 GoalAcceptance FAIL 返回 ACTIVE 后可以再次申请验收。
- 阶段重新打开通过 Working Plan 提交的 `reopenPhaseIds` 原子生效；一次提交最多重开一个阶段，避免多个重开范围重叠。
- 手动补录和批量确认的 block 规则：0% 缺 blocker 返回 `BUSINESS_RULE_VIOLATION` (422)；批量中任意一条失败整批回滚。

## 本地安全

- 默认且强制只允许绑定回环地址（`127.0.0.1` / `::1` / `localhost`）；不会默认监听 `0.0.0.0`。
- 所有请求校验 `Host`；浏览器发送的 `Origin` 必须是受控本地来源；`Sec-Fetch-Site: cross-site` 被拒绝；不使用通配 CORS。
- 有正文的写请求只接受 `application/json`（备份上传额外接受 `multipart/form-data`）；坏 JSON、过大正文、错误媒体类型返回统一错误。
- JSON 正文 1 MiB 上限；备份上传 100 MiB 上限；应用不使用 `trustProxy`。
- 关闭请求日志；错误不返回 SQL、绝对数据库路径、堆栈或请求体。
- 备份 / 恢复仅通过受控后端执行，前端不能直接读写 SQLite，下载只接受经过校验的 UUID 备份标识。
- 恢复前先创建当前数据的安全备份；恢复在同一目录暂存、复制、校验并受控替换；失败时回滚原数据库并尝试重新打开、验证。

## 数据迁移与备份

- 迁移文件位于 [apps/server/drizzle](<apps/server/drizzle>)，纳入 Git；生产构建时会复制到 `dist/drizzle` 一起发布。
- 启动时 Drizzle migrator 自动应用未执行迁移，然后检查 `PRAGMA integrity_check`、`foreign_key_check`、`user_version` 和核心表集合。Schema 不兼容或数据损坏时拒绝继续业务写入。
- SQLite 使用 `foreign_keys=ON`、`busy_timeout=5000`、`journal_mode=WAL`。
- 备份使用 better-sqlite3 `backup()`（SQLite 在线备份 API），不会简单复制主库文件而漏掉 WAL；校验包括 SQLite 文件头、`integrity_check`、`foreign_key_check`、用户版本、必要表 / 迁移表、SHA-256 与清单。
- 恢复仅接受当前 Schema 版本的有效备份；这是数据库整体恢复，不是业务 JSON 合并。

## 验证记录

本次交付已在当前工作区实际执行并通过：

```text
pnpm lint          ✅
pnpm typecheck     ✅
pnpm test          ✅ 44 server tests + 7 web tests
pnpm build         ✅
pnpm test:e2e      ✅ 5 Playwright flows (Chrome headless)
```

后端测试覆盖：Goal 创建 / V1 / Working Plan 原子性、并发冲突、正式提交与运行时保护、稳定 ID、移除 / 重新加入、历史恢复、计划校验（环 / 自依赖 / 重复 / 跨 Goal）、执行确认合法与非法组合、幂等、批量原子回滚、手动补录、日期 / 时区语义、阶段与目标验收、阶段重新打开恢复、依赖门禁、反馈、备份校验 / 篡改 / 上传 / 真实恢复、Host / Origin / 跨站 / 内容类型 / 体积 / 未知路由、WorkPlan 全量审阅提示词与审查发现导入（节点引用 / 版本基准 / 只读边界）。

端到端流程覆盖：创建目标 → 编辑与正式提交计划 → 安排 → PENDING → 确认 100% → 完成任务（不自动完成目标）→ 阶段验收 → 独立目标验收 → 反馈；版本快照 → 恢复到工作区（不改 HEAD）→ 再次提交新版本；同 Task 跨日期批量确认 + 手动补录；移动端五项导航与无横向溢出；设置时区校验、备份创建与校验。

## 常见问题

**端口被占用怎么办？**

生产服务会明确报告启动失败，不会静默换随机端口或绑定外网。设置 `ACTIONOS_PORT` 并同时调整 Vite 代理目标后启动；开发代理目标目前位于 `apps/web/vite.config.ts`。

**数据在哪里？**

默认在用户应用数据目录（Windows 为 `%LOCALAPPDATA%\ActionOS`）；设置页会显示当前数据目录。也可用 `ACTIONOS_DATA_DIR` 指定独立目录。

**如何升级数据库结构？**

修改 `apps/server/src/db/schema.ts` 后运行 `pnpm db:generate` 生成新迁移，不要编辑已应用的旧迁移。新增不兼容 JSON Schema 时应同时提供数据迁移和应用层升级策略。

**为什么不支持直接“回退版本”？**

因为已经发布的历史 PlanVersion 是不可覆盖事实。ActionOS 只允许将历史快照复制进 Working Plan，由用户重新审阅并提交，产生新的线性版本；HEAD 不会直接回退。

**为什么“删除”之后数据还在？**

ActionOS 区分软删除（`deleted_at`）、从当前计划移除（`removed_from_plan_at`）和终止（生命周期状态 `TERMINATED`）。执行事实、反馈、快照与验收历史不会被物理级联删除；默认查询会排除已软删除或已移出当前计划的实体，因此界面可能不再显示它们。

**AI 必须配置吗？**

不需要。核心业务完全离线可用，不依赖 AI API Key、外部网络、账号或云服务。AI 数据交互不在 MVP 中。

## 许可

见仓库根目录 [LICENSE](<LICENSE>)。
