// SPDX-License-Identifier: GPL-2.0-or-later
// Pure health-probe parser & failover hysteresis state machine for RTL9617C Multi-WAN trackd.
'use strict';

export const MAX_EVENTS = 64;

/**
 * Parse BusyBox / iputils ping stdout for latency (ms) and packet loss (%).
 * Uses strictly POSIX ERE patterns compatible with OpenWrt ucode.
 */
export function parse_ping_output(text, rc) {
	let ok = (rc === 0);
	let latency_ms = null;
	let loss_pct = ok ? 0 : 100;

	if (text && text != '') {
		let lm = match(text, /time=([0-9]+(\.[0-9]+)?)[ \t]*ms/);
		if (lm)
			latency_ms = int((+lm[1]) * 10 + 0.5) / 10.0;
		let pm = match(text, /([0-9]+)%[ \t]+packet[ \t]+loss/);
		if (pm)
			loss_pct = int(pm[1]);
		if (rc == null)
			ok = (loss_pct < 100 && latency_ms != null);
	}

	return {
		ok: ok,
		latency_ms: latency_ms,
		loss_pct: loss_pct
	};
}

/**
 * Split host[:port] for TCP probe target.
 */
export function parse_tcp_target(target) {
	let s = trim('' + (target ?? ''));
	let m = match(s, /^([a-zA-Z0-9.-]+):([0-9]+)$/);
	if (m)
		return { host: m[1], port: int(m[2]) };
	return { host: s, port: 443 };
}

/**
 * Evaluate one probe round for a WAN service with hysteresis and fake-up hardware flow eviction.
 */
export function evaluate_wan_sample(prev, sample, opts) {
	let o = opts || {};
	let down_th = (o.down_threshold && o.down_threshold > 0) ? o.down_threshold : 3;
	let up_th = (o.up_threshold && o.up_threshold > 0) ? o.up_threshold : 2;
	let now = o.now || 0;

	let cur = prev || {
		status: 'unknown',
		fail_streak: 0,
		ok_streak: 0,
		latency_ms: null,
		loss_pct: 0,
		last_change: now
	};

	let next = {
		status: cur.status,
		fail_streak: cur.fail_streak || 0,
		ok_streak: cur.ok_streak || 0,
		latency_ms: sample.latency_ms,
		loss_pct: sample.loss_pct != null ? sample.loss_pct : (sample.ok ? 0 : 100),
		last_change: cur.last_change || now
	};

	let prev_effective_up = (cur.status != 'offline');
	let event = null;
	let evict_hw = false;
	let route_changed = false;

	if (!sample.link_up) {
		next.fail_streak = down_th;
		next.ok_streak = 0;
		next.latency_ms = null;
		next.loss_pct = 100;
		next.status = 'offline';
		if (prev_effective_up && cur.status != 'unknown') {
			next.last_change = now;
			route_changed = true;
			evict_hw = true;
			event = { ts: now, event: 'offline', detail: 'Interface link down' };
		} else if (cur.status == 'unknown') {
			next.last_change = now;
			route_changed = true;
			event = { ts: now, event: 'offline', detail: 'Interface initially down' };
		}
		return { state: next, route_changed: route_changed, evict_hw: evict_hw, event: event };
	}

	if (!sample.ok) {
		next.fail_streak = (cur.fail_streak || 0) + 1;
		next.ok_streak = 0;
		if (next.fail_streak >= down_th) {
			next.status = 'offline';
			if (prev_effective_up) {
				next.last_change = now;
				route_changed = true;
				/* Fake-up failover: link is still UP but upstream probes failed -> evict FE HW flows! */
				evict_hw = true;
				event = {
					ts: now,
					event: 'offline',
					detail: sprintf('Fake-up failover after %d consecutive probe failures', next.fail_streak)
				};
			}
		} else if (cur.status == 'online' || cur.status == 'unknown') {
			next.status = 'degraded';
			if (cur.status != 'degraded')
				event = {
					ts: now,
					event: 'degraded',
					detail: sprintf('Probe failure %d/%d', next.fail_streak, down_th)
				};
		}
		return { state: next, route_changed: route_changed, evict_hw: evict_hw, event: event };
	}

	/* Probe succeeded */
	next.fail_streak = 0;
	next.ok_streak = (cur.ok_streak || 0) + 1;

	if (cur.status == 'offline') {
		if (next.ok_streak >= up_th) {
			let auto_back = (o.recover_failback !== false);
			next.status = auto_back ? 'online' : 'standby';
			next.last_change = now;
			route_changed = auto_back;
			event = {
				ts: now,
				event: auto_back ? 'online' : 'standby',
				detail: sprintf(auto_back
					? 'Recovered after %d successful probes (%s ms)'
					: 'Recovered in standby (auto-failback off, %d probes, %s ms)',
					next.ok_streak,
					sample.latency_ms != null ? ('' + sample.latency_ms) : '-')
			};
		}
	} else if (cur.status == 'standby') {
		if (o.recover_failback !== false) {
			next.status = 'online';
			next.last_change = now;
			route_changed = true;
		}
	} else {
		next.status = 'online';
		if (cur.status == 'unknown') {
			next.last_change = now;
			event = { ts: now, event: 'online', detail: 'Initial probe healthy' };
		} else if (cur.status == 'degraded') {
			event = { ts: now, event: 'online', detail: 'Probe stabilized' };
		}
	}

	return { state: next, route_changed: route_changed, evict_hw: evict_hw, event: event };
}

export function append_event(events, service_id, ev, max_events) {
	let list = events ? [...events] : [];
	if (!ev)
		return list;
	let lim = max_events || MAX_EVENTS;
	push(list, {
		ts: ev.ts || 0,
		service: service_id,
		event: ev.event,
		detail: ev.detail || ''
	});
	while (length(list) > lim)
		shift(list);
	return list;
}
