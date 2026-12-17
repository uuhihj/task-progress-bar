// S2: 前端子任务折叠/展开/切换/返回父任务（mock 浏览器环境，不加载真实页面）
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

class MockEl {
  constructor(tag) {
    this.tagName = tag
    this.style = {}
    this.children = []
    this.listeners = {}
    this.className = ''
    this.id = ''
    this.parentNode = null
    this.offsetWidth = 280
    this._innerHTML = ''
  }
  set innerHTML(v) { this._innerHTML = v }
  get innerHTML() { return this._innerHTML }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1) }
  addEventListener(type, fn) { this.listeners[type] = fn }
  getBoundingClientRect() { return { left: 100, top: 100, width: 280, height: 44 } }
  setPointerCapture() {}
  closest() { return null }
}
const els = {}
const documentMock = {
  getElementById: (id) => els[id] || null,
  createElement: (tag) => new MockEl(tag),
  body: new MockEl('body'),
  head: new MockEl('head'),
  documentElement: new MockEl('html'),
}
const storage = {}
global.window = { __ModuleLoader__: { load: (spec) => { capturedSpec = spec } }, innerWidth: 1920, innerHeight: 1080, addEventListener: () => {} }
let capturedSpec = null
global.document = documentMock
global.localStorage = {
  getItem: (k) => (k in storage ? storage[k] : null),
  setItem: (k, v) => { storage[k] = String(v) },
}
let fetchQueue = []
global.fetch = async () => {
  const resp = fetchQueue.shift()
  if (resp === undefined) return { json: async () => ({ ok: false, task: null, live: {} }) }
  return { json: async () => resp }
}
let poll
global.setInterval = (fn) => { poll = fn; return 1 }
global.clearInterval = () => {}

let spec = null
global.window.__ModuleLoader__.load = (s) => { spec = s }
eval(src)
const clientExports = spec.factory(() => {})
const apply = clientExports.apply

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log('OK   ' + name) } else { fail++; console.log('FAIL ' + name + ' | ' + String(detail || '')) }
}
function applyFresh() {
  for (const k of Object.keys(els)) delete els[k]
  documentMock.body.children = []
  documentMock.head.children = []
  apply({ effect: () => () => {} })
  return documentMock.body.children.find((c) => c.id === 'dsh-progress-widget') || null
}
const tick = () => new Promise((r) => setTimeout(r, 10))
const now = Date.now()
function task(over) {
  return Object.assign({
    task: '功能开发', project: 'proj', stages: ['实现', '验证', '收尾'], current: 0, pct: 10, action: '写代码',
    etaMin: 5, status: 'running', auto: true, autoStage: true, steps: 2,
    startedAt: now - 60000, updatedAt: now - 1000, etaAnchorAt: now - 1000, etaAnchorMin: 5, etaTotalMin: 12,
  }, over)
}
const payload = () => ({
  ok: true,
  task: task({ id: 'session-main' }),
  tasks: [
    task({ id: 'session-main' }),
    task({ id: 'sub-a', task: '审计 D 盘散落残留', isSub: true, parentId: 'session-main', startedAt: now - 30000, updatedAt: now - 500, etaAnchorAt: now - 500, etaAnchorMin: 3 }),
    task({ id: 'sub-b', task: '跑一遍后端用例', isSub: true, parentId: 'session-main', startedAt: now - 20000, updatedAt: now - 400, etaAnchorAt: now - 400, etaAnchorMin: 2 }),
  ],
  live: { status: 'running', steps: 3, startAt: now - 60000, lastActivityAt: now },
  activeCount: 3,
})
const target = (cls, id) => ({
  className: cls,
  getAttribute: (k) => (k === 'data-task-id' ? id : null),
})

