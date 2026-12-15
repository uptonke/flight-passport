const MAPBOX_SCRIPT = 'https://api.mapbox.com/mapbox-gl-js/v3.29.0/mapbox-gl.js';
const TIME_SCALE = 2000;
let map = null;
let mapReady = false;
let airportPopup = null;
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
let routeAnimationMode = motionPreference.matches ? 'static' : 'draw';
motionPreference.addEventListener('change', event => {
    setRouteMode(event.matches ? 'static' : 'draw');
});
let focusedRouteId = null;

function setMapStatus(message) {
    const status = document.getElementById('map-status');
    status.textContent = message;
    status.classList.toggle('hidden', !message);
}

async function initializeMap() {
    setMapStatus('載入地圖中…');
    try {
        if (!window.mapboxgl) await loadScript(MAPBOX_SCRIPT);
        mapboxgl.accessToken = MAPBOX_TOKEN;
        map = new mapboxgl.Map({
            container: 'map',
            style: 'mapbox://styles/mapbox/standard-satellite',
            center: [111.0, 25.0],
            zoom: 3.5,
            pitch: 45,
            projection: 'globe',
        });
        map.on('error', () => {
            if (!mapReady) setMapStatus('地圖載入失敗');
        });
        map.on('dragstart', () => {
            if (!cinematicMode) return;
            cinematicMode = false;
            followedPlaneObj = null;
            setMapStatus('已手動接管鏡頭');
        });
        map.on('click', 'airports-core', showAirportHistory);
        map.on('style.load', () => {
            mapReady = true;
            setMapStatus('');
            try {
                if (map.getConfig?.('basemap')) {
                    map.setConfigProperty('basemap', 'lightPreset', isNightMode ? 'night' : 'day');
                }
                if (!map.getSource('nasa-black-marble')) addNightLights();
            } catch (error) {
                console.warn('夜間底圖無法載入', error);
            }
            ensureRouteAnimationModeButton();
            if (lastFlightStats) renderMapFeatures(lastFlightStats);
        });
    } catch (error) {
        setMapStatus('地圖載入失敗');
        console.warn('地圖載入失敗', error);
    }
}

function addNightLights() {
    map.addSource('nasa-black-marble', {
        type: 'raster',
        tiles: ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg'],
        tileSize: 256,
        attribution: '© NASA GIBS',
    });
    map.addLayer({
        id: 'nasa-black-marble-layer', type: 'raster', source: 'nasa-black-marble',
        paint: {
            'raster-opacity': 0.72, 'raster-contrast': 0.55, 'raster-saturation': 0.15,
            'raster-brightness-min': 0, 'raster-brightness-max': 1, 'raster-emissive-strength': 1.25,
        },
        layout: { visibility: isNightMode ? 'visible' : 'none' },
    });
}

window.toggleDashboard = function () {
    const dashboard = document.getElementById('main-dashboard');
    const expanded = dashboard.dataset.collapsed === 'true';
    dashboard.dataset.collapsed = String(!expanded);
    document.getElementById('dashboard-toggle').setAttribute('aria-expanded', String(expanded));
};

window.toggleProjection = function () {
    if (!mapReady) return;
    isGlobe = !isGlobe;
    map.setProjection({ name: isGlobe ? 'globe' : 'equirectangular' });
    map.flyTo({ pitch: isGlobe ? 45 : 0, duration: routeAnimationMode === 'static' ? 0 : 1200 });
    document.getElementById('btn-projection-toggle').textContent = isGlobe ? '切換平面 2D' : '切換地球 3D';
};

window.toggleNightMode = function () {
    if (!mapReady) return;
    isNightMode = !isNightMode;
    if (map.getLayer('nasa-black-marble-layer')) {
        map.setLayoutProperty('nasa-black-marble-layer', 'visibility', isNightMode ? 'visible' : 'none');
    }
    if (map.getConfig?.('basemap')) {
        map.setConfigProperty('basemap', 'lightPreset', isNightMode ? 'night' : 'day');
    }
    document.getElementById('btn-night-toggle').textContent = isNightMode ? '切換衛星地貌' : '切換夜景燈光';
    for (const plane of animationState.planes) updateRouteStyle(plane.id, plane.routeColor);
};

