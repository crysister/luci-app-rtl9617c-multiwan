'use strict';
'require baseclass';

var SVG_NS = 'http://www.w3.org/2000/svg';

var WAN_PALETTE = [
	'#5e72e4',
	'#2dce89',
	'#fb6340',
	'#11cdef',
	'#8965e0',
	'#f5365c',
	'#f3a4b5',
	'#2bffc6'
];

function svgEl(tag, attrs, children) {
	var el = document.createElementNS(SVG_NS, tag);
	if (attrs) {
		Object.keys(attrs).forEach(function(k) {
			if (attrs[k] !== null && attrs[k] !== undefined)
				el.setAttribute(k, String(attrs[k]));
		});
	}
	if (Array.isArray(children)) {
		children.forEach(function(ch) {
			if (ch !== null && ch !== undefined)
				el.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
		});
	} else if (typeof children === 'string') {
		el.appendChild(document.createTextNode(children));
	}
	return el;
}

function wanColor(idx) {
	return WAN_PALETTE[idx % WAN_PALETTE.length];
}

function fmtRateShort(bps) {
	var v = Math.max(0, Number(bps) || 0);
	if (v >= 1e9)
		return (v / 1e9).toFixed(2) + ' Gbps';
	if (v >= 1e6)
		return (v / 1e6).toFixed(1) + ' Mbps';
	if (v >= 1e3)
		return (v / 1e3).toFixed(0) + ' Kbps';
	return Math.round(v) + ' bps';
}

