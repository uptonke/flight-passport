const manualAirportOverrides = { 'TPE': { city: '桃園 Taipei' }, 'TSA': { city: '松山 Taipei' }, 
    'HND': { city: '東京羽田 Tokyo' }, 'NRT': { city: '東京成田 Tokyo' }, 'KIX': { city: '大阪 Osaka' },
    'OKA': { city: '沖繩 Okinawa' }, 'CTS': { city: '札幌 Sapporo' }, 'KMJ': { city: '熊本 Kumamoto' }, 'FUK': { city: '福岡 Fukuoka' },
    'PEK': { city: '北京首都 Beijing' }, 'PVG': { city: '上海浦東 Shanghai' }, 'SHA': { city: '上海虹橋 Shanghai' },
    'HGH': { city: '杭州 Hangzhou' },
    'TFU': { coords: [104.441284, 30.31252], name: 'Chengdu Tianfu International Airport', city: '成都天府 Chengdu', country: 'China', tz: 'Asia/Shanghai' },
    'CTU': { city: '成都雙流 Chengdu' }, 'XIY': { city: '西安 Xi an' },
    'SZX': { coords: [113.8115, 22.6393], city: '深圳 Shenzhen' }, 'LJG': { coords: [100.2464, 26.6714], city: '麗江 Lijiang' },
    'SIN': { city: '新加坡 Singapore' }, 'HKT': { city: '普吉島 Phuket' }, 'PEN': { city: '檳城 Penang' },
    'BKK': { city: '曼谷 Bangkok' }, 'DMK': { city: '曼谷廊曼 Bangkok' }, 'KUL': { city: '吉隆坡 Kuala Lumpur' },
    'CGK': { city: '雅加達 Jakarta' }, 'MNL': { city: '馬尼拉 Manila' }, 'HKG': { city: '香港 Hong Kong' },
    'MFM': { city: '澳門 Macau' }, 'ICN': { city: '首爾 Seoul' }, 'GMP': { city: '首爾 Seoul' },
    'LGW': { city: '倫敦 London' }, 'FCO': { city: '羅馬 Rome' }, 'BCN': { city: '巴塞羅那 Barcelona' },
    'LIS': { city: '里斯本 Lisbon' }, 'PRG': { city: '布拉格 Prague' }, 'ORY': { city: '巴黎 Paris' },
    'CDG': { city: '巴黎 Paris' }, 'SVQ': { city: '塞維利亞 Seville' },
    'IST': { city: '伊斯坦堡 Istanbul' }, 'CAI': { city: '開羅 Cairo' }, 'DXB': { city: '杜拜 Dubai' },
    'AUH': { city: '阿布達比 Abu Dhabi' }, 'ABU': { city: '阿布達比 Abu Dhabi' }, 'DOH': { city: '杜哈 Doha' },
    'JFK': { city: '紐約 New York' }, 'LAX': { city: '洛杉磯 Los Angeles' }, 'LAS': { city: '拉斯維加斯 Las Vegas' },
    'IAD': { city: '華盛頓 Washington' }, 'SFO': { city: '舊金山 San Francisco' }, 'DEL': { city: '新德里 New Delhi' },
    'CMB': { city: '科倫坡 Colombo'}
};

function applyManualAirportOverrides() {
    Object.keys(manualAirportOverrides).forEach(code => {
        airportDB[code] = { ...(airportDB[code] || {}), ...manualAirportOverrides[code] };
    });
}