function ensureRouteAnimationModeButton() {
    if (document.getElementById('btn-route-animation-mode')) return;
    const fleetButton = document.getElementById('btn-fleet-radar');
    const button = document.createElement('button');
    button.id = 'btn-route-animation-mode';
    button.type = 'button';
    button.className = 'text-xs font-bold text-purple-300 text-left px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10';
    button.addEventListener('click', () => window.toggleRouteAnimationMode());
    fleetButton.after(button);
    updateRouteAnimationModeButton();
}

function updateRouteAnimationModeButton() {
    updateFleetButton();
    const button = document.getElementById('btn-route-animation-mode');
    const all = routeAnimationMode === 'all';
    button.textContent = '航線 · ' + { draw: '邊飛邊畫', all: '全線常駐', static: '靜態' }[routeAnimationMode] + ' ｜ 切換';
    button.classList.toggle('text-green-400', all);
    button.classList.toggle('text-purple-300', !all);
}

window.toggleRouteAnimationMode = function () {
    setRouteMode({ draw: 'all', all: 'static', static: 'draw' }[routeAnimationMode]);
};

function setRouteMode(mode) {
    routeAnimationMode = mode;
    if (!mapReady) return;
    if (animationState.frame != null) cancelAnimationFrame(animationState.frame);
    animationState.frame = null;
    if (mode === 'static' && isFleetRadarOn) stopFleetRadar();
    updateRouteAnimationModeButton();
    const all = routeAnimationMode === 'all';
    animationState.currentPlaneIndex = 0;
    animationState.allRoutesStartTime = null;
    clearRouteFocus();
    for (const plane of animationState.planes) {
        plane.startTime = null;
        plane.marker.getElement().style.opacity = all ? 1 : 0;
        setRouteSourceData(plane.id, mode === 'draw' ? [] : plane.parts);
    }
    setMapStatus(mode === 'static' ? '靜態航線' : all ? '全線常駐模式' : '邊飛邊畫模式');
    scheduleRouteAnimation();
}

function setRouteSourceData(id, parts) {
    map.getSource(id)?.setData({
        type: 'FeatureCollection',
        features: parts.length ? [makeRouteFeature(parts)] : [],
    });
}

function routePaint(id, color) {
    const focused = focusedRouteId === id;
    const night = isNightMode;
    return [
        ['-line-shadow', {
            'line-color': '#000000', 'line-width': (night ? 10 : 7) + (focused ? 6 : 0),
            'line-opacity': (night ? 0.55 : 0.28) + (focused ? 0.12 : 0), 'line-blur': 0.7,
        }],
        ['-line-halo', {
            'line-color': '#ffffff', 'line-width': (night ? 7.2 : 5.4) + (focused ? 5 : 0),
            'line-opacity': (night ? 0.30 : 0.16) + (focused ? 0.18 : 0), 'line-blur': 1, 'line-emissive-strength': 1,
        }],
        ['-line', {
            'line-color': color, 'line-width': focused ? 8 : night ? 4.2 : 3.4,
            'line-opacity': 0.98, 'line-emissive-strength': (night ? 1.8 : 0.8) + (focused ? 0.8 : 0),
        }],
    ];
}

function addRouteLayers(id, color) {
    for (const [suffix, paint] of routePaint(id, color)) {
        map.addLayer({
            id: id + suffix, type: 'line', source: id,
            layout: { 'line-join': 'round', 'line-cap': 'round' }, paint,
        });
    }
}

function updateRouteStyle(id, color) {
    for (const [suffix, paint] of routePaint(id, color)) {
        if (!map.getLayer(id + suffix)) continue;
        for (const [property, value] of Object.entries(paint)) map.setPaintProperty(id + suffix, property, value);
    }
}

