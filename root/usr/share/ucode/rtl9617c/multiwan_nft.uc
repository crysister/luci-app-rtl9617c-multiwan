// SPDX-License-Identifier: GPL-2.0-or-later
// nftables & policy routing generator for RTL9617C Multi-WAN (ctmark 0x00ff0000 isolated from qos-v2 0xff000000).
'use strict';

import * as topo from 'rtl9617c.multiwan_topo';

export const NFT_TABLE_NAME = 'rtl9617c_mwan';

/* Private/local destinations that must never be policy-routed out a WAN. */
export const BYPASS_V4 = [
	'0.0.0.0/8',
	'10.0.0.0/8',
	'100.64.0.0/10',
	'127.0.0.0/8',
	'169.254.0.0/16',
	'172.16.0.0/12',
	'192.168.0.0/16',
	'224.0.0.0/4',
	'240.0.0.0/4'
];

export const BYPASS_V6 = [
	'::1/128',
	'fc00::/7',
	'fe80::/10',
	'ff00::/8'
];

function svc_health_status(svc_id, health_map) {
	if (!health_map || !exists(health_map, svc_id))
		return 'online';
	let st = health_map[svc_id];
	if (type(st) == 'object')
		return st.status || 'online';
	return '' + st;
}

function is_svc_online(svc_id, health_map) {
	return svc_health_status(svc_id, health_map) != 'offline';
}

/**
 * Compute active pool members given optional live health_map.
 * - failover: prefers 'online'/'degraded' members by lowest priority; falls back to 'standby'
 *   (recovered while recover_failback=0) only if no primary-online member remains.
 * - balanced: includes all online members with their weights (falls back to standby if needed).
 */