// T1: 默认只显示主任务，子任务不铺开
fetchQueue = [payload()]
let el = applyFresh()
await tick()
check('T1 默认显示主任务', el._innerHTML.indexOf('功能开发') >= 0 && el._innerHTML.indexOf('审计 D 盘散落残留') < 0, el._innerHTML.slice(0, 160))
check('T1 子任务默认折叠(无列表)', el._innerHTML.indexOf('dpg-sublist') < 0, el._innerHTML.slice(0, 160))
check('T1 主任务行有"子 2"折叠按钮', el._innerHTML.indexOf('dpg-subtoggle') >= 0 && el._innerHTML.indexOf('2▸') >= 0, el._innerHTML.slice(0, 200))
check('T1 子任务不占标签栏(只有一个主任务时无标签栏)', el._innerHTML.indexOf('dpg-tabs') < 0, el._innerHTML.slice(0, 200))

// T2: 点"子 2 ▸" → 展开子任务列表（名字/已用/预计还需）
el.listeners.click({ target: target('dpg-btn dpg-subtoggle', null) })
await tick()
check('T2 点开显示子任务列表', el._innerHTML.indexOf('dpg-sublist') >= 0, el._innerHTML.slice(0, 200))
check('T2 列表含两条子任务名', el._innerHTML.indexOf('↳ 审计 D 盘散落残留') >= 0 && el._innerHTML.indexOf('↳ 跑一遍后端用例') >= 0, el._innerHTML.slice(0, 400))
check('T2 每条带已用/预计还需', el._innerHTML.indexOf('已用') >= 0 && el._innerHTML.indexOf('预计还需') >= 0, el._innerHTML.slice(0, 400))
check('T2 展开后按钮变 ▾', el._innerHTML.indexOf('2▾') >= 0, el._innerHTML.slice(0, 200))

// T3: 点子任务 → 切到子任务详情（带 ↳ 子任务标记 + 返回父任务）
el.listeners.click({ target: target('dpg-subitem', 'sub-a') })
await tick()
check('T3 点子任务切到子任务详情', el._innerHTML.indexOf('dpg-task">审计 D 盘散落残留') >= 0 && el._innerHTML.indexOf('dpg-task">功能开发') < 0, el._innerHTML.slice(0, 300))
check('T3 子任务详情带"↳ 子任务"标记', el._innerHTML.indexOf('↳ 子任务') >= 0, el._innerHTML.slice(0, 300))
check('T3 子任务详情带"返回父任务"按钮', el._innerHTML.indexOf('dpg-back') >= 0, el._innerHTML.slice(0, 300))
check('T3 锁定保存到 localStorage', storage['dsh-progress-pinned'] === 'sub-a', storage['dsh-progress-pinned'])

// T4: 点"返回父任务" → 回到主任务
el.listeners.click({ target: target('dpg-btn dpg-back', 'session-main') })
await tick()
check('T4 返回父任务', el._innerHTML.indexOf('功能开发') >= 0 && el._innerHTML.indexOf('↳ 子任务') < 0, el._innerHTML.slice(0, 300))

// T5: 父子关联拿不到（父不在列表）→ 子任务单独成标签并标"↳ 子"
delete storage['dsh-progress-pinned']
fetchQueue = [{
  ok: true,
  task: task({ id: 'sub-orphan', task: '孤儿任务', isSub: true, parentId: 'dead-parent' }),
  tasks: [task({ id: 'sub-orphan', task: '孤儿任务', isSub: true, parentId: 'dead-parent' })],
  live: { status: 'running', steps: 1, startAt: now - 5000, lastActivityAt: now },
  activeCount: 1,
}]
el = applyFresh()
await tick()
check('T5 父缺失时子任务仍可见', el._innerHTML.indexOf('孤儿任务') >= 0, el._innerHTML.slice(0, 200))
check('T5 子任务带 ↳ 标记', el._innerHTML.indexOf('↳ 子任务') >= 0, el._innerHTML.slice(0, 200))

// T6: 后端把子任务放在 task 首位（跟随最新）→ 仍显示主任务，不被子任务顶掉
fetchQueue = [payload()]
fetchQueue = [Object.assign(payload(), { task: payload().tasks[1] })]
el = applyFresh()
await tick()
check('T6 跟随最新时优先主任务', el._innerHTML.indexOf('dpg-task">功能开发') >= 0 && el._innerHTML.indexOf('dpg-task">审计') < 0, el._innerHTML.slice(0, 200))

