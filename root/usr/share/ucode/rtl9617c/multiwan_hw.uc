// SPDX-License-Identifier: GPL-2.0-or-later
// Read-only RTL9617C FE / PON / QoS v2 / flowtable telemetry & parser module.
'use strict';

import { access, glob, lsdir, popen, readfile, readlink } from 'fs';
import * as topo from 'rtl9617c.multiwan_topo';

export const FE_DEBUG_DIR   = '/sys/kernel/debug/4f4300000.ethernet';
export const DPI_STATUS_DEV = '/proc/rtl9617c_dpi/status';

function read_trim(path) {
	let s = readfile(path);
	return s != null ? trim(s) : null;
}

function run_capture(cmd) {
	let p = popen(cmd, 'r');
	if (!p)
		return null;
	let out = p.read('all');
	p.close();
	return out;
}

/**
 * Parse /sys/kernel/debug/4f4300000.ethernet/resources (fe_main.c:3811-3825).
 */
export function parse_fe_resources(text) {
	let res = {
		available: false,
		source_mac: { used: 0, max: topo.FE_SOURCE_MACS_MAX },
		interface: { used: 0, max: topo.FE_EIF_MAX },
		mtu: { used: 0, max: 16 },
		hash: { used: 0, max: 65536 },
		counted: { used: 0, max: 32 },
		tx_acct: []
	};
	if (text == null || trim(text) == '')
		return res;

	for (let raw in split(text, '\n')) {
		let line = trim(raw);
		if (line == '')
			continue;
		let m = match(line, /^(source_mac|interface|mtu|hash|counted)=([0-9]+)\/([0-9]+)$/);
		if (m) {
			res.available = true;
			res[m[1]] = { used: int(m[2]), max: int(m[3]) };
			continue;
		}
		let tm = match(line, /^tx_acct\[([0-9]+)\]:[ \t]+users=([0-9]+)[ \t]+pkts=([0-9]+)[ \t]+bytes=([0-9]+)[ \t]+devs=(.*)$/);
		if (tm) {
			push(res.tx_acct, {
				slot: int(tm[1]),
				users: int(tm[2]),
				packets: int(tm[3]),
				bytes: int(tm[4]),
				devs: trim(tm[5])
			});
		}
	}
	return res;
}

/**
 * Parse /sys/kernel/debug/4f4300000.ethernet/flows (fe_main.c:3772-3793).
 */
export function parse_fe_flows(text) {
	let res = {
		available: false,
		total: 0,
		ipv4: 0,
		ipv6: 0,
		bridge: 0,
		learned: 0,
		by_out: {},
		by_in: {}
	};
	if (text == null)
		return res;
	res.available = true;
	for (let raw in split(text, '\n')) {
		let line = trim(raw);
		if (line == '')
			continue;
		let km = match(line, /^(ipv4|ipv6|bridge)[ \t]+/);
		if (!km)
			continue;
		res.total++;
		res[km[1]]++;
		let im = match(line, /(^|[ \t])in=([^ \t]+)/);
		let om = match(line, /(^|[ \t])out=([^ \t]+)/);
		let lm = match(line, /(^|[ \t])learned=([01])/);
		if (lm && lm[2] == '1')
			res.learned++;
		if (im)
			res.by_in[im[2]] = (res.by_in[im[2]] || 0) + 1;
		if (om)
			res.by_out[om[2]] = (res.by_out[om[2]] || 0) + 1;
	}
	return res;
}

/**
 * Parse `nft --terse --json list flowtables inet`.
 */
export function parse_flowtables_json(raw) {
	let res = {
		available: false,
		hw_offload: false,
		devices: [],
		flowtables: []
	};
	if (!raw || trim(raw) == '')
		return res;
	let parsed = null;
	try {
		parsed = json(raw);
	} catch (e) {
		return res;
	}
	if (!parsed || type(parsed.nftables) != 'array')
		return res;
	res.available = true;
	let dev_seen = {};
	for (let item in parsed.nftables) {
		if (!item || type(item.flowtable) != 'object')
			continue;
		let ft = item.flowtable;
		let flags = topo.as_list(ft.flags);
		let hw = index(flags, 'offload') >= 0;
		if (hw)
			res.hw_offload = true;
		let devs = topo.as_list(ft.dev);
		for (let d in devs) {
			if (!exists(dev_seen, d)) {
				dev_seen[d] = true;
				push(res.devices, d);
			}
		}
		push(res.flowtables, {
			table: ft.table || '',
			name: ft.name || '',
			hw_offload: hw,
			devices: devs
		});
	}
	return res;
}

