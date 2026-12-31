# Fluxa

> A Cloudflare-native Internal Developer Platform (IDP) for self-service releases, workflow governance, and environment configuration management.

Fluxa 是一个基于 TypeScript 全栈构建的云原生内部开发者平台（IDP），可运行于 **Cloudflare Workers + D1**（也支持单容器 Docker 部署），提供自助式发布管理、可视化审批流编排、环境变量发布、冲突检测与细粒度 RBAC 权限控制。

## 架构概览

```text
fluxa/
├── packages/
│   ├── shared/      # Zod schemas, scoped RBAC, JSON Rule DSL, conflict checks, env inheritance
│   ├── db/          # Drizzle ORM schema (Cloudflare D1 / SQLite) + demo seed data
│   └── providers/   # Pluggable Repo / Deploy / Notifier interfaces + Simulated / GitHub / Webhook adapters
└── apps/
    ├── api/         # Cloudflare Workers + Hono API (persisted in D1 app_state)
    └── web/         # Vite + React 19 SPA (hosted on Workers Static Assets)
```

## 项目亮点

1. **Cloudflare 原生 & 单一 D1 持久化**：完全基于 Workers + Hono + D1 运行，无需维护常驻服务器；状态通过 D1 `app_state` 持久化并在多 isolate 间按 `updated_at` 同步，降低存储成本（无需依赖 R2）。同时也提供单容器 Docker 部署方案。
2. **可视化自上而下 Workflow 引擎**：参考 Jira 风格的从上到下流程图，支持节点拖拽、自动布局、查看与编辑状态/连线、权限守卫规则（零 `eval` JSON Rule DSL）、状态级 `onEnterActions` 与连线级 `actions`（`deploy`、`rollback`、`notify`、`assign`），以及可配置的冲突检测规则。
3. **双发布工作流**：
   - **Golden Path Release (`wf-golden-path`)**：支持多服务版本发布，`draft → conflict_check → staging_deploying → qa_review → pending_approval → prod_deploying → released`，并在 Staging/Prod 发布完成后自动流转。
   - **Environment Variables Release (`wf-env-vars`)**：面向单服务的环境变量发布，按 Staging/Production 进行增删改，合法性校验通过后随服务版本同步部署。
4. **跨工作流自动冲突检测**：发布进入 `conflict_check` 节点后自动执行检测脚本（重复服务检查、版本防降级、跨工单同服务并发阻塞），通过后自动进入 `staging_deploying`，失败则转入 `conflict` 并在详情页展示原因。
5. **Jira 风格工单交互与全流程可追溯**：
   - 详情页右侧 `Operations` 蓝底状态下拉菜单，仅展示当前角色有权限执行的 transition，点击即自动流转。
   - 所有 workflow 内置 `terminated`（人工终止）状态，仅 reporter 可从任意状态终止。
   - 内置 `retry_staging` 支持在 `qa_review` / `failed` 状态重试 Staging 部署。
   - 部署记录展示执行时间（`Executed At`）与耗时（`Duration`），并模拟实际发布延时；同时完整记录工单变更 `Activity Log`。
6. **URL 可分享路由与高效筛选导出**：借鉴 Next.js 的 URL 路由模式，每个页面及工单详情均有独立地址；Releases 列表支持多条件弹窗筛选（状态、环境、工作流、时间范围、创建人、处理人等）、筛选条件标签展示及按筛选结果导出 **CSV**。
7. **作用域 RBAC 治理与安全加密**：支持 `admin`、`tech_leader`、`qa` 等角色及自定义角色 CRUD（弹窗创建/编辑），基于通配符与资源作用域（`*`、`system:*`、`service:deploy` 等）做权限匹配；环境变量敏感值使用 Web Crypto AES-GCM 加密存储。

## 使用说明

### 1. 角色与菜单权限

进入系统右上角可切换演示身份（Persona），不同角色可见页面不同：

