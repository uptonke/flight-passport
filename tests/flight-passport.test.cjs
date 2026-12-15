const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadScripts(filenames, globals = {}) {
    const browser = {
        console,
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        document: { getElementById: () => ({ addEventListener() {} }) },
        ...globals,
    };
    browser.window = browser;
    const context = vm.createContext(browser);
    for (const filename of filenames) {
        const source = path.join(__dirname, '../assets/js', filename);
        vm.runInContext(fs.readFileSync(source, 'utf8'), context, { filename });
    }
    return context;
}

test('calculateStats uses the uploaded distance from the first render and keeps flight rows intact', () => {
    const turf = {
        length: () => 2752,
        distance: () => 2182,
        greatCircle: () => { throw new Error('Uploaded tracks should be used first'); },
    };
    const app = loadScripts(['15-flight-geometry.js', '18-flight-stats.js', '20-analytics-dashboard.js'], { turf, airportDB: {} });
    const flight = {
        id: 1, origin_code: 'TPE', dest_code: 'NRT', flight_date: '2026-01-10',
        route_geojson: { type: 'LineString', coordinates: [[121, 25], [132, 23], [140, 36]] },
    };
    const before = JSON.stringify(flight);
    for (let i = 0; i < 2; i++) {
        const result = app.calculateStats([flight]);
        assert.equal(result.totalKm, 2752);
        assert.equal(result.timeline[0].distance, 2752);
        assert.equal(result.yearlyDist['2026'], 2752);
        assert.equal(JSON.stringify(flight), before);
    }
    const pending = app.calculateStats([{ ...flight, routePending: true }]);
    assert.equal(pending.timeline.length, 1);
    assert.equal(pending.pendingDistances, 1);
    assert.equal(pending.timeline[0].distance, null);
});

test('antimeridian routes keep separate line segments and discard zero-length motion segments', () => {
    const turf = {
        distance: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
        bearing: () => 90,
    };
    const app = loadScripts(['15-flight-geometry.js', '40-map-ui.js'], { turf });
    const parts = app.routeParts({ type: 'LineString', coordinates: [[179, 30], [-179, 32]] });
    assert.equal(JSON.stringify(parts), JSON.stringify([[[179, 30], [180, 31]], [[-180, 31], [-179, 32]]]));
    assert.equal(app.makeRouteFeature(parts).geometry.type, 'MultiLineString');
    assert.equal(app.buildTrajectoryCache(parts).segments.length, 2);

    const boundary = app.routeParts({ type: 'MultiLineString', coordinates: [[[179, 30], [180, 31]], [[-180, 31], [-180, 31], [-178, 32]]] });
    const trajectory = app.buildTrajectoryCache(boundary);
    assert.equal(trajectory.segments.length, 2);
    assert(trajectory.totalDist < 6);
});

test('local airport offsets follow summer time, fractional offsets, and DST ambiguity', () => {
    const app = loadScripts(['50-app-flight-form.js']);
    assert.equal(app.airportUtcOffset('America/New_York', '2026-07-12', '10:00'), -4);
    assert.equal(app.airportUtcOffset('America/New_York', '2026-01-12', '10:00'), -5);
    assert.equal(app.airportUtcOffset('Asia/Kathmandu', '2026-07-12', '10:00'), 5.75);
    assert.equal(app.airportUtcOffset('America/New_York', '2026-11-01', '01:30'), null);
    assert.equal(app.airportUtcOffset('America/New_York', '2026-03-08', '02:30'), null);
    assert.equal(app.calculateFlightHoursWithUtcOffsets({
        flight_date: '2026-02-12', arrival_date: '2026-02-12',
        takeoff_time: '09:00', landing_time: '13:00', origin_utc_offset: 8, dest_utc_offset: 9,
    }), 3);
    assert.equal(app.calculateFlightHoursWithUtcOffsets({
        flight_date: '2026-02-12', arrival_date: '2026-02-11',
        takeoff_time: '06:00', landing_time: '18:00', origin_utc_offset: 14, dest_utc_offset: -10,
    }), 12);
    assert.equal(app.calculateFlightHoursWithUtcOffsets({
        flight_date: '2026-02-12', arrival_date: '2026-02-11',
        takeoff_time: '23:00', landing_time: '18:00', origin_utc_offset: 14, dest_utc_offset: -10,
    }), null);
});

