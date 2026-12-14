// SPDX-License-Identifier: GPL-2.0-or-later
// nftables & policy routing generator for RTL9617C Multi-WAN v2.0
// (ctmark 0x00ff0000 isolated from qos-v2 0xff000000 and transparent proxies 0x0000ffff).
'use strict';

import * as topo from 'rtl9617c.multiwan_topo';

export const NFT_TABLE_NAME = 'rtl9617c_mwan';

/* Private/local/Fake-IP destinations that must never be policy-routed out a WAN. */
export const BYPASS_V4 = [
	'0.0.0.0/8',
	'10.0.0.0/8',
	'100.64.0.0/10',
	'127.0.0.0/8',
	'169.254.0.0/16',
	'172.16.0.0/12',
	'192.168.0.0/16',
	'198.18.0.0/15',
	'224.0.0.0/4',
	'240.0.0.0/4'
];

export const BYPASS_V6 = [
	'::1/128',
	'fc00::/7',
	'fe80::/10',
	'ff00::/8'
];

export const PROXY_IFACES = [
	'utun',
	'tun*',
	'mihomo*',
	'sing*',
	'Meta*'
];

function svc_health_obj(svc_id, health_map) {
	if (!health_map || !exists(health_map, svc_id))
		return { status: 'online', latency_ms: null, loss_pct: 0 };
	let st = health_map[svc_id];
	if (type(st) == 'object')
		return st;
	return { status: '' + st, latency_ms: null, loss_pct: 0 };
}

function svc_health_status(svc_id, health_map) {
	return svc_health_obj(svc_id, health_map).status || 'online';
}

function is_svc_online(svc_id, health_map) {
	return svc_health_status(svc_id, health_map) != 'offline';
}

/**
 * Compute active pool members given optional live health_map and pool_runtime
 * (carrying overflow_active and active_svc hysteresis state from trackd).
 */
export function resolve_pool_active(pool, svc_by_id, health_map, pool_runtime) {
	let primary = [];
	let standby = [];
	let policy = topo.normalize_pool_policy(pool.policy);
	let prt = pool_runtime || {};

	for (let m in (pool.members || [])) {
		let svc = svc_by_id[m.service_id];
		if (!svc || !svc.enabled || !topo.is_route_mode(svc.mode) || svc.defaultroute === false)
			continue;
		let hobj = svc_health_obj(m.service_id, health_map);
		let st = hobj.status || 'online';
		if (st == 'offline')
			continue;
		let base_w = m.weight > 0 ? m.weight : 1;
		let eff_w = base_w;
		let is_deg = (st == 'degraded') ||
			(hobj.loss_pct != null && svc.degraded_loss_pct && hobj.loss_pct >= svc.degraded_loss_pct) ||
			(hobj.latency_ms != null && svc.degraded_latency_ms > 0 && hobj.latency_ms >= svc.degraded_latency_ms);
		if (is_deg && base_w > 1)
			eff_w = int((base_w + 1) / 2);

		let item = {
			service_id: m.service_id,
			mark_id: svc.mark_id,
			priority: m.priority,
			weight: eff_w > 0 ? eff_w : 1,
			base_weight: base_w,
			degraded: is_deg,
			latency_ms: hobj.latency_ms
		};
		if (st == 'standby')
			push(standby, item);
		else
			push(primary, item);
	}

	let candidates = length(primary) > 0 ? primary : standby;
	if (length(candidates) == 0)
		return [];

	if (policy == 'failover') {
		let min_prio = candidates[0].priority;
		for (let c in candidates) {
			if (c.priority < min_prio)
				min_prio = c.priority;
		}
		return filter(candidates, c => c.priority == min_prio);
	}

	if (policy == 'overflow') {
		let min_prio = candidates[0].priority;
		for (let c in candidates) {
			if (c.priority < min_prio)
				min_prio = c.priority;
		}
		if (!prt.overflow_active)
			return filter(candidates, c => c.priority == min_prio);
		/* Overflow active: include primary tier + next priority tier(s) so new flows spill over. */
		let next_prio = null;
		for (let c in candidates) {
			if (c.priority > min_prio && (next_prio == null || c.priority < next_prio))
				next_prio = c.priority;
		}
		if (next_prio == null)
			return candidates;
		return filter(candidates, c => c.priority <= next_prio);
	}

	if (policy == 'lowest_latency') {
		let with_lat = filter(candidates, c => c.latency_ms != null);
		if (length(with_lat) == 0) {
			let min_prio = candidates[0].priority;
			for (let c in candidates) {
				if (c.priority < min_prio)
					min_prio = c.priority;
			}
			return [filter(candidates, c => c.priority == min_prio)[0]];
		}
		let best = with_lat[0];
		for (let c in with_lat) {
			if (c.latency_ms < best.latency_ms)
				best = c;
		}
		let hyst = pool.latency_hysteresis_ms || 5;
		if (prt.active_svc) {
			for (let c in with_lat) {
				if (c.service_id == prt.active_svc && (c.latency_ms - best.latency_ms) <= hyst)
					return [c];
			}
		}
		return [best];
	}

	return candidates;
}