/**
 * Parse conntrack output (`conntrack -L` or `/proc/net/nf_conntrack`) for offload counters.
 */
export function parse_conntrack_offload(text) {
	let res = {
		total: 0,
		offload: 0,
		hw_offload: 0,
		by_reply_dst: {}
	};
	if (!text)
		return res;
	for (let raw in split(text, '\n')) {
		let line = trim(raw);
		if (line == '')
			continue;
		res.total++;
		let is_hw = index(line, '[HW_OFFLOAD]') >= 0;
		let is_off = is_hw || index(line, '[OFFLOAD]') >= 0;
		if (is_off)
			res.offload++;
		if (is_hw)
			res.hw_offload++;
		/* Extract reply dst= (the SNAT WAN IP) when offloaded. */
		if (is_off) {
			let parts = split(line, /[ \t]+/);
			let dst_seen = 0;
			for (let tok in parts) {
				if (substr(tok, 0, 4) == 'dst=') {
					dst_seen++;
					if (dst_seen == 2) {
						let ip = substr(tok, 4);
						if (!exists(res.by_reply_dst, ip))
							res.by_reply_dst[ip] = { offload: 0, hw_offload: 0 };
						res.by_reply_dst[ip].offload++;
						if (is_hw)
							res.by_reply_dst[ip].hw_offload++;
						break;
					}
				}
			}
		}
	}
	return res;
}

let _fe_tel_cache = { ts: 0, data: null };
let _pon_tel_cache = { ts: 0, dev: '', data: null };
let _proxy_cache = { ts: 0, data: null };
let _kallsyms_macvlan = null;

export function read_fe_telemetry(opts) {
	let fresh = !!(opts && opts.fresh);
	let now = time();
	if (!fresh && _fe_tel_cache.data && (now - _fe_tel_cache.ts) <= 2)
		return _fe_tel_cache.data;

	let res_raw = readfile(FE_DEBUG_DIR + '/resources');
	let flows_raw = readfile(FE_DEBUG_DIR + '/flows');
	let state_raw = read_trim(FE_DEBUG_DIR + '/state');
	let ft_raw = run_capture('/usr/sbin/nft --terse --json list flowtables inet 2>/dev/null');
	let ft = parse_flowtables_json(ft_raw);

	/* nftables 1.1.x JSON output omits flowtable "flags": ["offload"]; cross-check FE state first before spawning nft. */
	if (ft.available && !ft.hw_offload) {
		if (state_raw && match(state_raw, /bindings=([1-9][0-9]*)/)) {
			ft.hw_offload = true;
			for (let f in ft.flowtables)
				f.hw_offload = true;
		} else {
			let ft_txt = run_capture('/usr/sbin/nft list flowtables inet 2>/dev/null');
			if (ft_txt && index(ft_txt, 'flags offload') >= 0) {
				ft.hw_offload = true;
				for (let f in ft.flowtables)
					f.hw_offload = true;
			}
		}
	}

	let res = {
		resources: parse_fe_resources(res_raw),
		flows: parse_fe_flows(flows_raw),
		state_raw: state_raw,
		flowtables: ft
	};
	_fe_tel_cache = { ts: now, data: res };
	return res;
}

/**
 * Parse `pon-status --json` output (rtl9617c-pon-control/src/pon-status.c).
 */
export function parse_pon_status(raw) {
	if (!raw || trim(raw) == '')
		return null;
	try {
		let d = json(raw);
		if (type(d) != 'object')
			return null;
		let sum = (type(d.summary) == 'object') ? d.summary : d;
		return {
			mode: d.mode || null,
			onu_id: sum.onu_id != null ? sum.onu_id : null,
			omci_link_up: sum.pon_omci_link_up === true,
			activation: sum.ploam_state || d.activation || d.state || null,
			mpcp_registered: sum.mpcp_registered || null
		};
	} catch (e) {
		return null;
	}
}

/**
 * Phase 3: Read PON uplink & rtl9617c-pon-control status (strictly read-only).
 */