test('metadata pagination continues past the server cap and never requests route geometry', async () => {
    const rows = [{ id: 1 }, { id: 3 }, { id: 4 }];
    const requests = [];
    const supabaseClient = {
        from() {
            let columns;
            let after = 0;
            return {
                select(fields) { columns = fields; return this; },
                order(field) { assert.equal(field, 'id'); return this; },
                limit() { return this; },
                gt(field, id) { assert.equal(field, 'id'); after = id; return this; },
                then(resolve) {
                    requests.push({ columns, after });
                    return resolve({ data: rows.filter(row => row.id > after).slice(0, 1) });
                },
            };
        },
    };
    const app = loadScripts(['10-airports-data.js'], { supabaseClient });
    assert.equal(JSON.stringify(await app.fetchFlights()), JSON.stringify(rows));
    assert.deepEqual(requests.map(r => r.after), [0, 1, 3, 4]);
    assert(requests.every(r => !r.columns.includes('route_geojson')));
});

test('update must confirm a written row and retries only known missing timing columns', async () => {
    const writes = [];
    let next = [{ error: { code: '42703', message: 'column arrival_date does not exist' } }, { data: [{ id: 1 }] }];
    const supabaseClient = {
        from() {
            return {
                update(payload) { writes.push(payload); return this; },
                eq() { return this; },
                async select() { return next.shift(); },
            };
        },
    };
    const app = loadScripts(['10-airports-data.js'], { supabaseClient });
    const saved = await app.saveFlight({ arrival_date: '2026-01-10', dest_utc_offset: 9, airline: 'CI' }, 1);
    assert.equal(saved.flight.id, 1);
    assert.equal(saved.omittedTimingFields[0], 'arrival_date');
    assert.equal(writes[1].dest_utc_offset, 9);
    assert(!('arrival_date' in writes[1]));

    next = [{ data: [] }];
    await assert.rejects(app.saveFlight({ airline: 'CI' }, 1), /未確認航班寫入/);
    next = [{ error: { code: '23514', message: 'dest_utc_offset violates constraint' } }];
    await assert.rejects(app.saveFlight({ dest_utc_offset: 9 }, 1), { code: '23514' });
    assert.equal(writes.length, 4);
});

test('report separates incomplete totals, true zero, and the existing all-flight average', () => {
    const elements = {};
    const app = loadScripts(['18-flight-stats.js', '20-analytics-dashboard.js'], {
        airportDB: {}, isRoutePosition: () => false, currentYearFilter: '2026',
        document: { getElementById: id => elements[id] ??= { style: {}, addEventListener() {} } },
        getFlightRoute: f => ({ distance: f.id === 1 ? 200 : null, parts: [] }),
    });
    assert.equal(app.formatTimeString(null), '未填');
    assert.equal(app.formatTimeString(''), '未填');
    assert.equal(app.formatTimeString(0), '0h 0m');
    const base = { origin_code: 'TPE', dest_code: 'NRT', flight_date: '2026-02-03' };
    const stats = app.calculateStats([{ ...base, id: 1, flight_hours: 12 }, { ...base, id: 2, flight_hours: null }]);
    app.renderDashboard(stats);
    assert.equal(elements['pp-avg-time'].innerText, '6h 0m');
    assert.equal(elements['pp-days-flown'].innerText, 1);
    assert.match(elements['report-scope'].innerText, /2026 年 · 2 班/);
    assert.match(elements['report-coverage'].innerText, /里程 1\/2 班 · 時長 1\/2 班.*全部航班/);
    app.renderDashboard(app.calculateStats([]));
    assert.equal(elements['pp-avg-time'].innerText, '—');
    assert.equal(elements['pp-dist'].innerText, '—');
});

test('search keeps the original route and record identifiers', () => {
    const elements = {};
    const app = loadScripts(['18-flight-stats.js', '20-analytics-dashboard.js'], {
        airlineDB: { CI: 'China Airlines' }, escapeHtml: String,
        document: { getElementById: id => elements[id] ??= { addEventListener() {} } },
    });
    const flight = { id: 42, airline: 'CI', flight_number: '123', origin_code: 'TPE', dest_code: 'NRT' };
    for (const key of ['tpe-nrt', 'china airlines', 'ci 123', 'nrt']) assert.ok(app.matchesFlight(flight, key));
    elements['flight-search'].value = 'CI123';
    app.renderFlightList([{ ...flight, id: 7, flight_number: '222' }, flight]);
    const html = elements['flight-list'].innerHTML;
    assert.match(html, /data-route="r-1"/);
    assert.match(html, /data-edit-flight="42"/);
    assert.doesNotMatch(html, /data-delete-flight="7"/);
});

