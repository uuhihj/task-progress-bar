# Changelog

All notable changes to this project will be documented in this file.

## [0.4.5] - 2026-12-17

- 「关闭此条」只移除正在查看的这一轮，刷新后仍有效。可撤销；同一会话下次工作自动显示。右上角的全局隐藏改用「隐藏全部」标明范围。
- 逐条判断上报是否中断。过期或等确认时停表，终止后旧进度不再冒充运行中；隔夜锁定不会遮住新任务。
- 一次请求只生成一份任务列表；坏文件各自保留 2 秒读数。合并进度计算，修复同一任务改变阶段、动作或等待原因后文字不刷新的问题。

## [0.4.4] - 2026-12-03

### Changed
- **任务列表默认收起成「N 个任务 ▸」**：以前多个任务会横排成一长条标签，任务越多面板越宽（上限 56vw，1080p 屏约 1075px，超过只能左右拖着看），挡视野。现在默认只显示你正在看的那个任务，标题行下方一个「N 个任务 ▸」，点开才列出全部，再点「收起 ▴」回去。**面板宽度从此恒定，任务再多也不变宽。**
- **面板宽度上限 56vw → min(38vw, 560px)**，1080p 屏上从约 1075px 收到约 560px。
- **标签栏从「横排滚动」改成「两行自动换行 + 限高 76px」**，字号 13px→12px、内边距收窄，展开列表时也不会一下撑满屏。

### Added
- 回归测试 T14/T15/T16（多任务默认收起 / 点开展开 / 再点收起）。

## [0.4.3] - 2026-11-08

### Fixed
- **多会话互相覆盖（A 方案：按会话分文件）**：进度文件从「全局单文件 `dsh-progress.json`」改成「每个会话一个文件 `dsh-progress/<会话id>.json`」。旧结构下所有会话共写一个文件、**谁最后写谁覆盖**——别人的任务条会突然退回按关键词猜的「自动估计」，而且连「已中断」提示都没有（因为整条记录没了，不是过期）。现在各写各的，物理上无法互相覆盖；插件同时读旧单文件做兼容（老 agent 继续可用）。
- 上报任务的 id 从固定的 `file` 改为 `file:<来源>`，多条上报不再互相顶掉（旧版全都叫 `file`，多会话时后一条盖掉前一条）。
- 同一会话若在旧文件与新目录各留一份，按会话 id 去重、取较新的那条，不会显示成两个任务。
- 分文件超过 24 小时未更新自动清理，避免无限堆积。
- **修复「文件在、插件却当没读到」的 BOM 问题**：PowerShell 5.1 的 `Set-Content -Encoding UTF8` 会写 UTF-8 BOM（`efbbbf`），而 `JSON.parse` 见到 BOM 直接抛 `Unexpected token`——插件 `readTask` 吞掉异常返回 `null`，界面上就退成「阶段 1/3（自动估计）」，**而且连「已中断」提示都没有**（因为不是过期，是压根没解析成功）。现在读取时会先剥掉 BOM，`dsh-progress-baselines.json` 同样处理。

## [0.4.2] - 2026-11-07

### Changed
- **上报协议改成按步报**：从「每完成一个阶段更新」改成「每完成一个可交付小步就更新」；任何单步预计超过 60 秒的，要先在 `action` 写清「正在做什么（第 N/M 个）」再去做，`action` 不许写「处理中/排队中」这类空话。
- 协议新增 `status:"blocked"` + `issue`：遇到报错、等待用户确认、卡住不动时立即写，恢复后改回 `running`。

### Added
- **卡住状态可见**：`blocked` 以橙色显示「⏸ 卡住了 · 原因」，进度条转橙，不再被当成已结束，也不再假装倒计时。
- **中断标注**：上报超时后显示「⚠ 真实进度已中断 N 分钟」。
- **最近活动时间**：自动层显示「最近活动 N 分钟前」，用于区分「在做长步骤」和「早已卡死」。

### Fixed
- **上报超时不再整段丢弃**：旧行为是上报超 2 分钟就丢掉整条任务、退回按关键词猜的阶段模板（如「阶段 1/3 · 实现（自动估计）」），用户会把猜测当成真实进度。现在保留最后一次真实阶段与任务名，只加中断标注。
- 上报缺 `startedAt` 时不再显示成 1970 年。

## [0.4.1] - 2026-10-26

### Changed
- **npm 关键词补 `dsh-plugin`**：社区插件市场索引（如 dsh-plugin-market）靠 `keywords:dsh-plugin` 自动发现新包，之前缺这个关键词导致装不到「发现」页里。同时去掉对搜索无价值的中文关键词。

### Fixed
- **收起成小圆点后点不开**：拖动判定阈值写死 8px，而收起圆点只有 40px——点它时手指/触控板抖 10px 就会被判成"拖动"，随后的 click 被吞掉，于是怎么点都展不开。现在收起态阈值放宽到 18px，且位移在阈值内的"拖动"按点击处理（拖动超过阈值仍然生效）。新增 T10/T11 两项回归测试。