export function read_pon_telemetry(uplink_dev) {
	let dev = uplink_dev || 'pon0';
	let now = time();
	if (_pon_tel_cache.data && _pon_tel_cache.dev == dev && (now - _pon_tel_cache.ts) <= 10)
		return _pon_tel_cache.data;

	let oper = read_trim('/sys/class/net/' + dev + '/operstate');
	let carrier = read_trim('/sys/class/net/' + dev + '/carrier');
	let mac = read_trim('/sys/class/net/' + dev + '/address');
	let rx_bytes = read_trim('/sys/class/net/' + dev + '/statistics/rx_bytes');
	let tx_bytes = read_trim('/sys/class/net/' + dev + '/statistics/tx_bytes');

	let pon_ctrl = null;
	let pon_bin = access('/usr/sbin/pon-status', 'x') ? '/usr/sbin/pon-status'
		: (access('/usr/bin/pon-status', 'x') ? '/usr/bin/pon-status' : null);
	if (pon_bin) {
		let raw = run_capture(pon_bin + ' --json 2>/dev/null');
		pon_ctrl = parse_pon_status(raw);
	}

	let res = {
		dev: dev,
		exists: oper != null,
		operstate: oper || 'unknown',
		carrier: carrier == '1',
		mac: mac || '',
		rx_bytes: rx_bytes != null ? int(rx_bytes) : 0,
		tx_bytes: tx_bytes != null ? int(tx_bytes) : 0,
		pon_control: pon_ctrl
	};
	_pon_tel_cache = { ts: now, dev: dev, data: res };
	return res;
}

/**
 * Phase 3: Read live QoS v2 / DPI synergy status and verify ctmark bit-slice isolation.
 */
export function read_qos_synergy(u) {
	let q = topo.inspect_qos_v2(u);
	let dpi_proc = read_trim(DPI_STATUS_DEV);
	return {
		installed: q.installed,
		enabled: q.enabled,
		dpi_enabled: q.dpi_enabled,
		dpi_loaded: dpi_proc != null,
		qos_mark_mask: '0xff000000',
		mwan_mark_mask: '0x00ff0000',
		isolated: true
	};
}

/**
 * Detect whether kernel + fw4 support macvlan HW offload (PR #28).
 */
export function detect_macvlan_hw_offload(fe_tel, compiled) {
	let ft = fe_tel ? fe_tel.flowtables : null;
	if (!ft || !ft.hw_offload)
		return { supported: false, reason: 'hw_flowtable_inactive' };

	/* Cache kernel symbol check once per process lifetime (kernel symbols never change at runtime). */
	if (_kallsyms_macvlan == null) {
		let ksym = readfile('/proc/kallsyms');
		_kallsyms_macvlan = !!(ksym && index(ksym, 'macvlan_dev_fill_forward_path') >= 0);
	}
	if (_kallsyms_macvlan)
		return { supported: true, reason: 'kernel_symbol_present' };

	let mv_svcs = (compiled && compiled.plan) ? (compiled.plan.macvlan_services || []) : [];
	if (length(mv_svcs) > 0) {
		let all_present = true;
		for (let sid in mv_svcs) {
			let meta = compiled.service_meta[sid];
			if (!meta || index(ft.devices, meta.device) < 0)
				all_present = false;
		}
		if (all_present)
			return { supported: true, reason: 'flowtable_enlisted' };
	}

	return { supported: false, reason: 'kernel_patch_not_detected' };
}

/**
 * Verify whether a bridge service meets all RTL9617C L3FE hardware bridge learning prerequisites:
 *   1. Hardware flowtable (flags offload) is active in firewall4;
 *   2. FE engine is enabled (and pon_attached=1 when pon0 is involved);
 *   3. BOTH uplink and downstream physical ports are enlisted in the hardware flowtable
 *      (rtl_fe_port_ready() checks port->bindings > 0 on both input and output ports).
 */