function showAirportHistory(event) {
    const feature = event.features?.[0];
    const stats = lastFlightStats;
    if (!feature || !stats) return;
    const { code, name } = feature.properties;
    const counts = stats.airportStats[code];
    const top = Object.entries(counts?.routes || {}).sort((a, b) => b[1] - a[1])[0];
    const topRoute = top ? escapeHtml(code + ' ⇄ ' + top[0]) + ' (' + top[1] + '次)' : '—';
    const history = (stats.airportFlightsInfo[code] || []).map(entry =>
        '<div class="text-[10px] text-gray-300 border-b border-white/10 py-1">' + escapeHtml(entry) + '</div>'
    ).join('');

    airportPopup?.remove();
    airportPopup = new mapboxgl.Popup({ closeButton: false }).setLngLat(feature.geometry.coordinates).setHTML(`
        <div class="min-w-[220px]">
            <div class="flex justify-between items-start mb-2"><div><strong class="text-xl font-black">${escapeHtml(code)}</strong><div class="text-xs text-gray-400">${escapeHtml(name)}</div></div><div class="bg-sky-500/20 text-sky-400 px-2 py-1 rounded text-[10px] font-bold">TOP ${counts?.rank ?? '—'}</div></div>
            <div class="grid grid-cols-2 gap-2 mb-3 bg-black/30 p-2 rounded-lg text-center"><div><div class="text-[9px] text-gray-500">出發 Dep</div><div class="font-bold text-base">${counts?.dep ?? 0}</div></div><div class="border-l border-white/10"><div class="text-[9px] text-gray-500">抵達 Arr</div><div class="font-bold text-base">${counts?.arr ?? 0}</div></div></div>
            <div class="mb-3"><div class="text-[9px] text-gray-500">最常飛航線 Top Route</div><div class="text-xs font-bold text-[#facc15]">${topRoute}</div></div>
            <div class="text-[10px] font-bold text-gray-400 border-b border-white/20 pb-1 mb-1">歷史航班 History</div>
            <div class="max-h-32 overflow-y-auto pr-1">${history}</div>
        </div>`).addTo(map);
}

function makePlaneMarker(flight, parts, size) {
    const container = document.createElement('div');
    const icon = document.createElement('div');
    icon.style.transformStyle = 'preserve-3d';
    icon.style.perspective = '150px';
    const color = Object.hasOwn(airlineColors, flight.airline) ? airlineColors[flight.airline] : flight.routeColor;
    icon.innerHTML = `
        <svg viewBox="0 0 24 24" width="${size}" height="${size}" style="filter: drop-shadow(0px 8px 5px rgba(0,0,0,0.6)) drop-shadow(0px 0px 8px ${color});">
            <path fill="#ffffff" d="M11.5,2 C12.33,2 13,2.67 13,3.5 V19 L11.5,22 L10,19 V3.5 C10,2.67 10.67,2 11.5,2 Z"/>
            <path fill="${color}" d="M21,16 v-2 l-8-5 v1.5 l8,5.5 Z M3,16 v-2 l8-5 v1.5 l-8,5.5 Z"/>
            <path fill="${color}" d="M13,19 v1 l2.5,1.5 v0.5 l-4,-1.5 l-4,1.5 v-0.5 l2.5,-1.5 v-1 Z"/>
        </svg>`;
    container.append(icon);
    const marker = new mapboxgl.Marker({ element: container, pitchAlignment: 'map', rotationAlignment: 'map' })
        .setLngLat(parts[0][0]).addTo(map);
    return { marker, icon, parts, routeColor: flight.routeColor, startTime: null };
}