async function loadGlobalAirports() {
    const key = 'airportDB_cache_v2';
    try {
        const cached = JSON.parse(localStorage.getItem(key));
        if (cached && typeof cached === 'object' && !Array.isArray(cached)) {
            airportDB = cached;
            applyManualAirportOverrides();
            renderAirportOptions();
            return true;
        }
    } catch (error) {
        console.warn('機場快取無法讀取', error);
    }

    try {
        const res = await fetch('https://gist.githubusercontent.com/tdreyno/4278655/raw/7b0762c09b519f40397e4c3e100b097d861f5588/airports.json', { signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error('機場字典載入失敗');
        const data = await res.json();
        for (const a of data) {
            if (!/^[A-Z0-9]{3}$/i.test(a.code)) continue;
            airportDB[a.code.toUpperCase()] = { coords: [parseFloat(a.lon), parseFloat(a.lat)], name: a.name, city: a.city, country: a.country, tz: a.tz };
        }
        localStorage.setItem(key, JSON.stringify(airportDB));
    } catch (error) {
        console.warn('機場字典或快取無法更新', error);
        try { airportDB = { ...JSON.parse(localStorage.getItem('airportDB_cache_v1')), ...airportDB }; }
        catch (cacheError) { console.warn('舊機場快取無法讀取', cacheError); }
    }
    const available = Object.keys(airportDB).length > 0;
    applyManualAirportOverrides();
    renderAirportOptions();
    return available;
}

function getAirportSearchItems() {
    return Object.keys(airportDB)
        .sort()
        .map(code => ({ code, ...airportDB[code] }));
}

function renderAirportOptions() {
    const datalist = document.getElementById('iata-list');
    if (!datalist) return;

    let options = '';
    for (let code in airportDB) {
        const airport = airportDB[code];
        options += `<option value="${escapeHtml(code)}">${escapeHtml(airport.name)} (${escapeHtml(airport.city)})</option>`;
    }
    datalist.innerHTML = options;
    setupAirportMenus();
}

function filterAirportItems(query, limit = 30) {
    const q = (query || '').trim().toUpperCase();
    const items = getAirportSearchItems();

    if (!q) {
        const preferredCodes = ['TPE', 'TSA', 'HND', 'NRT', 'KIX', 'ICN', 'HKG', 'BKK', 'SIN', 'KUL', 'BCN', 'ORY', 'CDG', 'FCO', 'DXB', 'LAX', 'JFK'];
        const preferred = preferredCodes.filter(code => airportDB[code]).map(code => ({ code, ...airportDB[code] }));
        return preferred.slice(0, limit);
    }

    return items
        .filter(a => {
            const haystack = `${a.code} ${a.name || ''} ${a.city || ''} ${a.country || ''}`.toUpperCase();
            return haystack.includes(q);
        })
        .sort((a, b) => {
            const aCode = a.code.startsWith(q) ? 0 : 1;
            const bCode = b.code.startsWith(q) ? 0 : 1;
            if (aCode !== bCode) return aCode - bCode;
            return a.code.localeCompare(b.code);
        })
        .slice(0, limit);
}

function showAirportMenu(inputId, menuId) {
    const input = document.getElementById(inputId);
    const menu = document.getElementById(menuId);
    if (!input || !menu) return;

    const items = filterAirportItems(input.value);
    if (!items.length) {
        menu.innerHTML = '<div class="px-3 py-2 text-xs text-gray-500">找不到機場代碼</div>';
    } else {
        menu.innerHTML = items.map(a => `
            <button type="button" class="airport-menu-item w-full min-h-11 text-left px-3 py-2 hover:bg-sky-500/20 border-b border-white/5 last:border-b-0" data-code="${escapeHtml(a.code)}">
                <div class="text-sm font-black tracking-widest text-white">${escapeHtml(a.code)}</div>
                <div class="text-xs text-gray-400 truncate">${escapeHtml([a.name, a.city, a.country].filter(Boolean).join(' · '))}</div>
            </button>
        `).join('');
    }

    document.querySelectorAll('.airport-menu').forEach(el => {
        if (el.id !== menuId) el.classList.add('hidden');
    });
    menu.classList.remove('hidden');
}

function hideAirportMenus() {
    document.querySelectorAll('.airport-menu').forEach(el => el.classList.add('hidden'));
}

function bindAirportMenu(inputId, menuId) {
    const input = document.getElementById(inputId);
    const menu = document.getElementById(menuId);
    if (!input || !menu || input.dataset.airportMenuBound === '1') return;

    input.dataset.airportMenuBound = '1';

    input.addEventListener('focus', () => showAirportMenu(inputId, menuId));
    input.addEventListener('input', () => {
        input.value = input.value.toUpperCase();
        showAirportMenu(inputId, menuId);
    });

    menu.addEventListener('pointerdown', (event) => {
        const item = event.target.closest('.airport-menu-item');
        if (!item) return;
        event.preventDefault();
        input.value = item.dataset.code;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        hideAirportMenus();
    });
}

function setupAirportMenus() {
    bindAirportMenu('inp-origin', 'origin-airport-menu');
    bindAirportMenu('inp-dest', 'dest-airport-menu');

    document.querySelectorAll('.airport-menu-toggle').forEach(btn => {
        if (btn.dataset.airportMenuToggleBound === '1') return;
        btn.dataset.airportMenuToggleBound = '1';
        btn.addEventListener('click', (event) => {
            event.preventDefault();
            const inputId = btn.dataset.targetInput;
            const menuId = btn.dataset.targetMenu;
            const menu = document.getElementById(menuId);
            if (!menu) return;
            if (menu.classList.contains('hidden')) showAirportMenu(inputId, menuId);
            else hideAirportMenus();
            document.getElementById(inputId)?.focus();
        });
    });

    if (!document.body.dataset.airportMenuOutsideBound) {
        document.body.dataset.airportMenuOutsideBound = '1';
        document.addEventListener('pointerdown', (event) => {
            if (event.target.closest('.airport-menu') || event.target.closest('.airport-menu-toggle') || event.target.closest('#inp-origin') || event.target.closest('#inp-dest')) return;
            hideAirportMenus();
        });
    }
}

const FLIGHT_PAGE_SIZE = 200;
const FLIGHT_TRACK_BATCH_SIZE = 12;
const flightFields = ['id', 'flight_date', 'origin_code', 'dest_code', 'airline', 'flight_number',
    'aircraft_type', 'takeoff_time', 'landing_time', 'flight_hours', 'seat_class', 'seat_type', 'seat', 'is_exit_row'];
const optionalTimingFields = ['arrival_date', 'origin_utc_offset', 'dest_utc_offset'];
const missingTimingFields = new Set();
const flightTracks = new Map();
const trackRequests = new Map();
let trackBatchQueue = Promise.resolve();

function flightSelection() {
    return [...flightFields, ...optionalTimingFields.filter(field => !missingTimingFields.has(field))].join(',');
}

function rememberMissingTimingField(error) {
    if (!['42703', 'PGRST204'].includes(error?.code)) return false;
    const message = String(error.message).toLowerCase();
    const field = optionalTimingFields.find(key => !missingTimingFields.has(key) && message.includes(key));
    if (field) missingTimingFields.add(field);
    return Boolean(field);
}

async function fetchFlights() {
    const flights = [];
    let afterId = null;
    while (true) {
        let query = supabaseClient.from('flights').select(flightSelection()).order('id').limit(FLIGHT_PAGE_SIZE);
        if (afterId !== null) query = query.gt('id', afterId);
        const { data, error } = await query;
        if (error) {
            if (rememberMissingTimingField(error)) continue;
            throw error;
        }
        if (!data.length) return flights;
        flights.push(...data);
        afterId = data.at(-1).id;
    }
}

async function readFlightTrackBatch(ids) {
    const tracks = new Map();
    let remaining = ids;
    while (remaining.length) {
        const { data, error } = await supabaseClient.from('flights').select('id,route_geojson').in('id', remaining);
        if (error) throw error;
        if (!data.length) break;
        for (const row of data) tracks.set(row.id, row.route_geojson);
        remaining = remaining.filter(id => !tracks.has(id));
    }
    return tracks;
}

async function loadFlightTracks(flights) {
    const ids = flights.map(f => f.id);
    const pending = ids.filter(id => !flightTracks.has(id) && !trackRequests.has(id));
    const existing = new Set(ids.map(id => trackRequests.get(id)).filter(Boolean));
    for (let start = 0; start < pending.length; start += FLIGHT_TRACK_BATCH_SIZE) {
        const batch = pending.slice(start, start + FLIGHT_TRACK_BATCH_SIZE);
        const request = trackBatchQueue.then(() => readFlightTrackBatch(batch.filter(id => trackRequests.get(id) === request))).then(tracks => {
            for (const id of batch) {
                if (trackRequests.get(id) === request) flightTracks.set(id, tracks.get(id) ?? null);
            }
        }).finally(() => {
            for (const id of batch) {
                if (trackRequests.get(id) === request) trackRequests.delete(id);
            }
        });
        trackBatchQueue = request.catch(() => {});
        for (const id of batch) trackRequests.set(id, request);
        existing.add(request);
    }
    const results = await Promise.allSettled(existing);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
}

async function saveFlight(payload, id = null) {
    while (true) {
        const supportedPayload = Object.fromEntries(Object.entries(payload).filter(([field]) => !missingTimingFields.has(field)));
        const table = supabaseClient.from('flights');
        const mutation = id == null ? table.insert([supportedPayload]) : table.update(supportedPayload).eq('id', id);
        const { data, error } = await mutation.select(flightSelection());
        if (error) {
            if (rememberMissingTimingField(error)) continue;
            throw error;
        }
        if (data?.length !== 1) throw new Error('未確認航班寫入，請重新載入後再試。');
        return {
            flight: data[0],
            omittedTimingFields: [...missingTimingFields].filter(field => payload[field] != null),
        };
    }
}

async function deleteFlight(id) {
    const { data, error } = await supabaseClient.from('flights').delete().eq('id', id).select('id');
    if (error) throw error;
    if (data?.length !== 1) throw new Error('未確認航班刪除，請重新載入後再試。');
    trackRequests.delete(data[0].id);
    flightTracks.delete(data[0].id);
}
