# Action OS Design System Master File

- **Project:** ActionOS
- **Runtime source of truth:** `apps/web/src/assets/main.css`
- **Aligned:** 2026-12-23（Phase 6）
- **Rule:** 本文件描述运行时设计系统的实际取值，仅供文档与评审使用。若本文件与 `main.css` 不一致，以 `main.css` 为准，并按变更流程同步本文件；不得以历史上自动生成的建议值覆盖运行时。

---

## 1. 基础 Token

### 1.1 颜色

| Role | Value | CSS Variable |
|------|-------|--------------|
| Primary | `#0d9488` | `--color-primary` |
| Primary strong（主按钮/链接） | `#0f766e` | `--color-primary-strong` |
| Primary dark（标题） | `#0f3d3a` | `--color-primary-dark` |
| Primary deep | `#092f2d` | `--color-primary-deep` |
| Primary soft | `#dff5ef` | `--color-primary-soft` |
| Accent / CTA | `#ea580c` | `--color-accent` |
| Accent strong | `#c2410c` | `--color-accent-strong` |
| Accent soft | `#ffedd5` | `--color-accent-soft` |
| Background | `#f2f7f4` | `--color-background` |
| Surface | `#ffffff` | `--color-surface` |
| Surface soft | `#f7fbf9` | `--color-surface-soft` |
| Foreground | `#143c37` | `--color-foreground` |
| Muted foreground | `#536661` | `--color-muted-foreground` |
| Muted | `#e8f1f4` | `--color-muted` |
| Border | `#d7e6df` | `--color-border` |
| Border strong | `#a8c9be` | `--color-border-strong` |
| Destructive | `#b91c1c` | `--color-destructive` |
| Destructive soft | `#fee2e2` | `--color-destructive-soft` |
| Warning | `#9a5a0a` | `--color-warning` |
| Warning soft | `#fef3c7` | `--color-warning-soft` |
| Info | `#0e657f` | `--color-info` |
| Info soft | `#e0f2fe` | `--color-info-soft` |
| Success | `#166534` | `--color-success` |
| Success soft | `#dcfce7` | `--color-success-soft` |
| Ring / focus | `#0d9488` | `--color-ring` |

### 1.2 语义状态 Token

Phase 6 起，状态色以以下语义变量表达；原有色板变量继续存在，不删除、不重命名。

| 语义 | 主色 | 软背景 | 边框 | 用途 |
|------|------|--------|------|------|
| Active / 进行中 | `--color-status-active` | `--color-status-active-soft` | `--color-status-active-border` | ACTIVE、IN_PROGRESS；主强调色（teal），不再使用 info 蓝 |
| Pending / 待处理 | `--color-status-pending` | `--color-status-pending-soft` | `--color-status-pending-border` | 待确认、待验收、待执行、未开始 |
| Success / 成功 | `--color-status-success` | `--color-status-success-soft` | `--color-status-success-border` | 已完成、已验收、通过、正成果 |
| Danger / 危险 | `--color-status-danger` | `--color-status-danger-soft` | `--color-status-danger-border` | 已终止、已取消、失败、已软删除 |
| Neutral / 中性 | `--color-status-neutral` | `--color-status-neutral-soft` | `--color-status-neutral-border` | 未执行、草稿、无阶段、弱化说明 |

映射规则见 `apps/web/src/shared/utils/format.ts`：

- `statusTone('ACTIVE' | 'IN_PROGRESS') === 'active'`；
- `PENDING / PENDING_ACCEPTANCE / TODO / NOT_STARTED → pending`；
- `ACCEPTED / COMPLETED / CONFIRMED / PASS → success`；
- `ON_HOLD / PAUSED → warning`；
- `TERMINATED / CANCELLED / FAIL → danger`；
- 其余 `neutral`；
- `resultTone(null) → pending`，`resultTone(0) → warning`，`resultTone('NOT_EXECUTED') → neutral`，正成果（30/60/100）→ `success`。

状态必须同时输出**文字标签**与颜色/语义 class，不允许只靠颜色表达。`.badge-active` 只用于进行中状态；`.badge-info` 保留给信息类标签（手动补录、已选数量等），不得用于 ACTIVE/IN_PROGRESS。

### 1.3 Typography

