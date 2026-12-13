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
		var fTimeout = E('input', { 'type': 'number', 'min': '1', 'max': '30', 'value': String(g.probe_timeout || 2) });
		var fDown = E('input', { 'type': 'number', 'min': '1', 'max': '20', 'value': String(g.down_threshold || 3) });
		var fUp = E('input', { 'type': 'number', 'min': '1', 'max': '20', 'value': String(g.up_threshold || 2) });
		var fFlush = E('input', { 'type': 'checkbox', 'checked': g.flush_hw_on_failover !== false ? 'checked' : null });
		var fFailback = E('input', { 'type': 'checkbox', 'checked': g.recover_failback !== false ? 'checked' : null });
		var fLockout = E('input', { 'type': 'checkbox', 'checked': g.allow_lan_lockout ? 'checked' : null });

		var saveBtn = E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'click': function() {
				mw.callSaveGlobal({
					enabled: fEnabled.checked ? '1' : '0',
					uplink_dev: fUplink.value.trim() || 'pon0',
					manage_firewall: fManageFw.checked ? '1' : '0',
					probe_interval: fInterval.value.trim() || '5',
					probe_timeout: fTimeout.value.trim() || '2',
					down_threshold: fDown.value.trim() || '3',
					up_threshold: fUp.value.trim() || '2',
					flush_hw_on_failover: fFlush.checked ? '1' : '0',
					recover_failback: fFailback.checked ? '1' : '0',
					allow_lan_lockout: fLockout.checked ? '1' : '0'
				}).then(function() {
					ui.addNotification(null, E('p', _('Global settings saved.')), 'info');
					reload();
				});
			}
		}, _('Save Settings'));

		var settingsCard = E('div', { 'class': 'mw-card' }, [
			E('div', { 'class': 'mw-card-head' }, [
				E('h3', { 'class': 'mw-card-title' }, _('Orchestrator & Health Probe Parameters')),
				saveBtn
			]),
			E('div', { 'class': 'mw-form-grid' }, [
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Optical Uplink Device')), fUplink ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Probe Interval (seconds)')), fInterval ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Probe Timeout (seconds)')), fTimeout ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Offline Failure Threshold')), fDown ]),
				E('div', { 'class': 'mw-field' }, [ E('label', {}, _('Recovery Success Threshold')), fUp ])
			]),
			E('div', { 'style': 'display:flex;flex-direction:column;gap:10px;margin-top:8px' }, [
				E('label', { 'class': 'mw-check' }, [ fEnabled, _('Enable Multi-WAN & Service Orchestrator') ]),
				E('label', { 'class': 'mw-check' }, [ fManageFw, _('Automatically enlist managed WAN interfaces into firewall wan zone') ]),
				E('label', { 'class': 'mw-check' }, [ fFlush, _('Evict failed WAN conntrack & FE hardware flows on fake-up failover (prevents blackhole)') ]),
				E('label', { 'class': 'mw-check' }, [ fFailback, _('Automatically switch traffic back when primary WAN recovers') ]),
				E('label', { 'class': 'mw-check' }, [ fLockout, _('Allow binding all physical LAN ports away from br-lan (dangerous: may lock out WebUI)') ])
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
					E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { mw.runApply(reload); } }, _('Apply Now'))
				])
			]),
			settingsCard,
			rollbackCard
		]);
	}
});