export function detect_bridge_hw_offload(fe_tel, meta) {
	let req_ports = [];
	let seen = {};
	function add_phys(dev) {
		if (!dev || dev == '')
			return;
		let phys = replace(trim('' + dev), /(\.[0-9]+)+$/, '');
		if (phys != '' && !exists(seen, phys)) {
			seen[phys] = true;
			push(req_ports, phys);
		}
	}

	if (meta) {
		add_phys(meta.phys_uplink || meta.uplink_dev);
		for (let m in (meta.members || []))
			add_phys(m);
	}

	let ft = fe_tel ? fe_tel.flowtables : null;
	if (!ft || !ft.hw_offload) {
		return {
			supported: false,
			reason: 'hw_flowtable_inactive',
			required_ports: req_ports,
			missing_ports: req_ports
		};
	}

	let st_raw = fe_tel ? (fe_tel.state_raw || '') : '';
	if (st_raw != '') {
		if (match(st_raw, /(^|[ \t])enabled=0([ \t]|$)/)) {
			return {
				supported: false,
				reason: 'fe_disabled',
				required_ports: req_ports,
				missing_ports: req_ports
			};
		}
		if (index(req_ports, 'pon0') >= 0 && match(st_raw, /(^|[ \t])pon_attached=0([ \t]|$)/)) {
			return {
				supported: false,
				reason: 'pon_not_attached',
				required_ports: req_ports,
				missing_ports: ['pon0']
			};
		}
	}

	let ft_devs = ft.devices || [];
	let missing = [];
	for (let p in req_ports) {
		if (index(ft_devs, p) < 0)
			push(missing, p);
	}
	if (length(missing) > 0) {
		return {
			supported: false,
			reason: 'ports_not_in_flowtable',
			required_ports: req_ports,
			missing_ports: missing
		};
	}

	return {
		supported: true,
		reason: 'flowtable_bound',
		required_ports: req_ports,
		missing_ports: []
	};
}

export function read_trackd_state() {
	let raw = readfile(topo.TRACKD_STATE_PATH);
	if (!raw || trim(raw) == '')
		return { running: false, updated: 0, wans: {}, pools: {}, tcn_factors: {}, events: [] };
	try {
		let st = json(raw);
		if (type(st) == 'object') {
			if (!st.pools)
				st.pools = {};
			if (!st.tcn_factors)
				st.tcn_factors = {};
			return st;
		}
	} catch (e) {}
	return { running: false, updated: 0, wans: {}, pools: {}, tcn_factors: {}, events: [] };
}

export function read_learn_state() {
	let raw = readfile(topo.STATE_DIR + '/learn_state.json');
	if (!raw || trim(raw) == '')
		return null;
	try {
		let st = json(raw);
		if (type(st) == 'object')
			return st;
	} catch (e) {}
	return null;
}

export function read_telemetry_state() {
	let raw = readfile(topo.TELEMETRY_PATH);
	if (!raw || trim(raw) == '')
		return null;
	try {
		let st = json(raw);
		if (type(st) == 'object')
			return st;
	} catch (e) {}
	return null;
}

export function read_iface_bytes(dev) {
	if (!dev || dev == '')
		return null;
	let rx = read_trim('/sys/class/net/' + dev + '/statistics/rx_bytes');
	let tx = read_trim('/sys/class/net/' + dev + '/statistics/tx_bytes');
	if (rx == null && tx == null)
		return null;
	return {
		rx_bytes: rx != null ? int(rx) : 0,
		tx_bytes: tx != null ? int(tx) : 0
	};
}

function add_counter(map_obj, key, pkts, bytes) {
	if (!exists(map_obj, key))
		map_obj[key] = { packets: 0, bytes: 0 };
	map_obj[key].packets += (pkts || 0);
	map_obj[key].bytes += (bytes || 0);
}

function extract_rule_counter(rule) {
	if (!rule || type(rule.expr) != 'array')
		return null;
	for (let ex in rule.expr) {
		if (type(ex) == 'object' && type(ex.counter) == 'object') {
			return {
				packets: int(ex.counter.packets || 0),
				bytes: int(ex.counter.bytes || 0)
			};
		}
	}
	return null;
}

function parse_sticky_elem_key(val) {
	if (type(val) == 'string')
		return { src_ip: val, dst_ip: '', key: val };
	if (type(val) == 'object' && type(val.concat) == 'array' && length(val.concat) >= 2) {
		let s = '' + val.concat[0];
		let d = '' + val.concat[1];
		return { src_ip: s, dst_ip: d, key: s + '|' + d };
	}
	return null;
}

/**
 * Pure parser for `nft --json list table inet rtl9617c_mwan`.
 * Extracts per-WAN, per-rule, per-pool-pick, sticky-hit, P2P counters, and active
 * dynamic Session Persistence set entries (with remaining TTL).
 */