// T7: 折叠成圆点后仍可点开（回归：新增按钮不影响收起/展开）
el.listeners.click({ target: target('dpg-btn', null) })
await tick()
check('T7 点收起按钮折叠', el.className.indexOf('dpg-collapsed') >= 0, el.className)
el.listeners.click({ target: target('whatever', null) })
await tick()
check('T7 折叠态点击展开', el.className.indexOf('dpg-collapsed') < 0, el.className)

// T8: 面板带 × 隐藏按钮，点了进隐藏态（只留 12px 淡点）
fetchQueue = [payload()]
el = applyFresh()
await tick()
check('T8 面板带隐藏按钮', el._innerHTML.indexOf('dpg-hide') >= 0, el._innerHTML.slice(0, 140))
el.listeners.click({ target: target('dpg-btn dpg-hide', null) })
await tick()
check('T8 点 × 进入隐藏态', el.className.indexOf('dpg-hidden') >= 0, el.className)
check('T8 隐藏态不渲染任务正文', el._innerHTML.indexOf('dpg-task') < 0, el._innerHTML.slice(0, 120))

// T9: 点隐藏小点恢复
el.listeners.click({ target: target('dpg-idle-dot', null) })
await tick()
check('T9 点小点恢复显示', el.className.indexOf('dpg-hidden') < 0, el.className)
check('T9 恢复后重新渲染任务', el._innerHTML.indexOf('dpg-task') >= 0, el._innerHTML.slice(0, 140))

// T10: 收起成 40px 小圆点后，点击时手抖 10px 仍要能点开
// 回归：拖动阈值 8px 会把小圆点上的抖动误判成拖动，随后吞掉 click → "收起点不开"
fetchQueue = [payload()]
el = applyFresh()
await tick()
await new Promise((r) => setTimeout(r, 300))   // 收起按钮有 250ms 防连点
el.listeners.click({ target: target("dpg-btn", null) })
await tick()
check("T10 先收起", el.className.indexOf("dpg-collapsed") >= 0, el.className)
el.listeners.pointerdown({ target: target("dpg-dot", null), clientX: 100, clientY: 100, button: 0, pointerId: 1 })
el.listeners.pointermove({ clientX: 110, clientY: 102 })
el.listeners.pointerup({})
el.listeners.click({ target: target("dpg-dot", null) })
await tick()
check("T10 小圆点手抖后仍能点开", el.className.indexOf("dpg-collapsed") < 0, el.className)

// T11: 真拖动（50px）不该被当成点击，保持收起
await new Promise((r) => setTimeout(r, 300))
el.listeners.click({ target: target("dpg-btn", null) })
await tick()
el.listeners.pointerdown({ target: target("dpg-dot", null), clientX: 100, clientY: 100, button: 0, pointerId: 1 })
el.listeners.pointermove({ clientX: 150, clientY: 100 })
el.listeners.pointerup({})
el.listeners.click({ target: target("dpg-dot", null) })
await tick()
check("T11 真拖动后不展开", el.className.indexOf("dpg-collapsed") >= 0, el.className)

// T12: 真实上报已中断 → 必须明说，别让"自动估计"被当成真进度
// 注意顺序：必须先把 payload 塞进 fetchQueue，再 applyFresh（否则首次拉取拿到空队列）
let p12 = payload()
p12.task = Object.assign({}, p12.task, { staleReport: true, staleMin: 7, autoStage: true })
fetchQueue = [p12]
el = applyFresh()
await tick()
if (el.className.indexOf("dpg-collapsed") >= 0) { el.listeners.click({ target: target("x", null) }); await tick() }
check("T12 显示真实进度已中断", el._innerHTML.indexOf("真实进度已中断 7 分钟") >= 0, el._innerHTML.slice(0, 160))

