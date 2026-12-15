const byId = id => document.getElementById(id);
const year = byId('year');
const story = document.querySelector('main');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const number = value => Math.round(value).toLocaleString('en-US');
const pair = f => [f.origin_code, f.dest_code].filter(Boolean).join(' → ');
let revision = 0;
let paint;
let airportData;

function notify(message, retry = false) {
    story.hidden = true;
    paint?.dispose();
    paint = null;
    byId('message').textContent = message;
    byId('retry').hidden = !retry;
    byId('notice').hidden = false;
}

async function initApp() {
    notify('正在讀取飛行紀錄…');
    supabaseClient.auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT') location.replace('./');
    });
    try {
        flightsState = await fetchFlights();
        if (!flightsState.length) {
            notify('尚無飛行紀錄，請返回 Flight Passport 新增第一班航班。');
            return;
        }
        year.add(new Option('全部年份', 'ALL'));
        flightYears().forEach(y => year.add(new Option(y + ' 年', y)));
        const plates = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                entry.target.classList.add('ready');
                plates.unobserve(entry.target);
            }
        }, { rootMargin: '100% 0px' });
        plates.observe(byId('distance'));
        plates.observe(document.querySelector('.arrival'));
        airportData = loadGlobalAirports();
        year.hidden = false;
        year.onchange = () => selectPeriod().catch(() => notify('無法整理航線。', true));
        await selectPeriod();
    } catch (error) {
        notify('無法讀取飛行紀錄。', true);
        console.warn(error);
    }
}

async function selectPeriod() {
    const version = ++revision;
    currentYearFilter = year.value;
    notify('正在整理航線…');
    scrollTo(0, 0);
    const [airports, geometry, tracks] = await Promise.allSettled([
        airportData, window.turf || loadScript(TURF_SCRIPT), loadFlightTracks(filteredFlights()),
    ]);
    if (version !== revision) return;
    byId('partial').hidden = !!airports.value && geometry.status === 'fulfilled' && tracks.status === 'fulfilled';
    renderStory(flightStatsForSelection());
}