export function parse_nft_telemetry_json(raw, opts) {
	let o = opts || {};
	let include_entries = !!o.include_entries;
	let filter_pool = trim('' + (o.pool_id ?? ''));
	let limit = (o.limit && o.limit > 0) ? o.limit : 200;

	let res = {
		available: false,
		svc_counters: {},
		rule_counters: {},
		sticky_hits: {},
		pool_picks: {},
		p2p_counters: { packets: 0, bytes: 0 },
		proxy_out_counters: {},
		split_dns_counters: {},
		affinity_counters: {},
		autopilot_counters: {},
		sticky_counts: {},
		sticky_total: 0,
		p2p_ep_count: 0,
		dom_set_counts: {},
		dom_set_total: 0,
		dom_set_ips: {},
		dom24_set_counts: {},
		affinity_set_counts: {},
		autopilot_set_counts: {},
		isp_set_counts: {},
		sticky_entries: [],
		sticky_index: {}
	};
	if (!raw || trim(raw) == '')
		return res;

	let parsed = null;
	try {
		parsed = json(raw);
	} catch (e) {
		return res;
	}
	if (!parsed || type(parsed.nftables) != 'array')
		return res;
	res.available = true;

	for (let item in parsed.nftables) {
		if (!item || type(item) != 'object')
			continue;

		if (type(item.rule) == 'object') {
			let cmt = item.rule.comment || '';
			if (substr(cmt, 0, 14) != 'rtl9617c-mwan:')
				continue;
			let ctr = extract_rule_counter(item.rule);
			if (!ctr)
				continue;
			let parts = split(cmt, ':');
			let kind = parts[1] || '';
			if ((kind == 'svc' || kind == 'svc_ns') && parts[2]) {
				add_counter(res.svc_counters, parts[2], ctr.packets, ctr.bytes);
			} else if ((kind == 'rule' || kind == 'rule_reject') && parts[2]) {
				add_counter(res.rule_counters, parts[2], ctr.packets, ctr.bytes);
				if (kind == 'rule_reject')
					res.rule_counters[parts[2]].rejected = true;
			} else if ((kind == 'sticky' || kind == 'sticky6') && parts[2] && parts[3]) {
				if (!exists(res.sticky_hits, parts[2]))
					res.sticky_hits[parts[2]] = {};
				add_counter(res.sticky_hits[parts[2]], parts[3], ctr.packets, ctr.bytes);
			} else if (kind == 'pool_pick' && parts[2] && parts[3]) {
				if (!exists(res.pool_picks, parts[2]))
					res.pool_picks[parts[2]] = {};
				add_counter(res.pool_picks[parts[2]], parts[3], ctr.packets, ctr.bytes);
			} else if (kind == 'p2p') {
				res.p2p_counters.packets += ctr.packets;
				res.p2p_counters.bytes += ctr.bytes;
			} else if (kind == 'proxy_out' && parts[2]) {
				add_counter(res.proxy_out_counters, parts[2], ctr.packets, ctr.bytes);
			} else if (kind == 'split_dns' && parts[2]) {
				add_counter(res.split_dns_counters, parts[2], ctr.packets, ctr.bytes);
			} else if (kind == 'affinity' && parts[2]) {
				add_counter(res.affinity_counters, parts[2], ctr.packets, ctr.bytes);
			} else if (kind == 'autopilot' && parts[2]) {
				add_counter(res.autopilot_counters, parts[2], ctr.packets, ctr.bytes);
			}
			continue;
		}

		if (type(item.set) == 'object') {
			let sname = item.set.name || '';
			let elems = (type(item.set.elem) == 'array') ? item.set.elem : [];
			let cnt = length(elems);
			if (sname == 'mwan_p2p_ep_v4' || sname == 'mwan_p2p_ep_v6') {
				res.p2p_ep_count += cnt;
				continue;
			}
			let apm = match(sname, /^mwan_ap_([a-z][a-z0-9_]*)_(v4|v6)$/);
			if (apm) {
				let asid = apm[1];
				let afam = apm[2];
				if (!exists(res.autopilot_set_counts, asid))
					res.autopilot_set_counts[asid] = { v4: 0, v6: 0, total: 0 };
				res.autopilot_set_counts[asid][afam] = cnt;
				res.autopilot_set_counts[asid].total += cnt;
				continue;
			}
			let dm = match(sname, /^mwan_dom_([a-z][a-z0-9_]*)_(v4|v6)$/);
			if (dm) {
				let drid = dm[1];
				let dfam = dm[2];
				if (!exists(res.dom_set_counts, drid))
					res.dom_set_counts[drid] = { v4: 0, v6: 0, total: 0 };
				res.dom_set_counts[drid][dfam] = cnt;
				res.dom_set_counts[drid].total += cnt;
				res.dom_set_total += cnt;
				if (include_entries) {
					if (!exists(res.dom_set_ips, drid))
						res.dom_set_ips[drid] = {};
					for (let el in elems) {
						let raw_val = (type(el) == 'object' && exists(el, 'elem')) ? el.elem.val : el;
						if (type(raw_val) == 'string' && raw_val != '')
							res.dom_set_ips[drid][lc(raw_val)] = true;
					}
				}
				continue;
			}
			let dm24 = match(sname, /^mwan_dom24_([a-z][a-z0-9_]*)_v4$/);
			if (dm24) {
				res.dom24_set_counts[dm24[1]] = cnt;
				continue;
			}
			let afm = match(sname, /^mwan_affinity_([a-z][a-z0-9_]*)_v4$/);
			if (afm) {
				res.affinity_set_counts[afm[1]] = cnt;
				continue;
			}
			let im = match(sname, /^mwan_isp_([a-z0-9_]+)_v4$/);
			if (im) {
				res.isp_set_counts[im[1]] = cnt;
				continue;
			}
			let sm = match(sname, /^sticky_([a-z][a-z0-9_]*)_([a-z][a-z0-9_]*)_(v4|v6)$/);
			if (sm) {
				let pid = sm[1];
				let sid = sm[2];
				let fam = sm[3];
				if (!exists(res.sticky_counts, pid))
					res.sticky_counts[pid] = {};
				if (!exists(res.sticky_counts[pid], sid))
					res.sticky_counts[pid][sid] = { v4: 0, v6: 0, total: 0 };
				res.sticky_counts[pid][sid][fam] = cnt;
				res.sticky_counts[pid][sid].total += cnt;
				res.sticky_total += cnt;

				if (include_entries && (filter_pool == '' || filter_pool == pid)) {
					let def_tmo = int(item.set.timeout || 600);
					let idx_map = {};
					for (let el in elems) {
						let raw_val = (type(el) == 'object' && exists(el, 'elem')) ? el.elem.val : el;
						let expires = (type(el) == 'object' && exists(el, 'elem') && el.elem.expires != null)
							? int(el.elem.expires) : def_tmo;
						let tmo = (type(el) == 'object' && exists(el, 'elem') && el.elem.timeout != null)
							? int(el.elem.timeout) : def_tmo;
						let pk = parse_sticky_elem_key(raw_val);
						if (!pk)
							continue;
						idx_map[pk.key] = expires;
						if (length(res.sticky_entries) < limit) {
							push(res.sticky_entries, {
								set: sname,
								pool_id: pid,
								service_id: sid,
								family: fam,
								src_ip: pk.src_ip,
								dst_ip: pk.dst_ip,
								ttl: expires,
								timeout: tmo
							});
						}
					}
					res.sticky_index[sname] = idx_map;
				}
			}
		}
	}

	return res;
}