function renderMapFeatures(stats) {
    if (!mapReady) return;
    try {
        airportPopup?.remove();
        airportPopup = null;
        const features = [];
        for (const [code, count] of Object.entries(stats.freq.airports)) {
            const airport = airportDB[code];
            if (!isRoutePosition(airport?.coords)) continue;
            features.push({ type: 'Feature', properties: { code, count, name: airport.name }, geometry: { type: 'Point', coordinates: airport.coords } });
        }
        const data = { type: 'FeatureCollection', features };
        if (map.getSource('airports')) map.getSource('airports').setData(data);
        else {
            map.addSource('airports', { type: 'geojson', data });
            map.addLayer({ id: 'airports-glow', type: 'circle', source: 'airports', paint: { 'circle-radius': ['*', ['get', 'count'], 4], 'circle-color': '#facc15', 'circle-opacity': 0.4, 'circle-blur': 1 } });
            map.addLayer({ id: 'airports-core', type: 'circle', source: 'airports', paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-width': 1, 'circle-stroke-color': '#000' } });
        }

        const style = map.getStyle();
        for (const layer of style.layers) if (layer.id.startsWith('r-')) map.removeLayer(layer.id);
        for (const id of Object.keys(style.sources)) if (id.startsWith('r-')) map.removeSource(id);
        clearRouteFocus();
        for (const plane of animationState.planes) plane.marker.remove();
        animationState.planes = [];
        animationState.currentPlaneIndex = 0;
        animationState.allRoutesStartTime = null;

        const all = routeAnimationMode === 'all';
        for (const [index, flight] of stats.timeline.entries()) {
            if (!flight.routeParts.length) continue;
            const id = 'r-' + index;
            try {
                map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: routeAnimationMode === 'draw' ? [] : [makeRouteFeature(flight.routeParts)] } });
                addRouteLayers(id, flight.routeColor);
                const plane = makePlaneMarker(flight, flight.routeParts, 28);
                plane.id = id;
                plane.flightHours = Number(flight.flight_hours) || flight.distance / 850 + 0.5;
                plane.marker.getElement().style.opacity = all ? 1 : 0;
                animationState.planes.push(plane);
            } catch (error) {
                console.warn('略過無法載入的地圖航線', error);
            }
        }
        scheduleRouteAnimation();
    } catch (error) {
        setMapStatus('地圖圖層載入失敗');
        console.warn('地圖圖層載入失敗', error);
    }
}

function buildTrajectoryCache(parts) {
    const segments = [];
    let totalDist = 0;
    for (const [partIndex, part] of parts.entries()) {
        for (let i = 1; i < part.length; i++) {
            const from = part[i - 1];
            const to = part[i];
            const distance = turf.distance(from, to);
            if (!distance) continue;
            segments.push({ from, to, partIndex, pointIndex: i, distance, end: totalDist + distance, bearing: turf.bearing(from, to) });
            totalDist += distance;
        }
    }
    return { segments, totalDist };
}

function shortestAngleDelta(from, to) {
    return (((to - from + 180) % 360 + 360) % 360) - 180;
}

function updatePlaneMotion(plane, progress, timestamp, drawLine) {
    plane.trajectory ??= buildTrajectoryCache(plane.parts);
    const { segments, totalDist } = plane.trajectory;
    if (!segments.length) return;
    const distance = progress * totalDist;
    let index = plane.segmentIndex ?? 0;
    if (distance < segments[index].end - segments[index].distance) index = 0;
    while (index < segments.length - 1 && distance > segments[index].end) index++;
    plane.segmentIndex = index;

    const segment = segments[index];
    const ratio = Math.min(1, Math.max(0, 1 + (distance - segment.end) / segment.distance));
    const lng = segment.from[0] + shortestAngleDelta(segment.from[0], segment.to[0]) * ratio;
    const lat = segment.from[1] + (segment.to[1] - segment.from[1]) * ratio;
    const difference = shortestAngleDelta(plane.bearing ?? segment.bearing, segment.bearing);
    plane.bearing = (plane.bearing ?? segment.bearing) + difference * 0.1;
    const targetRoll = Math.max(-55, Math.min(55, difference * 12));
    plane.roll = (plane.roll ?? 0) + (targetRoll - (plane.roll ?? 0)) * 0.08;
    plane.marker.setLngLat([lng, lat]);
    plane.icon.style.transform = 'rotateZ(' + plane.bearing + 'deg) rotateY(' + plane.roll + 'deg)';

    if (cinematicMode && followedPlaneObj === plane) {
        cinematicCamera.lng += shortestAngleDelta(cinematicCamera.lng, lng) * 0.1;
        cinematicCamera.lat += (lat - cinematicCamera.lat) * 0.1;
        cinematicCamera.bearing += shortestAngleDelta(cinematicCamera.bearing, plane.bearing) * 0.03;
        cinematicCamera.pitch += (65 - cinematicCamera.pitch) * 0.05;
        cinematicCamera.zoom += (6.5 - cinematicCamera.zoom) * 0.05;
        map.jumpTo({ center: [cinematicCamera.lng, cinematicCamera.lat], bearing: cinematicCamera.bearing, pitch: cinematicCamera.pitch, zoom: cinematicCamera.zoom });
    }

    if (drawLine && timestamp - (plane.lastLineUpdate || 0) > 100) {
        plane.lastLineUpdate = timestamp;
        const visible = plane.parts.slice(0, segment.partIndex);
        visible.push([...plane.parts[segment.partIndex].slice(0, segment.pointIndex), [lng, lat]]);
        setRouteSourceData(plane.id, visible);
    }
}

