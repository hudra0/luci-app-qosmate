'use strict';
'require view';
'require poll';
'require rpc';
'require dom';
'require uci';

// Define RPC calls
var callQoSmateStats = rpc.declare({
    object: 'luci.qosmate_stats',
    method: 'getStats',
    expect: { }
});

var callQoSmateAutorateStats = rpc.declare({
    object: 'luci.qosmate_stats',
    method: 'getAutorateStats',
    params: [ 'since', 'flash' ],
    expect: { }
});

// Utility functions
var formatSize = function(bytes) {
    var sizes = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
    if (bytes == 0) return '0 B';
    var i = parseInt(Math.floor(Math.log(bytes) / Math.log(1024)));
    return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i];
};

// Format time value intelligently (microseconds to ms or s when appropriate)
var formatTime = function(microseconds) {
    if (microseconds === undefined || microseconds === null) return '0 µs';
    
    if (microseconds === 0) return '0 µs';
    
    if (microseconds >= 1000000) {
        // Convert to seconds for values >= 1s
        return (microseconds / 1000000).toFixed(2) + ' s';
    } else if (microseconds >= 1000) {
        // Convert to milliseconds for values >= 1ms
        return (microseconds / 1000).toFixed(2) + ' ms';
    } else {
        // Keep as microseconds for small values
        return microseconds + ' µs';
    }
};

// Convert bytes to Kbits
var bytesToKbits = function(bytes) {
    return (bytes * 8 / 1000).toFixed(2);
};

// Standard chart colors
var chartColors = ['#4CAF50', '#2196F3', '#FFC107', '#F44336', '#9C27B0', '#795548', '#FF9800', '#607D8B'];

// Lightweight Canvas time-series chart renderer
var TimeSeriesChart = {
    draw: function(canvas, config) {
        var ctx = canvas.getContext('2d');
        var dpr = window.devicePixelRatio || 1;
        var w = canvas.clientWidth;
        var h = canvas.clientHeight;

        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        // Detect text color from page theme (works for light and dark themes)
        var textColor = window.getComputedStyle(canvas.parentNode || canvas).color || '#ccc';

        var pad = { top: 20, right: 15, bottom: 32, left: 58 };

        // Determine data ranges
        var xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
        (config.series || []).forEach(function(s) {
            (s.data || []).forEach(function(pt) {
                if (pt[0] < xMin) xMin = pt[0];
                if (pt[0] > xMax) xMax = pt[0];
                if (pt[1] < yMin) yMin = pt[1];
                if (pt[1] > yMax) yMax = pt[1];
            });
        });
        (config.hLines || []).forEach(function(hl) {
            if (hl.value < yMin) yMin = hl.value;
            if (hl.value > yMax) yMax = hl.value;
        });

        if (!isFinite(xMin)) { xMin = 0; xMax = 300; }
        if (!isFinite(yMin)) { yMin = 0; yMax = 100; }
        var yr = yMax - yMin || 1;
        yMin = Math.max(0, yMin - yr * 0.05);
        yMax = yMax + yr * 0.1;
        if (xMax - xMin < 1) xMax = xMin + 60;

        // Measure longest Y-axis label to set dynamic left padding
        ctx.font = '10px sans-serif';
        var yTicks = this._ticks(yMin, yMax, 5);
        var maxLabelW = 0;
        yTicks.forEach(function(v) {
            var label = config.yFmt ? config.yFmt(v) : String(v);
            var lw = ctx.measureText(label).width;
            if (lw > maxLabelW) maxLabelW = lw;
        });
        pad.left = Math.max(58, Math.ceil(maxLabelW + 12));
        var cw = w - pad.left - pad.right;
        var ch = h - pad.top - pad.bottom;
        if (cw < 50 || ch < 50) return;

        var xS = function(v) { return pad.left + (v - xMin) / (xMax - xMin) * cw; };
        var yS = function(v) { return pad.top + ch - (v - yMin) / (yMax - yMin) * ch; };

        // Grid and labels
        ctx.fillStyle = textColor;
        ctx.font = '10px sans-serif';

        // Y axis
        ctx.textAlign = 'right';
        yTicks.forEach(function(v) {
            var y = yS(v);
            ctx.strokeStyle = '#e0e0e0';
            ctx.lineWidth = 0.5;
            ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + cw, y); ctx.stroke();
            ctx.fillText(config.yFmt ? config.yFmt(v) : String(v), pad.left - 5, y + 3);
        });

        // X axis (relative time with time-aware ticks)
        ctx.textAlign = 'center';
        this._timeTicks(xMin, xMax, 6).forEach(function(v) {
            var x = xS(v);
            ctx.strokeStyle = '#e0e0e0';
            ctx.lineWidth = 0.5;
            ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + ch); ctx.stroke();
            var ago = Math.round(xMax - v);
            var label;
            if (ago <= 0) label = 'now';
            else if (ago < 120) label = '-' + ago + 's';
            else if (ago < 5400) label = '-' + Math.round(ago / 60) + 'min';
            else if (ago < 172800) { var h = ago / 3600; label = '-' + (h % 1 === 0 ? h.toFixed(0) : h.toFixed(1)) + 'h'; }
            else { var d = ago / 86400; label = '-' + (d % 1 === 0 ? d.toFixed(0) : d.toFixed(1)) + 'd'; }
            ctx.fillText(label, x, pad.top + ch + 15);
        });

        // Chart border
        ctx.strokeStyle = '#ccc'; ctx.lineWidth = 1;
        ctx.strokeRect(pad.left, pad.top, cw, ch);

        // Clip to chart area
        ctx.save();
        ctx.beginPath(); ctx.rect(pad.left, pad.top, cw, ch); ctx.clip();

        // Horizontal reference lines
        (config.hLines || []).forEach(function(hl) {
            ctx.strokeStyle = hl.color || '#999';
            ctx.lineWidth = hl.width || 1;
            if (hl.dashed) ctx.setLineDash([5, 3]);
            ctx.beginPath();
            var y = yS(hl.value);
            ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + cw, y);
            ctx.stroke(); ctx.setLineDash([]);
        });

        // Data series
        (config.series || []).forEach(function(s) {
            if (!s.data || s.data.length < 2) return;
            ctx.strokeStyle = s.color || '#2196F3';
            ctx.lineWidth = s.width || 2;
            if (s.dashed) ctx.setLineDash([5, 3]);

            if (s.fill) {
                ctx.fillStyle = s.fill;
                ctx.beginPath();
                ctx.moveTo(xS(s.data[0][0]), yS(yMin));
                s.data.forEach(function(pt) { ctx.lineTo(xS(pt[0]), yS(pt[1])); });
                ctx.lineTo(xS(s.data[s.data.length - 1][0]), yS(yMin));
                ctx.closePath(); ctx.fill();
            }

            ctx.beginPath();
            ctx.moveTo(xS(s.data[0][0]), yS(s.data[0][1]));
            for (var i = 1; i < s.data.length; i++) ctx.lineTo(xS(s.data[i][0]), yS(s.data[i][1]));
            ctx.stroke(); ctx.setLineDash([]);
        });

        ctx.restore();

        // Legend is rendered as DOM elements outside the canvas (see updateAutorateUI)
    },

    _ticks: function(min, max, count) {
        var range = max - min;
        if (range <= 0) return [min];
        var rough = range / count;
        var mag = Math.pow(10, Math.floor(Math.log10(rough)));
        var n = rough / mag;
        var step = n <= 1.5 ? mag : n <= 3.5 ? 2 * mag : n <= 7.5 ? 5 * mag : 10 * mag;
        var ticks = [];
        for (var v = Math.ceil(min / step) * step; v <= max; v += step)
            ticks.push(Math.round(v * 1000) / 1000);
        return ticks;
    },

    // Time-aware tick generation: picks clean second/minute/hour/day intervals
    _timeTicks: function(min, max, count) {
        var span = max - min;
        if (span <= 0) return [max];
        var steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800,
                     3600, 7200, 10800, 21600, 43200, 86400, 172800, 432000, 604800];
        var ideal = span / count;
        var step = steps[steps.length - 1];
        for (var i = 0; i < steps.length; i++) {
            if (steps[i] >= ideal) { step = steps[i]; break; }
        }
        var ticks = [];
        var maxAgo = Math.floor(span / step) * step;
        for (var ago = maxAgo; ago >= 0; ago -= step)
            ticks.push(max - ago);
        return ticks;
    }
};