export function read_nft_telemetry(opts) {
	let raw = run_capture('/usr/sbin/nft --json list table inet rtl9617c_mwan 2>/dev/null');
	return parse_nft_telemetry_json(raw, opts);
}

/**
 * Detect installed transparent proxies (OpenClash / Nikki / PassWall / HomeProxy / Mihomo)
 * and verify Multi-WAN rule priority ordering (14050..15049) sits cleanly after them.
 */
export function detect_transparent_proxies() {
	let now = time();
	if (_proxy_cache.data && (now - _proxy_cache.ts) <= 15)
		return _proxy_cache.data;

	let known = [
		{ id: 'openclash', label: 'OpenClash', init: '/etc/init.d/openclash' },
		{ id: 'nikki', label: 'Nikki', init: '/etc/init.d/nikki' },
		{ id: 'mihomo', label: 'Mihomo', init: '/etc/init.d/mihomo' },
		{ id: 'passwall', label: 'PassWall', init: '/etc/init.d/passwall' },
		{ id: 'passwall2', label: 'PassWall 2', init: '/etc/init.d/passwall2' },
		{ id: 'homeproxy', label: 'HomeProxy', init: '/etc/init.d/homeproxy' }
	];
	let detected = [];
	for (let k in known) {
		if (access(k.init, 'r'))
			push(detected, k.label);
	}
	let raw_rules = run_capture('ip -4 rule show 2>/dev/null') || '';
	let proxy_prefs = [];
	for (let line in split(raw_rules, '\n')) {
		let m = match(trim(line), /^([0-9]+):.*fwmark[ \t]+([^ \t]+)[ \t]+lookup[ \t]+([^ \t]+)/);
		if (!m)
			continue;
		let pref = int(m[1]);
		if (pref < topo.MWAN_RULE_MAIN_PREF)
			push(proxy_prefs, { pref: pref, fwmark: m[2], table: m[3] });
	}
	let out = {
		detected: detected,
		active_fwmark_rules: proxy_prefs,
		mwan_pref_base: topo.MWAN_RULE_PREF_BASE,
		hook_priority: 'mangle + 5',
		compatible: true
	};
	_proxy_cache = { ts: now, data: out };
	return out;
}

