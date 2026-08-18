window.__ModuleLoader__.load({
	id: "dsh-workspace-pin",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		//#endregion
		let react = require("react");
		react = __toESM(react, 1);
		//#region src/client/index.js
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
		/** Locale namespace owned by this plugin. */
		const NS = "workspacePin";
		/** Simplified Chinese dictionary (key-set source of truth). */
		const zh = {
			"pin.title": "工作区自动置顶",
			"pin.description": "最近发生变化的会话会把它的工作区自动顶到侧边栏列表最前。",
			"pin.on": "开启",
			"pin.off": "关闭"
		};
		/** English dictionary, complete against the zh key set. */
		const en = {
			"pin.title": "Auto-pin recent workspaces",
			"pin.description": "A workspace whose sessions changed most recently is kept at the top of the sidebar list.",
			"pin.on": "On",
			"pin.off": "Off"
		};
		/** Required services: workspace/session list stores, timer, slots, locale. */
		const inject = [
			"slots",
			"sessions",
			"workspaces",
			"timer",
			"locale"
		];
		/** Pause between the latest store change and a reorder pass. */
		const DEBOUNCE_MS = 800;
		/** Respect an external (manual drag) reorder for this long. */
		const MANUAL_GRACE_MS = 3e4;
		/** Minimal observable boolean the settings row binds through its hooks compartment. */
		function createEnabledSource() {
			let value = true;
			const listeners = /* @__PURE__ */ new Set();
			return {
				getSnapshot: () => value,
				subscribe: (listener) => {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				set: (next) => {
					if (next === value) return;
					value = next;
					for (const listener of listeners) listener();
				}
			};
		}
		/**
		* Client plugin body.
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			const enabled = createEnabledSource();
			const recencyOf = (workspace, sessionsById) => {
				let latest = Number.NEGATIVE_INFINITY;
				for (const sessionId of workspace.sessionIds) {
					const session = sessionsById[sessionId];
					if (session !== void 0) latest = Math.max(latest, session.updatedAt);
				}
				if (latest === Number.NEGATIVE_INFINITY) latest = Date.parse(workspace.createdAt);
				return latest;
			};
			const targetIdsOf = (items, sessionsById) => items.slice().sort((a, b) => recencyOf(b, sessionsById) - recencyOf(a, sessionsById)).map((workspace) => workspace.workspaceId);
			let running = false;
			let rerun = false;
			let expectingOrder = null;
			let manualGraceUntil = 0;
			const enforce = async () => {
				const workspacesState = ctx.workspaces.list.getSnapshot();
				const sessionsState = ctx.sessions.list.getSnapshot();
				if (workspacesState.phase !== "ready" || sessionsState.phase !== "ready") return;
				if (!enabled.getSnapshot()) return;
				const items = workspacesState.items;
				if (items.length < 2) return;
				if (Date.now() < manualGraceUntil) return;
				const target = targetIdsOf(items, sessionsState.byId);
				const order = items.map((workspace) => workspace.workspaceId);
				const moves = [];
				for (let i = 0; i < target.length; i++) {
					const id = target[i];
					const current = order.indexOf(id);
					if (current === i) continue;
					order.splice(current, 1);
					order.splice(i, 0, id);
					moves.push({
						id,
						before: order[i + 1]
					});
				}
				if (moves.length === 0) return;
				expectingOrder = target.join("\0");
				try {
					for (const move of moves) await ctx.workspaces.insertBefore(move.id, move.before);
				} catch (reason) {
					console.warn("workspace auto-promote rejected:", reason);
				} finally {
					expectingOrder = null;
				}
			};
			const runEnforce = async () => {
				if (running) {
					rerun = true;
					return;
				}
				running = true;
				try {
					await enforce();
				} finally {
					running = false;
					if (rerun) {
						rerun = false;
						schedule();
					}
				}
			};
			let schedule;
			ctx.effect(() => {
				schedule = ctx.timer.debounce(() => {
					runEnforce();
				}, DEBOUNCE_MS);
				return () => schedule.dispose();
			});
			const requestEnforce = () => {
				schedule();
			};
			let lastOrderKey = null;
			let lastTargetKey = null;
			const onWorkspacesChange = () => {
				const workspacesState = ctx.workspaces.list.getSnapshot();
				const sessionsState = ctx.sessions.list.getSnapshot();
				const items = workspacesState.items;
				const orderKey = items.map((workspace) => workspace.workspaceId).join("\0");
				if (expectingOrder !== null) {
					lastOrderKey = orderKey;
					lastTargetKey = targetIdsOf(items, sessionsState.byId).join("\0");
					if (orderKey === expectingOrder) expectingOrder = null;
					return;
				}
				const targetKey = targetIdsOf(items, sessionsState.byId).join("\0");
				if (lastOrderKey !== null && orderKey !== lastOrderKey && targetKey === lastTargetKey) manualGraceUntil = Date.now() + MANUAL_GRACE_MS;
				lastOrderKey = orderKey;
				lastTargetKey = targetKey;
				requestEnforce();
			};
			const onSessionChange = () => {
				requestEnforce();
			};
			ctx.effect(() => ctx.workspaces.list.subscribe(onWorkspacesChange));
			ctx.effect(() => ctx.sessions.list.subscribe(onSessionChange));
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "workspace-pin: dictionaries");
			ctx.slots.inject("settings.general.item", () => ctx.slots.register({
				name: "settings.general.item",
				id: "workspace-pin",
				order: 30,
				locale: NS,
				inject: () => ({
					hooks: { enabled },
					toggle: () => {
						enabled.set(!enabled.getSnapshot());
					}
				})
			}, SettingsRow));
		}
		/** Settings-row layout shared with the General section's other rows. */
		const rowStyle = {
			display: "flex",
			alignItems: "center",
			justifyContent: "space-between",
			gap: 16,
			padding: "12px 0"
		};
		const textStyle = {
			minWidth: 0,
			display: "flex",
			flexDirection: "column",
			gap: 2
		};
		const titleStyle = {
			fontSize: 13,
			fontWeight: 500,
			color: "var(--dsw-alias-label-primary)"
		};
		const descStyle = {
			fontSize: 12,
			color: "var(--dsw-alias-label-secondary)",
			lineHeight: "18px"
		};
		const toggleBaseStyle = {
			flex: "none",
			fontSize: 12,
			lineHeight: 1,
			padding: "6px 12px",
			borderRadius: 999,
			border: "1px solid var(--dsw-alias-border-l2)",
			background: "transparent",
			color: "var(--dsw-alias-label-secondary)",
			cursor: "pointer"
		};
		const toggleOnStyle = {
			...toggleBaseStyle,
			color: "var(--dsw-alias-brand-primary)",
			borderColor: "var(--dsw-alias-brand-primary)"
		};
		/**
		* The General-settings preference row: title, description and an on/off
		* switch for the automatic workspace pinning.
		* @param props - composed slot props (inject hooks + locale + toggle).
		*/
		function SettingsRow(props) {
			const enabled = props.useEnabled((value) => value);
			return react.default.createElement("div", { style: rowStyle }, react.default.createElement("div", { style: textStyle }, react.default.createElement("div", { style: titleStyle }, props.t("pin.title")), react.default.createElement("div", { style: descStyle }, props.t("pin.description"))), react.default.createElement("button", {
				type: "button",
				style: enabled ? toggleOnStyle : toggleBaseStyle,
				"aria-pressed": enabled,
				onClick: props.toggle
			}, enabled ? props.t("pin.on") : props.t("pin.off")));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