// Headings of the tables and charts for one direction
var getTitles = function(direction) {
    return direction === 'egress' ? {
        cake: _('CAKE Egress Statistics'),
        hfsc: _('HFSC Egress Class Statistics'),
        hybrid: _('Hybrid Egress Class Statistics'),
        htb: _('HTB Egress Class Statistics'),
        defaultClass: _('CAKE Statistics for Default Class (Egress)'),
        tinCharts: [ _('Egress Bytes Sent by Tin'), _('Egress Packets Sent by Tin'), _('Egress Dropped Packets by Tin') ],
        classCharts: [ _('Egress Bytes Sent by Class'), _('Egress Packets Sent by Class'), _('Egress Dropped Packets by Class') ]
    } : {
        cake: _('CAKE Ingress Statistics'),
        hfsc: _('HFSC Ingress Class Statistics'),
        hybrid: _('Hybrid Ingress Class Statistics'),
        htb: _('HTB Ingress Class Statistics'),
        defaultClass: _('CAKE Statistics for Default Class (Ingress)'),
        tinCharts: [ _('Ingress Bytes Sent by Tin'), _('Ingress Packets Sent by Tin'), _('Ingress Dropped Packets by Tin') ],
        classCharts: [ _('Ingress Bytes Sent by Class'), _('Ingress Packets Sent by Class'), _('Ingress Dropped Packets by Class') ]
    };
};

// Classes of the root qdisc in the order of the table: id, description, queue type (hybrid only)
var getClasses = function(rootQdisc, gameqdisc) {
    switch (rootQdisc) {
        case 'hfsc':
            return [
                [ '1:15', _('Bulk') ],
                [ '1:14', _('Low Priority') ],
                [ '1:13', _('Normal') ],
                [ '1:12', _('Fast Non-Realtime') ],
                [ '1:11', _('High Priority (Realtime)') ]
            ];
        case 'hybrid':
            return [
                [ '1:11', _('Realtime Gaming'), gameqdisc || 'pfifo' ],
                [ '1:13', _('Default (CAKE)'), 'cake' ],
                [ '1:15', _('Bulk'), 'fq_codel' ]
            ];
        case 'htb':
            return [
                [ '1:11', _('Priority') ],
                [ '1:13', _('Best Effort') ],
                [ '1:15', _('Background') ]
            ];
        default:
            return [];
    }
};