function renderStory(stats) {
    const { timeline, freq, totalKm, totalHours, tripsCount } = stats;
    const count = timeline.length;
    const period = year.value === 'ALL' ? 'ALL TIME' : year.value;
    const measured = count - stats.missingDistances - stats.pendingDistances;
    const timed = timeline.filter(f => hasDuration(f.flight_hours)).length;
    const dates = timeline.map(f => f.flight_date).filter(Boolean);
    const known = measured > 0 && !stats.pendingDistances;
    const text = (id, value) => { byId(id).textContent = value; };

    text('edition', period + '　/　飛行回顧');
    text('span', [...new Set([dates[0], dates.at(-1)].filter(Boolean))].join('  /  '));
    text('flown', count + ' 班航班' + (tripsCount ? '　/　' + tripsCount + ' 個飛行日' : ''));
    text('km', known ? number(totalKm) + ' km' : stats.pendingDistances ? '里程待確認' : '無可用里程');
    text('total', byId('km').textContent);
    byId('km').classList.toggle('unknown', !known);
    const loops = known && totalKm >= 4007.5 ? '相當於繞赤道 ' + (totalKm / 40075).toFixed(1) + ' 圈' : '';
    text('comparison', [loops, timed && '你在空中度過了 ' + formatTimeString(totalHours)].filter(Boolean).join('\n'));
    text('coverage', `里程 ${measured}/${count} 班　時長 ${timed}/${count} 班，僅計已知資料`);

    const codes = Object.keys(freq.airports);
    const countries = new Set(codes.map(code => airportDB[code]?.country).filter(Boolean));
    const destinations = new Set(timeline.map(f => f.dest_code).filter(Boolean));
    text('network', [
        destinations.size && destinations.size + ' 座抵達機場',
        codes.length && '起降共 ' + codes.length + ' 座機場',
        countries.size && countries.size + ' 個已知國家或地區',
    ].filter(Boolean).join(' · ') || '未記錄機場');

    // Arrivals and total airport movements have different leaders.
    const arrivals = codes.map(code => [code, stats.airportStats[code].arr]);
    const most = leaders(arrivals);
    byId('favorite').hidden = !most.length || most[0][1] < 2;
    if (most.length) {
        const [code, visits] = most[0];
        byId('homeCode').classList.toggle('tied', most.length > 1);
        text('homeCode', most.map(([iata]) => iata).join(' · '));
        text('homeCity', most.length === 1 ? airportDB[code]?.city || '' : '');
        text('visits', most.length > 1 ? '這些機場並列第一，你在每座機場各降落 ' + visits + ' 次。'
            : '在這段期間，你有 ' + visits + ' 班航班降落在這裡。');
    }
    const favorites = leaders(Object.entries(freq.aircrafts));
    text('companion', favorites.length === 1 && favorites[0][1] > 1
        ? '你最常搭乘的機型是 ' + favorites[0][0] + '，一共 ' + favorites[0][1] + ' 班。' : '');

    function ranking(values, label, name) {
        const entries = Object.entries(values).sort((a, b) => b[1] - a[1]);
        if (!entries.length) return '';
        return '<h3>' + label + '</h3>' + entries.slice(0, 5).map(([code, n]) =>
            `<div class="rank"><b>${escapeHtml(code)}</b><span>${escapeHtml(name?.(code))}</span><b>${n}</b></div>`
        ).join('');
    }
    byId('airports').innerHTML = ranking(freq.airports, '常用機場 · 起降次數', code => airportDB[code]?.city);
    byId('rankings').innerHTML = ranking(freq.airlines, '航空公司 · 班次', code => airlineDB[code])
        + ranking(freq.aircrafts, '機型 · 班次');
    byId('fleet').hidden = !byId('rankings').childElementCount;
    const longest = timeline.find(f => f.distance === stats.longest.dist);
    text('longest', known && count > 1 && longest?.origin_code && longest.dest_code
        ? pair(longest) : '');
    if (longest) {
        text('longestDetail', [longest.flight_date, number(longest.distance) + ' km',
            hasDuration(longest.flight_hours) && formatTimeString(longest.flight_hours)].filter(Boolean).join(' · '));
    }
    renderJournal(timeline);
    byId('highlight').hidden = !byId('longest').textContent;
    const km = known && (measured < count ? '已知 ' : '') + number(totalKm) + ' km';
    const hours = timed && (timed < count ? '已知 ' : '') + formatTimeString(totalHours);
    text('summary', [year.selectedOptions[0].text, count + ' 班', km, hours].filter(Boolean).join(' · '));

    byId('notice').hidden = true;
    story.hidden = false;
    const mapped = timeline.filter(f => f.routeParts.length);
    text('mapped', `可繪製 ${mapped.length} / ${count} 班`);
    byId('routes').hidden = !mapped.length;
    const replayIndex = mapped.indexOf(longest);
    byId('revisit').hidden = replayIndex < 0;
    paint = createScenes(mapped, known ? totalKm : null);
    byId('revisit').onclick = () => paint.revisit(replayIndex);
    preparePass({ period, count, km, hours, airports: codes.length, tripsCount });
    paint();
}

function leaders(entries) {
    const max = entries.reduce((best, [, n]) => Math.max(best, n), 0);
    return entries.filter(([, n]) => n > 0 && n === max);
}

function renderJournal(flights) {
    const list = byId('history');
    list.replaceChildren();
    let offset = 0;
    function next() {
        const rows = flights.slice(offset, offset + 8);
        list.insertAdjacentHTML('beforeend', rows.map(f => {
            const detail = [(f.airline || '') + (f.flight_number || ''), f.aircraft_type].filter(Boolean).join(' · ');
            return `<li><time>${escapeHtml(f.flight_date)}</time><b>${escapeHtml(pair(f))}</b>
                <span>${escapeHtml(detail)}</span><span>${f.distance == null ? '' : number(f.distance) + ' km'}</span></li>`;
        }).join(''));
        offset += rows.length;
        byId('more').hidden = offset === flights.length;
    }
    byId('more').onclick = next;
    next();
}

