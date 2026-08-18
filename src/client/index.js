/**
 * dsh-workspace-pin browser half.
 *
 * Watches the workspace and session list stores and keeps the sidebar
 * workspace list ordered by recency: whenever a session's updatedAt advances
 * (messages, tool calls, ...), its workspace is moved to the top of the
 * durable display order via `workspaces.insertBefore`. The pass is debounced,
 * convergent (issues moves only while the display order diverges from the
 * recency order — otherwise zero RPC traffic), and polite to manual drag
 * reordering (a short grace period after an order change that is not caused
 * by session activity).
 *
 * A General-settings row (`settings.general.item`) exposes an on/off switch
 * so users can stop the automatic reordering.
 *
 * Plain JavaScript on purpose: the browser bundle must build with no
 * dependency on the (rapidly evolving) dsh type packages — everything it
 * touches at runtime arrives through the loader's frozen module table
 * (`react`) and the cordis services named in `inject`.
 */

import React from 'react'

/** Locale namespace owned by this plugin. */
const NS = 'workspacePin'

/** Simplified Chinese dictionary (key-set source of truth). */
const zh = {
  'pin.title': '工作区自动置顶',
  'pin.description': '最近发生变化的会话会把它的工作区自动顶到侧边栏列表最前。',
  'pin.on': '开启',
  'pin.off': '关闭',
}

/** English dictionary, complete against the zh key set. */
const en = {
  'pin.title': 'Auto-pin recent workspaces',
  'pin.description': 'A workspace whose sessions changed most recently is kept at the top of the sidebar list.',
  'pin.on': 'On',
  'pin.off': 'Off',
}

/** Required services: workspace/session list stores, timer, slots, locale. */
export const inject = ['slots', 'sessions', 'workspaces', 'timer', 'locale']

/** Pause between the latest store change and a reorder pass. */
const DEBOUNCE_MS = 800
/** Respect an external (manual drag) reorder for this long. */
const MANUAL_GRACE_MS = 30000

/** Minimal observable boolean the settings row binds through its hooks compartment. */
function createEnabledSource() {
  let value = true
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set: (next) => {
      if (next === value) return
      value = next
      for (const listener of listeners) listener()
    },
  }
}

/**
 * Client plugin body.
 * @param ctx - client root context.
 */