// T13: blocked → 显示「卡住了」+ issue，且不能当成已结束
let p13 = payload()
p13.task = Object.assign({}, p13.task, { status: "blocked", issue: "等用户确认输出目录" })
fetchQueue = [p13]
el = applyFresh()
await tick()
if (el.className.indexOf("dpg-collapsed") >= 0) { el.listeners.click({ target: target("x", null) }); await tick() }
check("T13 显示卡住了和原因", el._innerHTML.indexOf("卡住了") >= 0 && el._innerHTML.indexOf("等用户确认输出目录") >= 0, el._innerHTML.slice(0, 200))
check("T13 不显示成已结束", el._innerHTML.indexOf("✅") < 0, el._innerHTML.slice(0, 160))
check("T13 进度条转橙色", el._innerHTML.indexOf("#e6a23c") >= 0, el._innerHTML.slice(0, 200))

// T14: 多个主任务时，任务列表默认收起成「N 个任务 ▸」——避免标签横排把面板撑到半屏宽
const multiPayload = () => ({
  ok: true,
  task: task({ id: "session-m1", task: "第一个任务" }),
  tasks: [
    task({ id: "session-m1", task: "第一个任务", updatedAt: now }),
    task({ id: "session-m2", task: "第二个任务", updatedAt: now - 100 }),
    task({ id: "session-m3", task: "第三个任务", updatedAt: now - 200 }),
  ],
  live: { status: "running", steps: 3, startAt: now - 60000, lastActivityAt: now },
  activeCount: 3,
})
fetchQueue = [multiPayload()]
el = applyFresh()
await tick()
check("T14 多任务默认收起成「N 个任务」", el._innerHTML.indexOf("3 个任务 ▸") >= 0, el._innerHTML.slice(0, 300))
check("T14 收起时不渲染其它任务标签", el._innerHTML.indexOf('data-task-id="session-m2"') < 0, el._innerHTML.slice(0, 300))

// T15: 点「N 个任务 ▸」才展开完整列表
fetchQueue = [multiPayload()]
el.listeners.click({ target: target("dpg-tabs-toggle", null) })
await tick()
check("T15 展开后显示任务标签", el._innerHTML.indexOf('data-task-id="session-m2"') >= 0, el._innerHTML.slice(0, 400))
check("T15 展开后有收起按钮", el._innerHTML.indexOf("收起 ▴") >= 0, el._innerHTML.slice(0, 400))

// T16: 再点「收起 ▴」回到折叠态
el.listeners.click({ target: target("dpg-tabs-toggle", null) })
await tick()
check("T16 再点回到折叠态", el._innerHTML.indexOf("3 个任务 ▸") >= 0 && el._innerHTML.indexOf('data-task-id="session-m2"') < 0, el._innerHTML.slice(0, 300))