function scheduleRouteAnimation() {
    if (routeAnimationMode === 'static') return;
    if (animationState.frame == null && animationState.planes.length) {
        animationState.frame = requestAnimationFrame(globalAnimationLoop);
    }
}

function globalAnimationLoop(timestamp) {
    animationState.frame = null;
    const { planes } = animationState;
    if (!mapReady || !planes.length) return;

    if (routeAnimationMode === 'all') {
        animationState.allRoutesStartTime ??= timestamp;
        for (const [index, plane] of planes.entries()) {
            const duration = Math.max(plane.flightHours * TIME_SCALE, 1);
            const elapsed = timestamp - animationState.allRoutesStartTime + duration * index / planes.length;
            updatePlaneMotion(plane, (elapsed % duration) / duration, timestamp, false);
        }
    } else {
        let index = animationState.currentPlaneIndex;
        const plane = planes[index];
        if (plane.startTime == null) {
            plane.startTime = timestamp;
            plane.marker.getElement().style.opacity = 1;
        }
        const progress = (timestamp - plane.startTime) / Math.max(plane.flightHours * TIME_SCALE, 1);
        if (progress < 1) updatePlaneMotion(plane, progress, timestamp, true);
        else {
            setRouteSourceData(plane.id, plane.parts);
            plane.marker.getElement().style.opacity = 0;
            index++;
            if (index >= planes.length) {
                index = 0;
                for (const item of planes) {
                    item.startTime = null;
                    setRouteSourceData(item.id, []);
                }
                if (followedPlaneObj === plane) {
                    clearRouteFocus();
                    setMapStatus('所有航程結束');
                }
            } else if (followedPlaneObj === plane) {
                followedPlaneObj = planes[index];
                highlightRoute(planes[index].id);
                setMapStatus('電影運鏡 · 自動追蹤下一班');
            }
            animationState.currentPlaneIndex = index;
        }
    }
    scheduleRouteAnimation();
}

function highlightRoute(id) {
    const oldId = focusedRouteId;
    focusedRouteId = id;
    for (const plane of animationState.planes) {
        if (plane.id === oldId || plane.id === id) updateRouteStyle(plane.id, plane.routeColor);
    }
}

function clearRouteFocus() {
    if (followedPlaneObj?.id || focusedRouteId) {
        cinematicMode = false;
        followedPlaneObj = null;
        highlightRoute(null);
    }
}

function followPlane(plane, label) {
    cinematicMode = true;
    followedPlaneObj = plane;
    const center = map.getCenter();
    cinematicCamera = { lng: center.lng, lat: center.lat, bearing: map.getBearing(), pitch: map.getPitch(), zoom: map.getZoom() };
    setMapStatus(label);
}

window.focusFlightRoute = function (id) {
    if (!mapReady) return;
    const index = animationState.planes.findIndex(plane => plane.id === id);
    if (index < 0) return;
    const plane = animationState.planes[index];
    if (routeAnimationMode === 'draw' && animationState.currentPlaneIndex !== index) {
        animationState.planes[animationState.currentPlaneIndex]?.marker.getElement().style.setProperty('opacity', '0');
        animationState.currentPlaneIndex = index;
        plane.startTime = null;
    }
    highlightRoute(id);
    if (routeAnimationMode === 'static') {
        map.jumpTo({ center: plane.parts[0][0] });
        setMapStatus('已標示航線 · 靜態');
        return;
    }
    followPlane(plane, '電影運鏡 · 航班追蹤');
};
