const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadScripts(filenames, globals = {}) {
    const browser = {
        console,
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
    const app = loadScripts(['15-flight-geometry.js', '20-analytics-dashboard.js'], { turf, airportDB: {} });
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