function fmtTimeShort(ts) {
	var t = Number(ts) || 0;
	if (!t)
		return '';
	var d = new Date(t * 1000);
	var pad = function(n) { return n < 10 ? ('0' + n) : String(n); };
	return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

/**
 * Render an interactive multi-series SVG area/line chart for WAN RX/TX/Total bps or RTT ms.
 */
function renderTimeSeriesChart(history, wanList, metric, opts) {
	var o = opts || {};
	var W = 680, H = 220;
	var padL = 56, padR = 16, padT = 16, padB = 28;
	var plotW = W - padL - padR;
	var plotH = H - padT - padB;
	var isRtt = (metric === 'rtt');
	var samples = Array.isArray(history) ? history : [];

	var wrap = E('div', { 'class': 'mw-chart-canvas-wrap' });
	if (samples.length < 2 || !wanList || !wanList.length) {
		wrap.appendChild(E('div', { 'class': 'mw-empty', 'style': 'padding:44px 12px' },
			_('Collecting live 2-second samples... Chart populates automatically once Multi-WAN traffic flows.')));
		return wrap;
	}

	function sampleVal(s, wid) {
		var w = (s && s.wans && s.wans[wid]) || null;
		if (!w)
			return isRtt ? null : 0;
		if (metric === 'rx')
			return Number(w.rx_bps) || 0;
		if (metric === 'tx')
			return Number(w.tx_bps) || 0;
		if (metric === 'total')
			return (Number(w.rx_bps) || 0) + (Number(w.tx_bps) || 0);
		return (w.latency_ms != null) ? Number(w.latency_ms) : null;
	}

	function aggVal(s) {
		if (isRtt)
			return null;
		if (metric === 'rx')
			return Number(s.total_rx_bps) || 0;
		if (metric === 'tx')
			return Number(s.total_tx_bps) || 0;
		return (Number(s.total_rx_bps) || 0) + (Number(s.total_tx_bps) || 0);
	}

	var maxY = isRtt ? 20 : 1000000;
	samples.forEach(function(s) {
		wanList.forEach(function(w) {
			var v = sampleVal(s, w.id);
			if (v != null && v > maxY)
				maxY = v;
		});
		var av = aggVal(s);
		if (av != null && av > maxY)
			maxY = av;
	});
	if (o.thresholdBps && !isRtt && o.thresholdBps > maxY)
		maxY = o.thresholdBps;
	maxY = maxY * 1.15;

	var n = samples.length;
	var xAt = function(i) { return padL + (i / Math.max(1, n - 1)) * plotW; };
	var yAt = function(v) {
		var clamped = Math.max(0, Math.min(maxY, Number(v) || 0));
		return padT + plotH - (clamped / maxY) * plotH;
	};

	var defs = svgEl('defs');
	wanList.forEach(function(w, idx) {
		var col = wanColor(idx);
		var grad = svgEl('linearGradient', {
			id: 'mw-grad-' + idx + '-' + metric,
			x1: '0%', y1: '0%', x2: '0%', y2: '100%'
		}, [
			svgEl('stop', { offset: '0%', 'stop-color': col, 'stop-opacity': '0.28' }),
			svgEl('stop', { offset: '100%', 'stop-color': col, 'stop-opacity': '0.02' })
		]);
		defs.appendChild(grad);
	});

	var svg = svgEl('svg', {
		viewBox: '0 0 ' + W + ' ' + H,
		'class': 'mw-svg-chart',
		preserveAspectRatio: 'none'
	}, [ defs ]);

	/* Horizontal gridlines + Y labels */
	var gridSteps = 4;
	for (var gi = 0; gi <= gridSteps; gi++) {
		var gv = (maxY * gi) / gridSteps;
		var gy = yAt(gv);
		svg.appendChild(svgEl('line', {
			x1: padL, y1: gy.toFixed(1), x2: W - padR, y2: gy.toFixed(1),
			'class': 'mw-svg-grid'
		}));
		var lbl = isRtt ? (gv.toFixed(0) + ' ms') : fmtRateShort(gv);
		svg.appendChild(svgEl('text', {
			x: padL - 6, y: (gy + 4).toFixed(1),
			'text-anchor': 'end',
			'class': 'mw-svg-axis'
		}, lbl));
	}

	/* X-axis timestamps (start, mid, end) */
	var xIdxs = [0, Math.floor((n - 1) / 2), n - 1];
	xIdxs.forEach(function(xi, pos) {
		var anchor = pos === 0 ? 'start' : (pos === 2 ? 'end' : 'middle');
		svg.appendChild(svgEl('text', {
			x: xAt(xi).toFixed(1),
			y: H - 6,
			'text-anchor': anchor,
			'class': 'mw-svg-axis'
		}, fmtTimeShort(samples[xi].ts)));
	});

	/* Optional overflow threshold horizontal line */
	if (o.thresholdBps && !isRtt) {
		var ty = yAt(o.thresholdBps);
		svg.appendChild(svgEl('line', {
			x1: padL, y1: ty.toFixed(1), x2: W - padR, y2: ty.toFixed(1),
			stroke: 'var(--mw-danger)', 'stroke-width': '1.2', 'stroke-dasharray': '5,4'
		}));
		svg.appendChild(svgEl('text', {
			x: W - padR - 4, y: (ty - 4).toFixed(1),
			'text-anchor': 'end',
			fill: 'var(--mw-danger)',
			'font-size': '10'
		}, _('Overflow Threshold')));
	}

	/* Per-WAN area + polyline */
	wanList.forEach(function(w, idx) {
		var col = wanColor(idx);
		var pts = [];
		var seg = [];
		for (var i = 0; i < n; i++) {
			var v = sampleVal(samples[i], w.id);
			if (v == null) {
				if (seg.length) {
					pts.push(seg);
					seg = [];
				}
				continue;
			}
			seg.push([xAt(i), yAt(v)]);
		}
		if (seg.length)
			pts.push(seg);

		pts.forEach(function(chunk) {
			if (chunk.length < 2)
				return;
			var lineD = chunk.map(function(p, k) {
				return (k === 0 ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1);
			}).join(' ');
			if (!isRtt) {
				var baseY = (padT + plotH).toFixed(1);
				var areaD = lineD + ' L' + chunk[chunk.length - 1][0].toFixed(1) + ',' + baseY +
					' L' + chunk[0][0].toFixed(1) + ',' + baseY + ' Z';
				svg.appendChild(svgEl('path', {
					d: areaD,
					fill: 'url(#mw-grad-' + idx + '-' + metric + ')'
				}));
			}
			svg.appendChild(svgEl('path', {
				d: lineD,
				fill: 'none',
				stroke: col,
				'stroke-width': '2',
				'stroke-linejoin': 'round',
				'stroke-linecap': 'round'
			}));
		});
	});

	/* Aggregate dashed line when >= 2 WANs */
	if (!isRtt && wanList.length >= 2) {
		var aggD = samples.map(function(s, i) {
			return (i === 0 ? 'M' : 'L') + xAt(i).toFixed(1) + ',' + yAt(aggVal(s)).toFixed(1);
		}).join(' ');
		svg.appendChild(svgEl('path', {
			d: aggD,
			fill: 'none',
			stroke: 'var(--mw-text)',
			'stroke-opacity': '0.55',
			'stroke-width': '1.4',
			'stroke-dasharray': '4,3'
		}));
	}

	/* Interactive hover crosshair + tooltip */
	var crossLine = svgEl('line', {
		x1: 0, y1: padT, x2: 0, y2: padT + plotH,
		stroke: 'var(--mw-muted)', 'stroke-width': '1', 'stroke-dasharray': '3,3',
		style: 'display:none'
	});
	svg.appendChild(crossLine);

	var tooltip = E('div', { 'class': 'mw-chart-tooltip', 'style': 'display:none' });

	var overlay = svgEl('rect', {
		x: padL, y: padT, width: plotW, height: plotH,
		fill: 'transparent', style: 'cursor:crosshair'
	});
	overlay.addEventListener('mousemove', function(ev) {
		var rect = svg.getBoundingClientRect();
		if (!rect.width)
			return;
		var relX = ((ev.clientX - rect.left) / rect.width) * W;
		var frac = Math.max(0, Math.min(1, (relX - padL) / plotW));
		var idx = Math.round(frac * (n - 1));
		var s = samples[idx];
		var cx = xAt(idx);
		crossLine.setAttribute('x1', cx.toFixed(1));
		crossLine.setAttribute('x2', cx.toFixed(1));
		crossLine.style.display = '';

		var rows = [ E('div', { 'class': 'mw-tt-time' }, fmtTimeShort(s.ts)) ];
		if (!isRtt && wanList.length >= 2) {
			rows.push(E('div', { 'class': 'mw-tt-row' }, [
				E('span', {}, _('Aggregate')),
				E('strong', { 'class': 'mw-mono' }, fmtRateShort(aggVal(s)))
			]));
		}
		wanList.forEach(function(w, wi) {
			var v = sampleVal(s, w.id);
			rows.push(E('div', { 'class': 'mw-tt-row' }, [
				E('span', {}, [
					E('span', { 'class': 'mw-pill-dot', 'style': 'background:' + wanColor(wi) }),
					w.name || w.id
				]),
				E('strong', { 'class': 'mw-mono' }, isRtt ? (v != null ? (v + ' ms') : '-') : fmtRateShort(v))
			]));
		});
		tooltip.innerHTML = '';
		rows.forEach(function(r) { tooltip.appendChild(r); });
		tooltip.style.display = '';
		var leftPct = Math.max(8, Math.min(72, (cx / W) * 100));
		tooltip.style.left = leftPct + '%';
	});
	overlay.addEventListener('mouseleave', function() {
		crossLine.style.display = 'none';
		tooltip.style.display = 'none';
	});
	svg.appendChild(overlay);

	/* Legend */
	var legendItems = wanList.map(function(w, wi) {
		return E('span', { 'class': 'mw-legend-item' }, [
			E('span', { 'class': 'mw-pill-dot', 'style': 'background:' + wanColor(wi) }),
			w.name || w.id
		]);
	});
	if (!isRtt && wanList.length >= 2) {
		legendItems.push(E('span', { 'class': 'mw-legend-item' }, [
			E('span', { 'class': 'mw-legend-dash' }),
			_('Aggregate Total')
		]));
	}

	wrap.appendChild(svg);
	wrap.appendChild(tooltip);
	wrap.appendChild(E('div', { 'class': 'mw-chart-legend' }, legendItems));
	return wrap;
}

/**
 * Render an SVG donut chart showing live per-WAN traffic share.
 */
function renderDonutChart(segments, centerTitle, centerSub) {
	var size = 152, cx = 76, cy = 76, r = 56, sw = 18;
	var circ = 2 * Math.PI * r;
	var total = 0;
	(segments || []).forEach(function(s) { total += Math.max(0, Number(s.value) || 0); });

	var svg = svgEl('svg', {
		viewBox: '0 0 ' + size + ' ' + size,
		'class': 'mw-svg-donut'
	});

	/* Base track */
	svg.appendChild(svgEl('circle', {
		cx: cx, cy: cy, r: r,
		fill: 'none',
		stroke: 'var(--mw-inset)',
		'stroke-width': sw
	}));

	if (total > 0) {
		var offset = 0;
		segments.forEach(function(seg, idx) {
			var v = Math.max(0, Number(seg.value) || 0);
			if (v <= 0)
				return;
			var frac = v / total;
			var len = frac * circ;
			svg.appendChild(svgEl('circle', {
				cx: cx, cy: cy, r: r,
				fill: 'none',
				stroke: seg.color || wanColor(idx),
				'stroke-width': sw,
				'stroke-dasharray': len.toFixed(2) + ' ' + circ.toFixed(2),
				'stroke-dashoffset': (-offset).toFixed(2),
				transform: 'rotate(-90 ' + cx + ' ' + cy + ')'
			}));
			offset += len;
		});
	}

	svg.appendChild(svgEl('text', {
		x: cx, y: cy - 2,
		'text-anchor': 'middle',
		'class': 'mw-donut-main'
	}, centerTitle || '0 bps'));
	svg.appendChild(svgEl('text', {
		x: cx, y: cy + 16,
		'text-anchor': 'middle',
		'class': 'mw-donut-sub'
	}, centerSub || _('Total Rate')));

	return svg;
}

/**
 * Render a 3-column interactive SVG traffic steering pipeline:
 * [Traffic Sources] ---> [Policy Pools & Smart Session Persistence] ---> [Egress WANs]
 */
function renderFlowPipeline(model) {
	var sources = model.sources || [];
	var pools = model.pools || [];
	var wans = model.wans || [];
	var edges = model.edges || [];

	var rows = Math.max(sources.length, pools.length, wans.length, 1);
	var W = 760;
	var nodeH = 44;
	var gapY = 14;
	var padY = 16;
	var H = Math.max(150, padY * 2 + rows * nodeH + Math.max(0, rows - 1) * gapY);

	var colX = [16, 276, 536];
	var nodeW = 208;

	function layoutCol(list, x) {
		var totalH = list.length * nodeH + Math.max(0, list.length - 1) * gapY;
		var startY = (H - totalH) / 2;
		var map = {};
		list.forEach(function(item, i) {
			var y = startY + i * (nodeH + gapY);
			map[item.id] = { x: x, y: y, cx: x + nodeW / 2, cy: y + nodeH / 2, item: item };
		});
		return map;
	}

	var srcPos = layoutCol(sources, colX[0]);
	var poolPos = layoutCol(pools, colX[1]);
	var wanPos = layoutCol(wans, colX[2]);
	var allPos = Object.assign({}, srcPos, poolPos, wanPos);

	var svg = svgEl('svg', {
		viewBox: '0 0 ' + W + ' ' + H,
		'class': 'mw-svg-pipeline'
	});

	/* Draw Bézier flow links */
	edges.forEach(function(e) {
		var a = allPos[e.from];
		var b = allPos[e.to];
		if (!a || !b)
			return;
		var x1 = a.x + nodeW;
		var y1 = a.cy;
		var x2 = b.x;
		var y2 = b.cy;
		var mx = (x1 + x2) / 2;
		var d = 'M ' + x1 + ',' + y1 + ' C ' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2;
		var width = Math.max(1.5, Math.min(8, 1.5 + (Number(e.weight_pct) || 0) * 0.065));
		svg.appendChild(svgEl('path', {
			d: d,
			fill: 'none',
			stroke: e.color || 'var(--mw-accent)',
			'stroke-opacity': e.active ? '0.68' : '0.22',
			'stroke-width': width.toFixed(1),
			'stroke-dasharray': e.dashed ? '5,4' : null
		}));
	});

	function drawNodes(posMap) {
		Object.keys(posMap).forEach(function(k) {
			var p = posMap[k];
			var it = p.item;
			var g = svgEl('g');
			g.appendChild(svgEl('rect', {
				x: p.x, y: p.y, width: nodeW, height: nodeH, rx: 8, ry: 8,
				'class': 'mw-pipe-box' + (it.offline ? ' is-offline' : '')
			}));
			/* Left color accent bar */
			g.appendChild(svgEl('rect', {
				x: p.x, y: p.y, width: 4, height: nodeH, rx: 2, ry: 2,
				fill: it.color || 'var(--mw-accent)'
			}));
			g.appendChild(svgEl('text', {
				x: p.x + 12, y: p.y + 18,
				'class': 'mw-pipe-title'
			}, (it.title || it.id).slice(0, 24)));
			g.appendChild(svgEl('text', {
				x: p.x + 12, y: p.y + 34,
				'class': 'mw-pipe-sub'
			}, (it.sub || '').slice(0, 32)));
			svg.appendChild(g);
		});
	}

	drawNodes(srcPos);
	drawNodes(poolPos);
	drawNodes(wanPos);

	return E('div', { 'class': 'mw-pipeline-wrap' }, [ svg ]);
}

return baseclass.extend({
	WAN_PALETTE: WAN_PALETTE,
	wanColor: wanColor,
	fmtRateShort: fmtRateShort,
	renderTimeSeriesChart: renderTimeSeriesChart,
	renderDonutChart: renderDonutChart,
	renderFlowPipeline: renderFlowPipeline
});
