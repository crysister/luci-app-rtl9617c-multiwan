'use strict';
'require baseclass';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'status'
});

var callPreview = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'preview'
});

var callTelemetry = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'telemetry'
});

var callListSticky = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'list_sticky',
	params: [ 'pool_id', 'limit' ]
});

var callFlushSticky = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'flush_sticky',
	params: [ 'pool_id' ],
	reject: true
});

var callResetCounters = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'reset_counters',
	reject: true
});

var callSimulateRoute = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'simulate_route',
	params: [ 'family', 'in_port', 'src_ip', 'src_mac', 'dst_ip', 'proto', 'dst_port', 'is_p2p' ],
	reject: true
});

var callReorderRules = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'reorder_rules',
	params: [ 'order' ],
	reject: true
});

var callSaveGlobal = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_global',
	params: [ 'global' ],
	reject: true
});

var callSaveService = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_service',
	params: [ 'service' ],
	reject: true
});

var callDeleteService = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'delete_service',
	params: [ 'id' ],
	reject: true
});

var callSavePortBinds = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_port_binds',
	params: [ 'port_binds' ],
	reject: true
});

var callSavePool = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_pool',
	params: [ 'pool' ],
	reject: true
});

var callDeletePool = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'delete_pool',
	params: [ 'id' ],
	reject: true
});

var callSaveRule = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_rule',
	params: [ 'rule' ],
	reject: true
});

var callDeleteRule = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'delete_rule',
	params: [ 'id' ],
	reject: true
});

var callSaveIpset = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_ipset',
	params: [ 'ipset' ],
	reject: true
});

var callDeleteIpset = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'delete_ipset',
	params: [ 'id' ],
	reject: true
});

var callApply = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'apply',
	params: [ 'reload_network' ],
	reject: true
});

var callRollback = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'rollback',
	reject: true
});

var callFlushWan = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'flush_wan',
	params: [ 'service_id' ],
	reject: true
});

var callProbeNow = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'probe_now',
	reject: true
});

var callListAppCatalog = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'list_app_catalog'
});

var callIspStatus = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'isp_status'
});

var callUpdateIspDb = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'update_isp_db',
	params: [ 'isp' ],
	reject: true
});

var callResetIspDb = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'reset_isp_db',
	params: [ 'isp' ],
	reject: true
});

var callSaveIspCustom = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'save_isp_custom',
	params: [ 'isp', 'text' ],
	reject: true
});

var callLearnStatus = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'learn_status'
});

var callPinDiscovery = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'pin_discovery',
	params: [ 'domain', 'dst_ip', 'target', 'name', 'split_dns' ],
	reject: true
});

var callIgnoreLearned = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'ignore_learned',
	params: [ 'entry' ],
	reject: true
});

var callUnignoreLearned = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'unignore_learned',
	params: [ 'entry' ],
	reject: true
});

var callClearLearned = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'clear_learned',
	reject: true
});

var callResetTcn = rpc.declare({
	object: 'luci.rtl9617c-multiwan',
	method: 'reset_tcn',
	reject: true
});

function ensureCss() {
	if (document.getElementById('rtl9617c-multiwan-css'))
		return;
	var link = document.createElement('link');
	link.id = 'rtl9617c-multiwan-css';
	link.rel = 'stylesheet';
	link.href = L.resource('rtl9617c-multiwan/common.css') + '?v=20261214v21';
	document.head.appendChild(link);
}

function ispLabel(id) {
	switch (id) {
	case 'ct': return _('China Telecom (CT)');
	case 'cu': return _('China Unicom (CU)');
	case 'cm': return _('China Mobile (CMCC)');
	case 'cernet': return _('CERNET');
	case 'cn': return _('Mainland China (CN)');
	default: return id || '-';
	}
}

function fmtBps(n) {
	var v = Math.max(0, Number(n) || 0);
	if (v >= 1e9)
		return (v / 1e9).toFixed(2) + ' Gbps';
	if (v >= 1e6)
		return (v / 1e6).toFixed(2) + ' Mbps';
	if (v >= 1e3)
		return (v / 1e3).toFixed(1) + ' Kbps';
	return Math.round(v) + ' bps';
}