export function resolve_pool_active(pool, svc_by_id, health_map) {
	let primary = [];
	let standby = [];
	for (let m in (pool.members || [])) {
		let svc = svc_by_id[m.service_id];
		if (!svc || !svc.enabled || !topo.is_route_mode(svc.mode) || svc.defaultroute === false)
			continue;
		let st = svc_health_status(m.service_id, health_map);
		if (st == 'offline')
			continue;
		let item = {
			service_id: m.service_id,
			mark_id: svc.mark_id,
			priority: m.priority,
			weight: m.weight > 0 ? m.weight : 1
		};
		if (st == 'standby')
			push(standby, item);
		else
			push(primary, item);
	}
	let candidates = length(primary) > 0 ? primary : standby;
	if (length(candidates) == 0)
		return [];

	if (pool.policy == 'failover') {
		let min_prio = candidates[0].priority;
		for (let c in candidates) {
			if (c.priority < min_prio)
				min_prio = c.priority;
		}
		return filter(candidates, c => c.priority == min_prio);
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

/**
 * Render complete standalone nftables ruleset for table inet rtl9617c_mwan.
 * Strictly manipulates ct mark & meta mark bits [23:16] (0x00ff0000) without touching
 * qos-v2 [31:24] (0xff000000) or lower 16 bits (0x0000ffff).
 */
export function render_nft_ruleset(compiled, raw_cfg, health_map) {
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

	push(lines, '# Auto-generated by luci-app-rtl9617c-multiwan — DO NOT EDIT');
	push(lines, sprintf('table inet %s', NFT_TABLE_NAME));
	push(lines, sprintf('delete table inet %s', NFT_TABLE_NAME));
	push(lines, '');

	if (!raw_cfg.global || !raw_cfg.global.enabled || length(policy_svcs) == 0)
		return join('\n', lines) + '\n';

	push(lines, sprintf('table inet %s {', NFT_TABLE_NAME));

	/* Local/private bypass sets */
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

	/* Phase 3: Custom / ISP IP-sets */
	let ipsets = compiled.ipsets || {};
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

	/* Per-WAN mark helper chains (sticky and non-sticky) */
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

	/* Per-pool dispatch chains (health-aware failover & weighted load balancing) */
	let pools = compiled.pools || {};
	for (let pid in sort(keys(pools))) {
		let pool = pools[pid];
		if (!pool.enabled)
			continue;
		let active = resolve_pool_active(pool, svc_by_id, health_map);
		push(lines, sprintf('\tchain pool_%s {', pool.id));
		if (length(active) == 0) {
			if (pool.fallback == 'unreachable')
				push(lines, sprintf('\t\tcounter reject comment "rtl9617c-mwan:pool_down:%s"', pool.id));
			else
				push(lines, sprintf('\t\tcounter return comment "rtl9617c-mwan:pool_fallback:%s"', pool.id));
		} else if (length(active) == 1) {
			push(lines, sprintf('\t\tgoto mark_%s', active[0].service_id));
		} else {
			let total_w = 0;
			for (let a in active)
				total_w += a.weight;
			let buckets = [];
			let cursor = 0;
			for (let a in active) {
				let end = cursor + a.weight - 1;
				let range_str = (cursor == end) ? sprintf('%d', cursor) : sprintf('%d-%d', cursor, end);
				push(buckets, sprintf('%s : goto mark_%s', range_str, a.service_id));
				cursor = end + 1;
			}
			push(lines, sprintf('\t\tnumgen inc mod %d vmap { %s }', total_w, join(', ', buckets)));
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

	/* Main prerouting steering chain (priority mangle - 10: before routing decision & before dstnat/qos-v2/fw4 forward). */
	push(lines, '\tchain prerouting {');
	push(lines, '\t\ttype filter hook prerouting priority mangle - 10; policy accept;');
	push(lines, '\t\t# Pin inbound WAN connections (port forwarding / remote access) to their ingress WAN before fib local check');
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
	push(lines, '\t\t# Skip router-local, LAN private, and multicast destinations');
	push(lines, '\t\tfib daddr type { local, broadcast, multicast } return');
	push(lines, '\t\tip daddr @mwan_bypass_v4 return');
	push(lines, '\t\tip6 daddr @mwan_bypass_v6 return');
	push(lines, '');
	push(lines, '\t\t# Restore sticky WAN mark on established flows (preserving qos-v2 upper byte)');
	push(lines, '\t\tct mark & 0x00ff0000 != 0 jump restore_mark');
	push(lines, '\t\tmeta mark & 0x00ff0000 != 0 return');
	push(lines, '');

	/* Auto port-steering rules from port_bind routed:<service_id> */
	for (let ps in (compiled.plan.port_steering_auto || [])) {
		if (!exists(svc_by_id, ps.service_id) || svc_by_id[ps.service_id].defaultroute === false)
			continue;
		if (!is_svc_online(ps.service_id, health_map))
			continue;
		push(lines, sprintf('\t\tiifname "%s" goto mark_%s comment "rtl9617c-mwan:port_bind:%s"', ps.port, ps.service_id, ps.port));
	}

	/* User-defined iKuai-style policy steering rules */
	for (let r in (raw_cfg.rules || [])) {
		if (!topo.is_truthy(r.enabled ?? '1'))
			continue;
		let expr = build_rule_expr(r, ipsets);
		let tgt = trim('' + (r.target ?? ''));
		let pm = match(tgt, /^pool:([a-z][a-z0-9_]{0,19})$/);
		let action = null;
		if (pm && exists(pools, pm[1]) && pools[pm[1]].enabled) {
			action = sprintf('goto pool_%s', pm[1]);
		} else if (exists(svc_by_id, tgt) && svc_by_id[tgt].enabled && topo.is_route_mode(svc_by_id[tgt].mode) && svc_by_id[tgt].defaultroute !== false) {
			if (!is_svc_online(tgt, health_map))
				continue;
			let sticky = topo.is_truthy(r.sticky ?? '1');
			action = sprintf('goto %s%s', sticky ? 'mark_' : 'mark_nosticky_', tgt);
		}
		if (!action)
			continue;
		let prefix = expr != '' ? (expr + ' ') : '';
		push(lines, sprintf('\t\t%s%s comment "rtl9617c-mwan:rule:%s"', prefix, action, r.id || 'unnamed'));
	}

	/* Default pool fallback (if configured) */
	let def_pool = raw_cfg.global.default_pool || '';
	if (def_pool != '' && exists(pools, def_pool) && pools[def_pool].enabled) {
		push(lines, '');
		push(lines, sprintf('\t\t# Default multi-WAN pool'));
		push(lines, sprintf('\t\tgoto pool_%s', def_pool));
	}

	push(lines, '\t}');
	push(lines, '');
	push(lines, '\t# Restore ingress WAN mark on router-originated replies (e.g. remote LuCI/SSH/VPN on secondary WAN)');
	push(lines, '\tchain output {');
	push(lines, '\t\ttype route hook output priority mangle - 10; policy accept;');
	push(lines, '\t\tfib daddr type { local, broadcast, multicast } return');
	push(lines, '\t\tip daddr @mwan_bypass_v4 return');
	push(lines, '\t\tip6 daddr @mwan_bypass_v6 return');
	push(lines, '\t\tct mark & 0x00ff0000 != 0 meta mark & 0x00ff0000 == 0 jump restore_mark');
	push(lines, '\t}');
	push(lines, '}');

	return join('\n', lines) + '\n';
}

/**
 * Build deterministic ip rule list (pref 1100..1199) mapping fwmark [23:16] -> table 120..149.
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
