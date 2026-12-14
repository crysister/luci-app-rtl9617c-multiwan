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

	render: function(st) {
		var cfg = (st && st.config) || {};
		var g = cfg.global || {};
		var reload = function() { window.location.reload(); };

		var fEnabled = E('input', { 'type': 'checkbox', 'checked': g.enabled ? 'checked' : null });
		var fUplink = E('input', { 'type': 'text', 'value': g.uplink_dev || 'pon0', 'placeholder': 'pon0' });
		var fManageFw = E('input', { 'type': 'checkbox', 'checked': g.manage_firewall !== false ? 'checked' : null });
		var fInterval = E('input', { 'type': 'number', 'min': '2', 'max': '300', 'value': String(g.probe_interval || 5) });
		var fTelInt = E('input', { 'type': 'number', 'min': '1', 'max': '10', 'value': String(g.telemetry_interval || 2) });
		var fTimeout = E('input', { 'type': 'number', 'min': '1', 'max': '30', 'value': String(g.probe_timeout || 2) });
		var fDown = E('input', { 'type': 'number', 'min': '1', 'max': '20', 'value': String(g.down_threshold || 3) });
		var fUp = E('input', { 'type': 'number', 'min': '1', 'max': '20', 'value': String(g.up_threshold || 2) });
		var fFlush = E('input', { 'type': 'checkbox', 'checked': g.flush_hw_on_failover !== false ? 'checked' : null });
		var fFailback = E('input', { 'type': 'checkbox', 'checked': g.recover_failback !== false ? 'checked' : null });
		var fLockout = E('input', { 'type': 'checkbox', 'checked': g.allow_lan_lockout ? 'checked' : null });
		var fProxyCompat = E('input', { 'type': 'checkbox', 'checked': g.proxy_compat !== false ? 'checked' : null });
		var fProxyMark = E('input', { 'type': 'text', 'value': g.proxy_outbound_mark || '', 'placeholder': '0x19a2 / 6666 (optional)' });
		var routeSvcs = (cfg.services || []).filter(function(s) {
			return s.enabled && (s.mode === 'pppoe' || s.mode === 'dhcp' || s.mode === 'static') && s.defaultroute !== false;
		});
		var proxyTgtOpts = [ E('option', { 'value': '', 'selected': !g.proxy_outbound_target ? 'selected' : null }, _('Follow Main Table (Default)')) ];
		routeSvcs.forEach(function(s) {
			proxyTgtOpts.push(E('option', { 'value': s.id, 'selected': g.proxy_outbound_target === s.id ? 'selected' : null }, s.name || s.id));
		});
		var fProxyTgt = E('select', {}, proxyTgtOpts);

		var fLearnEn = E('input', { 'type': 'checkbox', 'checked': g.learn_enabled !== false ? 'checked' : null });
		var fLearnDpi = E('input', { 'type': 'checkbox', 'checked': g.learn_dpi_backfill !== false ? 'checked' : null });
		var fLearn24 = E('input', { 'type': 'checkbox', 'checked': g.learn_slash24_promote !== false ? 'checked' : null });
		var fLearnEle = E('input', { 'type': 'checkbox', 'checked': g.learn_elephant_p2p !== false ? 'checked' : null });
		var fLearnTcn = E('input', { 'type': 'checkbox', 'checked': g.learn_tcn_enabled !== false ? 'checked' : null });
		var fLearnFt = E('input', { 'type': 'checkbox', 'checked': g.learn_tcn_finetune !== false ? 'checked' : null });
		var fLearnAff = E('input', { 'type': 'checkbox', 'checked': g.learn_affinity_probe ? 'checked' : null });
		var fLearnIgnore = E('textarea', {
			'style': 'min-height:76px',
			'placeholder': 'example.com\n1.2.3.4\n120.55.10.0/24'
		}, (g.learn_ignore || []).join('\n'));

		var fApEn = E('input', { 'type': 'checkbox', 'checked': g.autopilot_enabled ? 'checked' : null });
		var fApMode = E('select', {}, [
			E('option', { 'value': 'auto', 'selected': (g.autopilot_mode || 'auto') !== 'suggest' ? 'selected' : null }, _('Auto-Classify & Steer Winners (Recommended)')),
			E('option', { 'value': 'suggest', 'selected': g.autopilot_mode === 'suggest' ? 'selected' : null }, _('Trial & Recommend Only (Manual Promote / Export)'))
		]);
		var fApHours = E('input', { 'type': 'number', 'min': '0', 'max': '720', 'value': String(g.autopilot_trial_hours != null ? g.autopilot_trial_hours : 72) });
		var fApSamples = E('input', { 'type': 'number', 'min': '2', 'max': '50', 'value': String(g.autopilot_min_samples || 6) });
		var fApAdv = E('input', { 'type': 'number', 'min': '5', 'max': '200', 'value': String(g.autopilot_min_adv_ms || 15) });
		var fApBudget = E('input', { 'type': 'number', 'min': '1', 'max': '10', 'value': String(g.autopilot_probe_budget || 3) });
		var fApMax = E('input', { 'type': 'number', 'min': '4', 'max': '64', 'value': String(g.autopilot_max_rules || 32) });

		var saveBtn = E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'click': function() {
				var igs = fLearnIgnore.value.split(/[\s,]+/).map(function(x) { return x.trim(); }).filter(Boolean);
				mw.callSaveGlobal({
					enabled: fEnabled.checked ? '1' : '0',
					uplink_dev: fUplink.value.trim() || 'pon0',
					manage_firewall: fManageFw.checked ? '1' : '0',
					probe_interval: fInterval.value.trim() || '5',
					telemetry_interval: fTelInt.value.trim() || '2',
					probe_timeout: fTimeout.value.trim() || '2',
					down_threshold: fDown.value.trim() || '3',
					up_threshold: fUp.value.trim() || '2',
					flush_hw_on_failover: fFlush.checked ? '1' : '0',
					recover_failback: fFailback.checked ? '1' : '0',
					allow_lan_lockout: fLockout.checked ? '1' : '0',
					proxy_compat: fProxyCompat.checked ? '1' : '0',
					proxy_outbound_mark: fProxyMark.value.trim(),
					proxy_outbound_target: fProxyTgt.value,
					learn_enabled: fLearnEn.checked ? '1' : '0',
					learn_dpi_backfill: fLearnDpi.checked ? '1' : '0',
					learn_slash24_promote: fLearn24.checked ? '1' : '0',
					learn_elephant_p2p: fLearnEle.checked ? '1' : '0',
					learn_tcn_enabled: fLearnTcn.checked ? '1' : '0',
					learn_tcn_finetune: fLearnFt.checked ? '1' : '0',
					learn_affinity_probe: fLearnAff.checked ? '1' : '0',
					learn_ignore: igs,
					autopilot_enabled: fApEn.checked ? '1' : '0',
					autopilot_mode: fApMode.value,
					autopilot_trial_hours: fApHours.value.trim() || '72',
					autopilot_min_samples: fApSamples.value.trim() || '6',
					autopilot_min_adv_ms: fApAdv.value.trim() || '15',
					autopilot_probe_budget: fApBudget.value.trim() || '3',
					autopilot_max_rules: fApMax.value.trim() || '32'
				}).then(function() {
					ui.addNotification(null, E('p', _('Global settings saved.')), 'info');
					reload();
				});
			}
		}, _('Save Settings'));

		var settingsCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Orchestrator, Telemetry & Transparent Proxy Parameters')),
				saveBtn
			]),
			E('div', { 'class': 'mw-form-grid' }, [
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Optical Uplink Device')), fUplink ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Probe Interval (seconds)')), fInterval ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Dashboard Telemetry Interval (seconds)')), fTelInt ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Probe Timeout (seconds)')), fTimeout ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Offline Failure Threshold')), fDown ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Recovery Success Threshold')), fUp ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Proxy Outbound Fwmark (Optional Pin)')), fProxyMark ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Proxy Outbound Target WAN')), fProxyTgt ])
			]),
			E('div', { 'style': 'display:flex;flex-direction:column;gap:10px;margin-top:8px' }, [
				E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enable Multi-WAN & Service Orchestrator') ]),
				E('label', { 'class': 'mw-check' }, [ fProxyCompat, _('Transparent Proxy Zero-Conflict Mode (mangle+5, skip lower-16-bit proxy marks, TUN, Fake-IP 198.18.0.0/15)') ]),
				E('label', { 'class': 'mw-check' }, [ fManageFw, _('Automatically enlist managed WAN interfaces into firewall wan zone') ]),
				E('label', { 'class': 'mw-check' }, [ fFlush, _('Evict failed WAN conntrack & FE hardware flows on fake-up failover (prevents blackhole)') ]),
				E('label', { 'class': 'mw-check' }, [ fFailback, _('Automatically switch traffic back when primary WAN recovers') ]),
				E('label', { 'class': 'mw-check' }, [ fLockout, _('Allow binding all physical LAN ports away from br-lan (dangerous: may lock out WebUI)') ])
			])
		]);

		var learnCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Autonomous Self-Learning & 1D-TCN Congestion Forecaster')),
				E('div', { 'class': 'mw-actions' }, [
					E('button', {
						'class': 'btn cbi-button',
						'click': function() {
							mw.callClearLearned().then(function() {
								ui.addNotification(null, E('p', _('Cleared all autonomous learned sets.')), 'info');
							});
						}
					}, _('Clear Learned')),
					E('button', {
						'class': 'btn cbi-button',
						'click': function() {
							mw.callResetTcn().then(function() {
								ui.addNotification(null, E('p', _('Reset 1D-TCN weights to pretrained base.')), 'info');
							});
						}
					}, _('Reset 1D-TCN'))
				])
			]),
			E('p', { 'class': 'mw-subtitle', 'style': 'margin-bottom:12px' },
				_('All autonomous decisions use bounded TTL nftables dynamic sets and are strictly subordinate to your explicit Policy Steering rules (human-in-the-loop override).')),
			E('div', { 'style': 'display:flex;flex-direction:column;gap:10px;margin-bottom:12px' }, [
				E('label', { 'class': 'mw-check' }, [ fLearnEn, _('Enable Autonomous Self-Learning Engine (Master Switch)') ]),
				E('label', { 'class': 'mw-check' }, [ fLearnDpi, _('L1 · DPI Incremental DoH/SNI Backfill & Shared CDN IP Collision Guard (bans /24 & shrinks TTL to 60s on shared CDN IPs)') ]),
				E('label', { 'class': 'mw-check' }, [ fLearn24, _('L1 · Auto-Promote Clean Non-CDN /24 Subnets (>=3 nodes in 10m -> 6h TTL)') ]),
				E('label', { 'class': 'mw-check' }, [ fLearnEle, _('L2 · Elephant Multi-Thread Download Auto-Aggregation (>=4 flows & >=2 MiB -> P2P Pool, Finance/Banking Excluded)') ]),
				E('label', { 'class': 'mw-check' }, [ fLearnTcn, _('L3 · Pure-C11 Pretrained 1D-TCN 6s Congestion Forecaster (362 params, CBF shield [0.25x–1.50x], 10% deadband, MAE circuit breaker)') ]),
				E('label', { 'class': 'mw-check' }, [ fLearnFt, _('L3 · Idle-Time L2-Anchored Self-Supervised Fine-Tuning (runs only when 1m CPU load < 0.35, RAM-only ring buffer)') ]),
				E('label', { 'class': 'mw-check' }, [ fLearnAff, _('L3 · Active Low-Budget Hot-/24 RTT WAN Affinity Probing (<=3 probes/min, >15ms advantage × 2 wins -> 24h TTL)') ])
			]),
			E('div', { 'class': 'mw-field' }, [
				E('label', {}, _('Self-Learning Exclusion List (domains, IPs or /24 CIDRs, one per line)')),
				fLearnIgnore
			])
		]);

		var autopilotCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Auto-Pilot Smart Trial & Auto-Classification Tuning')),
				E('div', { 'class': 'mw-actions' }, [
					E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'click': function() {
							mw.callSaveGlobal({
								autopilot_enabled: fApEn.checked ? '1' : '0',
								autopilot_mode: fApMode.value,
								autopilot_trial_hours: fApHours.value.trim() || '72',
								autopilot_min_samples: fApSamples.value.trim() || '6',
								autopilot_min_adv_ms: fApAdv.value.trim() || '15',
								autopilot_probe_budget: fApBudget.value.trim() || '3',
								autopilot_max_rules: fApMax.value.trim() || '32'
							}).then(function() {
								ui.addNotification(null, E('p', _('Auto-Pilot settings saved.')), 'info');
								reload();
							});
						}
					}, _('Save Auto-Pilot')),
					E('button', { 'class': 'btn cbi-button', 'click': function() { mw.openExportModal('autopilot', 'json'); } }, _('Export Auto-Pilot Rules')),
					E('button', { 'class': 'btn cbi-button', 'click': function() { mw.openImportModal(reload); } }, _('Import Fine-Tuned JSON')),
					E('button', {
						'class': 'btn cbi-button cbi-button-negative',
						'click': function() {
							mw.callResetAutopilot().then(function() {
								ui.addNotification(null, E('p', _('Reset Auto-Pilot trial history.')), 'info');
								reload();
							});
						}
					}, _('Reset Trial'))
				])
			]),
			E('p', { 'class': 'mw-subtitle', 'style': 'margin-bottom:12px' },
				_('Configure multi-WAN TCP handshake trial parameters, minimum samples, latency advantage threshold, and max managed rules. Turning off Auto-Pilot stops live Tier-3a steering immediately while preserving /etc/rtl9617c-multiwan/autopilot.json for export and manual fine-tuning.')),
			E('div', { 'style': 'margin-bottom:10px' }, [
				E('label', { 'class': 'mw-check' }, [ fApEn, _('Enable Auto-Pilot Smart Trial & Auto-Classification') ])
			]),
			E('div', { 'class': 'mw-form-grid' }, [
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Classification Action Mode')), fApMode ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Trial Window Hours (0 = Continuous)')), fApHours ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Min Samples Per WAN')), fApSamples ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Min Latency Advantage (ms)')), fApAdv ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('TCP Probe Budget (targets/min)')), fApBudget ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Max Auto-Classified Items')), fApMax ])
			])
		]);

		var rollbackCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Snapshot Backup & Safe Rollback')),
				mw.badge(st && st.has_snapshot ? _('Snapshot Ready') : _('No Snapshot Yet'), st && st.has_snapshot ? 'good' : '')
			]),
			E('p', { 'class': 'mw-subtitle', 'style': 'margin-bottom:14px' },
				_('Before applying changes, your original br-lan port list and firewall wan zone members are snapshotted to /etc/rtl9617c-multiwan/snapshot.json. Rolling back disables the orchestrator, deletes only mwan_* managed sections, and restores your original LAN ports.')),
			E('div', { 'class': 'mw-actions' }, [
				E('button', {
					'class': 'btn cbi-button',
					'click': function() { mw.showPreviewModal(); }
				}, _('Preview Topology')),
				E('button', {
					'class': 'btn cbi-button cbi-button-negative',
					'click': function() {
						ui.showModal(_('Confirm Rollback'), [
							E('p', {}, _('Disable Multi-WAN orchestrator, remove all managed mwan_* sections, and restore pre-apply LAN/firewall snapshot?')),
							E('div', { 'class': 'right', 'style': 'display:flex;gap:8px;justify-content:flex-end' }, [
								E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
								E('button', {
									'class': 'btn cbi-button cbi-button-negative',
									'click': function() {
										mw.callRollback().then(function() {
											ui.hideModal();
											ui.addNotification(null, E('p', _('Rolled back successfully.')), 'info');
											reload();
										});
									}
								}, _('Confirm Rollback'))
							])
						]);
					}
				}, _('Rollback & Clean Managed Sections'))
			])
		]);

		return E('div', { 'class': 'rtlmw' }, [
			E('div', { 'class': 'mw-header' }, [
				E('div', {}, [
					E('div', { 'class': 'mw-eyebrow' }, _('Safety & Failover Tuning')),
					E('h2', {}, _('Probe Parameters & Safe Rollback')),
					E('p', { 'class': 'mw-subtitle' },
						_('Tune active failover thresholds, hardware flow eviction, and snapshot recovery.'))
				]),
				E('div', { 'class': 'mw-actions' }, [
					mw.buildModeToggle(mw.getUiMode(st), function() { reload(); }),
					E('button', { 'class': 'btn cbi-button', 'click': function() { mw.openExportModal('full', 'json'); } }, _('Export Config')),
					E('button', { 'class': 'btn cbi-button', 'click': function() { mw.openImportModal(reload); } }, _('Import')),
					E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { mw.runApply(reload); } }, _('Apply Now'))
				])
			]),
			settingsCard,
			autopilotCard,
			learnCard,
			rollbackCard
		]);
	}
});
