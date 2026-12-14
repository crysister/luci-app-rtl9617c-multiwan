'use strict';
'require view';
'require poll';
'require ui';
'require rtl9617c-multiwan.common as mw';
'require rtl9617c-multiwan.charts as charts';

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function() {
		mw.ensureCss();
		return Promise.all([ mw.callStatus(), mw.callTelemetry() ]);
	},

	openStickyModal: function(st) {
		var pools = ((st && st.config && st.config.pools) || []).filter(function(p) {
			return p.policy === 'src_dst_sticky' || p.policy === 'src_sticky';
		});
		var selPool = E('select', { 'style': 'max-width:220px' }, [
			E('option', { 'value': '', 'selected': 'selected' }, _('All Pools'))
		].concat(pools.map(function(p) {
			return E('option', { 'value': p.id }, p.name || p.id);
		})));
		var fSearch = E('input', { 'type': 'text', 'placeholder': _('Filter by Src/Dst IP or WAN...'), 'style': 'max-width:240px' });
		var tableSlot = E('div', { 'style': 'margin-top:12px' }, [
			E('p', { 'class': 'spinning' }, _('Loading active Smart Session Persistence table...'))
		]);
		var cachedEntries = [];

		function renderEntries() {
			var q = (fSearch.value || '').trim().toLowerCase();
			var filtered = cachedEntries.filter(function(e) {
				if (!q)
					return true;
				return (e.src_ip || '').toLowerCase().indexOf(q) >= 0 ||
					(e.dst_ip || '').toLowerCase().indexOf(q) >= 0 ||
					(e.service_id || '').toLowerCase().indexOf(q) >= 0 ||
					(e.pool_id || '').toLowerCase().indexOf(q) >= 0;
			});
			tableSlot.innerHTML = '';
			if (!filtered.length) {
				tableSlot.appendChild(E('div', { 'class': 'mw-empty' },
					_('No active session persistence entries matched.')));
				return;
			}
			var rows = filtered.slice(0, 150).map(function(e) {
				return E('tr', {}, [
					E('td', { 'class': 'mw-mono' }, e.pool_id),
					E('td', {}, mw.badge(e.service_id, 'accent')),
					E('td', { 'class': 'mw-mono' }, e.src_ip || '-'),
					E('td', { 'class': 'mw-mono' }, e.dst_ip || _('Any (Src-Only)')),
					E('td', { 'class': 'mw-mono' }, (e.family || 'v4').toUpperCase()),
					E('td', { 'class': 'mw-mono' }, mw.fmtDuration(e.ttl) + ' / ' + mw.fmtDuration(e.timeout))
				]);
			});
			tableSlot.appendChild(E('div', { 'class': 'mw-table-wrap', 'style': 'max-height:360px;overflow-y:auto' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Pool')),
						E('th', {}, _('Pinned WAN')),
						E('th', {}, _('Source IP')),
						E('th', {}, _('Destination IP')),
						E('th', {}, _('Family')),
						E('th', {}, _('Remaining TTL'))
					])),
					E('tbody', {}, rows)
				])
			]));
		}

		function loadEntries() {
			mw.callListSticky(selPool.value, 300).then(function(res) {
				cachedEntries = (res && res.entries) || [];
				renderEntries();
			}, function(err) {
				tableSlot.innerHTML = '';
				tableSlot.appendChild(E('div', { 'class': 'mw-alert is-danger' }, String(err && err.message ? err.message : err)));
			});
		}

		selPool.addEventListener('change', loadEntries);
		fSearch.addEventListener('input', renderEntries);

		ui.showModal(_('Smart Session Persistence Inspector'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-actions', 'style': 'justify-content:space-between' }, [
					E('div', { 'class': 'mw-actions' }, [ selPool, fSearch ]),
					E('div', { 'class': 'mw-actions' }, [
						E('button', { 'class': 'btn cbi-button', 'click': loadEntries }, _('Refresh')),
						E('button', {
							'class': 'btn cbi-button cbi-button-negative',
							'click': function() {
								mw.callFlushSticky(selPool.value).then(function(r) {
									ui.addNotification(null, E('p', r && r.ok
										? _('Cleared dynamic session persistence entries.')
										: _('Flush failed')), r && r.ok ? 'info' : 'error');
									loadEntries();
								});
							}
						}, _('Flush Persistence Table'))
					])
				]),
				tableSlot,
				E('div', { 'class': 'right', 'style': 'margin-top:14px' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Close'))
				])
			])
		]);
		loadEntries();
	},

	openSimulatorModal: function(st) {
		var presentPorts = (st && st.present_ports) || ['lan1', 'lan2', 'lan3', 'lan4'];
		var fFam = E('select', {}, [
			E('option', { 'value': 'ipv4', 'selected': 'selected' }, 'IPv4'),
			E('option', { 'value': 'ipv6' }, 'IPv6')
		]);
		var fPort = E('select', {}, [
			E('option', { 'value': '', 'selected': 'selected' }, _('Any LAN Port'))
		].concat(presentPorts.map(function(p) { return E('option', { 'value': p }, p); })));
		var fSrcIp = E('input', { 'type': 'text', 'value': '192.168.1.100', 'placeholder': '192.168.1.100' });
		var fSrcMac = E('input', { 'type': 'text', 'value': '', 'placeholder': 'aa:bb:cc:dd:ee:ff (optional)' });
		var fDst = E('input', { 'type': 'text', 'value': '223.5.5.5', 'placeholder': 'bilibili.com / 114.114.114.114 / 198.18.0.1' });
		var fProto = E('select', {}, [
			E('option', { 'value': 'tcp', 'selected': 'selected' }, 'TCP'),
			E('option', { 'value': 'udp' }, 'UDP'),
			E('option', { 'value': 'icmp' }, 'ICMP')
		]);
		var fDport = E('input', { 'type': 'number', 'min': '1', 'max': '65535', 'value': '443' });
		var fP2p = E('input', { 'type': 'checkbox' });
		var resultSlot = E('div', { 'style': 'margin-top:12px' });

		function runSim() {
			resultSlot.innerHTML = '';
			resultSlot.appendChild(E('p', { 'class': 'spinning' }, _('Simulating prerouting policy evaluation...')));
			mw.callSimulateRoute(
				fFam.value, fPort.value, fSrcIp.value.trim(), fSrcMac.value.trim(),
				fDst.value.trim(), fProto.value, parseInt(fDport.value, 10) || 443, !!fP2p.checked
			).then(function(res) {
				resultSlot.innerHTML = '';
				if (!res || !res.ok) {
					resultSlot.appendChild(E('div', { 'class': 'mw-alert is-danger' }, (res && res.error) || _('Simulation failed')));
					return;
				}
				var tone = res.action === 'steer' ? 'info' : (res.action === 'reject' ? 'danger' : 'warn');
				var headline = '';
				if (res.action === 'steer' && res.egress) {
					headline = _('Egress WAN: ') + (res.egress.name || res.egress.service_id) +
						' (' + res.egress.service_id + ' · tbl ' + (res.egress.table_id || '-') +
						' · ' + (res.egress.mark_hex || '-') + ')' +
						(res.sticky_hit ? (' · ' + _('Session Persistence HIT') + ' (' + mw.fmtDuration(res.sticky_ttl) + ')') : '');
				} else if (res.action === 'proxy_bypass') {
					headline = _('Transparent Proxy Fake-IP Bypass — Handed to Proxy');
				} else if (res.action === 'bypass') {
					headline = _('Local / Private Bypass — Routed via Main Table');
				} else if (res.action === 'reject') {
					headline = _('REJECTED (Strict No-Leak / All Offline)');
				} else {
					headline = _('Routed via Main Routing Table Metric');
				}

				var children = [
					E('div', { 'class': 'mw-alert is-' + tone }, [
						E('strong', {}, headline),
						res.resolved_from ? E('div', { 'class': 'mw-mono', 'style': 'margin-top:4px;font-size:11px' },
							res.resolved_from + ' -> ' + res.dst_ip)
							: (res.dst_domain ? E('div', { 'class': 'mw-mono', 'style': 'margin-top:4px;font-size:11px' },
								_('Domain') + ': ' + res.dst_domain) : '')
					])
				];
				if (res.trace && res.trace.length) {
					children.push(E('ol', { 'class': 'mw-sim-trace' }, res.trace.map(function(t) {
						return E('li', {}, t);
					})));
				}
				children.forEach(function(ch) { resultSlot.appendChild(ch); });
			}, function(err) {
				resultSlot.innerHTML = '';
				resultSlot.appendChild(E('div', { 'class': 'mw-alert is-danger' }, String(err && err.message ? err.message : err)));
			});
		}

		ui.showModal(_('Route & Steering Simulator'), [
			E('div', { 'class': 'rtlmw' }, [
				E('div', { 'class': 'mw-form-grid' }, [
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Address Family')), fFam ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Ingress Port')), fPort ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Source IP')), fSrcIp ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Source MAC')), fSrcMac ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination IP or Hostname')), fDst ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Protocol')), fProto ]),
					E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Destination Port')), fDport ]),
					E('div', { 'class': 'mw-field', 'style': 'display:flex;align-items:flex-end' }, [
						E('label', { 'class': 'mw-check' }, [ fP2p, _('Simulate P2P / BT Traffic') ])
					])
				]),
				resultSlot,
				E('div', { 'class': 'right', 'style': 'margin-top:14px;display:flex;gap:8px;justify-content:flex-end' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Close')),
					E('button', { 'class': 'btn cbi-button cbi-button-positive', 'click': runSim }, _('Simulate Route'))
				])
			])
		]);
	},

	buildDashboard: function(st, tel, state) {
		var self = this;
		var cfg = (st && st.config) || {};
		var g = cfg.global || {};
		var fe = (st && st.fe) || {};
		var res = fe.resources || {};
		var flows = fe.flows || {};
		var ft = fe.flowtables || {};
		var pon = (st && st.pon) || {};
		var qos = (st && st.qos_synergy) || {};
		var proxy = (st && st.proxy_compat) || {};
		var mv = (st && st.macvlan_hw_offload) || {};
		var trk = (st && st.trackd) || {};
		var val = (st && st.validation) || {};

		var tSum = (tel && tel.summary) || {};
		var tWans = (tel && tel.wans) || {};
		var tPools = (tel && tel.pools) || trk.pools || {};
		var tNft = (tel && tel.nft) || {};
		var history = (tel && tel.history) || [];

		var routeSvcs = (st.services || []).filter(function(s) {
			return s.enabled && (s.mode === 'pppoe' || s.mode === 'dhcp' || s.mode === 'static');
		});
		var wanList = routeSvcs.map(function(s, idx) {
			var tw = tWans[s.id] || {};
			return {
				id: s.id,
				name: s.name || s.id,
				color: charts.wanColor(idx),
				rx_bps: Number(tw.rx_bps) || 0,
				tx_bps: Number(tw.tx_bps) || 0,
				rx_bytes: Number(tw.rx_bytes) || 0,
				tx_bytes: Number(tw.tx_bytes) || 0,
				down_mbps: Number(tw.down_mbps || s.down_mbps) || 0,
				up_mbps: Number(tw.up_mbps || s.up_mbps) || 0,
				rx_util_pct: tw.rx_util_pct,
				tx_util_pct: tw.tx_util_pct,
				latency_ms: (tw.latency_ms != null) ? tw.latency_ms : s.latency_ms,
				ewma_latency_ms: (tw.ewma_latency_ms != null) ? tw.ewma_latency_ms : s.ewma_latency_ms,
				loss_pct: (tw.loss_pct != null) ? tw.loss_pct : (s.loss_pct || 0),
				hw_flows: Number(tw.hw_flows) || 0,
				status: tw.status || s.health || 'unknown',
				up: tw.up != null ? !!tw.up : !!s.up,
				accel: s.accel,
				weight: s.weight || 1
			};
		});

		/* Validation alerts */
		var alerts = [];
		(val.errors || []).forEach(function(e) {
			alerts.push(E('div', { 'class': 'mw-alert is-danger' }, e.message));
		});
		(val.warnings || []).forEach(function(w) {
			alerts.push(E('div', { 'class': 'mw-alert is-warn' }, w.message));
		});
		if (st && !st.has_conntrack && g.flush_hw_on_failover) {
			alerts.push(E('div', { 'class': 'mw-alert is-warn' },
				_('conntrack CLI is not installed; install conntrack package to enable targeted dead-flow eviction during fake-up failover.')));
		}

		/* Compute session persistence hit ratio across all sticky pools */
		var stickyHitPkts = 0, pickPkts = 0;
		Object.keys(tNft.sticky_hits || {}).forEach(function(pid) {
			Object.keys(tNft.sticky_hits[pid] || {}).forEach(function(sid) {
				stickyHitPkts += (tNft.sticky_hits[pid][sid].packets || 0);
			});
		});
		Object.keys(tNft.pool_picks || {}).forEach(function(pid) {
			Object.keys(tNft.pool_picks[pid] || {}).forEach(function(sid) {
				pickPkts += (tNft.pool_picks[pid][sid].packets || 0);
			});
		});
		var stickyRatePct = (stickyHitPkts + pickPkts) > 0
			? Math.round((stickyHitPkts * 100) / (stickyHitPkts + pickPkts))
			: 0;

		var smacUsed = (res.source_mac && res.source_mac.used) || 0;
		var smacMax = (res.source_mac && res.source_mac.max) || 15;
		var eifUsed = (res.interface && res.interface.used) || 0;
		var eifMax = (res.interface && res.interface.max) || 32;
		var hwTotal = (tSum.fe_flows_total != null) ? tSum.fe_flows_total : (flows.total || (res.hash && res.hash.used) || 0);

		var aggDownPct = (tSum.total_down_mbps > 0)
			? Math.min(100, Math.round((Number(tSum.total_rx_bps || 0) * 100) / (tSum.total_down_mbps * 1e6)))
			: 0;

		/* 1. Top Live KPI Strip */
		var kpis = E('div', { 'class': 'mw-grid' }, [
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('Aggregate WAN Throughput')),
				E('div', { 'class': 'mw-kpi-val' }, '↓ ' + mw.fmtBps(tSum.total_rx_bps || 0)),
				E('div', { 'class': 'mw-mono', 'style': 'font-size:13px;color:var(--mw-muted);margin-top:2px' },
					'↑ ' + mw.fmtBps(tSum.total_tx_bps || 0)),
				tSum.total_down_mbps > 0 ? E('div', { 'class': 'mw-bar' }, [
					E('div', {
						'class': 'mw-bar-fill' + (aggDownPct >= 85 ? ' is-danger' : (aggDownPct >= 65 ? ' is-warn' : ' is-good')),
						'style': 'width:' + aggDownPct + '%'
					})
				]) : '',
				E('div', { 'class': 'mw-kpi-sub' },
					_('Online WANs') + ': ' + (tSum.online_wans || 0) + ' / ' + (tSum.total_wans || routeSvcs.length) +
					(tSum.total_down_mbps > 0 ? (' · ' + aggDownPct + '% / ' + tSum.total_down_mbps + 'M') : ''))
			]),
			E('div', {
				'class': 'mw-kpi mw-kpi-click',
				'title': _('Click to inspect active Smart Session Persistence entries'),
				'click': function() { self.openStickyModal(st); }
			}, [
				E('div', { 'class': 'mw-kpi-label' }, _('Smart Session Persistence')),
				E('div', { 'class': 'mw-kpi-val' }, String(tSum.sticky_total || 0)),
				E('div', { 'class': 'mw-bar' }, [
					E('div', { 'class': 'mw-bar-fill is-good', 'style': 'width:' + stickyRatePct + '%' })
				]),
				E('div', { 'class': 'mw-kpi-sub' },
					_('Hit rate') + ': ' + stickyRatePct + '% · ' + _('Click to inspect'))
			]),
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('P2P / Multi-Thread Aggregation')),
				E('div', { 'class': 'mw-kpi-val' }, mw.fmtCount(tSum.p2p_packets || 0) + ' pkts'),
				E('div', { 'class': 'mw-kpi-sub' },
					g.p2p_accel_enabled
						? (_('Active pool') + ': ' + (g.p2p_accel_pool || '-') + ' · ' + mw.fmtBytes(tSum.p2p_bytes || 0))
						: _('Disabled — enable in Policy & Load Balancing')),
				E('div', { 'class': 'mw-kpi-sub' },
					_('Tracked P2P endpoints') + ': ' + (tSum.p2p_ep_count || 0))
			]),
			E('div', { 'class': 'mw-kpi' }, [
				E('div', { 'class': 'mw-kpi-label' }, _('FE Hardware Offload (0% CPU)')),
				E('div', { 'class': 'mw-kpi-val' }, String(hwTotal)),
				E('div', { 'class': 'mw-kpi-sub' },
					'SMAC ' + smacUsed + '/' + smacMax + ' · EIF ' + eifUsed + '/' + eifMax),
				E('div', { 'class': 'mw-kpi-sub', 'style': 'display:flex;gap:5px;flex-wrap:wrap;margin-top:6px' }, [
					mw.badge(ft.hw_offload ? _('HW Flowtable On') : _('HW Flowtable Off'), ft.hw_offload ? 'good' : 'warn'),
					mw.badge(mv.supported ? _('macvlan HW Ready') : _('macvlan SW Only'), mv.supported ? 'good' : 'info')
				])
			])
		]);

		/* 2. Real-Time Multi-WAN Rate/Latency SVG Chart + Configured Weight vs Actual Share */
		var metricTabs = [
			{ id: 'rx', label: _('Downlink RX') },
			{ id: 'tx', label: _('Uplink TX') },
			{ id: 'total', label: _('Total Rate') },
			{ id: 'rtt', label: _('Latency RTT') }
		];
		var chartTabBar = E('div', { 'class': 'mw-chart-tabs' }, metricTabs.map(function(tb) {
			return E('button', {
				'type': 'button',
				'class': 'mw-chart-tab' + (state.metric === tb.id ? ' is-active' : ''),
				'click': function() {
					state.metric = tb.id;
					self.rerender(state);
				}
			}, tb.label);
		}));

		/* Find optional overflow threshold line for active overflow pool */
		var ovThresholdBps = null;
		(cfg.pools || []).forEach(function(p) {
			if (p.enabled && p.policy === 'overflow' && wanList.length && wanList[0].down_mbps > 0 && state.metric === 'rx')
				ovThresholdBps = wanList[0].down_mbps * 1e6 * ((p.overflow_pct || 80) / 100);
		});

		var chartCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Real-Time Multi-WAN Throughput & Latency (2m)')),
				chartTabBar
			]),
			charts.renderTimeSeriesChart(history, wanList, state.metric, { thresholdBps: ovThresholdBps })
		]);

		/* Compute Configured Weight % (from default pool or service weights) vs Actual Live Traffic Share % */
		var defPoolObj = null;
		(cfg.pools || []).forEach(function(p) {
			if (p.id === g.default_pool)
				defPoolObj = p;
		});
		var targetWeights = {};
		if (defPoolObj && defPoolObj.members && defPoolObj.members.length) {
			defPoolObj.members.forEach(function(ms) {
				var parts = String(ms).split(':');
				targetWeights[parts[0]] = Math.max(1, parseInt(parts[2], 10) || 1);
			});
		} else {
			wanList.forEach(function(w) { targetWeights[w.id] = w.weight || 1; });
		}
		var sumTargetW = 0, sumLiveRate = 0, sumSvcPkts = 0;
		wanList.forEach(function(w) {
			if (w.status !== 'offline')
				sumTargetW += (targetWeights[w.id] || 0);
			sumLiveRate += (w.rx_bps + w.tx_bps);
			sumSvcPkts += ((tNft.svc_counters && tNft.svc_counters[w.id] && tNft.svc_counters[w.id].packets) || 0);
		});

		var donutSegs = wanList.map(function(w) {
			var live = w.rx_bps + w.tx_bps;
			var pkts = (tNft.svc_counters && tNft.svc_counters[w.id] && tNft.svc_counters[w.id].packets) || 0;
			return {
				label: w.name,
				value: sumLiveRate > 0 ? live : pkts,
				color: w.color
			};
		});

		var ratioRows = wanList.map(function(w) {
			var tw = (w.status !== 'offline') ? (targetWeights[w.id] || 0) : 0;
			var targetPct = sumTargetW > 0 ? Math.round((tw * 100) / sumTargetW) : 0;
			var live = w.rx_bps + w.tx_bps;
			var pkts = (tNft.svc_counters && tNft.svc_counters[w.id] && tNft.svc_counters[w.id].packets) || 0;
			var actualPct = sumLiveRate > 0
				? Math.round((live * 100) / sumLiveRate)
				: (sumSvcPkts > 0 ? Math.round((pkts * 100) / sumSvcPkts) : 0);

			return E('div', { 'class': 'mw-ratio-item' }, [
				E('div', { 'class': 'mw-ratio-head' }, [
					E('span', {}, [
						E('span', { 'class': 'mw-pill-dot', 'style': 'background:' + w.color }),
						E('strong', {}, w.name)
					]),
					E('span', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' },
						_('Target') + ' ' + targetPct + '% · ' + _('Actual') + ' ' + actualPct + '%')
				]),
				E('div', { 'class': 'mw-ratio-track', 'title': _('Configured Weight Share') + ': ' + targetPct + '%' }, [
					E('div', { 'class': 'mw-ratio-fill is-target', 'style': 'width:' + targetPct + '%;background:' + w.color })
				]),
				E('div', { 'class': 'mw-ratio-track', 'title': _('Actual Traffic Share') + ': ' + actualPct + '%' }, [
					E('div', { 'class': 'mw-ratio-fill', 'style': 'width:' + actualPct + '%;background:' + w.color })
				]),
				E('div', { 'class': 'mw-mono', 'style': 'font-size:11px;color:var(--mw-muted)' },
					'↓ ' + mw.fmtBps(w.rx_bps) + ' · ↑ ' + mw.fmtBps(w.tx_bps) + ' · HW ' + w.hw_flows)
			]);
		});

		var ratioCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Configured Weight vs Actual Share'))
			]),
			wanList.length ? E('div', { 'class': 'mw-ratio-layout' }, [
				charts.renderDonutChart(donutSegs, charts.fmtRateShort(sumLiveRate), sumLiveRate > 0 ? _('Live Total') : _('By Connections')),
				E('div', { 'class': 'mw-ratio-bars' }, ratioRows)
			]) : E('div', { 'class': 'mw-empty' }, _('Add routed WAN services to view distribution balance.'))
		]);

		var dashSplit = E('div', { 'class': 'mw-dash-split' }, [ chartCard, ratioCard ]);

		/* 3. Interactive SVG Traffic Steering Pipeline */
		var pipeSources = [
			{ id: 'src_lan', title: _('LAN Clients & Rules'), sub: (cfg.rules || []).filter(function(r) { return r.enabled; }).length + ' ' + _('active rules'), color: '#5e72e4' }
		];
		if (g.p2p_accel_enabled) {
			pipeSources.push({
				id: 'src_p2p',
				title: _('P2P / Multi-Thread'),
				sub: mw.fmtCount(tSum.p2p_packets || 0) + ' pkts · ' + (tSum.p2p_ep_count || 0) + ' eps',
				color: '#fb6340'
			});
		}

		var enabledPools = (cfg.pools || []).filter(function(p) { return p.enabled; });
		var pipePools = enabledPools.map(function(p) {
			var prt = tPools[p.id] || {};
			var pSticky = 0;
			Object.keys((tNft.sticky_counts && tNft.sticky_counts[p.id]) || {}).forEach(function(sid) {
				pSticky += (tNft.sticky_counts[p.id][sid].total || 0);
			});
			var sub = p.policy + (pSticky > 0 ? (' · ' + pSticky + ' held') : '') + (prt.overflow_active ? ' · OVERFLOW' : '');
			return {
				id: 'pool_' + p.id,
				title: p.name || p.id,
				sub: sub,
				color: prt.overflow_active ? '#fb6340' : '#11cdef'
			};
		});
		if (!pipePools.length) {
			pipePools.push({ id: 'pool_main', title: _('Main Routing Table'), sub: _('Direct Metric'), color: '#626f80' });
		}

		var pipeWans = wanList.map(function(w) {
			return {
				id: 'wan_' + w.id,
				title: w.name,
				sub: charts.fmtRateShort(w.rx_bps + w.tx_bps) + (w.latency_ms != null ? (' · ' + w.latency_ms + 'ms') : '') + ' · HW ' + w.hw_flows,
				color: w.color,
				offline: w.status === 'offline'
			};
		});

		var pipeEdges = [];
		pipePools.forEach(function(pp) {
			var isDef = (pp.id === 'pool_' + g.default_pool) || !g.default_pool;
			pipeEdges.push({ from: 'src_lan', to: pp.id, weight_pct: isDef ? 55 : 25, color: '#5e72e4', active: true });
		});
		if (g.p2p_accel_enabled && g.p2p_accel_pool) {
			pipeEdges.push({ from: 'src_p2p', to: 'pool_' + g.p2p_accel_pool, weight_pct: 45, color: '#fb6340', active: (tSum.p2p_packets || 0) > 0, dashed: true });
		}
		if (enabledPools.length) {
			enabledPools.forEach(function(p) {
				var totalW = 0;
				(p.members || []).forEach(function(ms) { totalW += (parseInt(String(ms).split(':')[2], 10) || 1); });
				(p.members || []).forEach(function(ms) {
					var parts = String(ms).split(':');
					var sid = parts[0];
					var wObj = wanList.filter(function(x) { return x.id === sid; })[0];
					if (!wObj)
						return;
					var wPct = totalW > 0 ? ((parseInt(parts[2], 10) || 1) * 100 / totalW) : 50;
					pipeEdges.push({
						from: 'pool_' + p.id,
						to: 'wan_' + sid,
						weight_pct: wPct,
						color: wObj.color,
						active: wObj.status !== 'offline'
					});
				});
			});
		} else {
			wanList.forEach(function(w) {
				pipeEdges.push({ from: 'pool_main', to: 'wan_' + w.id, weight_pct: 50, color: w.color, active: w.status !== 'offline' });
			});
		}

		var pipeCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Live Traffic Steering Topology')),
				E('div', { 'class': 'mw-actions' }, [
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openSimulatorModal(st); } }, _('Route Simulator')),
					E('button', { 'class': 'btn cbi-button', 'click': function() { self.openStickyModal(st); } }, _('Session Persistence Table'))
				])
			]),
			wanList.length ? charts.renderFlowPipeline({
				sources: pipeSources,
				pools: pipePools,
				wans: pipeWans,
				edges: pipeEdges
			}) : E('div', { 'class': 'mw-empty' }, _('Configure at least one routed WAN service to render the steering pipeline.'))
		]);

		/* 4. Policy Rule Hit Leaderboard */
		var domCounts = tNft.dom_set_counts || {};
		var ruleRows = (cfg.rules || []).map(function(r) {
			var rc = (tNft.rule_counters && tNft.rule_counters[r.id]) || { packets: 0, bytes: 0, rejected: false };
			var dc = domCounts[r.id] ? (domCounts[r.id].total || 0) : 0;
			return { rule: r, packets: rc.packets || 0, bytes: rc.bytes || 0, rejected: !!rc.rejected, domIps: dc };
		});
		ruleRows.sort(function(a, b) { return b.bytes - a.bytes || b.packets - a.packets; });
		var ruleCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Policy Rule Hit Leaderboard')),
				E('div', { 'class': 'mw-actions' }, [
					E('button', {
						'class': 'btn cbi-button',
						'click': function() {
							mw.callResetCounters().then(function() {
								ui.addNotification(null, E('p', _('Rule counters reset.')), 'info');
							});
						}
					}, _('Reset Counters')),
					E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/onu/multiwan/policy') }, _('Manage Rules'))
				])
			]),
			ruleRows.length ? E('div', { 'class': 'mw-table-wrap' }, [
				E('table', { 'class': 'mw-table' }, [
					E('thead', {}, E('tr', {}, [
						E('th', {}, _('Rule')),
						E('th', {}, _('Target')),
						E('th', {}, _('On Offline')),
						E('th', {}, _('Matched Packets')),
						E('th', {}, _('Matched Traffic')),
						E('th', {}, _('Status'))
					])),
					E('tbody', {}, ruleRows.map(function(it) {
						var r = it.rule;
						var metaBadges = [];
						if (r.match_isp)
							metaBadges.push(mw.badge('ISP:' + r.match_isp.toUpperCase(), 'info'));
						if (it.domIps > 0)
							metaBadges.push(mw.badge(it.domIps + ' ' + _('cached IPs'), 'good'));
						return E('tr', {}, [
							E('td', {}, [
								E('strong', {}, r.name || r.id),
								E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted)' }, r.id),
								metaBadges.length ? E('div', { 'style': 'display:flex;gap:4px;flex-wrap:wrap;margin-top:3px' }, metaBadges) : ''
							]),
							E('td', {}, mw.badge(r.target || '-', 'accent')),
							E('td', {}, r.on_offline === 'reject' ? mw.badge(_('Strict Reject'), 'danger') : mw.badge(_('Fallback'), '')),
							E('td', { 'class': 'mw-mono' }, mw.fmtCount(it.packets)),
							E('td', { 'class': 'mw-mono' }, mw.fmtBytes(it.bytes)),
							E('td', {}, !r.enabled
								? mw.badge(_('Disabled'), '')
								: (it.rejected ? mw.badge(_('Blocking (WAN Offline)'), 'danger') : mw.badge(_('Active'), 'good')))
						]);
					}))
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No steering rules configured yet. All traffic follows the Default Multi-WAN Pool.'))
		]);

		/* 5. Ecosystem & Transparent Proxy Zero-Conflict Synergy Card */
		var proxyDet = (proxy.detected && proxy.detected.length) ? proxy.detected.join(', ') : _('None Detected');
		var appSum = (st && st.app_catalog_summary) || {};
		var splitDnsPkts = 0;
		Object.keys(tNft.split_dns_counters || {}).forEach(function(sid) {
			splitDnsPkts += (tNft.split_dns_counters[sid].packets || 0);
		});
		var synergyCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('RTL9617C Ecosystem & Transparent Proxy Synergy')),
				E('div', { 'class': 'mw-actions' }, [
					E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/onu/multiwan/services') }, _('Configure Services')),
					(st.iptv_v2 && st.iptv_v2.installed) ? E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/onu/iptv_v2/overview') }, _('Open IPTV v2')) : '',
					qos.installed ? E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/network/rtl9617c_qos_v2/cockpit') }, _('Open QoS v2')) : ''
				])
			]),
			E('div', { 'class': 'mw-form-grid' }, [
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('Transparent Proxy Zero-Conflict')),
					E('div', {}, [
						mw.badge(g.proxy_compat !== false ? _('Protected (mangle+5 / pref 15000)') : _('Compat Disabled'), g.proxy_compat !== false ? 'good' : 'warn'),
						' ',
						mw.badge(proxyDet, proxy.detected && proxy.detected.length ? 'info' : '')
					]),
					E('div', { 'class': 'mw-kpi-sub' }, _('Skips lower-16-bit proxy marks, TUN interfaces, and Fake-IP 198.18.0.0/15'))
				]),
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('App Catalog, ISP & Split DNS')),
					E('div', {}, [
						mw.badge((appSum.app_count || 0) + ' ' + (appSum.source_kind === 'qos_v2' ? _('apps (QoS v2)') : _('apps (Built-in)')), 'info'),
						' ',
						mw.badge((tSum.dom_set_total || 0) + ' ' + _('cached IPs'), 'good')
					]),
					E('div', { 'class': 'mw-kpi-sub' }, _('Split DNS queries') + ': ' + mw.fmtCount(splitDnsPkts) + ' · ' + _('5 offline ISP CIDR databases'))
				]),
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('ctmark Bit-Slice Isolation')),
					E('div', { 'class': 'mw-mono' }, 'QoS: 0xff000000 | MWAN: 0x00ff0000 | Proxy: 0x0000ffff'),
					E('div', { 'class': 'mw-kpi-sub' }, qos.dpi_loaded ? _('DPI module active alongside policy steering') : _('Zero-conflict mark mask ready for QoS v2 & DPI'))
				]),
				E('div', { 'class': 'mw-port-box' }, [
					E('div', { 'class': 'mw-kpi-label' }, _('PON, IPTV v2 & trackd')),
					E('div', {}, [
						mw.badge(trk.running ? _('Running') : _('Stopped'), trk.running ? 'good' : ''),
						' ',
						E('span', { 'class': 'mw-mono' }, (pon.dev || 'pon0') + ' ' + (pon.carrier ? 'UP' : 'DOWN'))
					]),
					E('div', { 'class': 'mw-kpi-sub' }, _('Last telemetry') + ': ' + mw.fmtTimestamp((tel && tel.updated) || trk.updated) + ' · ' + _('IPTV tbl 108'))
				])
			])
		]);

		/* 6. Live Services & WAN Matrix */
		var presentPorts = st.present_ports || [];
		var svcRows = [];
		(st.services || []).forEach(function(s) {
			var tw = tWans[s.id] || {};
			var latVal = (tw.latency_ms != null) ? tw.latency_ms : s.latency_ms;
			var lossVal = (tw.loss_pct != null) ? tw.loss_pct : (s.loss_pct || 0);
			var latText = (latVal != null) ? (latVal + ' ms / ' + lossVal + '%') : '-';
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
				E('td', { 'class': 'mw-mono' }, isRoute ? [
					E('div', {}, '↓ ' + mw.fmtBps(tw.rx_bps || 0) + (tw.rx_util_pct != null ? (' (' + tw.rx_util_pct + '%)') : '')),
					E('div', { 'style': 'color:var(--mw-muted)' }, '↑ ' + mw.fmtBps(tw.tx_bps || 0) + (tw.tx_util_pct != null ? (' (' + tw.tx_util_pct + '%)') : ''))
				] : '-'),
				E('td', { 'class': 'mw-mono' }, [
					E('div', {}, s.ipv4 || (s.mode === 'bridge' ? _('L2 Bridge') : '-')),
					s.gateway4 ? E('div', { 'style': 'color:var(--mw-muted)' }, 'gw ' + s.gateway4) : '',
					s.table_id ? E('div', { 'style': 'color:var(--mw-muted)' }, 'tbl ' + s.table_id + ' · ' + s.mark_hex) : ''
				]),
				E('td', {}, [
					isRoute ? mw.healthBadge(tw.status || s.health) : mw.badge(s.enabled ? _('Active') : _('Disabled'), s.enabled ? 'good' : ''),
					(isRoute && Array.isArray(s.errors) && s.errors.filter(function(e) { return e && e !== 'USER_REQUEST'; }).length)
						? E('div', { 'style': 'margin-top:3px' }, mw.badge(s.errors.filter(function(e) { return e && e !== 'USER_REQUEST'; })[0], 'danger'))
						: '',
					isRoute ? E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted);margin-top:3px' }, latText) : ''
				]),
				E('td', {}, [
					mw.accelBadge(s.accel),
					isRoute ? E('div', { 'class': 'mw-mono', 'style': 'color:var(--mw-muted);margin-top:3px' }, 'HW ' + (tw.hw_flows || 0)) : ''
				]),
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
						E('th', {}, _('Live Rate / Util')),
						E('th', {}, _('Address / Table')),
						E('th', {}, _('Health / Latency')),
						E('th', {}, _('Acceleration')),
						E('th', {}, _('Actions'))
					])),
					E('tbody', {}, svcRows)
				])
			]) : E('div', { 'class': 'mw-empty' }, _('No WAN services configured yet. Open Services & Port Binding to add broadband or IPTV lines.'))
		]);

		/* 7. Failover, Overflow & Probe Events */
		var evRows = [];
		(trk.events || []).slice().reverse().slice(0, 15).forEach(function(ev) {
			var tone = ev.event === 'offline' ? 'danger' : (ev.event === 'online' ? 'good' : (ev.event === 'overflow' || ev.event === 'degraded' ? 'warn' : 'info'));
			evRows.push(E('tr', {}, [
				E('td', { 'class': 'mw-mono' }, mw.fmtTimestamp(ev.ts)),
				E('td', { 'class': 'mw-mono' }, ev.service || '-'),
				E('td', {}, mw.badge(ev.event || '-', tone)),
				E('td', {}, ev.detail || '')
			]));
		});

		var evCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Recent Failover, Overflow & Probe Events'))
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

		return E('div', {}, alerts.concat([kpis, dashSplit, pipeCard, ruleCard, svcCard, synergyCard, evCard]));
	},

	rerender: function(state) {
		if (!state.bodySlot)
			return;
		state.bodySlot.innerHTML = '';
		state.bodySlot.appendChild(this.buildDashboard(state.status, state.telemetry, state));
	},

	render: function(initial) {
		var self = this;
		var st0 = (initial && initial[0]) || {};
		var tel0 = (initial && initial[1]) || {};
		var g = (st0.config && st0.config.global) || {};
		var state = {
			status: st0,
			telemetry: tel0,
			metric: 'rx',
			tick: 0,
			bodySlot: E('div')
		};
		this.rerender(state);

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

		var pollSec = Math.max(2, Math.min(10, Number(g.telemetry_interval) || 2));
		poll.add(function() {
			state.tick++;
			var needFull = (state.tick % 5 === 0);
			var req = needFull
				? Promise.all([ mw.callStatus(), mw.callTelemetry() ])
				: mw.callTelemetry().then(function(t) { return [ state.status, t ]; });
			return req.then(function(pair) {
				if (pair[0] && pair[0].ok)
					state.status = pair[0];
				if (pair[1] && pair[1].ok)
					state.telemetry = pair[1];
				self.rerender(state);
			});
		}, pollSec);

		return E('div', { 'class': 'rtlmw' }, [
			E('div', { 'class': 'mw-header' }, [
				E('div', {}, [
					E('div', { 'class': 'mw-eyebrow' }, _('RTL9617C Optical Gateway Control Plane')),
					E('h2', {}, _('Multi-WAN Visual Dashboard & Hardware Cockpit')),
					E('p', { 'class': 'mw-subtitle' },
						_('Real-time multi-line throughput, smart session persistence, P2P aggregation, transparent-proxy harmony, and 0% CPU FE hardware offload.'))
				]),
				E('div', { 'class': 'mw-actions' }, [
					E('button', {
						'class': 'btn cbi-button',
						'click': function() { self.openSimulatorModal(state.status); }
					}, _('Route Simulator')),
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
			state.bodySlot
		]);
	}
});
