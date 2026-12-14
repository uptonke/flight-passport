function calculateStats(flights) {
    const frequency = () => Object.create(null);
    const stats = {
        totalKm: 0, totalHours: 0, completedFlights: flights.length, domCount: 0, intCount: 0, longCount: 0,
        pendingDistances: 0, missingDistances: 0,
        shortest: { route: '', dist: Infinity }, longest: { route: '', dist: -Infinity },
        freq: { airports: frequency(), airlines: frequency(), airlinesDist: frequency(), routes: frequency(), directedRoutes: frequency(), aircrafts: frequency(), aircraftsDist: frequency() },
        undirectedRouteDistances: {}, seatStats: {
            class: frequency(), type: frequency(), exitRows: 0,
        },
        yearlyDist: {}, monthlyCount: Array(12).fill(0), takeoffStats: Array(24).fill(0), landingStats: Array(24).fill(0),
        timeline: [], tripsCount: 0, timezonesCrossed: 0, airportStats: {}, airportFlightsInfo: {},
    };
    const departure = flight => (flight.flight_date || '') + 'T' + (flight.takeoff_time || '00:00');
    const sorted = [...flights].sort((a, b) => departure(a).localeCompare(departure(b)) || a.id - b.id);
    stats.tripsCount = new Set(sorted.map(f => f.flight_date).filter(Boolean)).size;

    for (const f of sorted) {
        const orig = airportDB[f.origin_code];
        const dest = airportDB[f.dest_code];
        const route = f.routePending ? { parts: [], distance: null } : getFlightRoute(f);
        const dist = route.distance;
        const routeName = f.origin_code + ' ✈️ ' + f.dest_code;
        const routeKey = [f.origin_code, f.dest_code].sort().join('-');
        const directedKey = f.origin_code + '-' + f.dest_code;
        const airline = f.airline?.trim();
        const aircraft = f.aircraft_type?.trim().toUpperCase();

        if (f.routePending) stats.pendingDistances++;
        else if (dist === null) stats.missingDistances++;
        else {
            stats.totalKm += dist;
            if (dist >= 4000) stats.longCount++;
            if (dist < stats.shortest.dist) stats.shortest = { route: routeName, dist };
            if (dist > stats.longest.dist) stats.longest = { route: routeName, dist };
            stats.undirectedRouteDistances[routeKey] = Math.round(dist);
            if (airline) stats.freq.airlinesDist[airline] = (stats.freq.airlinesDist[airline] || 0) + Math.round(dist);
            if (aircraft) stats.freq.aircraftsDist[aircraft] = (stats.freq.aircraftsDist[aircraft] || 0) + Math.round(dist);
        }
        const hours = Number(f.flight_hours);
        if (Number.isFinite(hours) && hours > 0) stats.totalHours += hours;
        if (orig?.country && dest?.country) {
            if (orig.country === dest.country) stats.domCount++;
            else stats.intCount++;
        }
        if (isRoutePosition(orig?.coords) && isRoutePosition(dest?.coords)) {
            const delta = Math.abs(orig.coords[0] - dest.coords[0]);
            stats.timezonesCrossed += Math.round(Math.min(delta, 360 - delta) / 15);
        }

        stats.freq.routes[routeKey] = (stats.freq.routes[routeKey] || 0) + 1;
        stats.freq.directedRoutes[directedKey] = (stats.freq.directedRoutes[directedKey] || 0) + 1;
        if (airline) stats.freq.airlines[airline] = (stats.freq.airlines[airline] || 0) + 1;
        if (aircraft) stats.freq.aircrafts[aircraft] = (stats.freq.aircrafts[aircraft] || 0) + 1;
        if (f.seat_class) stats.seatStats.class[f.seat_class] = (stats.seatStats.class[f.seat_class] || 0) + 1;
        if (f.seat_type) stats.seatStats.type[f.seat_type] = (stats.seatStats.type[f.seat_type] || 0) + 1;
        if (f.is_exit_row) stats.seatStats.exitRows++;

        if (f.flight_date) {
            const year = f.flight_date.slice(0, 4);
            const month = Number(f.flight_date.slice(5, 7)) - 1;
            if (month >= 0 && month < 12) stats.monthlyCount[month]++;
            stats.yearlyDist[year] = (stats.yearlyDist[year] || 0) + (dist ?? 0);
        }
        for (const [time, counts] of [[f.takeoff_time, stats.takeoffStats], [f.landing_time, stats.landingStats]]) {
            const hour = Number(time?.split(':')[0]);
            if (Number.isInteger(hour) && hour >= 0 && hour < 24) counts[hour]++;
        }

        const historyEntry = [f.flight_date, (f.airline || '') + (f.flight_number || ''), routeName].filter(Boolean).join(' ');
        for (const [code, direction, other] of [[f.origin_code, 'dep', f.dest_code], [f.dest_code, 'arr', f.origin_code]]) {
            if (!code) continue;
            stats.freq.airports[code] = (stats.freq.airports[code] || 0) + 1;
            const airport = stats.airportStats[code] ??= { dep: 0, arr: 0, routes: {}, total: 0 };
            airport[direction]++;
            airport.total++;
            airport.routes[other] = (airport.routes[other] || 0) + 1;
            (stats.airportFlightsInfo[code] ??= []).push(historyEntry);
        }
        stats.timeline.push({ ...f, distance: dist, routeParts: route.parts, routeColor: getRouteColor(stats.freq.routes[routeKey]) });
    }

    const uniqueDirectedRoutes = Object.keys(stats.freq.directedRoutes).length;
    stats.repeatedRoutePct = stats.completedFlights ? ((stats.completedFlights - uniqueDirectedRoutes) / stats.completedFlights * 100).toFixed(1) : 0;
    const years = Object.keys(stats.yearlyDist).map(Number);
    const span = years.length ? Math.max(...years) - Math.min(...years) + 1 : 0;
    stats.avgFlightsPerYear = span ? (stats.completedFlights / span).toFixed(1) : 0;
    Object.values(stats.airportStats).sort((a, b) => b.total - a.total).forEach((airport, i) => { airport.rank = i + 1; });
    return stats;
}

