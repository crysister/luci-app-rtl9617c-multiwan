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
			policy: 'src_dst_sticky',
			members: [],
			fallback: 'default',
			sticky_timeout: 600,
			overflow_pct: 80,
			overflow_dir: 'any',
			latency_hysteresis_ms: 5
		};
		var effPol = (p.policy === 'balanced') ? 'per_conn' : (p.policy || 'src_dst_sticky');

		var fId = E('input', { 'type': 'text', 'value': p.id || '', 'placeholder': 'main_pool', 'disabled': isEdit ? 'disabled' : null });
		var fName = E('input', { 'type': 'text', 'value': p.name || '', 'placeholder': _('Primary Balanced Pool') });
		var fEnabled = E('input', { 'type': 'checkbox', 'checked': p.enabled !== false ? 'checked' : null });
		var fPolicy = E('select', {}, [
			E('option', { 'value': 'src_dst_sticky', 'selected': effPol === 'src_dst_sticky' ? 'selected' : null }, _('Smart Session Persistence (Src+Dst IP) — Recommended')),
			E('option', { 'value': 'src_sticky', 'selected': effPol === 'src_sticky' ? 'selected' : null }, _('Smart Session Persistence (Src IP)')),
			E('option', { 'value': 'pcc_src_dst', 'selected': effPol === 'pcc_src_dst' ? 'selected' : null }, _('PCC Stateless Hash (Src+Dst IP)')),
			E('option', { 'value': 'per_conn', 'selected': effPol === 'per_conn' ? 'selected' : null }, _('Per-Connection Weighted (P2P Aggregation)')),
			E('option', { 'value': 'overflow', 'selected': effPol === 'overflow' ? 'selected' : null }, _('Bandwidth Overflow (Primary-First)')),
			E('option', { 'value': 'lowest_latency', 'selected': effPol === 'lowest_latency' ? 'selected' : null }, _('Lowest Latency First')),
			E('option', { 'value': 'failover', 'selected': effPol === 'failover' ? 'selected' : null }, _('Failover (Priority Active-Standby)'))
		]);
		var fFallback = E('select', {}, [
			E('option', { 'value': 'default', 'selected': (p.fallback || 'default') === 'default' ? 'selected' : null }, _('Fall back to main routing table')),
			E('option', { 'value': 'unreachable', 'selected': p.fallback === 'unreachable' ? 'selected' : null }, _('Reject traffic when all members offline'))
		]);
		var fStickyTmo = E('input', { 'type': 'number', 'min': '30', 'max': '86400', 'value': String(p.sticky_timeout || 600) });
		var fOverflowPct = E('input', { 'type': 'number', 'min': '30', 'max': '98', 'value': String(p.overflow_pct || 80) });
		var fOverflowDir = E('select', {}, [
			E('option', { 'value': 'any', 'selected': (p.overflow_dir || 'any') === 'any' ? 'selected' : null }, _('Either Downlink or Uplink')),
			E('option', { 'value': 'rx', 'selected': p.overflow_dir === 'rx' ? 'selected' : null }, _('Downlink (RX) Only')),
			E('option', { 'value': 'tx', 'selected': p.overflow_dir === 'tx' ? 'selected' : null }, _('Uplink (TX) Only'))
		]);
		var fLatHyst = E('input', { 'type': 'number', 'min': '1', 'max': '500', 'value': String(p.latency_hysteresis_ms || 5) });

		var stickyBox = E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Session Persistence Timeout (s)')), fStickyTmo ]);
		var ovPctBox = E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Overflow Trigger Utilization (%)')), fOverflowPct ]);
		var ovDirBox = E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Overflow Direction')), fOverflowDir ]);
		var latHystBox = E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Latency Hysteresis (ms)')), fLatHyst ]);

		var modeHint = E('div', { 'class': 'mw-alert is-info', 'style': 'margin-bottom:10px' });
		function syncModeVis() {
			var v = fPolicy.value;
			stickyBox.style.display = (v === 'src_dst_sticky' || v === 'src_sticky') ? '' : 'none';
			ovPctBox.style.display = (v === 'overflow') ? '' : 'none';
			ovDirBox.style.display = (v === 'overflow') ? '' : 'none';
			latHystBox.style.display = (v === 'lowest_latency') ? '' : 'none';
			if (v === 'src_dst_sticky')
				modeHint.textContent = _('Pins each (Client IP -> Target IP) to one WAN with sliding timeout renewal (no login/banking drops), while spreading distinct servers & P2P peers across all WANs with zero global rehash on failover.');
			else if (v === 'src_sticky')
				modeHint.textContent = _('Pins all traffic from a LAN client IP to one WAN for maximum stability (ideal for offices and sensitive sessions).');
			else if (v === 'pcc_src_dst')
				modeHint.textContent = _('RouterOS-style stateless jhash(src_ip, dst_ip): zero memory footprint for ultra-high concurrency.');
			else if (v === 'per_conn')
				modeHint.textContent = _('Weighted round-robin per new connection: maximizes multi-WAN bandwidth aggregation for P2P, BT/PT, and multi-thread downloads.');
			else if (v === 'overflow')
				modeHint.textContent = _('Uses the lowest-priority primary WAN until utilization reaches the threshold, then smoothly spills new flows to secondary WANs.');
			else if (v === 'lowest_latency')
				modeHint.textContent = _('Continuously steers traffic to the healthy WAN with the lowest EWMA latency (with hysteresis anti-flapping).');
			else
				modeHint.textContent = _('Active-standby failover strictly ordered by priority (lowest priority number wins).');
		}
		fPolicy.addEventListener('change', syncModeVis);
		syncModeVis();

		/* Visual member table editor (replaces raw service:prio:weight textarea) */
		var existingMem = {};
		(p.members || []).forEach(function(ms) {
			var parts = String(ms).split(':');
			if (parts[0]) {
				existingMem[parts[0]] = {
					priority: parseInt(parts[1], 10) || 10,
					weight: parseInt(parts[2], 10) || 1
				};
			}
		});

		var memberCtrls = [];
		function updatePctLabels() {
			var total = 0;
			memberCtrls.forEach(function(c) {
				if (c.chk.checked)
					total += Math.max(1, parseInt(c.w.value, 10) || 1);
			});
			memberCtrls.forEach(function(c) {
				if (!c.chk.checked) {
					c.pct.textContent = '-';
				} else {
					var wv = Math.max(1, parseInt(c.w.value, 10) || 1);
					c.pct.textContent = total > 0 ? (Math.round((wv * 100) / total) + '%') : '-';
				}
			});
		}

		var memRows = routeSvcs.filter(function(s) { return s.defaultroute !== false; }).map(function(s) {
			var inPool = existingMem[s.id] || (!isEdit && s.enabled ? { priority: s.priority || 10, weight: s.weight || 1 } : null);
			var chk = E('input', { 'type': 'checkbox', 'checked': inPool ? 'checked' : null });
			var fPrio = E('input', { 'type': 'number', 'min': '1', 'max': '1000', 'value': String(inPool ? inPool.priority : (s.priority || 10)) });
			var fW = E('input', { 'type': 'number', 'min': '1', 'max': '100', 'value': String(inPool ? inPool.weight : (s.weight || 1)) });
			var pctSpan = E('span', { 'class': 'mw-mono' }, '-');
			chk.addEventListener('change', updatePctLabels);
			fW.addEventListener('input', updatePctLabels);
			memberCtrls.push({ id: s.id, chk: chk, prio: fPrio, w: fW, pct: pctSpan });
			return E('tr', {}, [
				E('td', {}, E('label', { 'class': 'mw-check' }, [ chk, E('strong', {}, s.name || s.id) ])),
				E('td', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, s.id + (s.down_mbps ? (' · ' + s.down_mbps + 'M') : '')),
				E('td', {}, fPrio),
				E('td', {}, fW),
				E('td', {}, pctSpan)
			]);
		});
		updatePctLabels();

		var memberSection = memRows.length ? E('div', { 'class': 'mw-field', 'style': 'margin-top:8px' }, [
			E('label', {}, _('Pool WAN Members, Priority & Weight Ratio')),
			E('table', { 'class': 'mw-member-table' }, [
				E('thead', {}, E('tr', {}, [
					E('th', {}, _('WAN Service')),
					E('th', {}, _('ID / Speed')),
					E('th', {}, _('Priority')),
					E('th', {}, _('Weight')),
					E('th', {}, _('Share'))
				])),
				E('tbody', {}, memRows)
			])
		]) : E('div', { 'class': 'mw-alert is-warn' }, _('No routed WAN services with Default Route enabled found. Add WAN services first.'));

		ui.showModal(isEdit ? _('Edit Multi-WAN Pool') : _('Add Multi-WAN Pool'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-form-grid' }, [
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Pool ID')), fId ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Display Name')), fName ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Pool Mode')), fPolicy ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('All-Offline Fallback')), fFallback ]),
					stickyBox,
					ovPctBox,
					ovDirBox,
					latHystBox,
					E('div', { 'class': 'mw-field', 'style': 'display:flex;align-items:flex-end' }, [
						E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enabled') ])
					])
				]),
				modeHint,
				memberSection,
				E('div', { 'class': 'right', 'style': 'margin-top:14px;display:flex;gap:8px;justify-content:flex-end' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
					E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'click': function() {
							var mems = [];
							memberCtrls.forEach(function(c) {
								if (c.chk.checked)
									mems.push(c.id + ':' + (parseInt(c.prio.value, 10) || 10) + ':' + (parseInt(c.w.value, 10) || 1));
							});
							if (!mems.length) {
								ui.addNotification(null, E('p', _('Select at least one WAN member for this pool.')), 'error');
								return;
							}
							mw.callSavePool({
								id: fId.value.trim(),
								enabled: fEnabled.checked ? '1' : '0',
								name: fName.value.trim() || fId.value.trim(),
								policy: fPolicy.value,
								fallback: fFallback.value,
								sticky_timeout: fStickyTmo.value.trim() || '600',
								overflow_pct: fOverflowPct.value.trim() || '80',
								overflow_dir: fOverflowDir.value,
								latency_hysteresis_ms: fLatHyst.value.trim() || '5',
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
			match_p2p: false,
			target: routeSvcs.length ? routeSvcs[0].id : '',
			sticky: true,
			on_offline: 'fallback'
		};

		var fId = E('input', { 'type': 'text', 'value': r.id || '', 'placeholder': 'r_game', 'disabled': isEdit ? 'disabled' : null });
		var fName = E('input', { 'type': 'text', 'value': r.name || '', 'placeholder': _('Game UDP to Line 1') });
		var fEnabled = E('input', { 'type': 'checkbox', 'checked': r.enabled !== false ? 'checked' : null });
		var fSticky = E('input', { 'type': 'checkbox', 'checked': r.sticky !== false ? 'checked' : null });
		var fMatchP2p = E('input', { 'type': 'checkbox', 'checked': r.match_p2p ? 'checked' : null });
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

		var fOnOffline = E('select', {}, [
			E('option', { 'value': 'fallback', 'selected': (r.on_offline || 'fallback') !== 'reject' ? 'selected' : null }, _('Fallback to next rule / default pool')),
			E('option', { 'value': 'reject', 'selected': r.on_offline === 'reject' ? 'selected' : null }, _('Strict Reject (Kill-Switch: never leak to other WAN)'))
		]);

		ui.showModal(isEdit ? _('Edit Policy Steering Rule') : _('Add Policy Steering Rule'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-form-grid' }, [
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Rule ID')), fId ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Rule Name')), fName ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Address Family')), fFamily ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Target Egress')), fTarget ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('On Target WAN Offline')), fOnOffline ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Ingress Port')), fInPort ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Source IP / CIDR')), fSrcIp ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Source MAC')), fSrcMac ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Protocol')), fProto ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination Port / Range')), fDstPort ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination IP / CIDR')), fDstIp ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination IP-Set')), fIpset ]),
					E('div', { 'class': 'mw-field', 'style': 'display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end' }, [
						E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enabled') ]),
						E('label', { 'class': 'mw-check' }, [ fSticky, _('Per-Flow ctmark') ]),
						E('label', { 'class': 'mw-check' }, [ fMatchP2p, _('Match P2P / BT Only') ])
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
								match_p2p: fMatchP2p.checked ? '1' : '0',
								target: fTarget.value,
								sticky: fSticky.checked ? '1' : '0',
								on_offline: fOnOffline.value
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
		var selDefPool = E('select', { 'style': 'max-width:240px' }, defPoolOpts);

		var poolRows = pools.map(function(p) {
			var extra = '';
			if (p.policy === 'src_dst_sticky' || p.policy === 'src_sticky')
				extra = _('TTL') + ' ' + (p.sticky_timeout || 600) + 's';
			else if (p.policy === 'overflow')
				extra = '≥ ' + (p.overflow_pct || 80) + '% (' + (p.overflow_dir || 'any') + ')';
			else if (p.policy === 'lowest_latency')
				extra = '±' + (p.latency_hysteresis_ms || 5) + ' ms';
			return E('tr', {}, [
				E('td', {}, [ E('strong', {}, p.name || p.id), E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, p.id) ]),
				E('td', {}, [
					mw.policyBadge(p.policy),
					extra ? E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted);margin-top:3px;font-size:11px' }, extra) : ''
				]),
				E('td', { 'class': 'mw-mono' }, (p.members || []).join(', ') || '-'),
				E('td', {}, p.fallback === 'unreachable' ? mw.badge(_('Reject'), 'danger') : mw.badge(_('Main Table'), '')),
				E('td', {}, E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openPoolModal(p, routeSvcs, reload); } }, _('Edit')),
					E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': function() { mw.callDeletePool(p.id).then(reload); } }, _('Delete'))
				]))
			]);
		});

		var poolCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('1. Multi-WAN Pools & Smart Session Persistence')),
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
						E('th', {}, _('Policy / Tuning')),
						E('th', {}, _('Members (id:prio:weight)')),
						E('th', {}, _('Fallback')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, poolRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No pools configured yet. Add a Smart Session Persistence or P2P Aggregation pool.'))
		]);

		/* Global P2P / Multi-Thread Acceleration Synergy Bar */
		var fP2pEn = E('input', { 'type': 'checkbox', 'checked': g.p2p_accel_enabled ? 'checked' : null });
		var p2pPoolOpts = [ E('option', { 'value': '', 'selected': !g.p2p_accel_pool ? 'selected' : null }, _('Select P2P Aggregation Pool...')) ];
		pools.forEach(function(p) {
			p2pPoolOpts.push(E('option', { 'value': p.id, 'selected': g.p2p_accel_pool === p.id ? 'selected' : null }, (p.name || p.id) + ' (' + p.policy + ')'));
		});
		var selP2pPool = E('select', { 'style': 'max-width:280px' }, p2pPoolOpts);
		var p2pCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('2. P2P / Multi-Thread Aggregation Synergy')),
				E('button', {
					'class': 'btn cbi-button cbi-button-positive',
					'click': function() {
						mw.callSaveGlobal({
							p2p_accel_enabled: fP2pEn.checked ? '1' : '0',
							p2p_accel_pool: selP2pPool.value
						}).then(function() {
							ui.addNotification(null, E('p', _('P2P acceleration settings saved. Click Apply Now to activate.')), 'info');
							reload();
						});
					}
				}, _('Save P2P Synergy'))
			]),
			E('p', { 'class': 'mw-subtitle', 'style': 'margin-bottom:12px' },
				_('Keep daily web/banking/gaming traffic rock-solid on a Smart Session Persistence pool while automatically bypassing persistence for DPI-identified BT/P2P swarms into a Per-Connection Aggregation pool.')),
			E('div', { 'class': 'mw-actions', 'style': 'gap:14px' }, [
				E('label', { 'class': 'mw-check' }, [ fP2pEn, _('Enable P2P / Multi-Thread Acceleration (DPI BT Mark + P2P Endpoints)') ]),
				selP2pPool
			])
		]);

		/* Policy Steering Rules with Up/Down Reorder */
		function moveRule(idx, delta) {
			var targetIdx = idx + delta;
			if (targetIdx < 0 || targetIdx >= rules.length)
				return;
			var ids = rules.map(function(x) { return x.id; });
			var tmp = ids[idx];
			ids[idx] = ids[targetIdx];
			ids[targetIdx] = tmp;
			mw.callReorderRules(ids).then(reload);
		}

		var ruleRows = rules.map(function(r, idx) {
			var matchParts = [];
			if (r.in_port) matchParts.push('in=' + r.in_port);
			if (r.src_ip) matchParts.push('src=' + r.src_ip);
			if (r.src_mac) matchParts.push('mac=' + r.src_mac);
			if (r.proto && r.proto !== 'any') matchParts.push(r.proto + (r.dst_port ? (':' + r.dst_port) : ''));
			if (r.dst_ip) matchParts.push('dst=' + r.dst_ip);
			if (r.dst_ipset) matchParts.push('set=@' + r.dst_ipset);
			if (r.match_p2p) matchParts.push('P2P/BT');
			return E('tr', {}, [
				E('td', {}, E('div', { 'class': 'mw-order-btns' }, [
					E('button', {
						'class': 'btn cbi-button',
						'disabled': idx === 0 ? 'disabled' : null,
						'title': _('Move Up'),
						'click': function() { moveRule(idx, -1); }
					}, '▲'),
					E('button', {
						'class': 'btn cbi-button',
						'disabled': idx === rules.length - 1 ? 'disabled' : null,
						'title': _('Move Down'),
						'click': function() { moveRule(idx, 1); }
					}, '▼')
				])),
				E('td', {}, [ E('strong', {}, r.name || r.id), E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, r.id) ]),
				E('td', {}, mw.badge(r.enabled ? _('Enabled') : _('Disabled'), r.enabled ? 'good' : '')),
				E('td', { 'class': 'mw-mono' }, matchParts.join(' · ') || _('All Traffic')),
				E('td', {}, mw.badge(r.target || '-', 'accent')),
				E('td', {}, r.on_offline === 'reject' ? mw.badge(_('Strict Reject'), 'danger') : mw.badge(_('Fallback'), '')),
				E('td', {}, E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openRuleModal(r, routeSvcs, pools, ipsets, presentPorts, wanUplinkPorts, reload); } }, _('Edit')),
					E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': function() { mw.callDeleteRule(r.id).then(reload); } }, _('Delete'))
				]))
			]);
		});

		var ruleCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('3. Explicit Policy Steering Rules (Highest Priority)')),
				E('button', {
					'class': 'btn cbi-button cbi-button-positive',
					'click': function() { self.openRuleModal(null, routeSvcs, pools, ipsets, presentPorts, wanUplinkPorts, reload); }
				}, _('Add Rule'))
			]),
			ruleRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Order')),
						E('th', {}, _('Rule')),
						E('th', {}, _('Status')),
						E('th', {}, _('Match Criteria')),
						E('th', {}, _('Target')),
						E('th', {}, _('On Offline')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, ruleRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No policy steering rules defined. All traffic follows the Default Multi-WAN Pool or main routing table.'))
		]);

		var ipsetRows = ipsets.map(function(is) {
			return E('tr', {}, [
				E('td', {}, [ E('strong', {}, is.name || is.id), E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, is.id) ]),
				E('td', {}, mw.badge((is.family || 'ipv4').toUpperCase(), 'info')),
				E('td', { 'class': 'mw-mono' }, (is.entries || []).length + ' ' + _('entries')),
				E('td', {}, E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openIpsetModal(is, reload); } }, _('Edit')),
					E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': function() { mw.callDeleteIpset(is.id).then(reload); } }, _('Delete'))
				]))
			]);
		});

		var ipsetCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('4. ISP & Custom CIDR IP-Sets')),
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
			]) : E('div', { 'class': 'mw-empty' }, _('No IP-Sets defined yet. Add ISP CIDR blocks (e.g. China Telecom / Unicom / Mobile) for destination-based steering.'))
		]);

		return E('div', { 'class': 'rtlmw' }, [
			E('div', { 'class': 'mw-header' }, [
				E('div', {}, [
					E('div', { 'class': 'mw-eyebrow' }, _('Smart Session Persistence & Policy Steering')),
					E('h2', {}, _('Multi-WAN Pools, P2P Aggregation & Steering Rules')),
					E('p', { 'class': 'mw-subtitle' },
						_('Combine dynamic sliding-timeout Session Persistence, PCC hash, Bandwidth Overflow, P2P aggregation, and explicit no-leak rules with 0% CPU FE hardware offload.'))
				]),
				E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { mw.showPreviewModal(); } }, _('Preview Ruleset')),
					E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { mw.runApply(reload); } }, _('Apply Now'))
				])
			]),
			poolCard,
			p2pCard,
			ruleCard,
			ipsetCard
		]);
	}
});
