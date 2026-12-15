const TURF_SCRIPT = 'https://unpkg.com/@turf/turf@6.5.0/turf.min.js';
let airportDataReady = null;
let airportDictionaryReady = false;
let flightReadVersion = 0;
let flightViewVersion = 0;

function initApp() {
    if (isAppInitialized) return;
    isAppInitialized = true;
    document.getElementById('ui-header').classList.remove('opacity-0');
    document.getElementById('main-dashboard').classList.remove('opacity-0', 'translate-y-10');
    airportDataReady = loadGlobalAirports().then(() => { airportDictionaryReady = true; });
    void initializeMap();
    void reloadFlights();
}

function setDatabaseStatus(message, failed = false) {
    const status = document.getElementById('db-status');
    status.textContent = message;
    status.classList.toggle('text-red-300', failed);
    document.getElementById('retry-flights').classList.toggle('hidden', !failed);
}

async function reloadFlights({ preserveTracks = false, message = '系統上線 Online' } = {}) {
    const version = ++flightReadVersion;
    setDatabaseStatus('載入航班中…');
    try {
        const flights = await fetchFlights();
        if (version !== flightReadVersion) return;
        if (!preserveTracks) {
            trackRequests.clear();
            flightTracks.clear();
        }
        flightsState = flights;
        setDatabaseStatus(message);
        void refreshFlightView();
    } catch (error) {
        if (version !== flightReadVersion) return;
        setDatabaseStatus('航班讀取失敗', true);
        console.warn('航班讀取失敗', error);
    }
}

function setRouteStatus(message, failed = false) {
    const status = document.getElementById('route-status');
    status.textContent = message;
    status.classList.toggle('hidden', !message);
    document.getElementById('retry-tracks').classList.toggle('hidden', !failed);
}

async function refreshFlightView() {
    const version = ++flightViewVersion;
    const flights = filteredFlights();
    triggerReactRender();
    if (!flights.length) {
        setRouteStatus('');
        return;
    }

    try {
        if (lastFlightStats.pendingDistances || !airportDictionaryReady) {
            setRouteStatus('載入軌跡與里程中…');
            await Promise.all([
                airportDataReady,
                window.turf ? Promise.resolve() : loadScript(TURF_SCRIPT),
                loadFlightTracks(flights),
            ]);
            if (version !== flightViewVersion) return;
            triggerReactRender();
        }
        const missing = lastFlightStats.missingDistances;
        setRouteStatus(missing ? '有 ' + missing + ' 筆航班缺少可計算里程的座標。' : '');
    } catch (error) {
        if (version !== flightViewVersion) return;
        triggerReactRender();
        setRouteStatus('軌跡或里程載入失敗', true);
        console.warn('軌跡或里程載入失敗', error);
    }
}

window.toggleModal = function (id) {
    const modal = document.getElementById(id);
    if (id === 'addFlightModal' && document.getElementById('submitBtn').disabled) return;
    if (modal.open) {
        modal.close();
        return;
    }
    modal.showModal();
    if (id === 'passportModal') {
        if (lastFlightStats) renderChartsAndLists(lastFlightStats);
        void loadPassportCharts();
    }
};

document.getElementById('addFlightModal').addEventListener('cancel', event => {
    if (document.getElementById('submitBtn').disabled) event.preventDefault();
});

const timingControls = {
    flight_date: 'inp-date', arrival_date: 'inp-arrival-date',
    takeoff_time: 'inp-takeoff', landing_time: 'inp-landing',
    origin_code: 'inp-origin', dest_code: 'inp-dest',
    origin_utc_offset: 'inp-origin-utc-offset', dest_utc_offset: 'inp-dest-utc-offset',
};
const detailControls = {
    airline: 'inp-airline', flight_number: 'inp-flight-number', aircraft_type: 'inp-type',
    seat: 'inp-seat', seat_class: 'inp-seat-class', seat_type: 'inp-seat-type',
};
const timingSides = [
    { airport: 'origin_code', date: 'flight_date', time: 'takeoff_time', offset: 'origin_utc_offset' },
    { airport: 'dest_code', date: 'arrival_date', time: 'landing_time', offset: 'dest_utc_offset' },
];
let openedTiming = null;
let arrivalDateEdited = false;

function readInputs(controls) {
    return Object.fromEntries(Object.entries(controls).map(([field, id]) => {
        const value = document.getElementById(id).value.trim();
        return [field, value || null];
    }));
}

function localClockTimestamp(date, time) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(time || '')) return null;
    const [hour, minute, second = 0] = time.split(':').map(Number);
    if (hour >= 24 || minute >= 60 || second >= 60) return null;
    const instant = Date.parse(date + 'T' + time + 'Z');
    return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === date ? instant : null;
}

