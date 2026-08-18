/**
 * Functional smoke test for the built lib/client.js bundle.
 *
 * Loads the artifact through a stub window.__ModuleLoader__ (the same handoff
 * the dsh web client uses), stubs the cordis services the plugin injects, and
 * drives the reorder algorithm: session activity -> debounce -> insertBefore
 * chain -> convergence; plus the settings toggle disabling the loop.
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const bundlePath = fileURLToPath(new URL('../lib/client.js', import.meta.url))
const code = readFileSync(bundlePath, 'utf8')

let plugin
globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      assert.equal(id, 'dsh-workspace-pin')
      const mod = factory((spec) => {
        if (spec === 'react') return { createElement: (type, props, ...children) => ({ type, props, children }) }
        throw new Error(`unexpected require: ${spec}`)
      })
      plugin = mod
    },
  },
}
eval(code)

assert.ok(plugin, 'bundle must register a plugin module')
assert.deepEqual(plugin.inject.sort(), ['locale', 'sessions', 'slots', 'timer', 'workspaces'].sort())
assert.equal(typeof plugin.apply, 'function')
console.log('✓ bundle loads; inject =', plugin.inject.join(', '))

// ---- fake client context ----
const now = Date.now()
const workspaces = [
  { workspaceId: 'w1', title: 'alpha', createdAt: new Date(now - 5000).toISOString(), sessionIds: ['s1'] },
  { workspaceId: 'w2', title: 'bravo', createdAt: new Date(now - 4000).toISOString(), sessionIds: ['s2'] },
  { workspaceId: 'w3', title: 'charlie', createdAt: new Date(now - 3000).toISOString(), sessionIds: ['s3'] },
]
const sessions = {
  byId: {
    s1: { updatedAt: 100 }, s2: { updatedAt: 200 }, s3: { updatedAt: 300 },
  },
  phase: 'ready',
}
const wsState = { items: [...workspaces], phase: 'ready' }
const sesState = { byId: sessions.byId, phase: 'ready' }
const wsListeners = []
const sesListeners = []
const insertBeforeCalls = []
let pendingDebounced = null
const registrations = []
const localeCalls = []
const effects = []

const ctx = {
  effect: (fn) => {
    const disposer = fn()
    effects.push(disposer)
    return disposer
  },
  timer: {
    debounce(fn) {
      const d = () => { pendingDebounced = fn }
      d.dispose = () => {}
      return d
    },
  },
  workspaces: {
    list: {
      getSnapshot: () => wsState,
      subscribe: (fn) => { wsListeners.push(fn); return () => {} },
    },
    async insertBefore(id, before) {
      insertBeforeCalls.push([id, before ?? null])
      const items = wsState.items
      const from = items.findIndex((w) => w.workspaceId === id)
      assert.ok(from !== -1, `insertBefore: unknown workspace ${id}`)
      const [moved] = items.splice(from, 1)
      const at = before === undefined ? items.length : items.findIndex((w) => w.workspaceId === before)
      items.splice(at === -1 ? items.length : at, 0, moved)
      for (const fn of wsListeners) fn()
    },
  },
  sessions: {
    list: {
      getSnapshot: () => sesState,
      subscribe: (fn) => { sesListeners.push(fn); return () => {} },
    },
  },
  locale: {
    register(ns, dicts) {
      localeCalls.push([ns, dicts])
      return () => {}
    },
  },
  slots: {
    register(opts, component) {
      registrations.push({ opts, component })
      return () => {}
    },
    inject(name, register) {
      assert.equal(name, 'settings.general.item')
      register()
      return () => {}
    },
  },
}

plugin.apply(ctx)
assert.equal(localeCalls.length, 1)
assert.equal(localeCalls[0][0], 'workspacePin')
assert.equal(registrations.length, 1, 'must register the settings row')
assert.equal(registrations[0].opts.id, 'workspace-pin')
console.log('✓ apply registers locale dictionaries and the settings row')

const orderKey = () => wsState.items.map((w) => w.workspaceId).join(',')

// ---- scenario 1: session activity promotes its workspace ----
// s3 (workspace w3) is now the most recent: target order [w3, w2, w1].
sesState.byId.s3.updatedAt = Date.now()
for (const fn of sesListeners) fn()
assert.ok(pendingDebounced, 'session change must schedule a debounced pass')
await pendingDebounced()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.deepEqual(insertBeforeCalls, [['w3', 'w1'], ['w2', 'w1']],
  `expected minimal moves to pin w3 then w2 above w1, got ${JSON.stringify(insertBeforeCalls)}`)
assert.equal(orderKey(), 'w3,w2,w1')
console.log('✓ recency pinning produced the minimal insertBefore chain and converged')

// ---- scenario 2: already-ordered list stays quiet ----
insertBeforeCalls.length = 0
sesState.byId.s3.updatedAt = Date.now()
for (const fn of sesListeners) fn()
await pendingDebounced()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(insertBeforeCalls.length, 0, 'no moves when the order already matches recency')
console.log('✓ convergent: no RPC churn on an already-sorted list')

// ---- scenario 3: manual drag reorder is respected briefly ----
const realNow = Date.now
let fakeNow = realNow()
Date.now = () => fakeNow
// Simulate the user dragging w2 to the top: order changed, recency unchanged.
insertBeforeCalls.length = 0
wsState.items = [workspaces[1], workspaces[0], workspaces[2]] // w2, w1, w3
for (const fn of wsListeners) fn()
assert.ok(pendingDebounced, 'order change must schedule a pass')
await pendingDebounced()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(insertBeforeCalls.length, 0, 'manual reorder must not be snapped back')
// During the grace window, even real session activity must not reorder.
sesState.byId.s1.updatedAt = fakeNow + 10000
for (const fn of sesListeners) fn()
await pendingDebounced()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(insertBeforeCalls.length, 0, 'grace must hold against session activity')
Date.now = realNow
console.log('✓ manual reorder grace prevents snapping back')

// ---- scenario 4: settings toggle disables the loop ----
const injected = registrations[0].opts.inject()
injected.toggle() // off
assert.equal(injected.hooks.enabled.getSnapshot(), false)
insertBeforeCalls.length = 0
sesState.byId.s1.updatedAt = Date.now() // w1 would now be most recent
for (const fn of sesListeners) fn()
await pendingDebounced()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(insertBeforeCalls.length, 0, 'disabled plugin must not reorder')
injected.toggle() // back on
assert.equal(injected.hooks.enabled.getSnapshot(), true)
console.log('✓ settings toggle stops and resumes the reorder loop')

console.log('\nALL CHECKS PASSED')