function build_rule_expr(rule, ipsets) {
	let exprs = [];
	let fam = rule.family || 'ipv4';

	if (rule.in_port && rule.in_port != '')
		push(exprs, sprintf('iifname "%s"', rule.in_port));

	if (rule.src_mac && rule.src_mac != '')
		push(exprs, sprintf('ether saddr %s', lc(rule.src_mac)));

	if (rule.src_ip && rule.src_ip != '') {
		if (fam == 'ipv6')
			push(exprs, sprintf('ip6 saddr %s', rule.src_ip));
		else
			push(exprs, sprintf('ip saddr %s', rule.src_ip));
	}

	if (rule.dst_ip && rule.dst_ip != '') {
		if (fam == 'ipv6')
			push(exprs, sprintf('ip6 daddr %s', rule.dst_ip));
		else
			push(exprs, sprintf('ip daddr %s', rule.dst_ip));
	}

	if (rule.dst_ipset && rule.dst_ipset != '' && ipsets && exists(ipsets, rule.dst_ipset)) {
		let iset = ipsets[rule.dst_ipset];
		if (iset.family == 'ipv6')
			push(exprs, sprintf('ip6 daddr @mwan_set_%s', iset.id));
		else
			push(exprs, sprintf('ip daddr @mwan_set_%s', iset.id));
	}

	let proto = rule.proto || 'any';
	let dport = topo.valid_port_spec(rule.dst_port || '');
	if (proto == 'tcp') {
		if (dport && dport != '')
			push(exprs, sprintf('tcp dport { %s }', dport));
		else
			push(exprs, 'meta l4proto tcp');
	} else if (proto == 'udp') {
		if (dport && dport != '')
			push(exprs, sprintf('udp dport { %s }', dport));
		else
			push(exprs, 'meta l4proto udp');
	} else if (proto == 'tcpudp') {
		if (dport && dport != '')
			push(exprs, sprintf('meta l4proto { tcp, udp } th dport { %s }', dport));
		else
			push(exprs, 'meta l4proto { tcp, udp }');
	} else if (proto == 'icmp') {
		if (fam == 'ipv6')
			push(exprs, 'meta l4proto ipv6-icmp');
		else if (fam == 'both')
			push(exprs, 'meta l4proto { icmp, ipv6-icmp }');
		else
			push(exprs, 'meta l4proto icmp');
	}

	if (fam == 'ipv4' && (!rule.src_ip || rule.src_ip == '') && (!rule.dst_ip || rule.dst_ip == '') &&
	    (!rule.dst_ipset || rule.dst_ipset == ''))
		unshift(exprs, 'meta nfproto ipv4');
	else if (fam == 'ipv6' && (!rule.src_ip || rule.src_ip == '') && (!rule.dst_ip || rule.dst_ip == '') &&
	         (!rule.dst_ipset || rule.dst_ipset == ''))
		unshift(exprs, 'meta nfproto ipv6');

	return join(' ', exprs);
}

function build_weight_buckets(active, target_prefix) {
	let total_w = 0;
	for (let a in active)
		total_w += a.weight;
	let buckets = [];
	let cursor = 0;
	for (let a in active) {
		let end = cursor + a.weight - 1;
		let range_str = (cursor == end) ? sprintf('%d', cursor) : sprintf('%d-%d', cursor, end);
		push(buckets, sprintf('%s : goto %s%s', range_str, target_prefix, a.service_id));
		cursor = end + 1;
	}
	return { total_w: total_w, buckets_str: join(', ', buckets) };
}

function sticky_set_name(pool_id, svc_id, fam) {
	return sprintf('sticky_%s_%s_%s', pool_id, svc_id, fam);
}

/**
 * Render complete standalone nftables ruleset for table inet rtl9617c_mwan.
 * Strictly manipulates ct mark & meta mark bits [23:16] (0x00ff0000) without touching
 * qos-v2 [31:24] (0xff000000) or transparent proxies [15:0] (0x0000ffff).
 *
 * opts:
 *   hot_reload: true -> idempotent table/set creation + flush chain ONLY (preserves active
 *               dynamic Session Persistence sets & P2P endpoints across health failovers).
 *   pool_runtimes: { <pool_id>: { overflow_active, active_svc } } from trackd.
 */