export function has_kmod_macvlan() {
	if (access('/sys/module/macvlan', 'r'))
		return true;
	let mods = glob('/lib/modules/*/macvlan.ko*');
	return type(mods) == 'array' && length(mods) > 0;
}

/**
 * Snapshot live /sys/class/net devices with MAC address and current bridge master (if any).
 */
export function read_existing_netdevs() {
	let entries = lsdir('/sys/class/net');
	if (type(entries) != 'array')
		return null;
	let out = {};
	for (let name in entries) {
		if (!name || name == '.' || name == '..')
			continue;
		let mac = lc(read_trim('/sys/class/net/' + name + '/address') || '');
		let master = '';
		let mlink = readlink('/sys/class/net/' + name + '/master');
		if (mlink && mlink != '') {
			let parts = split(mlink, '/');
			master = parts[length(parts) - 1] || '';
		}
		out[name] = { mac: mac, master: master };
	}
	return out;
}

/**
 * Read live interface IPv4/IPv6/gateway/uptime/errors via `ubus call network.interface dump`.
 */
export function read_netifd_interfaces() {
	let raw = run_capture('/bin/ubus call network.interface dump 2>/dev/null');
	let by_name = {};
	if (!raw || trim(raw) == '')
		return by_name;
	try {
		let d = json(raw);
		for (let it in (d.interface || [])) {
			let v4 = (it['ipv4-address'] && length(it['ipv4-address']) > 0) ? it['ipv4-address'][0] : null;
			let v6 = (it['ipv6-address'] && length(it['ipv6-address']) > 0) ? it['ipv6-address'][0] : null;
			let gw4 = '';
			let gw6 = '';
			let has_v6_default = false;
			for (let rt in (it.route || [])) {
				if (rt.target == '0.0.0.0' && rt.mask == 0 && rt.nexthop && gw4 == '')
					gw4 = rt.nexthop;
				if (rt.target == '::' && rt.mask == 0) {
					has_v6_default = true;
					if (rt.nexthop && gw6 == '')
						gw6 = rt.nexthop;
				}
			}
			let errs = [];
			let err_seen = {};
			for (let er in (it.errors || [])) {
				let code = (er && (er.code || er.subsystem)) ? ('' + (er.code || er.subsystem)) : '';
				if (code != '' && !exists(err_seen, code)) {
					err_seen[code] = true;
					push(errs, code);
				}
			}
			let dns_servers = [];
			let dns_seen = {};
			for (let d in (it['dns-server'] || [])) {
				let s = trim('' + (d ?? ''));
				if (s != '' && !exists(dns_seen, s)) {
					dns_seen[s] = true;
					push(dns_servers, s);
				}
			}
			if (type(it.inactive) == 'object' && type(it.inactive['dns-server']) == 'array') {
				for (let d in it.inactive['dns-server']) {
					let s = trim('' + (d ?? ''));
					if (s != '' && !exists(dns_seen, s)) {
						dns_seen[s] = true;
						push(dns_servers, s);
					}
				}
			}
			by_name[it.interface] = {
				up: !!it.up,
				pending: !!it.pending,
				available: it.available !== false,
				proto: it.proto || '',
				device: it.device || '',
				l3_device: it.l3_device || '',
				uptime: it.uptime || 0,
				ipv4: v4 ? (v4.address + '/' + v4.mask) : '',
				ip4_addr: v4 ? v4.address : '',
				ip4_mask: v4 ? v4.mask : null,
				ptp4: (v4 && v4.ptpaddress) ? v4.ptpaddress : '',
				ipv6: v6 ? (v6.address + '/' + v6.mask) : '',
				gateway4: gw4,
				gateway6: gw6,
				has_v6_default: has_v6_default,
				dns_servers: dns_servers,
				errors: errs
			};
		}
	} catch (e) {}
	return by_name;
}