- 标题与正文：`Plus Jakarta Sans Variable`，回退 `'Microsoft YaHei', 'PingFang SC', 'Segoe UI', sans-serif`（`--font-sans`）。
- `html` 基准：16px，行高 1.55。
- 页面标题 `.page-title`：`clamp(1.7rem, 2.5vw, 2.35rem)`，字重 700，`letter-spacing: -0.04em`。
- 小节标题 `.section-title`：1.1rem，700。
- 辅助文字：`.small` 0.875rem、`.tiny` 0.78rem、`.mono` 使用系统等宽字体。

### 1.4 Spacing

| Token | Value | Usage |
|-------|-------|-------|
| `--space-xs` | `0.25rem` / 4px | 紧凑间隙、图标与文字 |
| `--space-sm` | `0.5rem` / 8px | 小间隙、节点内相关元素 |
| `--space-md` | `1rem` / 16px | 标准内边距、工具栏/节点/详情面板 |
| `--space-lg` | `1.5rem` / 24px | 区块间距 |
| `--space-xl` | `2rem` / 32px | 大区块间距 |
| `--space-2xl` | `3rem` / 48px | 页面级留白 |

新组件和被修改的 Review 工具栏、节点、详情面板使用 `--space-*`；不要求一次性替换全站历史值。

### 1.5 Radius

| Token | Value |
|-------|-------|
| `--radius-sm` | `8px` |
| `--radius-md` | `12px` |
| `--radius-lg` | `18px` |
| `--radius-xl` | `24px` |

### 1.6 Shadows

| Token | Value | Usage |
|-------|-------|-------|
| `--shadow-sm` | `0 1px 2px rgba(15, 61, 58, 0.06)` | 轻量卡片、层级节点 |
| `--shadow-md` | `0 4px 12px rgba(15, 61, 58, 0.08)` | 选中态、浮起节点 |
| `--shadow-lg` | `0 12px 30px rgba(15, 61, 58, 0.12)` | 弹层、浮层 |

仅在新增/调整处使用这些 token；不全局替换已有硬编码阴影。

---

## 2. 组件规范

### 2.1 Buttons

```css
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: 44px;
  padding: 0.6rem 1rem;
  border: 1px solid transparent;
  border-radius: 10px;
  font-weight: 650;
  font-size: 0.92rem;
  line-height: 1.2;
}

.btn-primary {
  background: var(--color-primary-strong);
  color: #fff;
}

.btn-secondary {
  background: var(--color-surface);
  color: var(--color-primary-dark);
  border-color: var(--color-border-strong);
}
```

- `.btn-sm`：36px 最小高度（移动端基础 `.btn` 恢复 44px）、0.82rem、8px 圆角。
- `.icon-button`：44×44px、10px 圆角、surface 背景与 border。
- 可点击元素必须有 `cursor: pointer`，并保留可见 `:focus-visible` 轮廓。

### 2.2 Cards

```css
.card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
}
```

- `.card-pad` 标准内边距 1.25rem；`.card-soft` 为 surface-soft 的 12px 圆角容器。
- 不因 hover 触发位移或尺寸变化；hover 只改变边框/背景等不引起布局抖动的属性。

### 2.3 Inputs

- `.input`、`.textarea`、`.select`：最小高度 44px，1px `--color-border-strong` 边框，10px 圆角，0.62rem/0.75rem 内边距。
- `:focus` 使用 primary 边框与 `0 0 0 3px rgba(13, 148, 136, 0.16)` 焦点环。
- `aria-invalid="true"` 使用 `--color-destructive` 边框色。

### 2.4 Badges

- `.badge`：inline-flex、胶囊圆角、0.74rem、700、1px 透明边框、`white-space: nowrap`。
- 语义 class：`.badge-active`、`.badge-pending`、`.badge-success`、`.badge-warning`、`.badge-danger`、`.badge-neutral`、`.badge-info`。
- 生命周期状态使用 `StatusBadge`（内部 `statusTone`）。
- 执行结果使用 `ResultBadge`：props `result: ExecutionResult | null`、可选 `label`；默认文案来自 `shortResultLabel`，tone 来自 `resultTone`。
- 状态标签必须带明确中文/结果文案，不允许颜色-only。

### 2.5 Modals

- 使用现有 `BaseModal`（标题、关闭按钮、滚动锁定、焦点管理）。
- 遮罩为半透明深色并带轻量模糊；弹窗圆角 18–24px，使用 `--shadow-lg`。
- 键盘 Esc 可关闭；保存中的弹窗会话由业务页面保持至请求结算。

### 2.6 Hierarchy（Goal / Phase / Task）