export function render_nft_ruleset(compiled, raw_cfg, health_map, opts) {
	let o = opts || {};
	let hot_reload = !!o.hot_reload;
	let pool_runtimes = o.pool_runtimes || {};
	let lines = [];
	let svc_by_id = {};
	let policy_svcs = [];
	let all_routed_svcs = [];

	for (let s in (compiled.services || [])) {
		svc_by_id[s.id] = s;
		if (s.enabled && topo.is_route_mode(s.mode)) {
			push(all_routed_svcs, s);
			let meta = compiled.service_meta ? compiled.service_meta[s.id] : null;
			let uses_pt = (meta && exists(meta, 'uses_policy_table')) ? meta.uses_policy_table : (s.defaultroute !== false);
			if (uses_pt && s.mark_id != null)
				push(policy_svcs, s);
		}
	}

	let g = (raw_cfg && raw_cfg.global) ? raw_cfg.global : {};
	let proxy_compat = topo.is_truthy(g.proxy_compat ?? '1');
	let p2p_en = topo.is_truthy(g.p2p_accel_enabled ?? '0');
	let p2p_pid = trim('' + (g.p2p_accel_pool || ''));

	push(lines, '# Auto-generated by luci-app-rtl9617c-multiwan v2.0 — DO NOT EDIT');
	if (!g.enabled || length(policy_svcs) == 0) {
		push(lines, sprintf('table inet %s', NFT_TABLE_NAME));
		push(lines, sprintf('delete table inet %s', NFT_TABLE_NAME));
		push(lines, '');
		return join('\n', lines) + '\n';
	}

	let pools = compiled.pools || {};
	let ipsets = compiled.ipsets || {};

	/* Collect all sticky sets & offline sets to flush in hot_reload mode. */
	let sticky_defs = [];
	let offline_sticky_sets = [];
	let chain_names = ['restore_mark', 'prerouting', 'output'];
	for (let s in policy_svcs) {
		push(chain_names, 'mark_' + s.id);
		push(chain_names, 'mark_nosticky_' + s.id);
	}
	for (let pid in sort(keys(pools))) {
		let pool = pools[pid];
		if (!pool.enabled)
			continue;
		push(chain_names, 'pool_' + pool.id);
		let pol = topo.normalize_pool_policy(pool.policy);
		if (topo.is_sticky_pool_policy(pol)) {
			let key_v4 = (pol == 'src_sticky') ? 'ipv4_addr' : 'ipv4_addr . ipv4_addr';
			let key_v6 = (pol == 'src_sticky') ? 'ipv6_addr' : 'ipv6_addr . ipv6_addr';
			let expr_v4 = (pol == 'src_sticky') ? 'ip saddr' : 'ip saddr . ip daddr';
			let expr_v6 = (pol == 'src_sticky') ? 'ip6 saddr' : 'ip6 saddr . ip6 daddr';
			let tmo = pool.sticky_timeout || 600;
			for (let m in (pool.members || [])) {
				let msvc = svc_by_id[m.service_id];
				if (!msvc || !msvc.enabled || !topo.is_route_mode(msvc.mode) || msvc.defaultroute === false)
					continue;
				let s4 = sticky_set_name(pool.id, m.service_id, 'v4');
				let s6 = sticky_set_name(pool.id, m.service_id, 'v6');
				push(sticky_defs, {
					pool_id: pool.id,
					service_id: m.service_id,
					set_v4: s4,
					set_v6: s6,
					key_v4: key_v4,
					key_v6: key_v6,
					expr_v4: expr_v4,
					expr_v6: expr_v6,
					timeout: tmo
				});
				push(chain_names, sprintf('pick_%s_%s', pool.id, m.service_id));
				if (!is_svc_online(m.service_id, health_map)) {
					push(offline_sticky_sets, s4);
					push(offline_sticky_sets, s6);
				}
			}
		}
	}

	if (!hot_reload) {
		push(lines, sprintf('table inet %s', NFT_TABLE_NAME));
		push(lines, sprintf('delete table inet %s', NFT_TABLE_NAME));
		push(lines, '');
	} else {
		push(lines, sprintf('add table inet %s', NFT_TABLE_NAME));
		for (let cn in chain_names) {
			if (cn == 'prerouting')
				push(lines, sprintf('add chain inet %s prerouting { type filter hook prerouting priority mangle + 5; policy accept; }', NFT_TABLE_NAME));
			else if (cn == 'output')
				push(lines, sprintf('add chain inet %s output { type route hook output priority mangle + 10; policy accept; }', NFT_TABLE_NAME));
			else
				push(lines, sprintf('add chain inet %s %s', NFT_TABLE_NAME, cn));
			push(lines, sprintf('flush chain inet %s %s', NFT_TABLE_NAME, cn));
		}
		/* Flush static interval sets before re-populating so nft never errors on overlapping intervals,
		 * while leaving dynamic Session Persistence & P2P endpoint sets completely intact!
		 */
		push(lines, sprintf('add set inet %s mwan_bypass_v4 { type ipv4_addr; flags interval; }', NFT_TABLE_NAME));
		push(lines, sprintf('flush set inet %s mwan_bypass_v4', NFT_TABLE_NAME));
		push(lines, sprintf('add set inet %s mwan_bypass_v6 { type ipv6_addr; flags interval; }', NFT_TABLE_NAME));
		push(lines, sprintf('flush set inet %s mwan_bypass_v6', NFT_TABLE_NAME));
		for (let isid in sort(keys(ipsets))) {
			let iset = ipsets[isid];
			if (!iset.enabled)
				continue;
			let stype = (iset.family == 'ipv6') ? 'ipv6_addr' : 'ipv4_addr';
			push(lines, sprintf('add set inet %s mwan_set_%s { type %s; flags interval; }', NFT_TABLE_NAME, iset.id, stype));
			push(lines, sprintf('flush set inet %s mwan_set_%s', NFT_TABLE_NAME, iset.id));
		}
		push(lines, '');
	}

	push(lines, sprintf('table inet %s {', NFT_TABLE_NAME));

	/* Local/private/Fake-IP bypass sets */
	push(lines, '\tset mwan_bypass_v4 {');
	push(lines, '\t\ttype ipv4_addr');
	push(lines, '\t\tflags interval');
	push(lines, sprintf('\t\telements = { %s }', join(', ', BYPASS_V4)));
	push(lines, '\t}');
	push(lines, '');
	push(lines, '\tset mwan_bypass_v6 {');
	push(lines, '\t\ttype ipv6_addr');
	push(lines, '\t\tflags interval');
	push(lines, sprintf('\t\telements = { %s }', join(', ', BYPASS_V6)));
	push(lines, '\t}');
	push(lines, '');

	/* Dynamic P2P endpoint sets (populated from DPI Swarm/BT detection or manual injection) */
	push(lines, '\tset mwan_p2p_ep_v4 {');
	push(lines, '\t\ttype ipv4_addr . inet_service');
	push(lines, '\t\tsize 2048');
	push(lines, '\t\tflags dynamic, timeout');
	push(lines, '\t\ttimeout 5m');
	push(lines, '\t}');
	push(lines, '');
	push(lines, '\tset mwan_p2p_ep_v6 {');
	push(lines, '\t\ttype ipv6_addr . inet_service');
	push(lines, '\t\tsize 1024');
	push(lines, '\t\tflags dynamic, timeout');
	push(lines, '\t\ttimeout 5m');
	push(lines, '\t}');
	push(lines, '');

	/* Per-member dynamic sliding-timeout Session Persistence sets */
	for (let sd in sticky_defs) {
		push(lines, sprintf('\tset %s {', sd.set_v4));
		push(lines, sprintf('\t\ttype %s', sd.key_v4));
		push(lines, '\t\tsize 8192');
		push(lines, '\t\tflags dynamic, timeout');
		push(lines, sprintf('\t\ttimeout %ds', sd.timeout));
		push(lines, '\t}');
		push(lines, '');
		push(lines, sprintf('\tset %s {', sd.set_v6));
		push(lines, sprintf('\t\ttype %s', sd.key_v6));
		push(lines, '\t\tsize 4096');
		push(lines, '\t\tflags dynamic, timeout');
		push(lines, sprintf('\t\ttimeout %ds', sd.timeout));
		push(lines, '\t}');
		push(lines, '');
	}

	/* Custom / ISP IP-sets */
	for (let isid in sort(keys(ipsets))) {
		let iset = ipsets[isid];
		if (!iset.enabled)
			continue;
		push(lines, sprintf('\tset mwan_set_%s {', iset.id));
		push(lines, sprintf('\t\ttype %s', iset.family == 'ipv6' ? 'ipv6_addr' : 'ipv4_addr'));
		push(lines, '\t\tflags interval');
		if (length(iset.entries) > 0)
			push(lines, sprintf('\t\telements = { %s }', join(', ', iset.entries)));
		push(lines, '\t}');
		push(lines, '');
	}

	/* Per-WAN mark helper chains (sticky ctmark and per-packet non-sticky) */
	for (let s in policy_svcs) {
		let mh = topo.mark_hex(s.mark_id);
		push(lines, sprintf('\tchain mark_%s {', s.id));
		push(lines, sprintf('\t\tct mark set ct mark & 0xff00ffff | %s', mh));
		push(lines, sprintf('\t\tmeta mark set meta mark & 0xff00ffff | %s', mh));
		push(lines, sprintf('\t\tcounter comment "rtl9617c-mwan:svc:%s"', s.id));
		push(lines, '\t\treturn');
		push(lines, '\t}');
		push(lines, '');
		push(lines, sprintf('\tchain mark_nosticky_%s {', s.id));
		push(lines, sprintf('\t\tmeta mark set meta mark & 0xff00ffff | %s', mh));
		push(lines, sprintf('\t\tcounter comment "rtl9617c-mwan:svc_ns:%s"', s.id));
		push(lines, '\t\treturn');
		push(lines, '\t}');
		push(lines, '');
	}

	/* Per-member pick helper chains for dynamic Session Persistence pools */
	for (let sd in sticky_defs) {
		push(lines, sprintf('\tchain pick_%s_%s {', sd.pool_id, sd.service_id));
		push(lines, sprintf('\t\tmeta nfproto ipv4 update @%s { %s timeout %ds }', sd.set_v4, sd.expr_v4, sd.timeout));
		push(lines, sprintf('\t\tmeta nfproto ipv6 update @%s { %s timeout %ds }', sd.set_v6, sd.expr_v6, sd.timeout));
		push(lines, sprintf('\t\tcounter goto mark_%s comment "rtl9617c-mwan:pool_pick:%s:%s"', sd.service_id, sd.pool_id, sd.service_id));
		push(lines, '\t}');
		push(lines, '');
	}

	/* Per-pool dispatch chains (health-aware smart session persistence, PCC, overflow, failover, lowest-latency, per-conn) */
	for (let pid in sort(keys(pools))) {
		let pool = pools[pid];
		if (!pool.enabled)
			continue;
		let pol = topo.normalize_pool_policy(pool.policy);
		let prt = pool_runtimes[pid] || {};
		let active = resolve_pool_active(pool, svc_by_id, health_map, prt);
		push(lines, sprintf('\tchain pool_%s {', pool.id));
		if (length(active) == 0) {
			if (pool.fallback == 'unreachable')
				push(lines, sprintf('\t\tcounter reject comment "rtl9617c-mwan:pool_down:%s"', pool.id));
			else
				push(lines, sprintf('\t\tcounter return comment "rtl9617c-mwan:pool_fallback:%s"', pool.id));
		} else if (topo.is_sticky_pool_policy(pol)) {
			let expr_v4 = (pol == 'src_sticky') ? 'ip saddr' : 'ip saddr . ip daddr';
			let expr_v6 = (pol == 'src_sticky') ? 'ip6 saddr' : 'ip6 saddr . ip6 daddr';
			let tmo = pool.sticky_timeout || 600;
			/* 1. Check ONLY online members' dynamic sets; hit refreshes sliding timeout (zero global rehash!) */
			for (let a in active) {
				let s4 = sticky_set_name(pool.id, a.service_id, 'v4');
				let s6 = sticky_set_name(pool.id, a.service_id, 'v6');
				push(lines, sprintf('\t\t%s @%s update @%s { %s timeout %ds } counter goto mark_%s comment "rtl9617c-mwan:sticky:%s:%s"',
					expr_v4, s4, s4, expr_v4, tmo, a.service_id, pool.id, a.service_id));
				push(lines, sprintf('\t\t%s @%s update @%s { %s timeout %ds } counter goto mark_%s comment "rtl9617c-mwan:sticky6:%s:%s"',
					expr_v6, s6, s6, expr_v6, tmo, a.service_id, pool.id, a.service_id));
			}
			/* 2. Miss or dead WAN -> select online member by effective weight and record into its set */
			if (length(active) == 1) {
				push(lines, sprintf('\t\tgoto pick_%s_%s', pool.id, active[0].service_id));
			} else {
				let wb = build_weight_buckets(active, sprintf('pick_%s_', pool.id));
				push(lines, sprintf('\t\tnumgen inc mod %d vmap { %s }', wb.total_w, wb.buckets_str));
			}
		} else if (length(active) == 1) {
			push(lines, sprintf('\t\tcounter goto mark_%s comment "rtl9617c-mwan:pool_pick:%s:%s"', active[0].service_id, pool.id, active[0].service_id));
		} else if (pol == 'pcc_src_dst') {
			let wb = build_weight_buckets(active, 'mark_');
			push(lines, sprintf('\t\tmeta nfproto ipv4 jhash ip saddr . ip daddr mod %d vmap { %s }', wb.total_w, wb.buckets_str));
			push(lines, sprintf('\t\tmeta nfproto ipv6 jhash ip6 saddr . ip6 daddr mod %d vmap { %s }', wb.total_w, wb.buckets_str));
		} else {
			/* per_conn / balanced / overflow / failover-equal-priority */
			let wb = build_weight_buckets(active, 'mark_');
			push(lines, sprintf('\t\tnumgen inc mod %d vmap { %s }', wb.total_w, wb.buckets_str));
		}
		push(lines, '\t}');
		push(lines, '');
	}

	/* Sticky restore chain: restores online WAN marks, clears dead WAN marks for instant failover. */
	push(lines, '\tchain restore_mark {');
	for (let s in policy_svcs) {
		let mh = topo.mark_hex(s.mark_id);
		if (is_svc_online(s.id, health_map)) {
			push(lines, sprintf('\t\tct mark & 0x00ff0000 == %s meta mark set meta mark & 0xff00ffff | %s return', mh, mh));
		} else {
			/* Clear failed WAN mark from ct so prerouting re-evaluates rules/pools immediately. */
			push(lines, sprintf('\t\tct mark & 0x00ff0000 == %s ct mark set ct mark & 0xff00ffff counter comment "rtl9617c-mwan:clear_dead:%s"', mh, s.id));
		}
	}
	push(lines, '\t}');
	push(lines, '');

	/* Main prerouting steering chain (priority mangle + 5: AFTER transparent proxies' mangle hooks,
	 * BEFORE dstnat & routing decision & fw4 forward / FE offload).
	 */
	push(lines, '\tchain prerouting {');
	push(lines, '\t\ttype filter hook prerouting priority mangle + 5; policy accept;');
	push(lines, '\t\t# 1. Pin inbound WAN connections (port forwarding / remote access) to their ingress WAN');
	let wan_devs = [];
	let wan_dev_seen = {};
	for (let s in all_routed_svcs) {
		let m = compiled.service_meta[s.id];
		if (!m)
			continue;
		let d = (s.mode == 'pppoe')
			? (m.l3_device || sprintf('pppoe-%s', m.iface))
			: (m.l3_device || m.device || '');
		if (d != '' && !exists(wan_dev_seen, d)) {
			wan_dev_seen[d] = true;
			push(wan_devs, sprintf('"%s"', d));
		}
		let uses_pt = (exists(m, 'uses_policy_table')) ? m.uses_policy_table : (s.defaultroute !== false);
		if (d != '' && uses_pt && s.mark_id != null) {
			let mh = topo.mark_hex(s.mark_id);
			push(lines, sprintf('\t\tiifname "%s" ct state new ct mark set ct mark & 0xff00ffff | %s counter comment "rtl9617c-mwan:inbound:%s"', d, mh, s.id));
		}
	}
	if (length(wan_devs) > 0)
		push(lines, sprintf('\t\tiifname { %s } return', join(', ', wan_devs)));
	push(lines, '');

	if (proxy_compat) {
		push(lines, '\t\t# 2. Transparent proxy zero-conflict guardrails (OpenClash / Nikki / PassWall / HomeProxy)');
		push(lines, sprintf('\t\tiifname { %s } return', join(', ', map(PROXY_IFACES, x => sprintf('"%s"', x)))));
		push(lines, '\t\tmeta mark & 0x0000ffff != 0 return');
		push(lines, '');
	}

	push(lines, '\t\t# 3. Skip router-local, LAN private, Fake-IP (198.18.0.0/15), and multicast destinations');
	push(lines, '\t\tfib daddr type { local, broadcast, multicast } return');
	push(lines, '\t\tip daddr @mwan_bypass_v4 return');
	push(lines, '\t\tip6 daddr @mwan_bypass_v6 return');
	push(lines, '');
	push(lines, '\t\t# 4. Restore per-connection ct mark on established flows (preserving qos-v2 upper byte)');
	push(lines, '\t\tct mark & 0x00ff0000 != 0 jump restore_mark');
	push(lines, '\t\tmeta mark & 0x00ff0000 != 0 return');
	push(lines, '');

	/* 5. Auto port-steering rules from port_bind routed:<service_id> */
	for (let ps in (compiled.plan.port_steering_auto || [])) {
		if (!exists(svc_by_id, ps.service_id) || svc_by_id[ps.service_id].defaultroute === false)
			continue;
		if (!is_svc_online(ps.service_id, health_map))
			continue;
		push(lines, sprintf('\t\tiifname "%s" counter goto mark_%s comment "rtl9617c-mwan:port_bind:%s"', ps.port, ps.service_id, ps.port));
	}

	/* 6. User-defined explicit policy steering rules (highest priority, human-in-the-loop override) */
	for (let r in (raw_cfg.rules || [])) {
		if (!topo.is_truthy(r.enabled ?? '1'))
			continue;
		let expr = build_rule_expr(r, ipsets);
		let tgt = trim('' + (r.target ?? ''));
		let pm = match(tgt, /^pool:([a-z][a-z0-9_]{0,19})$/);
		let action = null;
		let is_reject = false;
		if (pm && exists(pools, pm[1]) && pools[pm[1]].enabled) {
			action = sprintf('counter goto pool_%s', pm[1]);
		} else if (exists(svc_by_id, tgt) && svc_by_id[tgt].enabled && topo.is_route_mode(svc_by_id[tgt].mode) && svc_by_id[tgt].defaultroute !== false) {
			if (!is_svc_online(tgt, health_map)) {
				if ((r.on_offline || 'fallback') == 'reject') {
					action = 'counter reject';
					is_reject = true;
				} else {
					continue;
				}
			} else {
				let sticky = topo.is_truthy(r.sticky ?? '1');
				action = sprintf('counter goto %s%s', sticky ? 'mark_' : 'mark_nosticky_', tgt);
			}
		}
		if (!action)
			continue;
		let rid = r.id || 'unnamed';
		let cmt = is_reject ? sprintf('rtl9617c-mwan:rule_reject:%s', rid) : sprintf('rtl9617c-mwan:rule:%s', rid);
		let prefix = expr != '' ? (expr + ' ') : '';
		if (topo.is_truthy(r.match_p2p ?? '0')) {
			push(lines, sprintf('\t\t%sct mark & 0x40000000 != 0 %s comment "%s"', prefix, action, cmt));
			push(lines, sprintf('\t\t%smeta l4proto { tcp, udp } ip saddr . th sport @mwan_p2p_ep_v4 %s comment "%s"', prefix, action, cmt));
			push(lines, sprintf('\t\t%smeta l4proto { tcp, udp } ip6 saddr . th sport @mwan_p2p_ep_v6 %s comment "%s"', prefix, action, cmt));
		} else {
			push(lines, sprintf('\t\t%s%s comment "%s"', prefix, action, cmt));
		}
	}

	/* 7. Global P2P / Multi-thread Acceleration (bypasses Session Persistence into per-conn pool) */
	if (p2p_en && p2p_pid != '' && exists(pools, p2p_pid) && pools[p2p_pid].enabled) {
		push(lines, '');
		push(lines, sprintf('\t\t# P2P / multi-thread aggregation (DPI BT mark + learned P2P endpoints -> pool_%s)', p2p_pid));
		push(lines, sprintf('\t\tct mark & 0x40000000 != 0 counter goto pool_%s comment "rtl9617c-mwan:p2p:bt_mark"', p2p_pid));
		push(lines, sprintf('\t\tmeta l4proto { tcp, udp } ip saddr . th sport @mwan_p2p_ep_v4 counter goto pool_%s comment "rtl9617c-mwan:p2p:ep_v4"', p2p_pid));
		push(lines, sprintf('\t\tmeta l4proto { tcp, udp } ip6 saddr . th sport @mwan_p2p_ep_v6 counter goto pool_%s comment "rtl9617c-mwan:p2p:ep_v6"', p2p_pid));
	}

	/* 8. Default pool fallback (if configured) */
	let def_pool = g.default_pool || '';
	if (def_pool != '' && exists(pools, def_pool) && pools[def_pool].enabled) {
		push(lines, '');
		push(lines, '\t\t# Default multi-WAN pool');
		push(lines, sprintf('\t\tgoto pool_%s', def_pool));
	}

	push(lines, '\t}');
	push(lines, '');
	push(lines, '\t# Router-originated output: optional proxy outbound WAN pinning + ingress WAN reply restore');
	push(lines, '\tchain output {');
	push(lines, '\t\ttype route hook output priority mangle + 10; policy accept;');
	push(lines, '\t\tfib daddr type { local, broadcast, multicast } return');
	push(lines, '\t\tip daddr @mwan_bypass_v4 return');
	push(lines, '\t\tip6 daddr @mwan_bypass_v6 return');

	let pmark = topo.valid_fwmark_val(g.proxy_outbound_mark ?? '');
	let ptgt = trim('' + (g.proxy_outbound_target ?? ''));
	if (pmark && pmark != '' && ptgt != '' && exists(svc_by_id, ptgt) &&
	    svc_by_id[ptgt].enabled && topo.is_route_mode(svc_by_id[ptgt].mode) &&
	    svc_by_id[ptgt].defaultroute !== false && is_svc_online(ptgt, health_map)) {
		push(lines, sprintf('\t\tmeta mark & 0x0000ffff == %s counter goto mark_%s comment "rtl9617c-mwan:proxy_out:%s"', pmark, ptgt, ptgt));
	}
	if (proxy_compat)
		push(lines, '\t\tmeta mark & 0x0000ffff != 0 return');

	push(lines, '\t\tct mark & 0x00ff0000 != 0 meta mark & 0x00ff0000 == 0 jump restore_mark');
	push(lines, '\t}');
	push(lines, '}');

	/* In hot_reload mode, flush ONLY offline members' sticky sets so healthy WANs suffer zero rehash. */
	if (hot_reload && length(offline_sticky_sets) > 0) {
		push(lines, '');
		for (let os in offline_sticky_sets)
			push(lines, sprintf('flush set inet %s %s', NFT_TABLE_NAME, os));
	}

	return join('\n', lines) + '\n';
}

