'use strict';
'require view';
'require ui';
'require rtl9617c-multiwan.common as mw';

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function() {
		mw.ensureCss();
		return mw.callStatus();
	},

	openPoolModal: function(existing, routeSvcs, onSaved) {
		var isEdit = !!existing;
		var p = existing || {
			id: '',
			enabled: true,
			name: '',
			policy: 'failover',
			members: [],
			fallback: 'default'
		};

		var fId = E('input', { 'type': 'text', 'value': p.id || '', 'placeholder': 'main_pool', 'disabled': isEdit ? 'disabled' : null });
		var fName = E('input', { 'type': 'text', 'value': p.name || '', 'placeholder': _('Primary Failover Pool') });
		var fEnabled = E('input', { 'type': 'checkbox', 'checked': p.enabled !== false ? 'checked' : null });
		var fPolicy = E('select', {}, [
			E('option', { 'value': 'failover', 'selected': p.policy === 'failover' ? 'selected' : null }, _('Failover (Priority Active-Standby)')),
			E('option', { 'value': 'balanced', 'selected': p.policy === 'balanced' ? 'selected' : null }, _('Weighted Load Balancing (Sticky)'))
		]);
		var fFallback = E('select', {}, [
			E('option', { 'value': 'default', 'selected': (p.fallback || 'default') === 'default' ? 'selected' : null }, _('Fall back to main routing table')),
			E('option', { 'value': 'unreachable', 'selected': p.fallback === 'unreachable' ? 'selected' : null }, _('Reject traffic when all members offline'))
		]);
		var hintIds = routeSvcs.map(function(s) { return s.id + ':' + s.priority + ':' + s.weight; }).join('\n');
		var fMembers = E('textarea', { 'placeholder': hintIds || 'wan1:10:2\nwan2:20:1' }, (p.members || []).join('\n'));

		ui.showModal(isEdit ? _('Edit Multi-WAN Pool') : _('Add Multi-WAN Pool'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-form-grid' }, [
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Pool ID')), fId ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Display Name')), fName ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Pool Mode')), fPolicy ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('All-Offline Fallback')), fFallback ]),
					E('div', { 'class': 'mw-field', 'style': 'display:flex;align-items:flex-end' }, [
						E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enabled') ])
					])
				]),
				E('div', { 'class': 'mw-field' }, [
					E('label', {}, _('Members (one per line: <service_id>:<priority>:<weight>)')),
					fMembers
				]),
				E('div', { 'class': 'right', 'style': 'margin-top:14px;display:flex;gap:8px;justify-content:flex-end' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
					E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'click': function() {
							var mems = fMembers.value.split(/\r?\n/).map(function(x) { return x.trim(); }).filter(Boolean);
							mw.callSavePool({
								id: fId.value.trim(),
								enabled: fEnabled.checked ? '1' : '0',
								name: fName.value.trim() || fId.value.trim(),
								policy: fPolicy.value,
								fallback: fFallback.value,
								members: mems
							}).then(function(r) {
								if (!r || !r.ok) {
									ui.addNotification(null, E('p', (r && r.error) || _('Save failed')), 'error');
									return;
								}
								ui.hideModal();
								if (onSaved)
									onSaved();
							});
						}
					}, _('Save Pool'))
				])
			])
		]);
	},

	openRuleModal: function(existing, routeSvcs, pools, ipsets, presentPorts, wanUplinkPorts, onSaved) {
		var isEdit = !!existing;
		var r = existing || {
			id: '',
			enabled: true,
			name: '',
			family: 'ipv4',
			in_port: '',
			src_ip: '',
			src_mac: '',
			proto: 'any',
			dst_port: '',
			dst_ip: '',
			dst_ipset: '',
			target: routeSvcs.length ? routeSvcs[0].id : '',
			sticky: true
		};

		var fId = E('input', { 'type': 'text', 'value': r.id || '', 'placeholder': 'r_game', 'disabled': isEdit ? 'disabled' : null });
		var fName = E('input', { 'type': 'text', 'value': r.name || '', 'placeholder': _('Game UDP to Line 1') });
		var fEnabled = E('input', { 'type': 'checkbox', 'checked': r.enabled !== false ? 'checked' : null });
		var fSticky = E('input', { 'type': 'checkbox', 'checked': r.sticky !== false ? 'checked' : null });
		var fFamily = E('select', {}, [
			E('option', { 'value': 'ipv4', 'selected': r.family === 'ipv4' ? 'selected' : null }, 'IPv4'),
			E('option', { 'value': 'ipv6', 'selected': r.family === 'ipv6' ? 'selected' : null }, 'IPv6'),
			E('option', { 'value': 'both', 'selected': r.family === 'both' ? 'selected' : null }, _('Dual-Stack (IPv4+IPv6)'))
		]);
		var wanSet = {};
		(wanUplinkPorts || []).forEach(function(p) { wanSet[p] = true; });
		var portOpts = [ E('option', { 'value': '', 'selected': !r.in_port ? 'selected' : null }, _('Any Port')) ];
		presentPorts.forEach(function(p) {
			if (wanSet[p] && r.in_port !== p)
				return;
			var label = wanSet[p] ? (p + ' (' + _('WAN Uplink') + ')') : p;
			portOpts.push(E('option', { 'value': p, 'selected': r.in_port === p ? 'selected' : null }, label));
		});
		var fInPort = E('select', {}, portOpts);
		var fSrcIp = E('input', { 'type': 'text', 'value': r.src_ip || '', 'placeholder': '192.168.1.50 or 192.168.1.0/24' });
		var fSrcMac = E('input', { 'type': 'text', 'value': r.src_mac || '', 'placeholder': 'aa:bb:cc:dd:ee:ff' });
		var fProto = E('select', {}, [
			E('option', { 'value': 'any', 'selected': (r.proto || 'any') === 'any' ? 'selected' : null }, _('Any')),
			E('option', { 'value': 'tcp', 'selected': r.proto === 'tcp' ? 'selected' : null }, 'TCP'),
			E('option', { 'value': 'udp', 'selected': r.proto === 'udp' ? 'selected' : null }, 'UDP'),
			E('option', { 'value': 'tcpudp', 'selected': r.proto === 'tcpudp' ? 'selected' : null }, 'TCP + UDP'),
			E('option', { 'value': 'icmp', 'selected': r.proto === 'icmp' ? 'selected' : null }, 'ICMP')
		]);
		var fDstPort = E('input', { 'type': 'text', 'value': r.dst_port || '', 'placeholder': '80, 443, 7000-8000' });
		var fDstIp = E('input', { 'type': 'text', 'value': r.dst_ip || '', 'placeholder': '1.1.1.0/24' });

		var ipsetOpts = [ E('option', { 'value': '', 'selected': !r.dst_ipset ? 'selected' : null }, _('None')) ];
		ipsets.forEach(function(is) {
			ipsetOpts.push(E('option', { 'value': is.id, 'selected': r.dst_ipset === is.id ? 'selected' : null }, is.name || is.id));
		});
		var fIpset = E('select', {}, ipsetOpts);

		var tgtOpts = [];
		routeSvcs.forEach(function(s) {
			tgtOpts.push(E('option', { 'value': s.id, 'selected': r.target === s.id ? 'selected' : null }, _('WAN: ') + (s.name || s.id)));
		});
		pools.forEach(function(p) {
			var pv = 'pool:' + p.id;
			tgtOpts.push(E('option', { 'value': pv, 'selected': r.target === pv ? 'selected' : null }, _('Pool: ') + (p.name || p.id)));
		});
		var fTarget = E('select', {}, tgtOpts);

		ui.showModal(isEdit ? _('Edit Policy Steering Rule') : _('Add Policy Steering Rule'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-form-grid' }, [
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Rule ID')), fId ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Rule Name')), fName ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Address Family')), fFamily ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Target Egress')), fTarget ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Ingress Port')), fInPort ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Source IP / CIDR')), fSrcIp ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Source MAC')), fSrcMac ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Protocol')), fProto ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination Port / Range')), fDstPort ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination IP / CIDR')), fDstIp ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination IP-Set')), fIpset ]),
					E('div', { 'class': 'mw-field', 'style': 'display:flex;gap:14px;align-items:flex-end' }, [
						E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enabled') ]),
						E('label', { 'class': 'mw-check' }, [ fSticky, _('Sticky ctmark') ])
					])
				]),
				E('div', { 'class': 'right', 'style': 'margin-top:14px;display:flex;gap:8px;justify-content:flex-end' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
					E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'click': function() {
							mw.callSaveRule({
								id: fId.value.trim(),
								enabled: fEnabled.checked ? '1' : '0',
								name: fName.value.trim() || fId.value.trim(),
								family: fFamily.value,
								in_port: fInPort.value,
								src_ip: fSrcIp.value.trim(),
								src_mac: fSrcMac.value.trim(),
								proto: fProto.value,
								dst_port: fDstPort.value.trim(),
								dst_ip: fDstIp.value.trim(),
								dst_ipset: fIpset.value,
								target: fTarget.value,
								sticky: fSticky.checked ? '1' : '0'
							}).then(function(res) {
								if (!res || !res.ok) {
									ui.addNotification(null, E('p', (res && res.error) || _('Save failed')), 'error');
									return;
								}
								ui.hideModal();
								if (onSaved)
									onSaved();
							});
						}
					}, _('Save Rule'))
				])
			])
		]);
	},

	openIpsetModal: function(existing, onSaved) {
		var isEdit = !!existing;
		var is = existing || { id: '', enabled: true, name: '', family: 'ipv4', entries: [] };

		var fId = E('input', { 'type': 'text', 'value': is.id || '', 'placeholder': 'isp_cmcc', 'disabled': isEdit ? 'disabled' : null });
		var fName = E('input', { 'type': 'text', 'value': is.name || '', 'placeholder': _('ISP / Custom CIDR Set') });
		var fFamily = E('select', {}, [
			E('option', { 'value': 'ipv4', 'selected': is.family !== 'ipv6' ? 'selected' : null }, 'IPv4'),
			E('option', { 'value': 'ipv6', 'selected': is.family === 'ipv6' ? 'selected' : null }, 'IPv6')
		]);
		var fEnabled = E('input', { 'type': 'checkbox', 'checked': is.enabled !== false ? 'checked' : null });
		var fEntries = E('textarea', { 'placeholder': '114.114.114.0/24\n223.5.5.0/24' }, (is.entries || []).join('\n'));

		ui.showModal(isEdit ? _('Edit IP-Set') : _('Add IP-Set'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-form-grid' }, [
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('IP-Set ID')), fId ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Display Name')), fName ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Address Family')), fFamily ]),
					E('div', { 'class': 'mw-field', 'style': 'display:flex;align-items:flex-end' }, [
						E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enabled') ])
					])
				]),
				E('div', { 'class': 'mw-field' }, [
					E('label', {}, _('CIDR / IP Entries (one per line)')),
					fEntries
				]),
				E('div', { 'class': 'right', 'style': 'margin-top:14px;display:flex;gap:8px;justify-content:flex-end' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
					E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'click': function() {
							var ents = fEntries.value.split(/\r?\n/).map(function(x) { return x.trim(); }).filter(function(x) { return x && x.charAt(0) !== '#'; });
							mw.callSaveIpset({
								id: fId.value.trim(),
								enabled: fEnabled.checked ? '1' : '0',
								name: fName.value.trim() || fId.value.trim(),
								family: fFamily.value,
								entries: ents
							}).then(function(res) {
								if (!res || !res.ok) {
									ui.addNotification(null, E('p', (res && res.error) || _('Save failed')), 'error');
									return;
								}
								ui.hideModal();
								if (onSaved)
									onSaved();
							});
						}
					}, _('Save IP-Set'))
				])
			])
		]);
	},

	render: function(st) {
		var self = this;
		var cfg = (st && st.config) || {};
		var g = cfg.global || {};
		var services = cfg.services || [];
		var pools = cfg.pools || [];
		var rules = cfg.rules || [];
		var ipsets = cfg.ipsets || [];
		var presentPorts = (st && st.present_ports) || ['lan1', 'lan2', 'lan3', 'lan4'];
		var wanUplinkPorts = (st && st.wan_uplink_ports) || [];
		var routeSvcs = services.filter(function(s) { return s.mode === 'pppoe' || s.mode === 'dhcp' || s.mode === 'static'; });
		var reload = function() { window.location.reload(); };

		/* Default pool selector */
		var defPoolOpts = [ E('option', { 'value': '', 'selected': !g.default_pool ? 'selected' : null }, _('None (use main route metric)')) ];
		pools.forEach(function(p) {
			defPoolOpts.push(E('option', { 'value': p.id, 'selected': g.default_pool === p.id ? 'selected' : null }, p.name || p.id));
		});
		var selDefPool = E('select', { 'style': 'max-width:260px' }, defPoolOpts);

		var poolRows = pools.map(function(p) {
			return E('tr', {}, [
				E('td', {}, [ E('strong', {}, p.name || p.id), E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, p.id) ]),
				E('td', {}, mw.badge(p.policy === 'balanced' ? _('Balanced') : _('Failover'), p.policy === 'balanced' ? 'info' : 'accent')),
				E('td', { 'class': 'mw-mono' }, (p.members || []).join(', ') || '-'),
				E('td', {}, p.fallback || 'default'),
				E('td', {}, E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openPoolModal(p, routeSvcs, reload); } }, _('Edit')),
					E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': function() { mw.callDeletePool(p.id).then(reload); } }, _('Delete'))
				]))
			]);
		});

		var poolCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('1. Multi-WAN Failover & Load-Balance Pools')),
				E('div', { 'class': 'mw-actions' }, [
					selDefPool,
					E('button', {
						'class': 'btn cbi-button',
						'click': function() {
							mw.callSaveGlobal({ default_pool: selDefPool.value }).then(function() {
								ui.addNotification(null, E('p', _('Default pool updated.')), 'info');
								reload();
							});
						}
					}, _('Set Default Pool')),
					E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'click': function() { self.openPoolModal(null, routeSvcs, reload); }
					}, _('Add Pool'))
				])
			]),
			poolRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Pool')),
						E('th', {}, _('Policy')),
						E('th', {}, _('Members (id:prio:weight)')),
						E('th', {}, _('Fallback')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, poolRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No pools configured yet. Add a failover or weighted load-balance pool.'))
		]);

		var ruleRows = rules.map(function(r) {
			var matchParts = [];
			if (r.in_port) matchParts.push('in=' + r.in_port);
			if (r.src_ip) matchParts.push('src=' + r.src_ip);
			if (r.src_mac) matchParts.push('mac=' + r.src_mac);
			if (r.proto && r.proto !== 'any') matchParts.push(r.proto + (r.dst_port ? (':' + r.dst_port) : ''));
			if (r.dst_ip) matchParts.push('dst=' + r.dst_ip);
			if (r.dst_ipset) matchParts.push('set=@' + r.dst_ipset);
			return E('tr', {}, [
				E('td', {}, [ E('strong', {}, r.name || r.id), E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, r.id) ]),
				E('td', {}, mw.badge(r.enabled ? _('Enabled') : _('Disabled'), r.enabled ? 'good' : '')),
				E('td', { 'class': 'mw-mono' }, matchParts.join(' · ') || _('All Traffic')),
				E('td', {}, mw.badge(r.target || '-', 'accent')),
				E('td', {}, r.sticky ? mw.badge(_('Sticky'), 'good') : mw.badge(_('Per-Pkt'), 'warn')),
				E('td', {}, E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openRuleModal(r, routeSvcs, pools, ipsets, presentPorts, wanUplinkPorts, reload); } }, _('Edit')),
					E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': function() { mw.callDeleteRule(r.id).then(reload); } }, _('Delete'))
				]))
			]);
		});

		var ruleCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('2. Policy Steering Rules (Port / IP / MAC / IP-Set)')),
				E('button', {
					'class': 'btn cbi-button cbi-button-positive',
					'click': function() { self.openRuleModal(null, routeSvcs, pools, ipsets, presentPorts, wanUplinkPorts, reload); }
				}, _('Add Rule'))
			]),
			ruleRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Rule')),
						E('th', {}, _('State')),
						E('th', {}, _('Match Conditions')),
						E('th', {}, _('Target')),
						E('th', {}, _('Session Mode')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, ruleRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No policy steering rules yet. Traffic follows the default pool or standard route metrics.'))
		]);

		var ipsetRows = ipsets.map(function(is) {
			return E('tr', {}, [
				E('td', {}, [ E('strong', {}, is.name || is.id), E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, '@mwan_set_' + is.id) ]),
				E('td', {}, mw.badge((is.family || 'ipv4').toUpperCase(), 'info')),
				E('td', { 'class': 'mw-mono' }, String((is.entries || []).length) + ' ' + _('entries')),
				E('td', {}, E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openIpsetModal(is, reload); } }, _('Edit')),
					E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': function() { mw.callDeleteIpset(is.id).then(reload); } }, _('Delete'))
				]))
			]);
		});

		var ipsetCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('3. Named nftables IP-Sets (ISP / Custom Destination Steering)')),
				E('button', {
					'class': 'btn cbi-button cbi-button-positive',
					'click': function() { self.openIpsetModal(null, reload); }
				}, _('Add IP-Set'))
			]),
			ipsetRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('IP-Set')),
						E('th', {}, _('Family')),
						E('th', {}, _('Entries')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, ipsetRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No custom IP-Sets defined. Create one to steer ISP CIDRs or specific destination ranges.'))
		]);

		return E('div', { 'class': 'rtlmw' }, [
			E('div', { 'class': 'mw-header' }, [
				E('div', {}, [
					E('div', { 'class': 'mw-eyebrow' }, _('0% CPU Offload-Safe Policy Routing')),
					E('h2', {}, _('Multi-WAN Failover & Policy Steering')),
					E('p', { 'class': 'mw-subtitle' },
						_('First packet stamps ctmark [23:16] (0x00ff0000) without touching QoS v2 [31:24]; subsequent packets run at full RTL9617C hardware line rate.'))
				]),
				E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { mw.showPreviewModal(); } }, _('Preview nftables')),
					E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { mw.runApply(reload); } }, _('Apply Now'))
				])
			]),
			poolCard,
			ruleCard,
			ipsetCard
		]);
	}
});
