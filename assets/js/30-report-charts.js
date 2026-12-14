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
    if (lastFlightStats && !document.getElementById('passportModal').classList.contains('hidden')) {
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
                ${logo ? '<img src="' + logo + '" alt="" loading="lazy" class="w-6 h-6 rounded-full bg-white/5 p-1 mr-3 shrink-0">' : ''}
                <div class="w-32 sm:w-48 font-bold truncate pr-2">${escapeHtml([key, name].filter(Boolean).join(' '))}</div>
                <div class="flex-1 min-w-0"><div class="${color} h-6 rounded-r-md flex items-center px-2 text-xs font-bold" style="width:${value / maximum * 100}%">${value}</div></div>
            </div>`;
        }).join('');
    }

    renderPreference('class', stats.seatStats.class, { Economy: '#3b82f6', 'Premium Economy': '#8b5cf6', Business: '#f59e0b', 'First Class': '#ef4444' });
    renderPreference('seat', stats.seatStats.type, { Window: '#22c55e', Middle: '#f97316', Aisle: '#06b6d4' });
    document.getElementById('stat-exit-row').textContent = stats.seatStats.exitRows;
    if (!window.Chart) return;

    for (const [id, data, day, night] of [
        ['chart-takeoff', stats.takeoffStats, 'rgba(250,204,21,0.6)', 'rgba(56,189,248,0.6)'],
        ['chart-landing', stats.landingStats, 'rgba(34,197,94,0.6)', 'rgba(126,87,194,0.6)'],
    ]) {
        updateReportChart(id, {
            type: 'polarArea',
            data: {
                labels: Array.from({ length: 24 }, (_, hour) => hour + ':00'),
                datasets: [{ data, backgroundColor: data.map((_, hour) => hour >= 6 && hour <= 17 ? day : night), borderWidth: 0 }],
            },
            options: { plugins: { legend: { display: false } }, scales: { r: { ticks: { display: false }, grid: { color: 'rgba(255,255,255,0.1)' }, angleLines: { color: 'rgba(255,255,255,0.1)' } } } },
        });
    }
    const years = stats.pendingDistances ? [] : Object.keys(stats.yearlyDist).sort();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    updateReportChart('chart-yearly', {
        type: 'bar',
        data: { labels: years, datasets: [{ label: 'km', data: years.map(y => Math.round(stats.yearlyDist[y])), backgroundColor: 'rgba(250,204,21,0.7)', borderRadius: 4 }] },
        options: { responsive: true, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' } } } },
    });
    updateReportChart('chart-monthly', {
        type: 'bar',
        data: { labels: months, datasets: [{ data: stats.monthlyCount, backgroundColor: stats.monthlyCount.map(value => 'rgba(56,189,248,' + Math.min(0.2 + value * 0.2, 1) + ')'), borderRadius: 4 }] },
        options: { responsive: true, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#94a3b8', font: { size: 9 } } }, y: { ticks: { color: '#94a3b8', stepSize: 1 } } } },
    });
}