// 关闭只针对当前这轮；锁定、轮询、刷新、终态都不能把它带回来。
const click = (cls, id = null) => el.listeners.click({ target: target(cls, id) })
async function refresh(data) { fetchQueue = [data]; poll(); await tick() }
const one = (t) => ({ ...multiPayload(), task: t, tasks: [t], activeCount: 1 })
const multi = multiPayload()
const third = multi.tasks[2]
click('dpg-tabs-toggle')
click('dpg-tab', third.id)
check('T17 锁定第三条后有独立的单条关闭入口', el.innerHTML.includes('关闭此条') && el.innerHTML.includes('第三个任务'))
click('dpg-btn dpg-dismiss')
const thirdVisible = () => el.innerHTML.includes('data-task-id="session-m3"') || el.innerHTML.includes('dpg-task">第三个任务')
check('T17 关闭锁定项立即切回其它任务并解锁', el.innerHTML.includes('dpg-task">第一个任务') && !thirdVisible() && !storage['dsh-progress-pinned'], el.innerHTML)
await refresh({ ...multi, task: third })
check('T18 服务端仍推荐被关闭项也不反弹', !thirdVisible() && el.innerHTML.includes('data-task-id="session-m2"'), el.innerHTML)
fetchQueue = [one({ ...third, updatedAt: now + 500, pct: 72 })]
el = applyFresh()
await tick()
check('T19 刷新后仅剩已关项，退到小点，不冒出工作中', el.className.includes('dpg-idle') && !el.innerHTML.includes('工作中'))
click('dpg-idle-dot')
check('T20 空闲小点能找到误关恢复入口', el.innerHTML.includes('撤销关闭'))
click('dpg-btn dpg-undo')
check('T20 撤销后回到原任务', el.innerHTML.includes('第三个任务'))
click('dpg-btn dpg-dismiss')
await refresh({ ...multi, task: { ...third, status: 'done', endedAt: now }, tasks: [] })
check('T21 同一轮完成后不再弹出已结束', el.className.includes('dpg-idle'))
await refresh(one({ ...third, task: '新一轮验片', startedAt: now + 1000, updatedAt: now + 1000 }))
check('T22 同会话新任务照常出现', el.innerHTML.includes('新一轮验片'))
const old = task({ id: 'file:old', task: '隔夜验片', status: 'running', auto: false, startedAt: now - 75000000, updatedAt: now - 71000000, staleReport: true, staleMin: 1183 })
storage['dsh-progress-pinned'] = old.id
fetchQueue = [{ ...multi, task: old, tasks: [...multi.tasks, old] }]
el = applyFresh()
await tick()
check('T23 隔夜记录即使锁定也不会盖住新任务', el.innerHTML.includes('第一个任务') && !el.innerHTML.includes('隔夜验片') && !storage['dsh-progress-pinned'])
await refresh(one({ ...old, updatedAt: now - 420000, staleMin: 7 }))
check('T24 中断保留阶段，但停止倒计时', el.innerHTML.includes('真实进度已中断') && !/预计还需|已超预估/.test(el.innerHTML))
await refresh(one({ ...multi.tasks[0], status: 'blocked', issue: '等你确认' }))
check('T25 等确认不显示剩余时间', el.innerHTML.includes('等你确认') && !/预计还需|已超预估/.test(el.innerHTML))

// 在相同任务、相同阶段数、相同状态下走局部更新路径。
const originalNow = Date.now
const waiting = { ...multi.tasks[0], auto: false, startedAt: now - 120000, updatedAt: now - 60000, status: 'blocked', issue: '选择版本' }
try {
  Date.now = () => now
  await refresh(one(waiting))
  check('T26 等待时已用时间停在最后上报', el.innerHTML.includes('已用 1 分 0 秒'))
  const nodes = { '.dpg-fill': { style: {} }, '.dpg-pct': {}, '.dpg-meta': {} }
  el.querySelector = selector => nodes[selector] || null
  await refresh(one({ ...waiting, issue: '选择路径' }))
  check('T27 同一任务更新等待原因', el.innerHTML.includes('选择路径') && !el.innerHTML.includes('选择版本'))
  await refresh(one(multi.tasks[0]))
  await refresh(one({ ...multi.tasks[0], current: 1, action: '检查输出文件' }))
  check('T28 同一任务更新真实动作与阶段', el.innerHTML.includes('检查输出文件') && el.innerHTML.includes('阶段 2/3'))
  await refresh(one({ ...multi.tasks[0], current: 1, action: '检查输出文件', auto: true, pct: 50 }))
  check('T29 局部更新百分比与条宽一致', nodes['.dpg-pct'].textContent === '50%' && nodes['.dpg-fill'].style.width === '50%')
  delete el.querySelector
} finally { Date.now = originalNow }

const reported = { ...multi.tasks[1], reportedStart: now - 50000 }
await refresh(one(reported))
click('dpg-btn dpg-dismiss')
fetchQueue = [one({ ...reported, id: 'file:session-m2', startedAt: reported.reportedStart, reportedStart: undefined })]
el = applyFresh()
await tick()
check('T30 关闭后重载只剩时间不同的原始上报也不反弹', el.className.includes('dpg-idle'))
await refresh(one({ ...reported, startedAt: now + 60000, reportedStart: undefined }))
check('T30 同会话同标题的新一轮仍然可见', el.innerHTML.includes('dpg-task">第二个任务'))

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail > 0 ? 1 : 0)