function fmtCount(n) {
	var v = Math.max(0, Number(n) || 0);
	if (v >= 1e6)
		return (v / 1e6).toFixed(2) + 'M';
	if (v >= 1e3)
		return (v / 1e3).toFixed(1) + 'K';
	return String(Math.round(v));
}

function policyLabel(pol) {
	switch (pol) {
	case 'src_dst_sticky':
		return _('Smart Session Persistence (Src+Dst IP)');
	case 'src_sticky':
		return _('Smart Session Persistence (Src IP)');
	case 'pcc_src_dst':
		return _('PCC Stateless Hash (Src+Dst IP)');
	case 'per_conn':
	case 'balanced':
		return _('Per-Connection Weighted (P2P Aggregation)');
	case 'overflow':
		return _('Bandwidth Overflow (Primary-First)');
	case 'lowest_latency':
		return _('Lowest Latency First');
	case 'failover':
	default:
		return _('Failover (Priority Active-Standby)');
	}
}

function policyBadge(pol) {
	switch (pol) {
	case 'src_dst_sticky':
	case 'src_sticky':
		return badge(policyLabel(pol), 'good');
	case 'pcc_src_dst':
	case 'per_conn':
	case 'balanced':
		return badge(policyLabel(pol), 'info');
	case 'overflow':
		return badge(policyLabel(pol), 'warn');
	default:
		return badge(policyLabel(pol), 'accent');
	}
}

function fmtBytes(n) {
	var v = Number(n) || 0;
	if (v < 1024)
		return v + ' B';
	if (v < 1048576)
		return (v / 1024).toFixed(1) + ' KiB';
	if (v < 1073741824)
		return (v / 1048576).toFixed(2) + ' MiB';
	return (v / 1073741824).toFixed(2) + ' GiB';
}

function fmtDuration(sec) {
	var s = Math.max(0, Math.floor(Number(sec) || 0));
	var d = Math.floor(s / 86400);
	var h = Math.floor((s % 86400) / 3600);
	var m = Math.floor((s % 3600) / 60);
	var r = s % 60;
	if (d > 0)
		return d + 'd ' + h + 'h';
	if (h > 0)
		return h + 'h ' + m + 'm';
	if (m > 0)
		return m + 'm ' + r + 's';
	return r + 's';
}

function fmtTimestamp(ts) {
	var t = Number(ts) || 0;
	if (!t)
		return '-';
	var d = new Date(t * 1000);
	var pad = function(n) { return n < 10 ? ('0' + n) : String(n); };
	return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function badge(text, tone) {
	return E('span', { 'class': 'mw-badge' + (tone ? (' is-' + tone) : '') }, text);
}

function accelBadge(accel) {
	switch (accel) {
	case 'hw_nat':
		return badge(_('HW NAT Offload'), 'good');
	case 'hw_bridge':
		return badge(_('HW Bridge Learning'), 'good');
	case 'iptv_v2':
		return badge(_('IPTV v2 Managed'), 'info');
	case 'sw_offload':
		return badge(_('SW Offload Fallback'), 'warn');
	default:
		return badge(_('Inactive'), '');
	}
}

function healthBadge(health) {
	switch (health) {
	case 'online':
		return badge(_('Online'), 'good');
	case 'standby':
		return badge(_('Standby'), 'info');
	case 'degraded':
		return badge(_('Degraded'), 'warn');
	case 'offline':
		return badge(_('Offline'), 'danger');
	default:
		return badge(_('Unknown'), '');
	}
}

function showPreviewModal() {
	ui.showModal(_('Topology & Ruleset Preview'), [
		E('p', { 'class': 'spinning' }, _('Compiling topology and nftables preview...'))
	]);
	return callPreview().then(function(res) {
		var body = [];
		if (res.errors && res.errors.length) {
			res.errors.forEach(function(err) {
				body.push(E('div', { 'class': 'mw-alert is-danger' }, err.message));
			});
		}
		if (res.warnings && res.warnings.length) {
			res.warnings.forEach(function(w) {
				body.push(E('div', { 'class': 'mw-alert is-warn' }, w.message));
			});
		}
		if (res.plan) {
			body.push(E('h4', {}, _('Planned netifd Devices & Interfaces')));
			body.push(E('pre', { 'class': 'mw-code' }, JSON.stringify({
				lan_ports: res.plan.lan_ports,
				isolated_ports: res.plan.isolated_ports,
				devices: res.plan.devices,
				interfaces: res.plan.interfaces,
				ip_rules: res.ip_rules
			}, null, 2)));
		}
		if (res.dnsmasq_preview) {
			body.push(E('h4', { 'style': 'margin-top:12px' }, _('Generated dnsmasq nftset & Per-WAN Split DNS (90-rtl9617c-multiwan.conf)')));
			body.push(E('pre', { 'class': 'mw-code' }, res.dnsmasq_preview));
		}
		if (res.nft_preview) {
			body.push(E('h4', { 'style': 'margin-top:12px' }, _('Generated nftables (table inet rtl9617c_mwan)')));
			body.push(E('pre', { 'class': 'mw-code' }, res.nft_preview));
		}
		body.push(E('div', { 'class': 'right', 'style': 'margin-top:14px' }, [
			E('button', {
				'class': 'btn cbi-button',
				'click': ui.hideModal
			}, _('Close'))
		]));
		ui.showModal(_('Topology & Ruleset Preview'), body);
	}, function(err) {
		ui.showModal(_('Topology & Ruleset Preview'), [
			E('div', { 'class': 'mw-alert is-danger' }, String(err && err.message ? err.message : err)),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Close'))
			])
		]);
	});
}