## [0.4.0] - 2026-10-25

### Changed
- **ETA 算法重做**：不再按消息字数猜总时长（实测估高 2–6 倍），改为按"已跑到第几步"查真实分位数。
- 三档优先级：待办完成度（`3/7 项`外推）> 本机在线学习 > 内置先验。
- 新增字段 `etaBasis`（todo/local/prior）、`etaP75Min`、`todoDone/todoTotal`，前端面板显示「3/7 项」。
- 已超判定改用 `min(P75, max(P50×1.8, P50+60s))`，短任务不会拖到 4 分钟才报超。

### Added
- **本机在线学习**：任务结束时把"第 N 步时还剩多久"记进 `$DSH_HOME/dsh-progress-stats.json`（上限 400 条、15 秒节流、原子写），攒够 20 条即替代内置先验。**纯本机，不联网。**

### Fixed
- 测试里写死了作者本机路径（`D:/workwork/...`），别人 clone 后跑不了 `npm test`；改用 `os.tmpdir()`。

## [0.3.0] - 2026-10-25

### Added
- **配置项**：`cordis.patch.yml` 可覆盖 `protocolHint / pollMs / doneHoldMs / doneKeepMs / maxTasks`（不写=默认，行为与 0.2.0 一致）。
- **协议注入开关**：`protocolHint: false` 可关掉每轮约 150 字的进度上报提醒，省 token。
- **本会话隐藏**：面板右上角 `×` 隐藏为 12px 淡点，点一下恢复（`–` 仍是常规收起）。
- **跟随皮肤**：颜色改为读宿主 CSS 变量，取不到才回落深色。

### Fixed
- 进度条每秒被 `innerHTML` 整块重建，CSS transition 被反复打断（现在结构不变时只更新数字与宽度）。
- 会话任务超过上限时淘汰"最早插入"的，长会话会被误删（改为淘汰"最久没活动"）。
- 进度文件被写到一半时任务条会整块消失（现在 2 秒内沿用上一次有效读数；文件被删仍立即消失）。
- 英文任务名匹配不到中文关键词表，会显示一长串原文（补了英文规则，并按单词边界截断）。

### Removed
- 删除残留的 `lib/index.js.bak-20261022`。

## [0.2.0] - 2026-10-22

### Changed
- 对外展示名定为 **鲸程**（Whale Run）；包名与仓库名保持 `dsh-progress-widget` / `task-progress-bar` 不变，避免打断已装用户。
- README 重写为面向新使用者的中文介绍：三种安装方式（npm / GitHub / 本地 link）、环境与版本要求、常见问题 FAQ、隐私说明、含子任务折叠的界面示意。
- `instructions-append.md` 更正为"已自动注入、无需手工抄"，只保留加强版可选规则。

### Added
- **子智能体任务显示（S2）**：识别子智能体会话（`header.delegationDepth > 0`）、记录父会话 id（`header.parentSession`，拿不到不硬猜），任务对象新增 `isSub` / `parentId`。
- 子任务命名走派发描述（`subagent/descriptor` 的 label），没有描述时用第一条任务正文清洗截断 24 字，不再套用 TITLE_MAP 归类名（此前多个子任务会全都叫"问题修复"，分不清）。
- 前端：标签栏默认只显示主任务；主任务行「子 N ▸」展开子任务列表（名字/已用/预计还需）；点子任务切换查看，详情带「↳ 子任务」标记与「↰ 返回父任务」；父子关联缺失时子任务单独成标签并标 `↳`；跟随最新时优先显示主任务。
- 测试：`test/subagent-tasks.test.mjs`（后端 14 项，隔离 DSH_HOME）、`test/client-subagent.test.mjs`（前端 18 项，mock DOM），`npm test` 一把跑完。

## [0.1.0] - 2026-09-02

### Added
- Task progress bar for DeepSeek Harness web (independent DOM floating widget, never touches dsh UI slots).
- **Fully event-driven task lifecycle**: task starts on your message, steps counted automatically, ends when the turn completes ("✅ 已结束" with elapsed time).
- Multi-session support: each conversation tracked independently; shows the most recently active task with an "N 个任务进行中" badge.
- Auto stage templates by task type (fix/develop/analyze/organize/plan/install...) with "~（自动估计）" marking when estimated.
- Smart task titles: keyword-mapped short names (问题修复 / 功能开发 / 问题分析 ...).
- Logical ETA estimation: message complexity × project baseline × live progress adjustment.
- Stale-task guard: agent-reported running tasks that stop updating expire automatically (triple-check: time × reported ETA × system activity) so a forgotten "done" never freezes the bar.
- Draggable (position remembered in localStorage), collapsible to a dot, idle state shows a small translucent dot.
- Per-turn protocol reminder injected into agent context (optional enhancement).
- README with full progress-file protocol for agent reporting.
