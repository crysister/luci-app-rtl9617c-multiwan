'use strict';
'require view';
'require poll';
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

	renderBody: function(st) {
		var cfg = st.config || {};
		var g = cfg.global || {};
		var fe = st.fe || {};
		var res = fe.resources || {};
		var flows = fe.flows || {};
		var ft = fe.flowtables || {};
		var pon = st.pon || {};
		var qos = st.qos_synergy || {};
		var mv = st.macvlan_hw_offload || {};
		var trk = st.trackd || {};
		var val = st.validation || {};

		var smacUsed = (res.source_mac && res.source_mac.used) || 0;
		var smacMax = (res.source_mac && res.source_mac.max) || 15;
		var eifUsed = (res.interface && res.interface.used) || 0;
		var eifMax = (res.interface && res.interface.max) || 32;
		var hashUsed = (res.hash && res.hash.used) || 0;
		var hashMax = (res.hash && res.hash.max) || 65536;

		var smacPct = Math.min(100, Math.round((smacUsed / Math.max(1, smacMax)) * 100));
		var eifPct = Math.min(100, Math.round((eifUsed / Math.max(1, eifMax)) * 100));
		var hashPct = Math.min(100, Math.round((hashUsed / Math.max(1, hashMax)) * 100));

		var alerts = [];
		(val.errors || []).forEach(function(e) {
			alerts.push(E('div', { 'class': 'mw-alert is-danger' }, e.message));
		});
		(val.warnings || []).forEach(function(w) {
			alerts.push(E('div', { 'class': 'mw-alert is-warn' }, w.message));
		});
		if (!st.has_conntrack && g.flush_hw_on_failover) {
			alerts.push(E('div', { 'class': 'mw-alert is-warn' },
				_('conntrack CLI is not installed; install conntrack package to enable targeted dead-flow eviction during fake-up failover.')));
		}

		var kpis = E('div', { 'class': 'mw-grid' }, [
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('FE Source MAC Slots (SMAC)')),
				E('div', { 'class': 'mw-kpi-val' }, smacUsed + ' / ' + smacMax),
				E('div', { 'class': 'mw-bar' }, [
					E('div', {
						'class': 'mw-bar-fill' + (smacPct >= 85 ? ' is-danger' : (smacPct >= 65 ? ' is-warn' : ' is-good')),
						'style': 'width:' + smacPct + '%'
					})
				]),
				E('div', { 'class': 'mw-kpi-sub' }, _('Planned estimate') + ': ' + ((st.fe_budget && st.fe_budget.smac_est) || 0) + ' / ' + smacMax)
			]),
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('FE L3 Interfaces (EIF)')),
				E('div', { 'class': 'mw-kpi-val' }, eifUsed + ' / ' + eifMax),
				E('div', { 'class': 'mw-bar' }, [
					E('div', {
						'class': 'mw-bar-fill' + (eifPct >= 85 ? ' is-danger' : (eifPct >= 65 ? ' is-warn' : ' is-good')),
						'style': 'width:' + eifPct + '%'
					})
				]),
				E('div', { 'class': 'mw-kpi-sub' }, _('Usable with tunnels') + ': 24 / ' + eifMax)
			]),
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('FE Hardware Flows')),
				E('div', { 'class': 'mw-kpi-val' }, String(flows.total || hashUsed)),
				E('div', { 'class': 'mw-bar' }, [
					E('div', { 'class': 'mw-bar-fill is-good', 'style': 'width:' + hashPct + '%' })
				]),
				E('div', { 'class': 'mw-kpi-sub' },
					'IPv4: ' + (flows.ipv4 || 0) + ' · IPv6: ' + (flows.ipv6 || 0) + ' · ' + _('Bridge') + ': ' + (flows.bridge || 0))
			]),
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('PON Uplink & Ecosystem')),
				E('div', { 'class': 'mw-kpi-val', 'style': 'font-size:16px' }, [
					(pon.dev || 'pon0') + ' ',
					mw.badge(pon.carrier ? _('Link Up') : _('No Carrier'), pon.carrier ? 'good' : 'danger')
				]),
				E('div', { 'class': 'mw-kpi-sub' },
					'RX ' + mw.fmtBytes(pon.rx_bytes) + ' · TX ' + mw.fmtBytes(pon.tx_bytes) +
					(pon.pon_control && pon.pon_control.mode ? (' · ' + pon.pon_control.mode + (pon.pon_control.onu_id != null ? (' #' + pon.pon_control.onu_id) : '')) : '')),
				E('div', { 'class': 'mw-kpi-sub', 'style': 'display:flex;gap:6px;flex-wrap:wrap;margin-top:6px' }, [
					mw.badge(ft.hw_offload ? _('HW Flowtable On') : _('HW Flowtable Off'), ft.hw_offload ? 'good' : 'warn'),
					mw.badge(mv.supported ? _('macvlan HW Ready') : _('macvlan SW Only'), mv.supported ? 'good' : 'info'),
					qos.installed ? mw.badge(_('QoS v2 Isolated'), 'accent') : mw.badge(_('QoS v2 Absent'), '')
				])
			])
		]);

		/* Synergy status card (Phase 3 ecosystem visibility) */
		var synergyCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('RTL9617C Ecosystem Integration')),
				E('div', { 'class': 'mw-actions' }, [
					E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/onu/multiwan/services') }, _('Configure Services')),
					E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/onu/multiwan/policy') }, _('Policy Rules')),
					(st.iptv_v2 && st.iptv_v2.installed) ? E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/onu/iptv_v2/overview') }, _('Open IPTV v2')) : '',
					qos.installed ? E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/network/rtl9617c_qos_v2/cockpit') }, _('Open QoS v2')) : ''
				])
			]),
			E('div', { 'class': 'mw-form-grid' }, [
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('ctmark Bit-Slice Isolation')),
					E('div', { 'class': 'mw-mono' }, 'QoS v2: ' + (qos.qos_mark_mask || '0xff000000') + '  |  Multi-WAN: ' + (qos.mwan_mark_mask || '0x00ff0000')),
					E('div', { 'class': 'mw-kpi-sub' }, qos.dpi_loaded ? _('DPI module active alongside policy steering') : _('Zero-conflict mark mask ready for QoS v2 & DPI'))
				]),
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('IPTV v2 Coordination')),
					E('div', { 'class': 'mw-mono' }, (st.iptv_v2 && st.iptv_v2.installed)
						? (_('Mode') + ': ' + st.iptv_v2.mode + (st.iptv_v2.upstream_vid ? (' · VID ' + st.iptv_v2.upstream_vid) : ''))
						: _('IPTV v2 not installed')),
					E('div', { 'class': 'mw-kpi-sub' }, _('Routing table 108 reserved for IPTV v2; Multi-WAN uses 120-149'))
				]),
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('Health Monitor (trackd)')),
					E('div', {}, mw.badge(trk.running ? _('Running') : _('Stopped'), trk.running ? 'good' : '')),
					E('div', { 'class': 'mw-kpi-sub' }, _('Last update') + ': ' + mw.fmtTimestamp(trk.updated))
				])
			])
		]);

		/* Live Services & WAN Matrix */
		var presentPorts = st.present_ports || [];
		var svcRows = [];
		(st.services || []).forEach(function(s) {
			var latText = (s.latency_ms != null) ? (s.latency_ms + ' ms / ' + (s.loss_pct || 0) + '%') : '-';
			var isRoute = (s.mode === 'pppoe' || s.mode === 'dhcp' || s.mode === 'static');
			var effUp = s.uplink_dev || (g.uplink_dev || 'pon0');
			var isEthUp = presentPorts.indexOf(effUp) >= 0;
			var vidLabel = s.vid ? ('VID ' + s.vid + (s.pcp ? ('.p' + s.pcp) : '')) : _('Untagged');
			svcRows.push(E('tr', {}, [
				E('td', {}, [
					E('strong', {}, s.name || s.id),
					E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, s.id)
				]),
				E('td', {}, [
					mw.badge(s.type.toUpperCase(), s.type === 'iptv' ? 'info' : 'accent'),
					' ',
					mw.badge(s.mode, '')
				]),
				E('td', { 'class': 'mw-mono' }, [
					mw.badge(effUp, isEthUp ? 'info' : ''),
					' ',
					vidLabel
				]),
				E('td', { 'class': 'mw-mono' }, [
					E('div', {}, s.device || '-'),
					s.table_id
						? E('div', { 'style': 'color:var(--mw-muted)' }, 'tbl ' + s.table_id + ' · ' + s.mark_hex)
						: (isRoute ? E('div', { 'style': 'color:var(--mw-muted)' }, _('Intranet (Main Tbl)')) : '')
				]),
				E('td', { 'class': 'mw-mono' }, [
					E('div', {}, s.ipv4 || (s.mode === 'bridge' ? _('L2 Bridge') : '-')),
					s.gateway4 ? E('div', { 'style': 'color:var(--mw-muted)' }, 'gw ' + s.gateway4) : '',
					s.ipv6 ? E('div', { 'style': 'color:var(--mw-muted)' }, s.ipv6) : ''
				]),
				E('td', {}, [
					isRoute ? mw.healthBadge(s.health) : mw.badge(s.enabled ? _('Active') : _('Disabled'), s.enabled ? 'good' : ''),
					(isRoute && Array.isArray(s.errors) && s.errors.filter(function(e) { return e && e !== 'USER_REQUEST'; }).length)
						? E('div', { 'style': 'margin-top:3px' }, mw.badge(s.errors.filter(function(e) { return e && e !== 'USER_REQUEST'; })[0], 'danger'))
						: '',
					isRoute ? E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted);margin-top:3px' }, latText) : ''
				]),
				E('td', {}, mw.accelBadge(s.accel)),
				E('td', {}, isRoute ? E('button', {
					'class': 'btn cbi-button',
					'click': function() {
						mw.callFlushWan(s.id).then(function(r) {
							ui.addNotification(null, E('p', r.ok
								? (_('Flushed conntrack & hardware flows for ') + s.id)
								: (r.error || _('Flush failed'))), r.ok ? 'info' : 'error');
						});
					}
				}, _('Flush HW Flows')) : '-')
			]));
		});

		var svcCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('WAN Services & Hardware Acceleration Status')),
				E('div', { 'class': 'mw-actions' }, [
					E('button', {
						'class': 'btn cbi-button',
						'click': function() {
							mw.callProbeNow().then(function() {
								ui.addNotification(null, E('p', _('Triggered immediate health probe.')), 'info');
							});
						}
					}, _('Probe Now'))
				])
			]),
			svcRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Service')),
						E('th', {}, _('Type / Mode')),
						E('th', {}, _('Uplink Port / VLAN')),
						E('th', {}, _('Device / Table')),
						E('th', {}, _('Address / Gateway')),
						E('th', {}, _('Health / Latency')),
						E('th', {}, _('Acceleration')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, svcRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No WAN services configured yet. Open Services & Port Binding to add broadband or IPTV lines.'))
		]);

		/* Failover & Health Event Log */
		var evRows = [];
		(trk.events || []).slice().reverse().slice(0, 15).forEach(function(ev) {
			evRows.push(E('tr', {}, [
				E('td', { 'class': 'mw-mono' }, mw.fmtTimestamp(ev.ts)),
				E('td', { 'class': 'mw-mono' }, ev.service || '-'),
				E('td', {}, mw.badge(ev.event || '-', ev.event === 'offline' ? 'danger' : (ev.event === 'online' ? 'good' : 'info'))),
				E('td', {}, ev.detail || '')
			]));
		});

		var evCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Recent Failover & Probe Events'))
			]),
			evRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Time')),
						E('th', {}, _('Service')),
						E('th', {}, _('Event')),
						E('th', {}, _('Detail'))
					])),
					E('tbody', {}, evRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No failover events recorded yet.'))
		]);

		return E('div', {}, alerts.concat([kpis, synergyCard, svcCard, evCard]));
	},

	render: function(initial) {
		var self = this;
		var g = (initial && initial.config && initial.config.global) || {};
		var bodySlot = E('div', {}, this.renderBody(initial || {}));

		var toggleBtn = E('button', {
			'class': 'btn cbi-button ' + (g.enabled ? 'cbi-button-negative' : 'cbi-button-positive'),
			'click': function() {
				var next = g.enabled ? '0' : '1';
				mw.callSaveGlobal({ enabled: next }).then(function() {
					return mw.runApply(function() {
						window.location.reload();
					});
				});
			}
		}, g.enabled ? _('Disable Orchestrator') : _('Enable & Apply'));

		poll.add(function() {
			return mw.callStatus().then(function(st) {
				if (!st || !st.ok)
					return;
				bodySlot.innerHTML = '';
				bodySlot.appendChild(self.renderBody(st));
			});
		}, 5);

		return E('div', { 'class': 'rtlmw' }, [
			E('div', { 'class': 'mw-header' }, [
				E('div', {}, [
					E('div', { 'class': 'mw-eyebrow' }, _('RTL9617C Optical Gateway Control Plane')),
					E('h2', {}, _('Multi-WAN & Hardware Acceleration Cockpit')),
					E('p', { 'class': 'mw-subtitle' },
						_('Unified broadband multi-dial, mixed bridge/router port binding, health failover with hardware flow eviction, and policy steering.'))
				]),
				E('div', { 'class': 'mw-actions' }, [
					E('button', {
						'class': 'btn cbi-button',
						'click': function() { mw.showPreviewModal(); }
					}, _('Preview Topology')),
					E('button', {
						'class': 'btn cbi-button cbi-button-action',
						'click': function() { mw.runApply(function() { window.location.reload(); }); }
					}, _('Apply Now')),
					toggleBtn
				])
			]),
			bodySlot
		]);
	}
});