function createScenes(flights, distance) {
    const range = byId('replay');
    const chart = byId('chart');
    chart.replaceChildren();
    chart.style.display = '';
    byId('globe').hidden = true;
    const flat = drawReplay(chart, flights);
    const draw = flat && globeReplay(flights, flat);
    const routes = byId('routes');
    range.max = flights.length;
    byId('controls').hidden = flights.length < 2;
    let selected = -1;
    let lastProgress, lastWidth, lastHeight, lastLift, counterFrame, started;
    function show(index, fraction) {
        draw.trace(index, fraction);
        if (selected === index) return;
        selected = index;
        const f = flights[index];
        range.value = index + 1;
        byId('previous').disabled = index === 0;
        byId('next').disabled = index === flights.length - 1;
        const detail = [f.flight_date, f.recordedTrack ? '紀錄航跡' : '估算航線', number(f.distance) + ' km'];
        byId('pair').textContent = pair(f);
        const from = airportDB[f.origin_code]?.city, to = airportDB[f.dest_code]?.city;
        byId('cities').textContent = from && to ? from + ' → ' + to : '';
        byId('detail').textContent = detail.filter(Boolean).join(' · ');
        byId('sequence').textContent = (index + 1) + ' / ' + flights.length;
        range.setAttribute('aria-valuetext', [pair(f), ...detail].join(' '));
    }
    byId('previous').onclick = () => show(selected - 1, 1);
    byId('next').onclick = () => show(selected + 1, 1);
    range.oninput = () => show(Number(range.value) - 1, 1);

    const clamp = n => Math.min(1, Math.max(0, n));
    const cover = document.querySelector('.cover');
    const atlas = document.querySelector('.atlas');
    const km = byId('km');
    const header = document.querySelector('header');
    const departureScene = byId('departure');
    const mileage = byId('distance');
    const stage = mileage.querySelector('.mileage');
    const arc = byId('arc');
    // Finish the count even if the reader stops scrolling in this chapter.
    function count(now) {
        const fraction = motion.matches ? 1 : clamp((now - started) / 1050);
        const progress = 1 - (1 - fraction) ** 3;
        km.textContent = number(distance * progress) + ' km';
        arc.style.strokeDashoffset = 1 - progress;
        stage.style.setProperty('--progress', progress);
        if (fraction < 1) counterFrame = requestAnimationFrame(count);
        else {
            stage.classList.remove('counting');
            counterFrame = null;
        }
    }
    function update() {
        const departure = departureScene.getBoundingClientRect();
        const mapBox = routes.getBoundingClientRect();
        const height = atlas.offsetHeight;
        const travel = mapBox.height - height;
        const top = header.offsetHeight;
        const distanceBox = mileage.getBoundingClientRect();

        const progress = motion.matches || travel < 1 ? 1 : clamp((top - mapBox.top) / travel);
        const runway = departure.height - cover.offsetHeight;
        const lift = motion.matches || runway < 1 ? 0 : clamp((top - departure.top) / runway);
        if (lift !== lastLift) {
            cover.style.setProperty('--lift', lift);
            lastLift = lift;
        }
        if (draw && (lastWidth !== innerWidth || lastHeight !== innerHeight)) {
            draw.resize();
            lastWidth = innerWidth;
            lastHeight = innerHeight;
        }
        if (draw && progress !== lastProgress) {
            lastProgress = progress;
            const position = .25 + (flights.length - .25) * progress;
            const index = Math.min(flights.length - 1, Math.floor(position));
            show(index, position - index);
        }
        if (motion.matches && counterFrame) {
            cancelAnimationFrame(counterFrame);
            count(performance.now());
        }
        if (distance && started == null && (motion.matches || distanceBox.top < innerHeight * .7)) {
            started = performance.now();
            if (!motion.matches && distanceBox.bottom > top) {
                stage.classList.add('counting');
                count(started);
            }
        }
    }
    // A change to sticky travel can precede the media-query change event.
    const layout = new ResizeObserver(update);
    layout.observe(routes);
    update.dispose = () => {
        layout.disconnect();
        draw?.dispose();
        cancelAnimationFrame(counterFrame);
        stage.classList.remove('counting');
        stage.style.removeProperty('--progress');
        arc.style.strokeDashoffset = 0;
    };
    update.revisit = index => {
        const travel = routes.offsetHeight - atlas.offsetHeight;
        const p = (index + .95 - .25) / (flights.length - .25);
        scrollTo(0, routes.offsetTop - header.offsetHeight + travel * p);
        update();
        show(index, 1);
        range.focus({ preventScroll: true });
    };
    return update;
}

let frame;
function schedulePaint() {
    if (frame || !paint) return;
    frame = requestAnimationFrame(() => {
        frame = null;
        paint?.();
    });
}
addEventListener('scroll', () => { if (!motion.matches) schedulePaint(); }, { passive: true });
addEventListener('resize', schedulePaint);
motion.addEventListener('change', () => paint?.());
addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
});
byId('reload').onclick = byId('retry').onclick = () => location.reload();