// Tin name based on diffserv mode
var getTinName = function(tinIndex, diffservMode) {
    var names = {
        diffserv3: [ 'Bulk', 'Best Effort', 'Voice' ],
        diffserv4: [ 'Bulk', 'Best Effort', 'Video', 'Voice' ]
    }[diffservMode];
    return names ? (names[tinIndex] || 'Unknown') : 'Tin ' + tinIndex;
};

// Main view
return view.extend({
    pollInterval: 5,
    pollHandler: null,
    activeTabIndex: 0, // Track the active tab
    autorateData: null, // Persistent autorate state across polls
    autorateHistory: [], // Rows of the last 60 minutes, collected over the polls
    flashHistory: [], // Long-term history, fetched when a chart needs it
    flashHistoryTime: 0,
    autorateTimeRange: '60m', // Active time range for autorate charts

    load: function() {
        return uci.load('qosmate');
    },

    // Fetches the autorate data. The router only sends what the page does not have yet: the rows
    // after the last one, and the long-term history (it changes once an hour) when it is shown.
    fetchAutorate: function() {
        var held = this.autorateHistory;
        var since = held.length ? held[held.length - 1][0] : 0;
        var needsFlash = this.autorateTimeRange !== '60m' && Date.now() - this.flashHistoryTime > 600000;

        return callQoSmateAutorateStats(since, needsFlash ? 1 : 0).then(L.bind(function(ar) {
            if (!ar || !ar.autorate_enabled)
                return ar;

            var rows = ar.history || [];
            var last = this.autorateHistory.length ? this.autorateHistory[this.autorateHistory.length - 1][0] : 0;
            if (rows.length) {
                var newest = rows[rows.length - 1][0];
                // The timestamps are uptimes and start over with the router
                if (newest < since)
                    this.autorateHistory = rows;
                else
                    this.autorateHistory = this.autorateHistory.concat(rows.filter(function(h) { return h[0] > last; }))
                        .filter(function(h) { return h[0] >= newest - 3600; });
            }
            if (ar.flash_history) {
                this.flashHistory = ar.flash_history;
                this.flashHistoryTime = Date.now();
            }

            ar.history = this.autorateHistory;
            ar.flash_history = this.flashHistory;
            return ar;
        }, this));
    },

    // Fetches everything the page shows and draws it
    refresh: function() {
        // Nobody looks at a hidden tab, so spare the router the work until it is shown again
        if (document.hidden)
            return Promise.resolve();

        return Promise.all([
            callQoSmateStats(),
            this.fetchAutorate()
        ]).then(L.bind(this.updateContent, this)).catch(function(error) {
            // Simple error handling to show feedback when API calls fail
            console.error('Error fetching QoS statistics:', error);

            // Find the content container
            var contentContainer = document.querySelector('.qosmate-content-container');
            if (contentContainer) {
                // Show error message
                dom.content(contentContainer, E('div', { 'class': 'cbi-section' }, [
                    E('p', { 'class': 'alert-message warning' }, [
                        _('Error loading QoS statistics. Please check if the QoSmate service is running.')
                    ])
                ]));
            }
        });
    },

    // Create a table to display QoS statistics
    createStatsTable: function(title, headers, rows) {
        var table = E('table', { 'class': 'table cbi-section-table' });
        
        // Add table headers
        var headerRow = E('tr', { 'class': 'tr table-titles' });
        headers.forEach(function(header) {
            headerRow.appendChild(E('th', { 'class': 'th' }, header));
        });
        table.appendChild(headerRow);
        
        // Add table rows
        if (rows && rows.length > 0) {
            rows.forEach(function(row) {
                var tableRow = E('tr', { 'class': 'tr' });
                row.forEach(function(cell) {
                    tableRow.appendChild(E('td', { 'class': 'td' }, cell));
                });
                table.appendChild(tableRow);
            });
        } else {
            var emptyRow = E('tr', { 'class': 'tr' });
            emptyRow.appendChild(E('td', { 
                'class': 'td', 
                'colspan': headers.length, 
                'style': 'text-align: center;' 
            }, _('No data available')));
            table.appendChild(emptyRow);
        }
        
        return E('div', { 'class': 'stats-table-container', 'style': 'margin-bottom: 10px;' }, [
            E('h3', { 'style': 'margin-bottom: 1.5em;' }, title),
            table
        ]);
    },

    // Create a simple chart using DOM elements
    createChart: function(title, data, labels) {
        var container = E('div', { 'class': 'chart-container', 'style': 'height: 250px; margin-bottom: 10px;' });
        var chartTitle = E('h3', { 'style': 'margin-bottom: 1.5em;' }, title);
        
        container.appendChild(chartTitle);
        
        // Simple bar chart implementation
        var chartData = E('div', { 'class': 'chart-data', 'style': 'display: flex; height: 180px; margin-top: 5px; align-items: flex-end;' });
        
        if (data && data.length > 0) {
            var maxValue = Math.max.apply(null, data);
            
            for (var i = 0; i < data.length; i++) {
                var value = data[i];
                var barHeight = maxValue > 0 ? (value / maxValue * 160) : 0;
                
                var barContainer = E('div', { 
                    'style': 'flex: 1; text-align: center; padding: 0 2px; display: flex; flex-direction: column; align-items: center;' 
                });
                
                // Add value at top of bar
                var valueLabel = E('div', { 'style': 'font-size: 10px; margin-bottom: 5px;' }, 
                                 (typeof value === 'number') ? 
                                 (value > 1000000 ? (value / 1000000).toFixed(1) + 'M' : 
                                  value > 1000 ? (value / 1000).toFixed(1) + 'K' : value) : '0');
                
                var bar = E('div', { 
                    'style': 'background-color: ' + chartColors[i % chartColors.length] +
                             '; width: 80%; height: ' + (barHeight > 0 ? barHeight : 1) + 'px;' 
                });
                
                var label = E('div', { 'style': 'font-size: 10px; margin-top: 5px; white-space: nowrap;' }, 
                             labels[i]);
                
                barContainer.appendChild(valueLabel);
                barContainer.appendChild(bar);
                barContainer.appendChild(label);
                chartData.appendChild(barContainer);
            }
        } else {
            chartData.appendChild(E('div', { 'style': 'width: 100%; text-align: center; padding-top: 70px;' }, 
                                 _('No data available')));
        }
        
        container.appendChild(chartData);
        return container;
    },

    // Bytes, packets and drops side by side
    // items: [{ label, bytes, packets, drops }, ...]
    createCharts: function(titles, items) {
        var labels = items.map(function(item) { return item.label; });

        return E('div', { 'class': 'cbi-section-node' }, E('div', {
            'style': 'display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 15px;'
        }, [ 'bytes', 'packets', 'drops' ].map(function(key, i) {
            return this.createChart(titles[i], items.map(function(item) { return item[key]; }), labels);
        }, this)));
    },

    createTinTable: function(title, tins) {
        return this.createStatsTable(title,
            [_('Tin'), _('Threshold'), _('Target'), _('Interval'), _('Peak Delay'), _('Avg Delay'), _('Sparse Delay'), _('Bytes'), _('Packets'), _('Dropped'), _('ECN Marked')],
            tins.map(function(tin, index) {
                return [
                    'Tin ' + index,
                    // Convert threshold_rate from Byte/s to Kbit/s
                    bytesToKbits(tin.threshold_rate) + ' Kbit/s',
                    formatTime(tin.target_us),
                    formatTime(tin.interval_us),
                    // Add delay metrics (µs)
                    formatTime(tin.peak_delay_us),
                    formatTime(tin.avg_delay_us),
                    formatTime(tin.base_delay_us),
                    formatSize(tin.sent_bytes),
                    tin.sent_packets,
                    tin.drops,
                    tin.ecn_mark
                ];
            }));
    },

    // Tables and charts of one direction ('egress' or 'ingress')
    renderDirection: function(stats, direction) {
        var titles = getTitles(direction);

        if (stats.root_qdisc === 'cake') {
            var cake = stats['cake_' + direction] || {};
            if (!cake.tins || !cake.tins.length)
                return [];

            return [
                this.createTinTable(titles.cake, cake.tins),
                this.createCharts(titles.tinCharts, cake.tins.map(function(tin, index) {
                    return {
                        label: getTinName(index, cake.options ? cake.options.diffserv : 'diffserv4'),
                        bytes: tin.sent_bytes, packets: tin.sent_packets, drops: tin.drops
                    };
                }))
            ];
        }

        var qdiscs = stats[direction + '_leaf_qdiscs'] || [];
        var items = [];
        getClasses(stats.root_qdisc, stats.gameqdisc).forEach(function(cls) {
            qdiscs.forEach(function(qdisc) {
                if (qdisc.parent && qdisc.parent.includes(cls[0]))
                    items.push({
                        id: qdisc.parent, label: cls[1], queueType: cls[2],
                        bytes: qdisc.bytes || 0, packets: qdisc.packets || 0, drops: qdisc.drops || 0, overlimits: qdisc.overlimits || 0
                    });
            });
        });
        if (!qdiscs.length)
            return [];

        var isHybrid = stats.root_qdisc === 'hybrid';
        var content = [ this.createStatsTable(titles[stats.root_qdisc],
            [ _('Class ID'), _('Description') ].concat(isHybrid ? [ _('Queue Type') ] : [], [ _('Bytes'), _('Packets'), _('Drops'), _('Overlimits') ]),
            items.map(function(item) {
                return [ item.id, item.label ].concat(isHybrid ? [ item.queueType ] : [], [ formatSize(item.bytes), item.packets, item.drops, item.overlimits ]);
            })
        ) ];

        // Add CAKE details for the 1:13 class if available
        var defaultClass = stats['hybrid_cake_' + direction];
        if (isHybrid && defaultClass && defaultClass.tins && defaultClass.tins.length)
            content.push(this.createTinTable(titles.defaultClass, defaultClass.tins));

        content.push(this.createCharts(titles.classCharts, items));
        return content;
    },

    // Creates the parts of the page that stay, refresh() fills them
    render: function() {
        var view = this;

        view.pollHandler = L.bind(view.refresh, view);

        // Clean select with no special styling
        var pollSelect = E('select', {
            'id': 'poll-interval',
            'change': function(ev) {
                poll.remove(view.pollHandler);
                view.pollInterval = parseInt(ev.target.value, 10);
                poll.add(view.pollHandler, view.pollInterval);
            }
        }, [2, 5, 10, 15, 30, 60].map(function(seconds) {
            return E('option', { 'value': seconds, 'selected': seconds === view.pollInterval ? '' : null }, seconds + ' ' + _('seconds'));
        }));

        var settingsSection = E('div', { 'class': 'cbi-section qosmate-settings-section', 'style': 'margin-bottom: 5px;' }, [
            E('h3', {}, _('QoSmate Settings')),
            E('div', { 'style': 'margin-top: 0.5em; margin-left: 0.25em;' }, [
                E('span', {}, _('Refresh Interval')),
                ' ',
                pollSelect
            ])
        ]);

        // Time range selector
        var flashEnabled = uci.get('qosmate', 'autorate', 'flash_history') === '1';
        var ranges = [['60m', '60 ' + _('minutes')]].concat(flashEnabled ? [
            ['6h', '6 ' + _('hours')], ['24h', '24 ' + _('hours')],
            ['7d', '7 ' + _('days')], ['30d', '30 ' + _('days')]
        ] : []);
        var timeRangeRow = E('div', { 'style': 'margin: 0.5em 0 0.8em 0.25em;' }, [
            E('span', {}, _('Time Range') + ' '),
            E('select', {
                'class': 'autorate-time-range',
                'disabled': !flashEnabled ? '' : null,
                'change': function(ev) {
                    view.autorateTimeRange = ev.target.value;
                    view.refresh();
                }
            }, ranges.map(function(opt) {
                return E('option', { 'value': opt[0], 'selected': opt[0] === view.autorateTimeRange ? '' : null }, opt[1]);
            }))
        ]);
        if (!flashEnabled)
            timeRangeRow.appendChild(E('span', { 'style': 'margin-left: 1.5em; font-size: 12px; color: #888;' },
                _('Long-term history is off. It can be enabled in the Advanced tab.')));

        var chartSection = E('div', { 'class': 'cbi-section', 'style': 'padding: 5px 0;' }, [
            [ 'latency', _('Latency') ], [ 'ul', _('Upload Bandwidth') ], [ 'dl', _('Download Bandwidth') ]
        ].map(function(chart) {
            return E('div', { 'style': 'margin-bottom: 15px;' }, [
                E('h3', { 'style': 'margin-bottom: 0.3em;' }, chart[1]),
                E('div', { 'class': 'autorate-' + chart[0] + '-legend', 'style': 'margin-bottom: 0.4em; font-size: 11px;' }),
                E('canvas', { 'class': 'autorate-' + chart[0] + '-canvas', 'style': 'width: 100%; height: 220px; display: block;' })
            ]);
        }));

        // Persistent autorate container (survives poll rebuilds)
        var autorateContainer = E('div', { 'class': 'qosmate-autorate-container', 'style': 'display: none;' }, [
            // Status panel
            E('div', { 'class': 'cbi-section autorate-status-panel', 'style': 'margin-bottom: 5px;' }),
            timeRangeRow,
            // Data availability info hint (hidden by default)
            E('div', {
                'class': 'autorate-data-info',
                'style': 'display: none; margin: 0 0.25em 0.5em; padding: 0.4em 0.6em; font-size: 12px; color: #888; font-style: italic;'
            }),
            chartSection
        ]);

        // The first run of the poll follows at once and fills the page
        poll.add(view.pollHandler, view.pollInterval);

        return E('div', { 'class': 'cbi-map cbi-map-statistics' }, [
            settingsSection,
            E('div', { 'class': 'qosmate-content-container' }, E('div', { 'class': 'spinning' }, _('Loading…'))),
            autorateContainer
        ]);
    },

    // Rebuilds the content part of the page
    updateContent: function(data) {
        var view = this;
        var qosStats = data[0];
        var autorateStats = data[1];
        var autorateEnabled = autorateStats && autorateStats.autorate_enabled;
        var autorateContainer = document.querySelector('.qosmate-autorate-container');
        var contentContainer = document.querySelector('.qosmate-content-container');
        if (!contentContainer) return;

        view.autorateData = autorateEnabled ? autorateStats : null;

        if (!qosStats) {
            dom.content(contentContainer, E('div', { 'class': 'cbi-section' }, [
                E('p', {}, _('No QoS statistics available. Make sure QoSmate is running.'))
            ]));
            return;
        }

        // General information, displayed horizontally
        var infoContainer = E('div', { 'style': 'display: flex; flex-wrap: wrap; margin-left: 0.25em;' });
        var addInfo = function(label, value, color) {
            if (!value) return;
            infoContainer.appendChild(E('div', { 'style': 'margin-right: 1.5em; margin-bottom: 0.3em;' + (color ? ' color: ' + color + ';' : '') }, [
                E('span', { 'style': 'font-weight: bold;' }, label), ' ', E('span', {}, value)
            ]));
        };

        addInfo(_('Root Queueing Discipline:'), qosStats.root_qdisc);
        addInfo(_('WAN Interface:'), qosStats.wan_interface);

        // A rate of 0 disables that direction, so one of the tabs stays empty on purpose
        var upRate = parseInt(uci.get('qosmate', 'settings', 'UPRATE') || '0');
        var downRate = parseInt(uci.get('qosmate', 'settings', 'DOWNRATE') || '0');
        if (upRate === 0 && downRate === 0)
            addInfo(_('Shaping:'), _('disabled in both directions (both rates are 0)'), 'orange');
        else if (downRate === 0)
            addInfo(_('Shaping:'), _('egress only (DOWNRATE=0, no ingress statistics)'), 'orange');
        else if (upRate === 0)
            addInfo(_('Shaping:'), _('ingress only (UPRATE=0, no egress statistics)'), 'orange');

        if (qosStats.root_qdisc === 'cake') {
            addInfo(_('Priority Queue Type (Ingress):'), qosStats.priority_queue_ingress);
            addInfo(_('Priority Queue Type (Egress):'), qosStats.priority_queue_egress);
        } else if (qosStats.root_qdisc === 'hfsc' || qosStats.root_qdisc === 'hybrid') {
            addInfo(_('Game Queue Discipline:'), qosStats.gameqdisc);
        }

        // Tabbed interface
        var tabNames = [_('Egress (Upload)'), _('Ingress (Download)')].concat(autorateEnabled ? [_('Autorate')] : []);
        var autorateTabIndex = autorateEnabled ? 2 : -1;
        // Reset to first tab if saved index is out of range (e.g. autorate was disabled)
        if (view.activeTabIndex >= tabNames.length) view.activeTabIndex = 0;

        var tabContents = [ 'egress', 'ingress' ].map(function(direction) {
            return E('div', { 'style': 'padding: 5px 0;' }, view.renderDirection(qosStats, direction));
        });
        var tabButtons = E('ul', { 'class': 'cbi-tabmenu', 'style': 'margin-left: 0; padding-left: 1px;' });

        var showTab = function(index) {
            view.activeTabIndex = index;
            tabButtons.querySelectorAll('li').forEach(function(tab, i) {
                tab.className = i === index ? 'cbi-tab' : 'cbi-tab-disabled';
            });
            tabContents.forEach(function(content, i) {
                content.style.display = i === index ? 'block' : 'none';
            });
            if (autorateContainer) {
                autorateContainer.style.display = index === autorateTabIndex ? 'block' : 'none';
                if (index === autorateTabIndex) view.updateAutorateUI(view.autorateData);
            }
        };

        tabNames.forEach(function(name, index) {
            tabButtons.appendChild(E('li', {}, E('a', {
                'href': '#',
                'data-tab-index': index,
                'click': function(ev) {
                    ev.preventDefault();
                    showTab(index);
                }
            }, name)));
        });

        dom.content(contentContainer, [
            E('div', { 'class': 'cbi-section', 'style': 'margin-bottom: 5px;' }, [
                E('h3', { 'style': 'margin-bottom: 0.5em;' }, _('General Information')),
                infoContainer
            ]),
            E('div', { 'class': 'cbi-section', 'style': 'padding: 0; margin-bottom: 5px;' }, [ tabButtons ].concat(tabContents))
        ]);
        showTab(view.activeTabIndex);
    },

    // Build a DOM legend element from items array [{label, color, dashed}]
    buildChartLegend: function(container, items) {
        dom.content(container, '');
        items.forEach(function(item, i) {
            if (i > 0) container.appendChild(document.createTextNode('  '));
            var lineStyle = 'display: inline-block; width: 18px; height: 0; vertical-align: middle;'
                + ' border-top: 2px ' + (item.dashed ? 'dashed' : 'solid') + ' ' + item.color + ';'
                + ' margin-right: 4px;';
            container.appendChild(E('span', { 'style': 'white-space: nowrap; margin-right: 12px;' }, [
                E('span', { 'style': lineStyle }),
                E('span', {}, item.label)
            ]));
        });
    },

    // Update autorate status panel and charts with current data
    updateAutorateUI: function(ar) {
        var cur = ar.current || {};
        var cfg = ar.config || {};
        var range = this.autorateTimeRange || '60m';
        
        // Choose data source: RAM (60m) or flash (longer ranges)
        // RAM format: [ts, ul, dl, a_ul, a_dl, lat, bl, ulp, dlp] (9 fields)
        // Flash format: [ts, avg_ul, avg_dl, avg_a_ul, avg_a_dl, avg_lat, max_lat, avg_bl, avg_ulp, avg_dlp] (10 fields)
        var isFlash = range !== '60m';
        var rangeSec = { '60m': 3600, '6h': 21600, '24h': 86400, '7d': 604800, '30d': 2592000 };
        var maxAge = rangeSec[range] || 3600;
        var rawHistory = isFlash ? (ar.flash_history || []) : (ar.history || []);
        
        // For flash views, replace overlapping flash data with full-resolution RAM data
        // This gives the full 60min of RAM detail and avoids visual artifacts at the boundary
        if (isFlash && ar.history && ar.history.length > 0) {
            var oldestRamTs = ar.history[0][0];
            // Keep only flash entries older than the RAM window
            rawHistory = rawHistory.filter(function(h) { return h[0] < oldestRamTs; });
            // Bridge: extend last flash value to RAM start for seamless visual transition
            if (rawHistory.length > 0) {
                var last = rawHistory[rawHistory.length - 1];
                // Use a timestamp just before RAM start to avoid duplicate-x artifacts
                var bridgeTs = oldestRamTs > last[0] ? (oldestRamTs - 1) : oldestRamTs;
                rawHistory.push([bridgeTs, last[1], last[2], last[3], last[4],
                                 last[5], last[6], last[7], last[8], last[9]]);
            }
            // Convert RAM [ts,ul,dl,a_ul,a_dl,lat,bl,ulp,dlp] to flash format
            // by duplicating lat as max_lat: [ts,ul,dl,a_ul,a_dl,lat,lat,bl,ulp,dlp]
            rawHistory = rawHistory.concat(ar.history.map(function(h) {
                return [h[0], h[1], h[2], h[3], h[4], h[5], h[5], h[6], h[7], h[8]];
            }));
        }
        
        // Ensure chronological order and collapse duplicate timestamps.
        // Duplicate timestamps can produce crossing/looping visual artifacts in canvas line rendering.
        if (rawHistory.length > 1) {
            rawHistory.sort(function(a, b) { return (+a[0]) - (+b[0]); });
            var normalized = [rawHistory[0]];
            for (var ri = 1; ri < rawHistory.length; ri++) {
                var prev = normalized[normalized.length - 1];
                var curH = rawHistory[ri];
                if ((+prev[0]) === (+curH[0])) normalized[normalized.length - 1] = curH;
                else normalized.push(curH);
            }
            rawHistory = normalized;
        }
        
        // Filter data by requested time range
        if (rawHistory.length > 0) {
            var latestTs = rawHistory[rawHistory.length - 1][0];
            var cutoff = latestTs - maxAge;
            rawHistory = rawHistory.filter(function(h) { return h[0] >= cutoff; });
        }
        
        // Show info hint for long-range aggregation and incomplete history
        var infoEl = document.querySelector('.autorate-data-info');
        if (infoEl) {
            var rangeNote = '';
            var availabilityNote = '';
            
            if (isFlash) {
                rangeNote = _('For ranges above 60 minutes, recent data (last 60 min) is high-resolution, while older points are aggregated and less precise. "Latency (max)" highlights spikes that average latency may hide.');
            }
            
            if (isFlash && rawHistory.length < 2) {
                availabilityNote = _('No hourly history available yet. Data is consolidated once per hour.');
            } else if (isFlash && rawHistory.length > 0) {
                var dataSpanHours = Math.round((rawHistory[rawHistory.length - 1][0] - rawHistory[0][0]) / 3600);
                var requestedHours = Math.round(maxAge / 3600);
                if (dataSpanHours < requestedHours * 0.9) {
                    availabilityNote = _('Showing %s of data (requested %s). History grows over time.')
                        .format(dataSpanHours <= 24 ? dataSpanHours + 'h' : Math.round(dataSpanHours / 24) + 'd',
                                requestedHours <= 24 ? requestedHours + 'h' : Math.round(requestedHours / 24) + 'd');
                }
            }
            
            if (availabilityNote && rangeNote)
                infoEl.textContent = availabilityNote + ' ' + rangeNote;
            else
                infoEl.textContent = availabilityNote || rangeNote;
            
            if (infoEl.textContent)
                infoEl.style.display = '';
            else
                infoEl.style.display = 'none';
        }
        
        // Update status panel
        var panel = document.querySelector('.autorate-status-panel');
        if (panel) {
            var latMs = (cur.latency / 10).toFixed(1);
            var blMs = (cur.baseline / 10).toFixed(1);
            var ulMbps = (cur.ul_rate / 1000).toFixed(1);
            var dlMbps = (cur.dl_rate / 1000).toFixed(1);
            var baseUlMbps = (cfg.base_ul / 1000).toFixed(1);
            var baseDlMbps = (cfg.base_dl / 1000).toFixed(1);
            
            dom.content(panel, [
                E('h3', { 'style': 'margin-bottom: 0.5em;' }, _('Autorate Status')),
                E('div', { 'style': 'display: flex; flex-wrap: wrap; gap: 1.5em; margin-left: 0.25em;' }, [
                    E('div', {}, [
                        E('span', { 'style': 'font-weight: bold;' }, _('Latency: ')),
                        E('span', {}, latMs + ' ms'),
                        E('span', { 'style': 'color: #888;' }, ' (' + _('Baseline') + ': ' + blMs + ' ms)')
                    ]),
                    E('div', {}, [
                        E('span', { 'style': 'font-weight: bold;' }, _('Upload: ')),
                        E('span', {}, ulMbps + ' / ' + baseUlMbps + ' Mbit/s'),
                        E('span', { 'style': 'color: #888;' }, ' (' + (cur.ul_load_pct || 0) + '% ' + _('load') + ')')
                    ]),
                    E('div', {}, [
                        E('span', { 'style': 'font-weight: bold;' }, _('Download: ')),
                        E('span', {}, dlMbps + ' / ' + baseDlMbps + ' Mbit/s'),
                        E('span', { 'style': 'color: #888;' }, ' (' + (cur.dl_load_pct || 0) + '% ' + _('load') + ')')
                    ])
                ])
            ]);
        }
        
        if (rawHistory.length < 2) return;
        
        // Extract time-series from history
        // RAM: [ts, ul, dl, a_ul, a_dl, lat, bl, ulp, dlp]
        // Flash: [ts, avg_ul, avg_dl, avg_a_ul, avg_a_dl, avg_lat, max_lat, avg_bl, avg_ulp, avg_dlp]
        var latData = [], maxLatData = [], blData = [];
        var ulRateData = [], ulAchData = [], dlRateData = [], dlAchData = [];
        
        for (var i = 0; i < rawHistory.length; i++) {
            var h = rawHistory[i];
            var t = h[0];
            if (isFlash) {
                latData.push([t, h[5] / 10]);     // avg latency
                maxLatData.push([t, h[6] / 10]);   // max latency (spikes)
                blData.push([t, h[7] / 10]);       // baseline at index 7 in flash
                ulRateData.push([t, h[1]]);
                ulAchData.push([t, h[3]]);
                dlRateData.push([t, h[2]]);
                dlAchData.push([t, h[4]]);
            } else {
                latData.push([t, h[5] / 10]);   // tenths ms -> ms
                blData.push([t, h[6] / 10]);
                ulRateData.push([t, h[1]]);
                ulAchData.push([t, h[3]]);
                dlRateData.push([t, h[2]]);
                dlAchData.push([t, h[4]]);
            }
        }
        
        var decThrMs = cfg.decrease_threshold / 10;
        var incThrMs = cfg.increase_threshold / 10;
        var lastBl = blData.length > 0 ? blData[blData.length - 1][1] : 0;
        
        // Latency legend items (add max latency entry for flash data)
        var latLegendItems = [
            { label: _('Latency'), color: '#2196F3' },
            { label: _('Baseline'), color: '#4CAF50', dashed: true },
            { label: _('Dec. Threshold'), color: '#F44336', dashed: true },
            { label: _('Inc. Threshold'), color: '#FF9800', dashed: true }
        ];
        if (isFlash) latLegendItems.splice(1, 0, { label: _('Latency (max)'), color: 'rgba(244, 67, 54, 0.5)' });
        // Bandwidth legend items (shared for UL and DL)
        var bwLegendItems = [
            { label: _('Rate Limit'), color: '#2196F3' },
            { label: _('Throughput'), color: '#4CAF50' },
            { label: _('Base Rate'), color: '#9E9E9E', dashed: true },
            { label: _('Max'), color: '#F44336', dashed: true },
            { label: _('Min'), color: '#FF9800', dashed: true }
        ];
        
        // Populate DOM legends
        var latLegend = document.querySelector('.autorate-latency-legend');
        if (latLegend) this.buildChartLegend(latLegend, latLegendItems);
        var ulLegend = document.querySelector('.autorate-ul-legend');
        if (ulLegend) this.buildChartLegend(ulLegend, bwLegendItems);
        var dlLegend = document.querySelector('.autorate-dl-legend');
        if (dlLegend) this.buildChartLegend(dlLegend, bwLegendItems);
        
        // Draw latency chart (include max_lat spike series for flash data)
        var latCanvas = document.querySelector('.autorate-latency-canvas');
        if (latCanvas && latCanvas.clientWidth > 0) {
            var latSeries = [
                { data: latData, color: '#2196F3', width: 1.5 },
                { data: blData, color: '#4CAF50', dashed: true, width: 1 }
            ];
            if (isFlash && maxLatData.length > 0)
                latSeries.splice(0, 0, { data: maxLatData, color: 'rgba(244, 67, 54, 0.5)', width: 1, fill: 'rgba(244, 67, 54, 0.08)' });
            TimeSeriesChart.draw(latCanvas, {
                series: latSeries,
                hLines: [
                    { value: lastBl + decThrMs, color: '#F44336', dashed: true, width: 1 },
                    { value: lastBl + incThrMs, color: '#FF9800', dashed: true, width: 1 }
                ],
                yFmt: function(v) { return v.toFixed(1) + ' ms'; }
            });
        }
        
        // Draw upload bandwidth chart
        var ulCanvas = document.querySelector('.autorate-ul-canvas');
        if (ulCanvas && ulCanvas.clientWidth > 0) {
            TimeSeriesChart.draw(ulCanvas, {
                series: [
                    { data: ulAchData, color: '#4CAF50', fill: 'rgba(76, 175, 80, 0.15)', width: 1 },
                    { data: ulRateData, color: '#2196F3', width: 2 }
                ],
                hLines: [
                    { value: cfg.base_ul, color: '#9E9E9E', dashed: true, width: 1 },
                    { value: cfg.max_ul, color: '#F44336', dashed: true, width: 0.5 },
                    { value: cfg.min_ul, color: '#FF9800', dashed: true, width: 0.5 }
                ],
                yFmt: function(v) { return v >= 1000 ? (v / 1000).toFixed(1) + ' Mbit/s' : v + ' kbit/s'; }
            });
        }
        
        // Draw download bandwidth chart
        var dlCanvas = document.querySelector('.autorate-dl-canvas');
        if (dlCanvas && dlCanvas.clientWidth > 0) {
            TimeSeriesChart.draw(dlCanvas, {
                series: [
                    { data: dlAchData, color: '#4CAF50', fill: 'rgba(76, 175, 80, 0.15)', width: 1 },
                    { data: dlRateData, color: '#2196F3', width: 2 }
                ],
                hLines: [
                    { value: cfg.base_dl, color: '#9E9E9E', dashed: true, width: 1 },
                    { value: cfg.max_dl, color: '#F44336', dashed: true, width: 0.5 },
                    { value: cfg.min_dl, color: '#FF9800', dashed: true, width: 0.5 }
                ],
                yFmt: function(v) { return v >= 1000 ? (v / 1000).toFixed(1) + ' Mbit/s' : v + ' kbit/s'; }
            });
        }
    },
    
    handleSaveApply: null,
    handleSave: null,
    handleReset: null
});