function getRouteColor(count) {
    return ['#facc15', '#3b82f6', '#22c55e', '#ffffff', '#ef4444', '#f97316'][count - 1] || '#ffffff';
}

function getAirlineLogoUrl(code) {
    return /^[A-Z0-9]{2}$/i.test(code || '') ? 'https://images.kiwi.com/airlines/64/' + code.toUpperCase() + '.png' : null;
}

function formatTimeString(hours) {
    const minutes = Math.round(Number(hours || 0) * 60);
    return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

let lastFlightStats = null;

function filteredFlights() {
    return currentYearFilter === 'ALL'
        ? flightsState
        : flightsState.filter(f => f.flight_date?.startsWith(currentYearFilter));
}

function triggerReactRender() {
    const rows = filteredFlights().map(f => ({
        ...f,
        route_geojson: flightTracks.get(f.id),
        routePending: !window.turf || !flightTracks.has(f.id),
    }));
    lastFlightStats = calculateStats(rows);
    renderFilters();
    renderDashboard(lastFlightStats);
    renderFlightList(lastFlightStats.timeline);
    if (!document.getElementById('passportModal').classList.contains('hidden')) renderChartsAndLists(lastFlightStats);
    renderMapFeatures(lastFlightStats);
}

function renderFilters() {
    const years = new Set();
    flightsState.forEach(f => {
        if (/^\d{4}-/.test(f.flight_date)) years.add(f.flight_date.substring(0, 4));
    });

    let html = `
        <button onclick="filterByYear('ALL')" class="year-chip ${currentYearFilter === 'ALL' ? 'year-chip--active' : ''}">
            ALL
        </button>
    `;

    Array.from(years).sort().reverse().forEach(y => {
        html += `
            <button onclick="filterByYear('${y}')" class="year-chip ${currentYearFilter === y ? 'year-chip--active' : ''}">
                ${y}
            </button>
        `;
    });

    document.getElementById('year-filters').innerHTML = html;
}
window.filterByYear = (year) => {
    currentYearFilter = year;
    refreshFlightView();
};

function renderDashboard(stats) {
    const setTxt = (id, txt) => {
        const e = document.getElementById(id);
        if (e) e.innerText = txt;
    };

    const distanceReady = !stats.pendingDistances;
    const totalKm = distanceReady ? Math.round(stats.totalKm).toLocaleString() : '—';
    setTxt('stat-dist', totalKm);
    setTxt('stat-flights', stats.completedFlights);
    setTxt('stat-trips', stats.tripsCount);

    setTxt('sb-long-route', '--');
    setTxt('pp-short-route', '--');
    setTxt('pp-short-dist', '--');
    setTxt('pp-long-route', '--');
    setTxt('pp-long-dist', '--');

    if (distanceReady && Number.isFinite(stats.longest.dist)) {
        setTxt('sb-long-route', `${stats.longest.route} (${Math.round(stats.longest.dist)}km)`);
        if (document.getElementById('pp-short-route')) setTxt('pp-short-route', stats.shortest.route);
        if (document.getElementById('pp-short-dist')) setTxt('pp-short-dist', `${Math.round(stats.shortest.dist).toLocaleString()} km`);
        if (document.getElementById('pp-long-route')) setTxt('pp-long-route', stats.longest.route);
        if (document.getElementById('pp-long-dist')) setTxt('pp-long-dist', `${Math.round(stats.longest.dist).toLocaleString()} km`);
    }

    setTxt('pp-dist', totalKm);
    setTxt('pp-earth', distanceReady ? (stats.totalKm / 40075).toFixed(1) : '—');
    setTxt('pp-moon', distanceReady ? (stats.totalKm / 384400).toFixed(2) : '—');

    const eBar = document.getElementById('pp-earth-bar');
    if (eBar) eBar.style.width = `${distanceReady ? Math.min((stats.totalKm / 40075) * 100, 100) : 0}%`;

    const mBar = document.getElementById('pp-moon-bar');
    if (mBar) mBar.style.width = `${distanceReady ? Math.min((stats.totalKm / 384400) * 100, 100) : 0}%`;

    const avg = stats.completedFlights ? (stats.totalHours / stats.completedFlights) : 0;

    const timeMain = document.getElementById('pp-time-main');
    if (timeMain) {
        const totalMinutes = Math.round(stats.totalHours * 60);
        timeMain.innerHTML = `${Math.floor(totalMinutes / 60)}<span class="text-2xl text-gray-500">h</span> ${totalMinutes % 60}<span class="text-2xl text-gray-500">m</span>`;
    }

    setTxt('pp-days', (stats.totalHours / 24).toFixed(1));
    setTxt('pp-avg-time', formatTimeString(avg));
    setTxt('pp-in-air', formatTimeString(stats.totalHours));
    setTxt('pp-total-flights-box', stats.completedFlights);
    setTxt('pp-dom', stats.domCount);
    setTxt('pp-int', stats.intCount);
    setTxt('pp-long', distanceReady ? stats.longCount : '—');

    setTxt('pp-rep-route', stats.repeatedRoutePct);
    setTxt('pp-avg-flights', stats.avgFlightsPerYear);
    setTxt('pp-timezones', stats.timezonesCrossed);
}
function renderFlightList(timeline) {
    document.getElementById('recent-log-count').textContent = timeline.length + ' logs';
    document.getElementById('flight-list').innerHTML = timeline.map((f, i) => {
        const logo = getAirlineLogoUrl(f.airline);
        const display = logo
            ? '<img src="' + logo + '" alt="" loading="lazy" class="w-6 h-6 rounded-full object-contain bg-white/5 p-0.5 shrink-0">'
            : escapeHtml(f.airline);
        const distance = f.distance == null ? '—' : Math.round(f.distance) + ' km';
        return `
            <div class="flight-card bg-white/5 p-3 rounded-xl mb-2 flex items-center gap-3 cursor-pointer" data-route="r-${i}">
                ${display}
                <div class="flex-1 min-w-0">
                    <div class="flex justify-between items-center mb-0.5">
                        <span class="font-bold truncate">${escapeHtml(f.origin_code)} ✈️ ${escapeHtml(f.dest_code)}</span>
                        <div class="flex items-center gap-1 shrink-0 ml-2">
                            <span class="text-[10px] px-2 py-0.5 rounded-full border border-red-500/30 bg-red-500/10 text-red-300 font-bold mr-1">ID: ${escapeHtml(f.id)}</span>
                            <span class="text-[10px] px-2 py-0.5 rounded-full border border-white/20 text-gray-300 mr-1">${escapeHtml(f.flight_date?.slice(0, 4))}</span>
                            <button type="button" data-edit-flight="${escapeHtml(f.id)}" aria-label="編輯航班" class="opacity-50 hover:opacity-100 text-xs ml-1">✏️</button>
                            <button type="button" data-delete-flight="${escapeHtml(f.id)}" aria-label="刪除航班" class="opacity-50 hover:opacity-100 text-xs ml-1">🗑️</button>
                        </div>
                    </div>
                    <div class="text-[10px] text-gray-400 truncate">${escapeHtml([f.airline, f.flight_number].filter(Boolean).join(' '))} · ${formatTimeString(f.flight_hours)} · ${distance}</div>
                </div>
            </div>`;
    }).join('');
}

document.getElementById('flight-list').addEventListener('click', event => {
    const edit = event.target.closest('[data-edit-flight]');
    if (edit) return window.editFlight(edit.dataset.editFlight);
    const remove = event.target.closest('[data-delete-flight]');
    if (remove) return window.deleteFlightHandler(remove.dataset.deleteFlight);
    const card = event.target.closest('[data-route]');
    if (card) window.focusFlightRoute(card.dataset.route);
});
