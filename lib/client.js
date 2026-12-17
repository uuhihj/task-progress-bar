// dsh-progress-widget client half: task progress bar.
// Independent DOM like dsh-sysmon — never touches dsh UI slots, cannot break the page.
window.__ModuleLoader__.load({
  id: 'dsh-progress-widget',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports

    var POLL_MS = 1000
    var DONE_HOLD_MS = 30000
    var STALE_RUNNING_MS = 30 * 60 * 1000

    var el = null
    var collapsed = false
    var idleExpanded = false
    var drag = null
    var suppressClick = false
    var lastTask = null
    var lastLive = null
    var snapshot = null
    var dismissed = []
    var undoTask = null
    var dismissKey = 'dsh-progress-dismissed'
    var fetching = false
    var timer = null
    var lastTasks = []
    var pinnedId = ''
    var lastCollapseAt = 0
    var subExpanded = false
    // 任务列表默认收起：任务一多，横排标签会把面板撑到半个屏幕宽，挡视野。
    // 收起后只显示「N 个任务 ▸」，面板宽度恒定。
    var tabsExpanded = false
    var hidden = false      // 本会话彻底隐藏（只留一个几乎看不见的小点，点它恢复）
    var lastSig = ''        // 上次渲染的结构签名：签名不变时只更新数字，不重建 DOM

    // 只关闭这一轮。标题、状态、上报时间会变；文件独立展示时还会多出 file: 前缀。
    function taskKey(t) {
      return String(t.id || t.task || '').replace(/^file:/, '') + '@' + (t.startedAt || 0)
    }
    function runKeys(t) {
      var keys = [taskKey(t)]
      if (t.reportedStart && t.reportedStart !== t.startedAt) keys.push(taskKey({ id: t.id, startedAt: t.reportedStart }))
      return keys
    }
    function matchesRun(group, t) {
      return Array.isArray(group) && runKeys(t).some(key => group.includes(key))
    }
    function saveDismissed() {
      dismissed = dismissed.slice(-64)
      try { localStorage.setItem(dismissKey, JSON.stringify(dismissed)) } catch (err) {}
      idleExpanded = false
      subExpanded = false
      refreshView()
    }
    function refreshView() {
      if (!snapshot) return
      var tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : []
      var closed = new Map()
      function visible(t) {
        if (!t || taskStale(t)) return false
        var group = dismissed.find(keys => matchesRun(keys, t))
        if (!group) return true
        closed.set(group, t)
        return false
      }
      lastTasks = tasks.filter(visible)
      lastTask = visible(snapshot.task) ? snapshot.task : null
      undoTask = closed.get(dismissed.findLast(function (key) { return closed.has(key) }))
      // 有明确的任务时不再回退到笼统的「工作中」。
      lastLive = tasks.length || snapshot.task ? null : snapshot.live
      render()
    }
    function undoButton() {
      return undoTask ? '<button type="button" class="dpg-btn dpg-undo" title="重新显示：' + esc(undoTask.task) + '">撤销关闭</button>' : ''
    }

    function fmtDur(ms) {
      if (!ms || ms < 0) return '--'
      var s = Math.floor(ms / 1000)
      if (s < 60) return s + ' 秒'
      var m = Math.floor(s / 60)
      if (m < 60) return m + ' 分 ' + (s % 60) + ' 秒'
      var h = Math.floor(m / 60)
      return h + ' 时 ' + (m % 60) + ' 分'
    }
    function fmtEta(etaMin) {
      if (etaMin == null || !isFinite(Number(etaMin))) return '--'
      var n = Number(etaMin)
      if (n < 1) return '<1 分钟'
      if (n < 60) return '约 ' + Math.round(n) + ' 分钟'
      return '约 ' + (n / 60).toFixed(1) + ' 小时'
    }
    // 剩余时间文案（秒级倒计时；为负显示"已超预估"，橙色）
    function etaText(t) {
      if (t.staleReport || t.status === 'blocked') return '计时已暂停'
      if (t.etaAnchorAt && isFinite(Number(t.etaAnchorMin))) {
        var remainMs = Number(t.etaAnchorMin) * 60000 - (Date.now() - Number(t.etaAnchorAt))
        if (remainMs > 0) return '预计还需 ' + fmtDur(remainMs)
        return '<span style="color:#f59e0b">已超预估 ' + fmtDur(-remainMs) + '</span>'
      }
      return '预计还需 ' + fmtEta(t.etaMin)
    }
    // 向上找带指定 class 的祖先（兼容 mock 无 closest 的环境）
    function closestOf(node, cls) {
      try {
        var n = node
        var want = String(cls).replace(/^\./, '')
        while (n) {
          if (n.className && String(n.className).split(/\s+/).indexOf(want) >= 0) return n
          if (typeof n.closest === 'function') { var r = n.closest(cls); if (r) return r }
          n = n.parentNode
        }
      } catch (err) {}
      return null
    }
    // 从点击目标往上找 data-task-id（'' = 跟随最新；null = 不是列表行）
    // 拖动判定阈值：展开态面板 >8px 才算拖；收起态圆点只有 40px，手指/触控板
    // 点它时很容易抖 10px，若沿用 8px 会被误判成拖动、把随后的 click 吞掉 → 表现为"收起点不开"。
    var DRAG_TOL = 8
    var DRAG_TOL_COLLAPSED = 18
    function dragTolerance(isCollapsed) { return isCollapsed ? DRAG_TOL_COLLAPSED : DRAG_TOL }
    function shouldSuppressClick(moved, dist2, isCollapsed) {
      var tol = dragTolerance(isCollapsed)
      return !!moved && dist2 > tol * tol
    }
    function itemIdFromEvent(e) {
      var node = e && e.target
      while (node) {
        if (typeof node.getAttribute === 'function') {
          var v = node.getAttribute('data-task-id')
          if (v !== null && v !== undefined) return v
        }
        node = node.parentNode
      }
      return null
    }
    function indexOfTask(id) {
      for (var i = 0; i < lastTasks.length; i++) if (lastTasks[i] && lastTasks[i].id === id) return i
      return -1
    }
    // 主任务 = 用户自己布置的任务；子智能体派出的会话（isSub）默认不占标签，保持简洁
    function mainTasks() {
      var out = []
      for (var i = 0; i < lastTasks.length; i++) if (lastTasks[i] && lastTasks[i].isSub !== true) out.push(lastTasks[i])
      return out
    }
    function subTasksOf(t) {
      var out = []
      if (!t || !t.id) return out
      for (var i = 0; i < lastTasks.length; i++) {
        var x = lastTasks[i]
        if (x && x.isSub === true && x.parentId === t.id) out.push(x)
      }
      return out
    }
    // 父子关联拿不到（父任务已结束/不在列表里）的子任务：单独成标签并标"↳ 子"（不猜测归属）
    function isOrphanSub(t) {
      return !!t && t.isSub === true && !(t.parentId && indexOfTask(t.parentId) >= 0)
    }
    function elapsedText(t) {
      var paused = t.staleReport || t.status === 'blocked'
      var at = paused ? Number(t.reportedAt || t.updatedAt) : Date.now()
      return '已用 ' + fmtDur(at - Number(t.startedAt || at))
    }
    function timeText(t) {
      var start = Number(t.startedAt)
      var sd = new Date(start)
      var clock = start > 0 ? ' · 开始 ' + ('0' + sd.getHours()).slice(-2) + ':' + ('0' + sd.getMinutes()).slice(-2) : ''
      return elapsedText(t) + ' · ' + etaText(t) + clock
    }
    function visibleTabs(cur) {
      var list = mainTasks()
      for (var i = 0; i < lastTasks.length; i++) if (isOrphanSub(lastTasks[i])) list.push(lastTasks[i])
      // 正在查看的子任务也占一个标签，用户一眼知道自己停在哪
      if (cur && cur.isSub === true && list.indexOf(cur) < 0) list.push(cur)
      return list
    }
    function savePin() {
      try { localStorage.setItem('dsh-progress-pinned', pinnedId) } catch (err) {}
    }
    function setPinned(id) {
      pinnedId = String(id == null ? '' : id)
      savePin()
      render()
    }
    // 跟随宿主皮肤：优先读 dsh 的 CSS 变量，取不到就退回原来的深色
    function palette() {
      var p = { bg: 'rgba(20,22,28,.88)', ink: '#e8e8e8', dim: '#94a3b8', line: 'rgba(255,255,255,.12)' }
      try {
        var cs = getComputedStyle(document.documentElement)
        var g = function (n) { var v = (cs.getPropertyValue(n) || '').trim(); return v || '' }
        p.bg = g('--dsw-alias-bg-layer-3') || p.bg
        p.ink = g('--dsw-alias-label-primary') || p.ink
        p.dim = g('--dsw-alias-label-secondary') || p.dim
        p.line = g('--dsw-alias-border-l2') || p.line
      } catch (err) {}
      return p
    }
    function setHidden(v) {
      hidden = !!v
      try { localStorage.setItem('dsh-progress-hidden', hidden ? '1' : '0') } catch (err) {}
      render()
    }
    function esc(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    }
    function taskStale(t) {
      if (!t) return true
      if (t.status === 'blocked') return false
      if (t.status !== 'running') return Date.now() - Number(t.endedAt || t.updatedAt) >= DONE_HOLD_MS
      var age = Date.now() - Number(t.updatedAt)
      return age > Math.max(STALE_RUNNING_MS, (Number(t.etaMin) || 0) * 90000)
    }
    function liveActive() {
      var l = lastLive
      if (!l) return false
      // idle 立即判为不活跃（回复完成即隐藏）；running 但 10 秒无活动视为卡住隐藏
      if (l.status === 'idle') return false
      if (l.status === 'running') {
        if (l.lastActivityAt && Date.now() - Number(l.lastActivityAt) > 10000) return false
        return true
      }
      return false
    }
    function statusColor(s) {
      if (s === 'done') return '#22c55e'
      if (s === 'failed') return '#ef4444'
      if (s === 'cancelled') return '#9ca3af'
      return '#4f8cff'
    }
    function statusLabel(s) {
      if (s === 'done') return '✅ 已结束'
      if (s === 'failed') return '❌ 失败'
      if (s === 'cancelled') return '⏹ 已取消'
      if (s === 'interrupted') return '⏸ 进度已中断'
      return ''
    }

    // 标题、阶段、动作、阻塞原因变化时重绘；仅数字变化时保留节点和动画。
    function renderTask(t) {
      var stages = t.stages || []
      var hasStages = stages.length > 0
      var total = hasStages ? stages.length : 1
      var cur = Math.max(0, Math.min(total - 1, Number(t.current) || 0))
      var stagePct = Math.max(0, Math.min(100, Number(t.pct) || 0))
      // 空档期缓爬（仅自动层、仅进行中）：按时间在"当前阶段内"缓慢推进，封顶 95%，让进度条持续可见地变化；
      // 真实进度信号一到就以真实值为准（取 max，只往前不倒退）。
      if (t.auto && t.status === 'running' && hasStages) {
        var perStageMs = (Number(t.etaTotalMin) || 0) * 60000 / total
        if (perStageMs > 0) {
          var stageElapsedMs = (Date.now() - Number(t.startedAt || Date.now())) - cur * perStageMs
          var creepPct = Math.max(0, Math.min(95, (stageElapsedMs / perStageMs) * 100))
          stagePct = Math.max(stagePct, creepPct)
        }
      }
      var overall
      if (t.status === 'done') overall = 100
      else if (hasStages) overall = Math.min(95, Math.round(((cur + stagePct / 100) / total) * 100))
      else overall = Math.max(0, Math.min(95, Number(t.pct) || 0)) // 自动任务：后端给的时间比例
      var tabs = visibleTabs(t)
      var kids = subTasksOf(t)
      var idleMin = t.auto && !t.staleReport && t.updatedAt ? Math.floor((Date.now() - t.updatedAt) / 60000) : 0
      var sig = JSON.stringify([taskKey(t), t.task, t.project, t.status, t.issue, t.cause, t.staleReport, t.staleMin, idleMin,
        t.isSub, t.parentId, t.todoTotal, t.todoDone, stages, cur, t.autoStage, t.action, !hasStages && t.steps,
        pinnedId, subExpanded, tabsExpanded, undoTask?.task, tabs.map(x => [x.id, x.task, x.isSub]), kids.map(x => [x.id, x.task, x.status, x.staleReport])])
      if (sig === lastSig && el.querySelector) {
        var fill = el.querySelector('.dpg-fill')
        if (fill) {
          fill.style.width = overall + '%'
          var pct = el.querySelector('.dpg-pct')
          if (pct) {
            pct.textContent = overall + '%'
            el.querySelector('.dpg-meta').innerHTML = timeText(t)
          }
          if (subExpanded) el.querySelectorAll('.dpg-submeta').forEach((node, i) => { node.innerHTML = elapsedText(kids[i]) + ' · ' + etaText(kids[i]) })
          return
        }
      }
      lastSig = sig
      var color = statusColor(t.status)
      var stageName = stages[cur] || ''
      var h = []
      h.push('<div class="dpg-row1">')
      h.push('<span class="dpg-dot" style="background:' + color + '"></span>')
      h.push('<span class="dpg-task">' + esc(t.task) + '</span>')
      if (t.isSub === true) h.push('<span class="dpg-subbadge">↳ 子任务</span>')
      // 有待办清单时优先展示"3/7 项"：这是用户最能直接理解、也最能提前预知的进度
      if (Number(t.todoTotal) > 0) h.push('<span class="dpg-proj">' + Math.floor(Number(t.todoDone) || 0) + '/' + Number(t.todoTotal) + ' 项</span>')
      if (t.project) h.push('<span class="dpg-proj">' + esc(t.project) + '</span>')
      var btns = []
      if (t.isSub === true && t.parentId && indexOfTask(t.parentId) >= 0) btns.push('<button class="dpg-btn dpg-back" data-task-id="' + esc(t.parentId) + '" title="返回父任务">↰</button>')
      if (kids.length) btns.push('<button class="dpg-btn dpg-subtoggle" title="子任务 ' + kids.length + ' 个（点开看列表）">' + kids.length + (subExpanded ? '▾' : '▸') + '</button>')
      btns.push('<button type="button" class="dpg-btn dpg-hide" title="隐藏整个面板，点小圆点恢复">隐藏全部</button>')
      btns.push('<button class="dpg-btn" title="收起">–</button>')
      h.push('<span class="dpg-right">' + btns.join('') + '</span>')
      h.push('</div>')
      var controls = undoButton() + '<button type="button" class="dpg-btn dpg-dismiss" title="仅从面板移除此条，不停止任务">关闭此条</button>'
      // 多任务：默认收起成「N 个任务 ▸」。横排标签一多会把面板撑到半屏宽，挡视野；
      // 收起后面板宽度只由当前任务标题决定，任务再多也不变宽。
      if (tabs.length > 1) {
        if (!tabsExpanded) {
          h.push('<div class="dpg-tabs-bar">')
          h.push('<span class="dpg-tabs-toggle" data-tabs-toggle="1" title="展开全部 ' + tabs.length + ' 个任务">' + tabs.length + ' 个任务 ▸</span>')
          if (pinnedId) h.push('<span class="dpg-follow" data-task-id="">跟随最新</span>')
          h.push('</div>')
        } else {
          h.push('<div class="dpg-tabs">')
          for (var ti = 0; ti < tabs.length; ti++) {
            var tt = tabs[ti]
            var tsel = tt.id === t.id ? ' dpg-tab-sel' : ''
            var pre = tt.isSub === true ? '↳ ' : (ti + 1) + '. '
            h.push('<span class="dpg-tab' + tsel + '" data-task-id="' + esc(tt.id) + '" title="' + esc(tt.task) + ' · ' + elapsedText(tt) + '">' + pre + esc(tt.task) + (pinnedId && tt.id === pinnedId ? ' 🔒' : '') + '</span>')
          }
          h.push('<span class="dpg-tabs-toggle" data-tabs-toggle="1" title="收起任务列表">收起 ▴</span>')
          if (pinnedId) h.push('<span class="dpg-follow" data-task-id="">跟随最新</span>')
          h.push('</div>')
        }
      }
      // 子任务列表：点"子 N"才展开，每条可点进去看详情
      if (subExpanded && kids.length) {
        h.push('<div class="dpg-sublist">')
        for (var ki = 0; ki < kids.length; ki++) {
          var kt = kids[ki]
          h.push('<div class="dpg-subitem" data-task-id="' + esc(kt.id) + '">' +
            '<span class="dpg-subname">↳ ' + esc(kt.task) + '</span>' +
            '<span class="dpg-submeta">' + elapsedText(kt) + ' · ' + etaText(kt) + '</span></div>')
        }
        h.push('</div>')
      }
      if (t.status === 'running' || t.status === 'blocked') {
        var isBlocked = t.status === 'blocked'
        var stageLine
        if (isBlocked) {
          // 卡住/等确认：把 issue 顶到最前面，别让用户以为它还在往前跑
          stageLine = '⏸ 卡住了' + (t.issue ? ' · ' + esc(t.issue) : '')
        } else if (hasStages) {
          stageLine = (t.autoStage ? '~' : '') + '阶段 ' + (cur + 1) + '/' + total + ' · ' + esc(stageName) + (t.autoStage ? '（自动估计）' : '')
        } else {
          stageLine = '实时跟踪' + (t.steps ? ' · 第 ' + t.steps + ' 步' : ' · 开始')
        }
        var barColor = isBlocked ? '#e6a23c' : color
        h.push('<div class="dpg-row2">')
        h.push('<span class="dpg-stage">' + stageLine + '</span>')
        h.push('<span class="dpg-pct">' + overall + '%</span>' + controls)
        h.push('</div>')
        h.push('<div class="dpg-bar"><div class="dpg-fill" style="width:' + overall + '%;background:' + barColor + '"></div></div>')
        h.push('<div class="dpg-row3">')
        if (t.action && !isBlocked) h.push('<span class="dpg-action">⚙ ' + esc(t.action) + '</span>')
        // 真实上报已断：明说中断了多久，别让"自动估计"被当成真进度
        if (t.staleReport) h.push('<span class="dpg-stale">⚠ 真实进度已中断 ' + (Number(t.staleMin) || 1) + ' 分钟</span>')
        // 自动层没有真实动作时，至少给出"多久没动静"，便于判断是长步骤还是卡死
        if (!isBlocked && idleMin >= 1) h.push('<span class="dpg-stale">最近活动 ' + idleMin + ' 分钟前</span>')
        h.push('<span class="dpg-meta">' + timeText(t) + '</span>')
        h.push('</div>')
      } else {
        var endText = statusLabel(t.status)
        if (t.status === 'failed' && t.cause) endText += ' · ' + esc(t.cause)
        h.push('<div class="dpg-row2"><span class="dpg-done">' + endText + '</span><span class="dpg-meta">用时 ' + fmtDur(Number(t.endedAt || t.updatedAt || Date.now()) - Number(t.startedAt || t.updatedAt || Date.now())) + '</span>' + controls + '</div>')
        h.push('<div class="dpg-bar"><div class="dpg-fill" style="width:' + overall + '%;background:' + color + '"></div></div>')
      }
      el.innerHTML = h.join('')
      el.className = 'dsh-progress-widget'
    }

    function renderLive() {
      var l = lastLive || {}
      var steps = l.steps || 0
      var parts = [steps > 0 ? '第 ' + steps + ' 步' : '思考中']
      if (l.startAt) parts.push('已用 ' + fmtDur(Date.now() - Number(l.startAt)))
      el.innerHTML =
        '<div class="dpg-row1">' +
        '<span class="dpg-dot dpg-pulse" style="background:#4f8cff"></span>' +
        '<span class="dpg-task">工作中</span>' +
        '<span class="dpg-right"><button class="dpg-btn" title="收起">–</button></span>' +
        '</div>' +
        '<div class="dpg-row3"><span class="dpg-action">' + parts.join(' · ') + ' · 任务阶段未声明</span></div>'
      el.className = 'dsh-progress-widget'
    }

    function effectiveTask() {
      if (pinnedId) {
        var pinned = lastTasks.find(function (t) { return t.id === pinnedId })
        if (pinned) return pinned
        pinnedId = ''
        savePin()
      }
      // 首选仍可见的主任务。关闭最后一条时不能重新显示被过滤的服务端推荐项。
      if (lastTask && !lastTask.isSub && !lastTask.staleReport) return lastTask
      return lastTasks.find(function (t) { return !t.isSub && !t.staleReport && t.id !== lastTask?.id }) ||
        lastTask || mainTasks()[0] || lastTasks[0] || null
    }

    function renderCollapsed(t, active) {
      var color = 'transparent'
      var label = ''
      if (t) {
        color = statusColor(t.status)
        if (t.status === 'running') {
          var total = (t.stages || []).length || 1
          var cur = Math.max(0, Math.min(total - 1, Number(t.current) || 0))
          label = (cur + 1) + '/' + total
        } else if (t.status === 'failed') {
          label = '!'
        } else if (t.status === 'done') {
          label = '✓'
        } else if (t.status === 'cancelled') {
          label = '×'
        }
      } else if (active) {
        color = '#4f8cff'
      }
      el.innerHTML =
        '<span class="dpg-dot" style="background:' + color + '"></span>' +
        (label ? '<span class="dpg-collapsed-label">' + label + '</span>' : '')
      el.className = 'dsh-progress-widget dpg-collapsed'
    }

    function render() {
      if (!el) return
      var t = hidden ? null : effectiveTask()
      if (collapsed || !t) lastSig = ''
      // 彻底隐藏：只留一个 12px 的淡点，点它恢复（不是死无对证）
      if (hidden) {
        el.style.display = ''
        el.className = 'dsh-progress-widget dpg-hidden'
        el.title = '点击恢复全部进度面板'
        el.innerHTML = '<span class="dpg-idle-dot"></span>'
        return
      }
      var active = liveActive()
      el.title = ''
      // 无任务且不活跃 → 空闲形态（此时收起状态无效，只显示小灰点或说明面板）
      if (!t && !active) {
        el.style.display = ''
        if (idleExpanded) {
          el.className = 'dsh-progress-widget'
          el.innerHTML =
            '<div class="dpg-row1">' +
            '<span class="dpg-dot" style="background:#64748b"></span>' +
            '<span class="dpg-task">任务进度</span>' +
            '<span class="dpg-right"><button class="dpg-btn" title="收起">–</button></span>' +
            '</div>' +
            '<div class="dpg-row3">' + (undoTask ? '<span class="dpg-task">已关闭：' + esc(undoTask.task) + '</span>' + undoButton() : '当前空闲 · 布置多步任务时自动显示进度') + '</div>'
        } else {
          el.className = 'dsh-progress-widget dpg-idle'
          el.title = undoTask ? '点击查看已关闭任务，可撤销关闭' : '查看任务进度'
          el.innerHTML = '<span class="dpg-idle-dot"></span>'
        }
        return
      }
      // 有内容（任务进行中 / 完成态 / 工作中）：收起圆点或完整展示
      el.style.display = ''
      if (collapsed) {
        renderCollapsed(t, active)
        return
      }
      if (t) {
        renderTask(t)
        return
      }
      renderLive()
    }

    function toggle() {
      var t = effectiveTask()
      var active = liveActive()
      if (!t && !active) {
        idleExpanded = !idleExpanded
        render()
        return
      }
      collapsed = !collapsed
      render()
    }

    function restartTimer() {
      if (timer) { try { clearInterval(timer) } catch (err) {} }
      timer = setInterval(fetchStatus, POLL_MS)
    }
    // 服务端下发的配置（cordis.patch.yml 里可改）优先于本地默认值
    function applyServerConfig(c) {
      if (!c || typeof c !== 'object') return
      var wantPoll = Number(c.pollMs)
      if (isFinite(wantPoll) && wantPoll >= 200 && wantPoll !== POLL_MS) { POLL_MS = wantPoll; restartTimer() }
      var wantHold = Number(c.doneHoldMs)
      if (isFinite(wantHold) && wantHold >= 1000) DONE_HOLD_MS = wantHold
    }
    function fetchStatus() {
      if (fetching) return
      fetching = true
      var root = el
      fetch('/dsh-progress/status', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
        .then(function (r) { return r.json() })
        .then(function (d) {
          if (!d || !d.ok || el !== root) return
          snapshot = d
          applyServerConfig(d.config)
          refreshView()
        })
        .catch(function () {})
        .finally(function () { fetching = false })
    }

    function savePos() {
      try {
        localStorage.setItem('dsh-progress-pos', JSON.stringify({ left: el.style.left, top: el.style.top }))
      } catch (err) {}
    }
    function restorePos() {
      try {
        var raw = localStorage.getItem('dsh-progress-pos')
        if (!raw) return false
        var pos = JSON.parse(raw)
        if (!pos || typeof pos.left !== 'string') return false
        var vw = window.innerWidth || document.documentElement.clientWidth || 1280
        var vh = window.innerHeight || document.documentElement.clientHeight || 800
        var l = parseInt(pos.left, 10) || 0
        var t = parseInt(pos.top, 10) || 0
        var w = el.offsetWidth || el.getBoundingClientRect().width || 280
        var h = el.offsetHeight || el.getBoundingClientRect().height || 40
        l = Math.max(0, Math.min(l, vw - w))
        t = Math.max(0, Math.min(t, vh - h))
        el.style.left = l + 'px'
        el.style.top = t + 'px'
        el.style.bottom = 'auto'
        el.style.transform = 'none'
        return true
      } catch (err) {
        return false
      }
    }

    function apply(ctx) {
      if (document.getElementById('dsh-progress-widget')) return
      try {
        var saved = JSON.parse(localStorage.getItem(dismissKey) || '[]')
        dismissed = Array.isArray(saved) ? saved.slice(-64) : []
      } catch (err) { dismissed = [] }
      try {
        pinnedId = localStorage.getItem('dsh-progress-pinned') || ''
        hidden = localStorage.getItem('dsh-progress-hidden') === '1'
      } catch (err) {}
      var style = document.createElement('style')
      style.textContent = [
        '#dsh-progress-widget{position:fixed;left:50%;transform:translateX(-50%);bottom:110px;z-index:2147482990;min-width:280px;max-width:min(38vw,560px);background:var(--dpg-bg,rgba(20,22,28,.88));border:1px solid var(--dpg-line,rgba(255,255,255,.12));border-radius:10px;padding:8px 12px;color:var(--dpg-ink,#e8e8e8);font:12px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;user-select:none;box-shadow:0 4px 16px rgba(0,0,0,.35);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);cursor:grab}',
        '#dsh-progress-widget:active{cursor:grabbing}',
        '#dsh-progress-widget.dpg-collapsed{min-width:0;padding:8px;border-radius:50%;width:40px;height:40px;display:flex;align-items:center;justify-content:center}',
        '#dsh-progress-widget.dpg-idle{min-width:0;padding:5px;border-radius:50%;width:16px;height:16px;display:flex;align-items:center;justify-content:center;background:rgba(20,22,28,.35);border-color:rgba(255,255,255,.15);box-shadow:none;cursor:pointer}',
        '#dsh-progress-widget.dpg-idle:hover{background:rgba(20,22,28,.7)}',
        '.dpg-idle-dot{width:6px;height:6px;border-radius:50%;background:#64748b;opacity:.7}',
        '#dsh-progress-widget.dpg-hidden{min-width:0;width:12px;height:12px;padding:0;border-radius:50%;background:rgba(20,22,28,.45);border-color:rgba(255,255,255,.10);box-shadow:none;opacity:.5;cursor:pointer}',
        '#dsh-progress-widget.dpg-hidden:hover{opacity:1}',
        '.dpg-btn.dpg-hide,.dpg-btn.dpg-dismiss,.dpg-btn.dpg-undo{font:inherit;width:auto;min-height:28px;padding:0 8px;white-space:nowrap;color:inherit;background:color-mix(in srgb,currentColor 9%,transparent)}',
        '.dpg-btn.dpg-dismiss:hover,.dpg-btn.dpg-hide:hover,.dpg-btn.dpg-undo:hover{background:color-mix(in srgb,currentColor 18%,transparent)}',
        '.dpg-btn:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
        '.dpg-row1{display:flex;align-items:center;gap:8px}',
        '.dpg-dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto}',
        '.dpg-pulse{animation:dpg-blink 1.2s ease infinite}',
        '@keyframes dpg-blink{50%{opacity:.35}}',
        '.dpg-task{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}',
        '.dpg-proj{color:#64748b;font-size:11px;white-space:nowrap;background:rgba(255,255,255,.08);border-radius:4px;padding:1px 6px}',
        '.dpg-multi{color:#f7d9a0;background:rgba(230,162,60,.18);border:1px solid rgba(230,162,60,.4)}',
        '.dpg-tabs{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;max-height:76px;overflow-y:auto;padding-bottom:2px;cursor:default}',
        '.dpg-tabs-bar{display:flex;gap:6px;margin-top:6px;align-items:center}',
        '.dpg-tabs-toggle{flex:0 0 auto;min-height:26px;line-height:18px;padding:4px 10px;border-radius:6px;background:rgba(255,255,255,.08);font-size:12px;color:#cbd5e1;cursor:pointer;white-space:nowrap}',
        '.dpg-tabs-toggle:hover{background:rgba(255,255,255,.18)}',
        '.dpg-tab{flex:0 0 auto;min-height:26px;line-height:18px;padding:4px 9px;border-radius:6px;background:rgba(255,255,255,.08);font-size:12px;cursor:pointer;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center}',
        '.dpg-tab:hover{background:rgba(255,255,255,.16)}',
        '.dpg-tab.dpg-tab-sel{background:rgba(79,140,255,.28);box-shadow:inset 0 0 0 1px rgba(79,140,255,.55)}',
        '.dpg-follow{flex:0 0 auto;min-height:28px;line-height:18px;padding:5px 10px;border-radius:6px;color:#94a3b8;font-size:12px;cursor:pointer;background:rgba(255,255,255,.05)}',
        '.dpg-right{margin-left:auto;display:flex;gap:6px}',
        '.dpg-btn{border:none;background:rgba(255,255,255,.1);color:#e8e8e8;border-radius:7px;width:26px;height:26px;line-height:24px;text-align:center;cursor:pointer;padding:0;font-size:14px}',
        '.dpg-btn:hover{background:rgba(255,255,255,.22)}',
        '.dpg-row2{display:flex;align-items:center;gap:8px;margin-top:4px}',
        '.dpg-stage{color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}',
        '.dpg-pct{font-weight:800;color:#fff}',
        '.dpg-bar{height:6px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden;margin-top:5px}',
        '.dpg-fill{height:100%;border-radius:3px;transition:width .6s ease}',
        '.dpg-row3{display:flex;gap:10px;margin-top:4px;color:#94a3b8;flex-wrap:wrap}',
        '.dpg-action{color:#94a3b8}',
        '.dpg-meta{margin-left:auto;color:#64748b;white-space:nowrap}',
        '.dpg-done{font-weight:700;color:#fff}',
        '.dpg-stale{color:#e6a23c;font-weight:700}',
        '.dpg-collapsed-label{position:absolute;font-size:12px;font-weight:800;color:#fff}',
        '.dpg-subbadge{color:#f7d9a0;background:rgba(230,162,60,.18);border:1px solid rgba(230,162,60,.4);border-radius:4px;padding:1px 6px;font-size:11px;white-space:nowrap}',
        '.dpg-btn.dpg-subtoggle{width:auto;padding:0 7px;font-weight:700;color:#cbd5e1}',
        '.dpg-sublist{display:flex;flex-direction:column;gap:4px;margin-top:6px}',
        '.dpg-subitem{display:flex;align-items:center;gap:8px;min-height:30px;padding:4px 8px;border-radius:6px;background:rgba(255,255,255,.06);cursor:pointer}',
        '.dpg-subitem:hover{background:rgba(255,255,255,.14)}',
        '.dpg-subname{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.dpg-submeta{color:#64748b;font-size:11px;white-space:nowrap}',
      ].join('\n')
      ;(document.head || document.documentElement).appendChild(style)

      el = document.createElement('div')
      el.id = 'dsh-progress-widget'
      el.style.display = 'none'
      // 皮肤变量（读不到就沿用旧深色，行为不变）
      try {
        var pal = palette()
        if (el.style && typeof el.style.setProperty === 'function') {
          el.style.setProperty('--dpg-bg', pal.bg)
          el.style.setProperty('--dpg-ink', pal.ink)
          el.style.setProperty('--dpg-dim', pal.dim)
          el.style.setProperty('--dpg-line', pal.line)
        }
      } catch (err) {}
      ;(document.body || document.documentElement).appendChild(el)
      // 恢复上次拖到的位置（没有则用默认底部居中）
      restorePos()

      el.addEventListener('pointerdown', function (e) {
        // 按钮和任务列表不是拖动区，含按钮内的图标与文字。
        if (closestOf(e.target, '.dpg-btn') || closestOf(e.target, '.dpg-tabs-toggle') || itemIdFromEvent(e) !== null) return
        if (e.button !== 0) return
        // 收起/展开状态都可拖动；点击（位移小于阈值）在 pointerup 时直接切换展开收起
        var rect = el.getBoundingClientRect()
        drag = { x: e.clientX, y: e.clientY, l: rect.left, t: rect.top, moved: false, lastX: e.clientX, lastY: e.clientY, wasCollapsed: collapsed }
        try { el.setPointerCapture(e.pointerId) } catch (err) {}
      })
      el.addEventListener('pointermove', function (e) {
        if (!drag) return
        var dx = e.clientX - drag.x
        var dy = e.clientY - drag.y
        drag.lastX = e.clientX
        drag.lastY = e.clientY
        var tol = dragTolerance(drag.wasCollapsed)
        if (!drag.moved && dx * dx + dy * dy > tol * tol) drag.moved = true
        if (drag.moved) {
          el.style.left = Math.max(0, drag.l + dx) + 'px'
          el.style.top = Math.max(0, drag.t + dy) + 'px'
          el.style.bottom = 'auto'
          el.style.transform = 'none'
        }
      })
      el.addEventListener('pointerup', function () {
        if (!drag) return
        var wasMoved = drag.moved
        var wasCollapsed = drag.wasCollapsed
        var ddx = (drag.lastX || drag.x) - drag.x
        var ddy = (drag.lastY || drag.y) - drag.y
        var dist2 = ddx * ddx + ddy * ddy
        var suppress = shouldSuppressClick(wasMoved, dist2, wasCollapsed)
        drag = null
        if (wasMoved) savePos()
        // 收起态：在 pointerup 里直接展开，不再依赖后面的 click 事件。
        // 原因是 click 可能被上一步的 suppressClick 残留吞掉、或在 Electron 里落不到元素上，
        // 一旦 click 不来，「点小圆点」就完全没有反应——这是 0.4.1 里仍然复发的原因。
        if (wasCollapsed && !suppress) {
          suppressClick = true
          setTimeout(function () { suppressClick = false }, 0)
          toggle()
          return
        }
        if (suppress) {
          // 真拖动：吞掉随后的 click，避免拖完误触发
          suppressClick = true
          setTimeout(function () { suppressClick = false }, 0)
        }
      })
      el.addEventListener('click', function (e) {
        if (suppressClick) { suppressClick = false; return }
        // 隐藏态下点那一下小点 → 恢复显示
        if (hidden) { setHidden(false); return }
        if (closestOf(e.target, '.dpg-dismiss')) {
          var current = effectiveTask()
          if (!current || e.detail > 1) return
          dismissed.push(runKeys(current))
          saveDismissed()
          return
        }
        if (closestOf(e.target, '.dpg-undo') && undoTask) {
          var restored = undoTask
          dismissed = dismissed.filter(group => !matchesRun(group, restored))
          pinnedId = restored.id || ''
          savePin()
          saveDismissed()
          return
        }
        if (closestOf(e.target, '.dpg-hide')) { setHidden(true); return }
        // "子 N ▾" 只展开/收起子任务列表，不切换查看对象（防误触）
        if (closestOf(e.target, '.dpg-tabs-toggle')) { tabsExpanded = !tabsExpanded; render(); return }
        if (closestOf(e.target, '.dpg-subtoggle')) { subExpanded = !subExpanded; render(); return }
        var itemId = itemIdFromEvent(e)
        if (itemId !== null) {
          // 点任务标签：切换并锁定；再点同项或"跟随最新"→ 解除锁定
          setPinned(itemId === '' || itemId === pinnedId ? '' : itemId)
          return
        }
        if (e.target && e.target.className === 'dpg-btn') {
          // 只有明确的收起按钮才收起（防误触）；250ms 内防连点
          if (Date.now() - lastCollapseAt > 250) { lastCollapseAt = Date.now(); toggle() }
          return
        }
        if (collapsed) { toggle(); return }                          // 收起的小圆点 → 展开
        if (!effectiveTask() && !liveActive()) { toggle(); return }   // 空闲小灰点 → 展开说明
        // 面板本体其它位置点击：不做任何事（点不精准也不会收起）
      })

      fetchStatus()
      timer = setInterval(fetchStatus, POLL_MS)
      if (typeof ctx.effect === 'function') {
        ctx.effect(function () {
          return function () {
            if (timer) clearInterval(timer)
            if (el && el.parentNode) el.parentNode.removeChild(el)
            if (style.parentNode) style.parentNode.removeChild(style)
            el = null
          }
        })
      }
    }

    exports.apply = apply
    exports.inject = []
    return module.exports
  },
})