- **admin**：可访问 `Statistics`、`Service Catalog`、`Releases`、`Workflows`、`Audit & RBAC`。
- **tech_leader**：可访问 `Statistics`、`Service Catalog`、`Releases`。
- **qa**：可访问 `Releases`（不可创建发布单，可审批 QA 节点）。
- **普通用户**：仅可见 `Releases`，左侧菜单自动隐藏。

> 可通过左上角菜单按钮随时展开或收起侧边栏。

### 2. 发布管理（Releases）

- **筛选与导出**：点击 `Filter` 按钮打开多条件筛选弹窗（支持 `Custom range` 自定义起止时间），应用后顶部会显示当前筛选条件标签，并出现 `Clear Filters` 与 `Export CSV` 按钮。
- **创建发布单**：点击 `+ Create Release` 跳转独立创建页：
  - 选择 `Golden Path Release`：填写标题、选择系统、通过级联选择器选择服务与目标版本，填写 `ccTo` 与变更详情；提交时自动校验重复服务等合法性规则。
  - 选择 `Environment Variables Release`：选择单个服务及版本，在 Staging / Production 下对环境变量进行增删改（至少需包含一项变更），提交后随服务版本同步发布。
- **查看与流转工单**：点击任意工单进入详情页，右侧 `Operations` 下拉菜单会按当前用户权限过滤可执行操作；点击 `Activity Log` 标签页可查看从创建开始的完整变动记录。

### 3. Service Catalog

页面拆分为三个子标签页，所有新建操作均通过弹窗完成：

- **Systems**：管理项目/系统（code、名称、负责人、环境、Slack 通知组），支持关键词搜索；点击某系统的服务数按钮可跳转至 `Services & Git Repositories` 并自动按该系统过滤。
- **Services & Git Repositories**：支持按系统筛选与关键词搜索，点击 `List Tags` 可在弹窗中查看 Git 标签。
- **Environments**：管理 K8s / VM 运行环境配置及审批要求。

### 4. Workflows（仅 admin）

- 通过顶部下拉框选择要查看/编辑的 workflow（默认选中第一个）。
- 点击流程图节点可编辑名称、分类与 **`On-Enter Actions`（JSON 数组）**；点击连线标签可编辑流转条件、`Guard Rule` 与 **`Actions`（JSON 数组）**。
- 可在冲突检测配置区开关并编辑规则 JSON（防重复服务、防降级、早于当前单的同服务阻塞）。

### 5. Audit & RBAC（仅 admin）

- 在 `RBAC Roles & Permissions` 页面点击 `+ Create Role` 弹窗新增自定义角色，或点击表格操作列的 `Edit` / `Delete` 进行维护（内置角色不可删除，被系统成员引用的角色无法删除）。

## 开发步骤

### 环境要求

- Node.js `>= 22.18.0`
- pnpm `>= 10`（项目 `packageManager` 为 `pnpm@12.21.0`）

### 1. 安装依赖

```bash
pnpm install
```

### 2. 本地启动前后端开发服务

分别在两个终端运行：

```bash
# 启动 API 服务（apps/api）
pnpm dev:api

# 启动前端 SPA（apps/web）
pnpm dev:web
```

### 3. 类型检查、测试与构建

```bash
pnpm typecheck
pnpm test
pnpm build
```

如需单独校验或构建某个包：

```bash
pnpm --filter @fluxa/api typecheck
pnpm --filter @fluxa/api test
pnpm --filter @fluxa/web typecheck
pnpm --filter @fluxa/web build
```

### 4. 数据库 Schema 生成

```bash
pnpm db:generate
```

### 5. 部署

#### 方式 A：Cloudflare Workers（推荐）

仓库已与 Cloudflare Workers Builds 关联，向 `main` 分支推送代码后将自动构建并部署。首次配置需在 Cloudflare 中绑定 D1 数据库（`env.DB`）并确保存在 `app_state` 表。

#### 方式 B：VPS Docker 单容器部署

```bash
cp .env.example .env
docker compose up -d --build
```

容器会在端口 `3000` 同时提供 Vite 构建后的 SPA 与 Hono `/api/*` 接口，数据持久化在 `fluxa_data` 卷（`/data`）。
