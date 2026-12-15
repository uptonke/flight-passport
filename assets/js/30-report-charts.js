const reportCharts = new Map();

async function loadPassportCharts() {
    const status = document.getElementById('report-chart-status');
    if (!window.Chart) {
        status.textContent = '載入圖表中…';
        status.classList.remove('hidden');
        try {
            await loadScript('https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js');
        } catch (error) {
            status.textContent = '圖表載入失敗，重新開啟報表可重試。';
            return;
        }
    }
    status.classList.add('hidden');
    if (lastFlightStats && document.getElementById('passportModal').open) {
        renderChartsAndLists(lastFlightStats);
    }
}

function updateReportChart(id, config) {
    const existing = reportCharts.get(id);
    if (existing) {
        existing.data = config.data;
        existing.update('none');
    } else {
        reportCharts.set(id, new Chart(document.getElementById(id), config));
    }
}

function renderPreference(id, counts, colors) {
    const chart = document.getElementById('chart-' + id);
    const top = document.getElementById('top-' + id + '-name');
    const legend = document.getElementById('legend-' + id);
    const entries = Object.entries(counts).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
        chart.style.background = '';
        top.textContent = '—';
        legend.replaceChildren();
        return;
    }

    const total = entries.reduce((sum, [, value]) => sum + value, 0);
    const colorFor = name => Object.hasOwn(colors, name) ? colors[name] : '#555';
    let angle = 0;
    const gradient = entries.map(([name, value]) => {
        const start = angle;
        angle += value / total * 360;
        return colorFor(name) + ' ' + start + 'deg ' + angle + 'deg';
    });
    chart.style.background = 'conic-gradient(' + gradient.join(', ') + ')';
    top.textContent = entries[0][0];
    legend.innerHTML = entries.map(([name, value]) => `
        <div class="flex justify-between items-center py-1">
            <div class="flex items-center gap-2"><span class="w-2 h-2 rounded-full inline-block" style="background:${colorFor(name)}"></span><span class="text-gray-300">${escapeHtml(name)}</span></div>
            <span class="font-bold text-white">${value} <span class="text-gray-500">(${Math.round(value / total * 100)}%)</span></span>
        </div>`).join('');
}

function renderChartsAndLists(stats) {
    const rankings = [
        ['aircraft', stats.freq.aircrafts, 'bg-emerald-600'],
        ['aircraft-dist', stats.freq.aircraftsDist, 'bg-teal-500'],
        ['routes', stats.freq.routes, 'bg-[#5e35b1]'],
        ['airports', stats.freq.airports, 'bg-[#7e57c2]'],
        ['airlines', stats.freq.airlines, 'bg-sky-600'],
        ['airlines-dist', stats.freq.airlinesDist, 'bg-blue-500'],
        ['routes-dist', stats.undirectedRouteDistances, 'bg-[#facc15]'],
    ];
    for (const [id, counts, color] of rankings) {
        const pending = stats.pendingDistances && id.endsWith('-dist');
        const sorted = pending ? [] : Object.entries(counts).sort((a, b) => b[1] - a[1]);
        const maximum = sorted[0]?.[1] || 1;
        document.getElementById('pp-total-' + id).textContent = pending ? '—' : sorted.length;
        document.getElementById('list-' + id).innerHTML = sorted.map(([key, value]) => {
            const logo = id.startsWith('airlines') ? getAirlineLogoUrl(key) : null;
            const name = id.startsWith('airlines') ? airlineDB[key] : id === 'airports' ? airportDB[key]?.city : null;
            return `<div class="flex items-center text-sm">
                ${logo ? '<img src="' + logo + '" alt="" loading="lazy" onerror="this.remove()" class="w-6 h-6 rounded-full bg-white/5 p-1 mr-3 shrink-0">' : ''}
                <div class="w-2/5 min-w-0 font-bold truncate pr-2">${escapeHtml([key, name].filter(Boolean).join(' '))}</div>
                <div class="flex-1 min-w-0"><div class="${color} h-2 rounded-r-md" style="width:${value / maximum * 100}%"></div></div>
                <span class="pl-2 text-xs font-bold">${value.toLocaleString()}${id.endsWith('-dist') ? ' km' : ''}</span>
            </div>`;
        }).join('');
    }

    renderPreference('class', stats.seatStats.class, { Economy: '#3b82f6', 'Premium Economy': '#8b5cf6', Business: '#f59e0b', 'First Class': '#ef4444' });
    renderPreference('seat', stats.seatStats.type, { Window: '#22c55e', Middle: '#f97316', Aisle: '#06b6d4' });
    document.getElementById('stat-exit-row').textContent = stats.seatStats.exitRows;
    const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0') + ':00');
    const months = Array.from({ length: 12 }, (_, m) => (m + 1) + '月');
    const years = Object.keys(stats.yearlyDist).sort();
    const measuredYears = new Set(stats.timeline.filter(f => f.distance != null).map(f => f.flight_date?.slice(0, 4)));
    const distances = years.map(year => measuredYears.has(year)
        ? Math.round(stats.yearlyDist[year]) : null);
    renderTrend('takeoff', hours, stats.takeoffStats, '班', '#38bdf8');
    renderTrend('landing', hours, stats.landingStats, '班', '#34d399');
    renderTrend('yearly', years, distances, 'km', '#facc15', stats.pendingDistances > 0);
    renderTrend('monthly', months, stats.monthlyCount, '班', '#38bdf8');
}

function trendSummary(labels, values, unit) {
    const peak = Math.max(0, ...values);
    if (!peak) return '尚無可統計資料';
    const tied = labels.filter((_, index) => values[index] === peak);
    const lead = tied.length > 3 ? tied[0] + ' 等 ' + tied.length + ' 項並列' : tied.join('、');
    return '最高 ' + lead + ' · ' + peak.toLocaleString() + ' ' + unit;
}

function renderTrend(id, labels, values, unit, color, pending = false) {
    const canvas = document.getElementById('chart-' + id);
    const table = document.getElementById('values-' + id);
    const available = !pending && values.some(value => value > 0);
    document.getElementById('summary-' + id).textContent = pending ? '里程待確認' : trendSummary(labels, values, unit);
    table.parentElement.hidden = !available;
    table.innerHTML = available ? labels.map((label, i) =>
        `<tr><th scope="row">${escapeHtml(label)}</th><td>${values[i] == null ? '—' : values[i].toLocaleString() + ' ' + unit}</td></tr>`
    ).join('') : '';
    canvas.parentElement.hidden = !available || !window.Chart;
    if (canvas.parentElement.hidden) return;
    updateReportChart(canvas.id, {
        type: 'bar',
        data: { labels, datasets: [{ label: unit, data: values, backgroundColor: color, borderRadius: 3 }] },
        options: {
            animation: false, responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { ticks: { color: '#cbd5e1', maxRotation: 0, maxTicksLimit: 6 }, grid: { display: false } },
                y: { beginAtZero: true, ticks: { color: '#cbd5e1', precision: 0, maxTicksLimit: 5 }, grid: { color: '#ffffff18' } },
            },
        },
    });
}
