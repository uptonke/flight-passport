let lastFlightStats = null;

function triggerReactRender() {
    lastFlightStats = flightStatsForSelection();
    renderFilters();
    renderDashboard(lastFlightStats);
    renderFlightList(lastFlightStats.timeline);
    if (document.getElementById('passportModal').open) renderChartsAndLists(lastFlightStats);
    renderMapFeatures(lastFlightStats);
}

function renderFilters() {
    let html = `
        <button type="button" data-year="ALL" onclick="filterByYear('ALL')" aria-pressed="${currentYearFilter === 'ALL'}" class="year-chip ${currentYearFilter === 'ALL' ? 'year-chip--active' : ''}">
            ALL
        </button>
    `;

    flightYears().forEach(y => {
        html += `
            <button type="button" data-year="${y}" onclick="filterByYear('${y}')" aria-pressed="${currentYearFilter === y}" class="year-chip ${currentYearFilter === y ? 'year-chip--active' : ''}">
                ${y}
            </button>
        `;
    });

    const filters = document.getElementById('year-filters');
    const scrollLeft = filters.scrollLeft;
    const focusedYear = filters.contains(document.activeElement) ? document.activeElement.dataset.year : undefined;
    filters.innerHTML = html;
    filters.scrollLeft = scrollLeft;
    if (focusedYear) {
        [...filters.children].find(button => button.dataset.year === focusedYear)?.focus({ preventScroll: true });
    }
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

    const total = stats.completedFlights;
    const timed = stats.timeline.filter(f => hasDuration(f.flight_hours)).length;
    const measured = total - stats.missingDistances - stats.pendingDistances;
    const distanceReady = !stats.pendingDistances && measured > 0;
    const period = currentYearFilter === 'ALL' ? '全部年份' : currentYearFilter + ' 年';
    setTxt('report-scope', period + ' · ' + total + ' 班');
    const coverage = [
        stats.pendingDistances ? '里程待確認' : '里程 ' + measured + '/' + total + ' 班',
        '時長 ' + timed + '/' + total + ' 班',
    ];
    if (stats.missingDistances) coverage.push('距離僅計已知航段');
    if (timed && timed < total) coverage.push('平均時長以全部航班為分母，未填按 0 計');
    setTxt('report-coverage', total ? coverage.join(' · ') : '此範圍尚無航班');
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
        setTxt('sb-long-route', `${stats.longest.route} (${Math.round(stats.longest.dist).toLocaleString()} km)`);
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
        timeMain.innerHTML = !timed ? '—' : `${Math.floor(totalMinutes / 60)}<span class="text-2xl text-gray-500">h</span> ${totalMinutes % 60}<span class="text-2xl text-gray-500">m</span>`;
    }

    setTxt('pp-days', timed ? (stats.totalHours / 24).toFixed(1) : '—');
    setTxt('pp-avg-time', timed ? formatTimeString(avg) : '—');
    setTxt('pp-days-flown', stats.tripsCount);
    setTxt('pp-total-flights-box', stats.completedFlights);
    setTxt('pp-dom', stats.domCount);
    setTxt('pp-int', stats.intCount);
    setTxt('pp-long', distanceReady ? stats.longCount : '—');

    setTxt('pp-rep-route', stats.repeatedRoutePct);
    setTxt('pp-avg-flights', stats.avgFlightsPerYear);
    setTxt('pp-timezones', stats.timezonesCrossed);
}
function matchesFlight(flight, query) {
    const key = query.toUpperCase().replace(/[\s-]/g, '');
    if (!key) return true;
    return [
        flight.origin_code, flight.dest_code, (flight.origin_code || '') + (flight.dest_code || ''),
        (flight.airline || '') + (flight.flight_number || ''), airlineDB[flight.airline],
    ].some(value => value && String(value).toUpperCase().replace(/[\s-]/g, '').includes(key));
}

const flightSearch = document.getElementById('flight-search');
const searchToggle = document.getElementById('search-toggle');
searchToggle.addEventListener('click', () => {
    const opening = searchToggle.getAttribute('aria-expanded') !== 'true';
    document.getElementById('flight-search-panel').classList.toggle('hidden', !opening);
    searchToggle.setAttribute('aria-expanded', String(opening));
    searchToggle.textContent = opening ? '關閉' : '搜尋';
    if (opening) flightSearch.focus();
    else {
        flightSearch.value = '';
        if (lastFlightStats) renderFlightList(lastFlightStats.timeline);
    }
});
flightSearch.addEventListener('input', () => {
    if (lastFlightStats) renderFlightList(lastFlightStats.timeline);
});

function renderFlightList(timeline) {
    const query = flightSearch.value.trim();
    let matches = 0;
    // Keep timeline indices so search results point to the original map features.
    const cards = timeline.map((f, i) => {
        if (!matchesFlight(f, query)) return '';
        matches++;
        const logo = getAirlineLogoUrl(f.airline);
        const logoImage = logo ? '<img src="' + logo + '" alt="" loading="lazy" onerror="this.remove()">' : '';
        const route = escapeHtml(f.origin_code) + ' ✈ ' + escapeHtml(f.dest_code);
        const caption = escapeHtml([f.airline, f.flight_number].filter(Boolean).join(''));
        const identity = [escapeHtml(f.flight_date), caption, route, 'ID ' + escapeHtml(f.id)].join(' ');
        const distance = f.distance == null ? '—' : Math.round(f.distance).toLocaleString() + ' km';
        const details = [escapeHtml(f.flight_date), formatTimeString(f.flight_hours), distance].filter(Boolean).join(' · ');
        return `
            <article class="flight-card bg-white/5 rounded-xl cursor-pointer" data-route="r-${i}">
                <div class="flight-card-top">
                    <button type="button" class="flight-route-button" aria-label="定位 ${identity}">
                        <span class="flight-airline-logo" aria-hidden="true">${escapeHtml(f.airline?.slice(0, 3) || '✈')}${logoImage}</span>
                        <span class="flight-route-details">
                            <span class="flight-airports">${route}</span>
                            <span class="flight-departure" title="${caption}">${caption}</span>
                        </span>
                    </button>
                    <div class="flight-actions">
                        <button type="button" class="flight-action" data-edit-flight="${escapeHtml(f.id)}" aria-label="編輯航班 ${identity}" title="編輯航班">✏️</button>
                        <button type="button" class="flight-action" data-delete-flight="${escapeHtml(f.id)}" aria-label="刪除航班 ${identity}" title="刪除航班">🗑️</button>
                    </div>
                </div>
                <div class="flight-card-meta">
                    <span>${details}</span>
                    <span class="px-2 py-0.5 rounded-full border border-white/10 bg-white/5">ID ${escapeHtml(f.id)}</span>
                </div>
            </article>`;
    }).reverse().join('');
    document.getElementById('recent-log-count').textContent = (query ? matches + '/' : '') + timeline.length + ' 班';
    const empty = query ? '找不到航班，請更換關鍵字或年份。' : '尚無航班，使用「＋」新增紀錄。';
    document.getElementById('flight-list').innerHTML = cards || '<p class="empty-state-card">' + empty + '</p>';
}

document.getElementById('flight-list').addEventListener('click', event => {
    const edit = event.target.closest('[data-edit-flight]');
    if (edit) return window.editFlight(edit.dataset.editFlight);
    const remove = event.target.closest('[data-delete-flight]');
    if (remove) return window.deleteFlightHandler(remove.dataset.deleteFlight);
    const card = event.target.closest('[data-route]');
    if (card) window.focusFlightRoute(card.dataset.route);
});