function airportUtcOffset(zone, date, time) {
    const labelTime = localClockTimestamp(date, time || '12:00');
    if (!zone || labelTime === null) return null;
    try {
        const formatter = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'shortOffset' });
        const offsetAt = instant => {
            const zoneName = formatter.formatToParts(new Date(instant)).find(part => part.type === 'timeZoneName')?.value;
            if (zoneName === 'GMT') return 0;
            const match = zoneName?.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
            return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) + Number(match[3] || 0) / 60) : null;
        };
        const offsets = new Set([-86400000, 0, 86400000].map(delta => offsetAt(labelTime + delta)));
        const matches = [...offsets].filter(offset => offset !== null && offsetAt(labelTime - offset * 3600000) === offset);
        return matches.length === 1 ? matches[0] : null;
    } catch (error) {
        return null;
    }
}

function updateAutomaticOffsets() {
    const time = readInputs(timingControls);
    for (const side of timingSides) {
        const input = document.getElementById(timingControls[side.offset]);
        if (input.dataset.manual === '1') continue;
        if (openedTiming && [side.airport, side.date, side.time].every(field => time[field] === openedTiming[field])) {
            input.value = openedTiming[side.offset] ?? '';
            continue;
        }
        const code = time[side.airport]?.toUpperCase();
        input.value = airportUtcOffset(airportDB[code]?.tz, time[side.date], time[side.time]) ?? '';
    }
}

function normalizeUtcOffset(value) {
    if (value == null || value === '') return null;
    const offset = Number(value);
    return Number.isFinite(offset) && offset >= -12 && offset <= 14 ? offset : null;
}

function calculateFlightHoursWithUtcOffsets(timing) {
    const departure = localClockTimestamp(timing.flight_date, timing.takeoff_time);
    const arrival = localClockTimestamp(timing.arrival_date, timing.landing_time);
    const originOffset = normalizeUtcOffset(timing.origin_utc_offset);
    const destOffset = normalizeUtcOffset(timing.dest_utc_offset);
    if (departure === null || arrival === null || originOffset === null || destOffset === null) return null;
    const hours = (arrival - departure) / 3600000 + originOffset - destOffset;
    return hours > 0 && hours <= 48 ? Number(hours.toFixed(1)) : null;
}

function estimateFlightHoursByDistance(originCode, destCode) {
    const from = airportDB[originCode]?.coords;
    const to = airportDB[destCode]?.coords;
    if (!isRoutePosition(from) || !isRoutePosition(to)) return null;
    const rad = Math.PI / 180;
    const latitude = Math.sin((to[1] - from[1]) * rad / 2) ** 2;
    const longitude = Math.sin((to[0] - from[0]) * rad / 2) ** 2;
    const chord = latitude + Math.cos(from[1] * rad) * Math.cos(to[1] * rad) * longitude;
    const distance = 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, chord))));
    return Number((distance / 850 + 0.5).toFixed(1));
}

for (const [field, id] of Object.entries(timingControls)) {
    document.getElementById(id).addEventListener('input', event => {
        if (field === 'arrival_date') arrivalDateEdited = true;
        if (field.endsWith('_offset')) event.target.dataset.manual = event.target.value === '' ? '0' : '1';
        if (field === 'flight_date' && !arrivalDateEdited) {
            document.getElementById('inp-arrival-date').value = event.target.value;
        }
        updateAutomaticOffsets();
    });
}

const quickInput = document.getElementById('inp-flight-quick');
quickInput.addEventListener('input', () => {
    const value = quickInput.value.toUpperCase().replace(/[\s-]/g, '');
    const match = value.match(/^([A-Z]{3}|[A-Z][A-Z0-9]|[0-9][A-Z])([0-9]{1,4}[A-Z]?)$/);
    if (!match) return;
    document.getElementById('inp-airline').value = match[1];
    document.getElementById('inp-flight-number').value = match[2];
});

function showFlightError(message) {
    const error = document.getElementById('flight-save-error');
    error.textContent = message;
    error.classList.toggle('hidden', !message);
}