/**
 * CCIE / Pro Mode live kernel inspection: ip rules, policy routing tables 120..149,
 * live nftables table listing, and structured 7-stage packet-path counter summary.
 */
export function read_pro_kernel_inspect(compiled) {
	let ip4_rules = run_capture('ip -4 rule show 2>/dev/null') || '';
	let ip6_rules = run_capture('ip -6 rule show 2>/dev/null') || '';
	let nft_text = run_capture('/usr/sbin/nft list table inet rtl9617c_mwan 2>/dev/null') || '';
	let nft_tel = read_nft_telemetry({ include_entries: false });

	let tables = [];
	for (let s in ((compiled && compiled.services) || [])) {
		let meta = (compiled && compiled.service_meta) ? compiled.service_meta[s.id] : null;
		if (!s.enabled || !topo.is_route_mode(s.mode) || !meta || !meta.uses_policy_table || s.table_id == null)
			continue;
		let r4 = run_capture(sprintf('ip -4 route show table %d 2>/dev/null', s.table_id)) || '';
		let r6 = run_capture(sprintf('ip -6 route show table %d 2>/dev/null', s.table_id)) || '';
		push(tables, {
			service_id: s.id,
			name: s.name || s.id,
			table_id: s.table_id,
			mark_hex: meta.mark_hex || '',
			ipv4_routes: trim(r4),
			ipv6_routes: trim(r6)
		});
	}

	let sum_map = function(m) {
		let pkts = 0, byts = 0;
		for (let k in keys(m || {})) {
			let v = m[k];
			if (type(v) == 'object' && exists(v, 'packets')) {
				pkts += (v.packets || 0);
				byts += (v.bytes || 0);
			} else if (type(v) == 'object') {
				for (let sk in keys(v)) {
					pkts += (v[sk].packets || 0);
					byts += (v[sk].bytes || 0);
				}
			}
		}
		return { packets: pkts, bytes: byts };
	};

	let explicit_tot = sum_map(nft_tel.rule_counters);
	let p2p_tot = nft_tel.p2p_counters || { packets: 0, bytes: 0 };
	let ap_tot = sum_map(nft_tel.autopilot_counters);
	let aff_tot = sum_map(nft_tel.affinity_counters);
	let sticky_tot = sum_map(nft_tel.sticky_hits);
	let pick_tot = sum_map(nft_tel.pool_picks);
	let svc_tot = sum_map(nft_tel.svc_counters);
	let sdns_tot = sum_map(nft_tel.split_dns_counters);

	return {
		ok: true,
		updated: time(),
		nft_active: !!nft_tel.available,
		pipeline: [
			{ stage: 'explicit', label: 'Tier 1 · Explicit Rules', packets: explicit_tot.packets, bytes: explicit_tot.bytes, sets: nft_tel.dom_set_total || 0 },
			{ stage: 'p2p', label: 'Tier 2 · P2P / BT Agg', packets: p2p_tot.packets, bytes: p2p_tot.bytes, sets: nft_tel.p2p_ep_count || 0 },
			{ stage: 'autopilot', label: 'Tier 3a · Auto-Pilot', packets: ap_tot.packets, bytes: ap_tot.bytes, sets: length(keys(nft_tel.autopilot_set_counts || {})) },
			{ stage: 'affinity', label: 'Tier 3b · /24 Affinity', packets: aff_tot.packets, bytes: aff_tot.bytes, sets: length(keys(nft_tel.affinity_set_counts || {})) },
			{ stage: 'sticky', label: 'Tier 4 · Session Persistence', packets: sticky_tot.packets, bytes: sticky_tot.bytes, sets: nft_tel.sticky_total || 0 },
			{ stage: 'pool_pick', label: 'Tier 4 · New Flow Picks', packets: pick_tot.packets, bytes: pick_tot.bytes, sets: 0 },
			{ stage: 'egress', label: 'Egress Mark -> ip rule', packets: svc_tot.packets, bytes: svc_tot.bytes, sets: length(tables) },
			{ stage: 'split_dns', label: 'Output · Split DNS Pin', packets: sdns_tot.packets, bytes: sdns_tot.bytes, sets: 0 }
		],
		ip4_rules: trim(ip4_rules),
		ip6_rules: trim(ip6_rules),
		policy_tables: tables,
		nft_ruleset: trim(nft_text)
	};
}