function runApply(onDone) {
	ui.showModal(_('Applying Multi-WAN Configuration'), [
		E('p', { 'class': 'spinning' }, _('Reconciling network, firewall, ip rules and nftables...'))
	]);
	return callApply(true).then(function(res) {
		ui.hideModal();
		if (res && res.ok) {
			ui.addNotification(null, E('p', _('Multi-WAN configuration applied successfully.')), 'info');
			if (onDone)
				onDone();
		} else {
			var msgs = (res && res.errors) ? res.errors.map(function(e) { return e.message; }).join('; ') : _('Apply failed');
			ui.addNotification(null, E('p', msgs), 'error');
		}
	}, function(err) {
		ui.hideModal();
		ui.addNotification(null, E('p', String(err && err.message ? err.message : err)), 'error');
	});
}

return baseclass.extend({
	callStatus: callStatus,
	callPreview: callPreview,
	callTelemetry: callTelemetry,
	callListSticky: callListSticky,
	callFlushSticky: callFlushSticky,
	callResetCounters: callResetCounters,
	callSimulateRoute: callSimulateRoute,
	callReorderRules: callReorderRules,
	callSaveGlobal: callSaveGlobal,
	callSaveService: callSaveService,
	callDeleteService: callDeleteService,
	callSavePortBinds: callSavePortBinds,
	callSavePool: callSavePool,
	callDeletePool: callDeletePool,
	callSaveRule: callSaveRule,
	callDeleteRule: callDeleteRule,
	callSaveIpset: callSaveIpset,
	callDeleteIpset: callDeleteIpset,
	callApply: callApply,
	callRollback: callRollback,
	callFlushWan: callFlushWan,
	callProbeNow: callProbeNow,
	callListAppCatalog: callListAppCatalog,
	callIspStatus: callIspStatus,
	callUpdateIspDb: callUpdateIspDb,
	callResetIspDb: callResetIspDb,
	callSaveIspCustom: callSaveIspCustom,
	callLearnStatus: callLearnStatus,
	callPinDiscovery: callPinDiscovery,
	callIgnoreLearned: callIgnoreLearned,
	callUnignoreLearned: callUnignoreLearned,
	callClearLearned: callClearLearned,
	callResetTcn: callResetTcn,
	ensureCss: ensureCss,
	ispLabel: ispLabel,
	fmtBytes: fmtBytes,
	fmtBps: fmtBps,
	fmtCount: fmtCount,
	fmtDuration: fmtDuration,
	fmtTimestamp: fmtTimestamp,
	badge: badge,
	policyLabel: policyLabel,
	policyBadge: policyBadge,
	accelBadge: accelBadge,
	healthBadge: healthBadge,
	showPreviewModal: showPreviewModal,
	runApply: runApply
});