function openFlightForm(flight) {
    const modal = document.getElementById('addFlightModal');
    document.getElementById('flightForm').reset();
    editingFlightId = flight?.id ?? null;
    arrivalDateEdited = Boolean(flight?.arrival_date);
    for (const [field, id] of Object.entries({ ...timingControls, ...detailControls })) {
        document.getElementById(id).value = flight?.[field] ?? '';
    }
    for (const { offset } of timingSides) document.getElementById(timingControls[offset]).dataset.manual = '0';
    openedTiming = flight ? readInputs(timingControls) : null;
    document.getElementById('inp-exit-row').checked = flight?.is_exit_row === true;
    quickInput.value = flight ? (flight.airline || '') + (flight.flight_number || '') : '';
    document.getElementById('csv-flight-id').value = flight?.id ?? '';
    document.getElementById('track-engineering-panel').open = false;
    document.getElementById('flight-advanced-fields').open = false;
    document.getElementById('submitBtn').textContent = flight ? '更新 Update' : '儲存 Save';
    document.getElementById('flight-form-title').textContent = flight ? '編輯航班 Edit Flight' : '新增航班 Add Flight';
    showFlightError('');
    hideAirportMenus();
    modal.showModal();
    modal.querySelector('.modal-panel').scrollTop = 0;
}

window.openAddModal = () => openFlightForm(null);
window.editFlight = id => {
    const flight = flightsState.find(row => String(row.id) === String(id));
    if (flight) openFlightForm(flight);
};

window.deleteFlightHandler = async id => {
    if (!confirm('確定要刪除這筆航班紀錄嗎？此動作無法復原。')) return;
    try {
        await deleteFlight(id);
        flightsState = flightsState.filter(flight => String(flight.id) !== String(id));
        void refreshFlightView();
        await reloadFlights({ preserveTracks: true, message: '航班已刪除' });
    } catch (error) {
        alert('刪除失敗：' + error.message);
    }
};

window.submitFlight = async event => {
    event.preventDefault();
    const button = document.getElementById('submitBtn');
    const close = document.getElementById('close-flight-modal');
    if (button.disabled) return;

    showFlightError('');
    updateAutomaticOffsets();
    const timing = readInputs(timingControls);
    const original = openedTiming;
    const timingChanged = !original || Object.keys(timing).some(field => timing[field] !== original[field]);
    const payload = readInputs(detailControls);
    payload.seat = payload.seat?.toUpperCase() ?? null;
    payload.is_exit_row = document.getElementById('inp-exit-row').checked;
    if (timingChanged) {
        timing.origin_code = timing.origin_code?.toUpperCase();
        timing.dest_code = timing.dest_code?.toUpperCase();
        if (!airportDB[timing.origin_code] || !airportDB[timing.dest_code]) return showFlightError('找不到機場代碼。');
        timing.origin_utc_offset = normalizeUtcOffset(timing.origin_utc_offset);
        timing.dest_utc_offset = normalizeUtcOffset(timing.dest_utc_offset);
        if (timing.takeoff_time && timing.landing_time) {
            if (!timing.arrival_date) return showFlightError('請填寫抵達地的當地日期。');
            if (timing.origin_utc_offset === null || timing.dest_utc_offset === null) {
                return showFlightError('請確認並填寫起降時差。遇到夏令時間切換時，請以當地實際時差為準。');
            }
            const hours = calculateFlightHoursWithUtcOffsets(timing);
            if (hours === null) return showFlightError('請檢查起降日期、時間和 UTC 時差。');
            payload.flight_hours = hours;
        } else {
            payload.flight_hours = estimateFlightHoursByDistance(timing.origin_code, timing.dest_code);
        }
        Object.assign(payload, timing);
    }

    const id = editingFlightId;
    const label = button.textContent;
    button.disabled = true;
    close.disabled = true;
    button.textContent = '處理中…';
    try {
        const { flight, omittedTimingFields } = await saveFlight(payload, id);
        flightsState = id == null
            ? [...flightsState, flight]
            : flightsState.map(row => row.id === flight.id ? flight : row);
        document.getElementById('addFlightModal').close();
        void refreshFlightView();
        const message = omittedTimingFields.length ? '航班已儲存，部分時區欄位未支援' : '航班已儲存';
        await reloadFlights({ preserveTracks: true, message });
    } catch (error) {
        showFlightError('儲存失敗：' + error.message);
    } finally {
        button.disabled = false;
        close.disabled = false;
        button.textContent = label;
    }
};

window.exportCSV = function () {
    if (!flightsState.length) return alert('尚無資料');
    const headers = ['flight_date', 'arrival_date', 'origin_code', 'dest_code', 'origin_utc_offset', 'dest_utc_offset', 'airline', 'flight_number',
        'aircraft_type', 'takeoff_time', 'landing_time', 'flight_hours', 'seat_class', 'seat_type', 'seat', 'is_exit_row'];
    const rows = flightsState.map(f => headers.map(h => '"' + String(f[h] ?? '').replace(/"/g, '""') + '"').join(','));
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'flights.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
};

window.importCSV = function (event) {
    if (event.target.files[0]) alert('匯入功能尚未實作');
};