`main.css` 提供共享的层级视觉类，供正式计划树 `GoalHierarchyTree` 与 WorkPlan Review 共用：

- `.hierarchy-node`：基础卡片（surface、border、`--radius-lg`、`--shadow-sm`、过渡）。
- `.hierarchy-node--goal`：顶部 4px `--color-primary-strong` 强调。
- `.hierarchy-node--phase`：左侧 4px `--color-primary` 强调。
- `.hierarchy-node--task`：左侧 4px `--color-accent` 强调、`--radius-md`。
- `.hierarchy-node.selected`：primary-strong 边框 + `0 0 0 3px rgba(13, 148, 136, 0.28)` 焦点环 + `--shadow-md`。选中不能只靠颜色，同时使用 `aria-pressed` / `aria-current` 或可访问名称。
- `.hierarchy-kind`（配 `--goal` / `--phase` / `--task` / `--unphased`）：节点类型 chip。Goal 为深青底白字、Phase 为浅青底、Task 为浅橙底；必须始终保留可见的类型文字（Goal / Phase / Task / 无阶段）。
- `.finding-chip`（含 `.compact` 与 `.severity-high|medium|low`）：Review AI 审查发现 chip，列表与图形视图共用。

两种视图不共享数据源：正式目标详情读当前正式/运行时数据；Review 读 Working Plan 草稿，并且只有 `overview` 中存在的运行时节点才提供详情跳转，草稿节点不生成死链。

### 2.7 Utilities

- `.back-link`：轻量返回链接（muted 颜色、inline-flex、对齐起始）。
- `.editor-topline` / `.editor-actions`：页面顶部返回与操作区的通用排布。
- `.spin`：加载图标旋转动画，受 `prefers-reduced-motion` 降级。
- `.page` 不再播放入场动画（2026-12-23 Phase 6 移除 `page-in`），避免页面切换时产生布局位移并保持可访问性稳定。

---

## 3. 响应式与可访问性

- 主要断点：`1050px`（网格/双栏收敛）、`720px`（表单/卡片单列）、Review 的 `1100px`（详情面板下移）与 `640px`（工具栏取消 sticky、图形画布 68vh、小屏默认列表视图）。
- WorkPlan Review：工具栏提供「图形视图 / 列表视图」切换（`aria-pressed`）；≤640px 初始默认列表视图，用户可切回图形视图；图形视图保留缩放/滚动，列表视图不绘制依赖箭头，任务的前置依赖来自真实 `taskDependencies` 的只读文本。
- 所有页面在 320/390px 下无文档级横向溢出；可交互控件触控区域≥44px。
- 焦点状态必须可见；键盘可操作折叠、选择、详情与弹窗。
- `prefers-reduced-motion: reduce` 时动画/过渡降至 0.01ms。

---

## 4. Anti-Patterns

- ❌ 用表情符号当图标（使用 Lucide 等 SVG 图标）。
- ❌ 可点击元素缺少 `cursor: pointer`。
- ❌ hover 引起位移/尺寸变化导致布局抖动。
- ❌ 低对比度文字（< 4.5:1）。
- ❌ 仅用颜色表达状态、选中或结果。
- ❌ 焦点状态不可见。
- ❌ 用历史自动生成的颜色/按钮建议覆盖 `main.css` 运行时值。

---

## 5. Pre-Delivery Checklist

- [ ] 状态标签同时有文字与语义色；ACTIVE/IN_PROGRESS 使用 `badge-active`，`.badge-info` 未被误用。
- [ ] 执行结果使用 `ResultBadge` / `resultTone`；0% 为 warning、NOT_EXECUTED 为 neutral、待确认为 pending、正成果为 success。
- [ ] 层级节点使用 `.hierarchy-node*` / `.hierarchy-kind*`，选中态有清晰 ring 并可识别。
- [ ] Review 桌面默认图形视图；小屏默认列表视图且可切换；草稿节点无死链。
- [ ] 所有图标使用 Lucide SVG；无 emoji 图标。
- [ ] 可交互元素有 hover、focus-visible 与 cursor 状态。
- [ ] 文本对比度≥4.5:1；颜色不是唯一信息通道。
- [ ] 320/390/768/1024/1440px 无横向溢出。
- [ ] `prefers-reduced-motion` 生效；页面入场动画已移除。
- [ ] 本文件与 `apps/web/src/assets/main.css` 的运行时值一致。