test('trend summaries handle ties and missing data without Chart.js', () => {
    const app = loadScripts(['30-report-charts.js']);
    assert.match(app.trendSummary(['01:00', '03:00'], [2, 2], '班'), /01:00、03:00 · 2 班/);
    assert.equal(app.trendSummary(['2024'], [null], 'km'), '尚無可統計資料');
});

test('reduced motion defaults to static routes without scheduling frames', () => {
    const app = loadScripts(['40-map-ui.js'], {
        matchMedia: () => ({ matches: true, addEventListener() {} }),
        animationState: { frame: null, planes: [{}] },
        requestAnimationFrame: () => assert.fail('static mode scheduled a frame'),
    });
    app.scheduleRouteAnimation();
});

test('Wrapped uses the dashboard selection and distinguishes tracked and estimated routes', () => {
    const flightsState = [
        { id: 1, flight_date: '2025-03-22', origin_code: 'TPE', dest_code: 'HND' },
        { id: 2, flight_date: '2026-01-01', origin_code: 'HND', dest_code: 'TPE' },
        { id: 3, flight_date: null },
    ];
    const app = loadScripts(['15-flight-geometry.js', '18-flight-stats.js'], {
        flightsState, currentYearFilter: '2026',
        airportDB: { TPE: { coords: [121, 25] }, HND: { coords: [140, 36] } },
        flightTracks: new Map([[1, { type: 'LineString', coordinates: [[121, 25], [140, 36]] }], [2, null]]),
        turf: { length: () => 2200, distance: () => 2100, greatCircle: () => null },
    });
    assert.equal(app.flightYears().join(), '2026,2025');
    const annual = app.flightStatsForSelection();
    assert.equal(annual.completedFlights, 1);
    assert.equal(annual.totalKm, 2100);
    assert.equal(annual.timeline[0].recordedTrack, false);
    app.currentYearFilter = 'ALL';
    const lifetime = app.flightStatsForSelection();
    assert.equal(lifetime.pendingDistances, 1);
    assert.equal(lifetime.completedFlights, 3);
    assert.equal(lifetime.timeline.find(f => f.id === 1).recordedTrack, true);
});

test('Wrapped frames Pacific routes continuously and omits unavailable geometry', () => {
    const app = loadScripts(['wrapped-map.js']);
    assert.equal(app.wrappedProjection([]), null);
    const projection = app.wrappedProjection([{ routeParts: [
        [[179, 30], [180, 31]], [[-180, 31], [-179, 32]],
    ] }]);
    assert.equal(projection.x(180), projection.x(-180));
    assert.equal(projection.x(-179) - projection.x(179), 2);
    assert.equal(projection.viewBox, '177 -34 6 6');
});

test('night globe keeps the Pacific seam in front and skips gaps in uploaded tracks', () => {
    const app = loadScripts(['wrapped-globe.js']);
    const track = app.globeTrack({ routeParts: [
        [[179, 30], [180, 30]], [[-180, 30], [-179, 30]],
    ] });
    const [a,b,c,d] = track.points;
    assert.equal(a.t, 0);
    assert.equal(d.t, 1);
    assert.equal(b.t, c.t);
    assert.equal(c.start, true);
    assert.ok(track.extent < .02);
    const start = app.globeTarget(track, 0);
    const end = app.globeTarget(track, 1);
    assert.ok(end.zoom > start.zoom);
    assert.ok(Math.abs(end.lon - start.lon) < .02);
    const m = app.globeCamera(end.lon, end.lat);
    assert.ok(track.points.every(p => p.x*m[6] + p.y*m[7] + p.z*m[8] > .99));
});

test('display sampling preserves the first and last points without changing source coordinates', () => {
    const app = loadScripts(['wrapped-globe.js']);
    const part = Array.from({ length: 1002 }, (_, i) => [i/100, 30]);
    const before = JSON.stringify(part);
    const { points } = app.globeTrack({ routeParts: [part] });
    assert.ok(points.length <= 451);
    assert.equal(points[0].x, app.globePoint(part[0])[0]);
    assert.equal(points.at(-1).x, app.globePoint(part.at(-1))[0]);
    assert.equal(JSON.stringify(part), before);
});

test('Wrapped stories retain ties and ignore zero arrivals', () => {
    const app = loadScripts(['wrapped.js'], {
        addEventListener() {},
        document: { getElementById: () => ({}), querySelector: () => ({}) },
    });
    assert.equal(app.leaders([['TPE', 0]]).length, 0);
    assert.equal(app.leaders([['TPE', 4], ['TSA', 3], ['HND', 4]]).map(([code]) => code).join(), 'TPE,HND');
});