/**
 * Build deterministic ip rule list (pref 15000..15049) mapping fwmark [23:16] -> table 120..149.
 */
export function build_ip_rules(compiled) {
	let rules = [];
	let idx = 0;
	for (let s in (compiled.services || [])) {
		if (!s.enabled || !topo.is_route_mode(s.mode) || s.table_id == null || s.mark_id == null)
			continue;
		let meta = compiled.service_meta ? compiled.service_meta[s.id] : null;
		let uses_pt = (meta && exists(meta, 'uses_policy_table')) ? meta.uses_policy_table : (s.defaultroute !== false);
		if (!uses_pt)
			continue;
		push(rules, {
			service_id: s.id,
			iface: meta?.iface || (topo.MANAGED_PREFIX + s.id),
			pref: topo.MWAN_RULE_PREF_BASE + idx,
			fwmark: sprintf('%s/0x%08x', topo.mark_hex(s.mark_id), topo.MWAN_MARK_MASK),
			table: s.table_id
		});
		idx++;
	}
	return rules;
}

/* ---- Pure Route Simulation Helpers (for Visual Dashboard Route Simulator) ---- */

function ipv4_to_u32(ip) {
	let m = match(trim('' + (ip ?? '')), /^([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)$/);
	if (!m)
		return null;
	let a = int(m[1]), b = int(m[2]), c = int(m[3]), d = int(m[4]);
	if (a > 255 || b > 255 || c > 255 || d > 255)
		return null;
	return ((a * 16777216) + (b * 65536) + (c * 256) + d);
}

export function ipv4_in_cidr(ip, cidr) {
	let ip_n = ipv4_to_u32(ip);
	if (ip_n == null)
		return false;
	let parts = split(trim('' + (cidr ?? '')), '/');
	let net_n = ipv4_to_u32(parts[0]);
	if (net_n == null)
		return false;
	let plen = (length(parts) == 2) ? int(parts[1]) : 32;
	if (plen <= 0)
		return true;
	if (plen >= 32)
		return ip_n == net_n;
	let shift = 32 - plen;
	let div = 1;
	for (let i = 0; i < shift; i++)
		div *= 2;
	return int(ip_n / div) == int(net_n / div);
}

export function port_in_spec(port, spec) {
	let p = int(port || 0);
	let norm = topo.valid_port_spec(spec || '');
	if (!norm || norm == '')
		return true;
	if (p < 1 || p > 65535)
		return false;
	for (let tok in split(norm, /,[ \t]*/)) {
		let r = match(tok, /^([0-9]+)-([0-9]+)$/);
		if (r) {
			if (p >= int(r[1]) && p <= int(r[2]))
				return true;
		} else if (p == int(tok)) {
			return true;
		}
	}
	return false;
}

function ip_in_bypass_v4(ip) {
	for (let c in BYPASS_V4) {
		if (ipv4_in_cidr(ip, c))
			return c;
	}
	return null;
}

function rule_matches_query(r, q, ipsets) {
	let fam = r.family || 'ipv4';
	if (fam != 'both' && fam != q.family)
		return false;
	if (r.in_port && r.in_port != '' && r.in_port != q.in_port)
		return false;
	if (r.src_mac && r.src_mac != '' && lc(r.src_mac) != lc(q.src_mac || ''))
		return false;
	if (r.src_ip && r.src_ip != '') {
		if (q.family == 'ipv4' && !ipv4_in_cidr(q.src_ip, r.src_ip))
			return false;
		if (q.family == 'ipv6' && lc(q.src_ip) != lc(split(r.src_ip, '/')[0]))
			return false;
	}
	if (r.dst_ip && r.dst_ip != '') {
		if (q.family == 'ipv4' && !ipv4_in_cidr(q.dst_ip, r.dst_ip))
			return false;
		if (q.family == 'ipv6' && lc(q.dst_ip) != lc(split(r.dst_ip, '/')[0]))
			return false;
	}
	if (r.dst_ipset && r.dst_ipset != '') {
		let iset = ipsets ? ipsets[r.dst_ipset] : null;
		if (!iset || !iset.enabled)
			return false;
		let hit = false;
		for (let ent in (iset.entries || [])) {
			if (q.family == 'ipv4' && ipv4_in_cidr(q.dst_ip, ent)) {
				hit = true;
				break;
			}
		}
		if (!hit)
			return false;
	}
	let rproto = r.proto || 'any';
	if (rproto == 'tcp' && q.proto != 'tcp')
		return false;
	if (rproto == 'udp' && q.proto != 'udp')
		return false;
	if (rproto == 'tcpudp' && q.proto != 'tcp' && q.proto != 'udp')
		return false;
	if (rproto == 'icmp' && q.proto != 'icmp')
		return false;
	if (r.dst_port && r.dst_port != '' && !port_in_spec(q.dst_port, r.dst_port))
		return false;
	if (topo.is_truthy(r.match_p2p ?? '0') && !q.is_p2p)
		return false;
	return true;
}

/**
 * Pure simulation of Multi-WAN prerouting decision for a given packet query.
 * Returns step-by-step trace, matched rule/pool, sticky hit status, and resolved egress WAN.
 */
export function simulate_route_decision(compiled, raw_cfg, health_map, pool_runtimes, sticky_index, raw_q) {
	let q = {
		family: (raw_q && raw_q.family == 'ipv6') ? 'ipv6' : 'ipv4',
		in_port: trim('' + (raw_q?.in_port ?? '')),
		src_ip: trim('' + (raw_q?.src_ip ?? '192.168.1.100')),
		src_mac: lc(trim('' + (raw_q?.src_mac ?? ''))),
		dst_ip: trim('' + (raw_q?.dst_ip ?? '')),
		proto: lc(trim('' + (raw_q?.proto ?? 'tcp'))),
		dst_port: int(raw_q?.dst_port || 443),
		is_p2p: !!raw_q?.is_p2p
	};

	let g = (raw_cfg && raw_cfg.global) ? raw_cfg.global : {};
	let svc_by_id = {};
	for (let s in (compiled.services || []))
		svc_by_id[s.id] = s;
	let pools = compiled.pools || {};
	let ipsets = compiled.ipsets || {};
	let trace = [];

	if (!g.enabled) {
		push(trace, 'Multi-WAN orchestrator is disabled');
		return { ok: true, action: 'main_table', trace: trace, egress: null };
	}

	if (q.family == 'ipv4' && q.dst_ip != '') {
		let byp = ip_in_bypass_v4(q.dst_ip);
		if (byp) {
			let is_fake = (byp == '198.18.0.0/15');
			push(trace, sprintf('Destination %s matched bypass %s%s -> handed to %s',
				q.dst_ip, byp, is_fake ? ' (Transparent Proxy Fake-IP)' : ' (Local/Private/Multicast)',
				is_fake ? 'transparent proxy' : 'main routing table'));
			return { ok: true, action: is_fake ? 'proxy_bypass' : 'bypass', matched_by: byp, trace: trace, egress: null };
		}
	}

	function resolve_target_pool(pid, reason) {
		let pool = pools[pid];
		let pol = topo.normalize_pool_policy(pool.policy);
		let prt = (pool_runtimes && pool_runtimes[pid]) ? pool_runtimes[pid] : {};
		let active = resolve_pool_active(pool, svc_by_id, health_map, prt);
		push(trace, sprintf('%s -> pool "%s" (policy=%s, online_members=%d%s)',
			reason, pool.name || pid, pol, length(active),
			prt.overflow_active ? ', OVERFLOW ACTIVE' : ''));
		if (length(active) == 0) {
			let act = (pool.fallback == 'unreachable') ? 'reject' : 'main_table';
			push(trace, sprintf('All members offline -> fallback=%s', act));
			return { ok: true, action: act, pool_id: pid, pool_policy: pol, trace: trace, egress: null };
		}

		/* Check live sticky session hit when available */
		if (topo.is_sticky_pool_policy(pol) && sticky_index) {
			let skey = (pol == 'src_sticky') ? q.src_ip : sprintf('%s|%s', q.src_ip, q.dst_ip);
			for (let a in active) {
				let sname = sticky_set_name(pid, a.service_id, q.family == 'ipv6' ? 'v6' : 'v4');
				let smap = sticky_index[sname];
				if (smap && exists(smap, skey)) {
					let meta = compiled.service_meta[a.service_id] || {};
					push(trace, sprintf('Session Persistence HIT in @%s (remaining TTL %ds) -> %s',
						sname, smap[skey], a.service_id));
					return {
						ok: true,
						action: 'steer',
						pool_id: pid,
						pool_policy: pol,
						sticky_hit: true,
						sticky_ttl: smap[skey],
						trace: trace,
						egress: {
							service_id: a.service_id,
							name: svc_by_id[a.service_id]?.name || a.service_id,
							table_id: meta.table_id,
							mark_hex: meta.mark_hex,
							device: meta.l3_device || meta.device || '',
							accel: meta.accel_expected || 'hw_nat'
						},
						candidates: active
					};
				}
			}
		}

		let total_w = 0;
		for (let a in active)
			total_w += a.weight;
		let chosen = active[0];
		let pcts = map(active, a => sprintf('%s (%d%%)', a.service_id, int((a.weight * 100.0 / total_w) + 0.5)));
		push(trace, sprintf('Candidate distribution: %s', join(', ', pcts)));
		let meta = compiled.service_meta[chosen.service_id] || {};
		return {
			ok: true,
			action: 'steer',
			pool_id: pid,
			pool_policy: pol,
			sticky_hit: false,
			trace: trace,
			egress: {
				service_id: chosen.service_id,
				name: svc_by_id[chosen.service_id]?.name || chosen.service_id,
				table_id: meta.table_id,
				mark_hex: meta.mark_hex,
				device: meta.l3_device || meta.device || '',
				accel: meta.accel_expected || 'hw_nat'
			},
			candidates: active
		};
	}

	/* Auto port steering */
	for (let ps in (compiled.plan.port_steering_auto || [])) {
		if (q.in_port != '' && ps.port == q.in_port && is_svc_online(ps.service_id, health_map)) {
			let meta = compiled.service_meta[ps.service_id] || {};
			push(trace, sprintf('Matched physical port steering %s -> %s', ps.port, ps.service_id));
			return {
				ok: true,
				action: 'steer',
				matched_rule: 'port_bind:' + ps.port,
				trace: trace,
				egress: {
					service_id: ps.service_id,
					name: svc_by_id[ps.service_id]?.name || ps.service_id,
					table_id: meta.table_id,
					mark_hex: meta.mark_hex,
					device: meta.l3_device || meta.device || '',
					accel: meta.accel_expected || 'hw_nat'
				}
			};
		}
	}

	/* User rules */
	for (let r in (raw_cfg.rules || [])) {
		if (!topo.is_truthy(r.enabled ?? '1'))
			continue;
		if (!rule_matches_query(r, q, ipsets))
			continue;
		let tgt = trim('' + (r.target ?? ''));
		let pm = match(tgt, /^pool:([a-z][a-z0-9_]{0,19})$/);
		if (pm && exists(pools, pm[1]) && pools[pm[1]].enabled) {
			let res = resolve_target_pool(pm[1], sprintf('Matched rule "%s" (%s)', r.name || r.id, r.id));
			res.matched_rule = r.id;
			return res;
		}
		if (exists(svc_by_id, tgt) && svc_by_id[tgt].enabled && topo.is_route_mode(svc_by_id[tgt].mode)) {
			if (!is_svc_online(tgt, health_map)) {
				if ((r.on_offline || 'fallback') == 'reject') {
					push(trace, sprintf('Matched rule "%s" -> target WAN %s is OFFLINE and on_offline=reject -> REJECT (strict no-leak)', r.name || r.id, tgt));
					return { ok: true, action: 'reject', matched_rule: r.id, trace: trace, egress: null };
				}
				push(trace, sprintf('Matched rule "%s" -> target WAN %s is OFFLINE (on_offline=fallback) -> continuing', r.name || r.id, tgt));
				continue;
			}
			let meta = compiled.service_meta[tgt] || {};
			push(trace, sprintf('Matched explicit rule "%s" (%s) -> WAN %s', r.name || r.id, r.id, tgt));
			return {
				ok: true,
				action: 'steer',
				matched_rule: r.id,
				trace: trace,
				egress: {
					service_id: tgt,
					name: svc_by_id[tgt]?.name || tgt,
					table_id: meta.table_id,
					mark_hex: meta.mark_hex,
					device: meta.l3_device || meta.device || '',
					accel: meta.accel_expected || 'hw_nat'
				}
			};
		}
	}

	/* Global P2P acceleration */
	let p2p_pid = trim('' + (g.p2p_accel_pool || ''));
	if (q.is_p2p && topo.is_truthy(g.p2p_accel_enabled ?? '0') && p2p_pid != '' && exists(pools, p2p_pid) && pools[p2p_pid].enabled) {
		let res = resolve_target_pool(p2p_pid, 'Matched P2P / Multi-Thread Acceleration (bypasses Session Persistence)');
		res.matched_rule = 'p2p_accel';
		return res;
	}

	/* Default pool */
	let def_pool = g.default_pool || '';
	if (def_pool != '' && exists(pools, def_pool) && pools[def_pool].enabled)
		return resolve_target_pool(def_pool, 'Fell through to Default Multi-WAN Pool');

	push(trace, 'No rule or default pool matched -> routed via main table metric');
	return { ok: true, action: 'main_table', trace: trace, egress: null };
}