export function apply(ctx) {
  const enabled = createEnabledSource()

  // Workspace recency: the newest session update; workspaces without sessions
  // fall back to their registration time.
  const recencyOf = (workspace, sessionsById) => {
    let latest = Number.NEGATIVE_INFINITY
    for (const sessionId of workspace.sessionIds) {
      const session = sessionsById[sessionId]
      if (session !== undefined) latest = Math.max(latest, session.updatedAt)
    }
    if (latest === Number.NEGATIVE_INFINITY) latest = Date.parse(workspace.createdAt)
    return latest
  }
  // Recency-descending workspace id order (stable sort: ties keep current order).
  const targetIdsOf = (items, sessionsById) => items
    .slice()
    .sort((a, b) => recencyOf(b, sessionsById) - recencyOf(a, sessionsById))
    .map((workspace) => workspace.workspaceId)

  let running = false
  let rerun = false
  // Set while our own insertBefore chain converges, so its echoes are not
  // misread as manual reorders.
  let expectingOrder = null
  // Manual-reorder grace: an order change without session activity (drag, host
  // edit) pauses automatic reordering for a while instead of snapping back.
  let manualGraceUntil = 0

  const enforce = async () => {
    const workspacesState = ctx.workspaces.list.getSnapshot()
    const sessionsState = ctx.sessions.list.getSnapshot()
    if (workspacesState.phase !== 'ready' || sessionsState.phase !== 'ready') return
    if (!enabled.getSnapshot()) return
    const items = workspacesState.items
    if (items.length < 2) return
    if (Date.now() < manualGraceUntil) return
    const target = targetIdsOf(items, sessionsState.byId)
    // Simulate moving each out-of-place workspace to its sorted rank and
    // record the minimal insertBefore sequence reproducing the target order.
    const order = items.map((workspace) => workspace.workspaceId)
    const moves = []
    for (let i = 0; i < target.length; i++) {
      const id = target[i]
      const current = order.indexOf(id)
      if (current === i) continue
      order.splice(current, 1)
      order.splice(i, 0, id)
      moves.push({ id, before: order[i + 1] })
    }
    if (moves.length === 0) return
    expectingOrder = target.join('\u0000')
    try {
      for (const move of moves) {
        await ctx.workspaces.insertBefore(move.id, move.before)
      }
    } catch (reason) {
      console.warn('workspace auto-promote rejected:', reason)
    } finally {
      expectingOrder = null
    }
  }

  const runEnforce = async () => {
    if (running) {
      rerun = true
      return
    }
    running = true
    try {
      await enforce()
    } finally {
      running = false
      if (rerun) {
        rerun = false
        schedule()
      }
    }
  }

  let schedule
  ctx.effect(() => {
    schedule = ctx.timer.debounce(() => { void runEnforce() }, DEBOUNCE_MS)
    return () => schedule.dispose()
  })
  const requestEnforce = () => { schedule() }

  let lastOrderKey = null
  let lastTargetKey = null
  const onWorkspacesChange = () => {
    const workspacesState = ctx.workspaces.list.getSnapshot()
    const sessionsState = ctx.sessions.list.getSnapshot()
    const items = workspacesState.items
    const orderKey = items.map((workspace) => workspace.workspaceId).join('\u0000')
    if (expectingOrder !== null) {
      lastOrderKey = orderKey
      lastTargetKey = targetIdsOf(items, sessionsState.byId).join('\u0000')
      if (orderKey === expectingOrder) expectingOrder = null
      return
    }
    const targetKey = targetIdsOf(items, sessionsState.byId).join('\u0000')
    // Order moved while recency did not: a manual/external reorder. Respect it
    // briefly instead of snapping it back on the next session change.
    if (lastOrderKey !== null && orderKey !== lastOrderKey && targetKey === lastTargetKey) {
      manualGraceUntil = Date.now() + MANUAL_GRACE_MS
    }
    lastOrderKey = orderKey
    lastTargetKey = targetKey
    requestEnforce()
  }
  const onSessionChange = () => { requestEnforce() }

  ctx.effect(() => ctx.workspaces.list.subscribe(onWorkspacesChange))
  ctx.effect(() => ctx.sessions.list.subscribe(onSessionChange))
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workspace-pin: dictionaries')

  ctx.slots.inject('settings.general.item', () => ctx.slots.register(
    {
      name: 'settings.general.item',
      id: 'workspace-pin',
      order: 30,
      locale: NS,
      inject: () => ({
        hooks: { enabled },
        toggle: () => { enabled.set(!enabled.getSnapshot()) },
      }),
    },
    SettingsRow,
  ))
}

/** Settings-row layout shared with the General section's other rows. */
const rowStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  padding: '12px 0',
}
const textStyle = { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }
const titleStyle = { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-primary)' }
const descStyle = { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', lineHeight: '18px' }
const toggleBaseStyle = {
  flex: 'none',
  fontSize: 12,
  lineHeight: 1,
  padding: '6px 12px',
  borderRadius: 999,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-secondary)',
  cursor: 'pointer',
}
const toggleOnStyle = {
  ...toggleBaseStyle,
  color: 'var(--dsw-alias-brand-primary)',
  borderColor: 'var(--dsw-alias-brand-primary)',
}

/**
 * The General-settings preference row: title, description and an on/off
 * switch for the automatic workspace pinning.
 * @param props - composed slot props (inject hooks + locale + toggle).
 */
function SettingsRow(props) {
  const enabled = props.useEnabled((value) => value)
  return React.createElement('div', { style: rowStyle },
    React.createElement('div', { style: textStyle },
      React.createElement('div', { style: titleStyle }, props.t('pin.title')),
      React.createElement('div', { style: descStyle }, props.t('pin.description')),
    ),
    React.createElement('button', {
      type: 'button',
      style: enabled ? toggleOnStyle : toggleBaseStyle,
      'aria-pressed': enabled,
      onClick: props.toggle,
    }, enabled ? props.t('pin.on') : props.t('pin.off')),
  )
}
