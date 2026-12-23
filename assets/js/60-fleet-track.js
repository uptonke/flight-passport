let fleetAnimationId = null;
let isFleetRadarOn = false;
let fleetPlanes = [];
let fleetRunVersion = 0;
let fleetPopup = null;

function updateFleetButton() {
    const button = document.getElementById('btn-fleet-radar');
    button.textContent = routeAnimationMode === 'static' ? '機隊雷達 · 靜態模式暫停' : isFleetRadarOn ? '🟢 關閉機隊雷達' : '🛸 啟動全機隊雷達';
    button.classList.toggle('text-gray-300', !isFleetRadarOn);
    button.classList.toggle('text-green-400', isFleetRadarOn);
}

window.toggleFleetRadar = async function () {
    if (!mapReady) return;
    if (isFleetRadarOn) {
        stopFleetRadar();
        return;
    }

    if (routeAnimationMode === 'static') {
        setMapStatus('靜態模式已暫停機隊雷達，請先切換航線模式');
        return;
    }
    const version = ++fleetRunVersion;
    isFleetRadarOn = true;
    updateFleetButton();
    setMapStatus('載入機隊軌跡中…');
    try {
        await Promise.all([airportDataReady, window.turf ? Promise.resolve() : loadScript(TURF_SCRIPT), loadFlightTracks(flightsState)]);
        if (version !== fleetRunVersion) return;
        startFleetRadar();
        setMapStatus('機隊雷達已開啟');
    } catch (error) {
        if (version !== fleetRunVersion) return;
        stopFleetRadar();
        setMapStatus('機隊軌跡載入失敗');
        console.warn('機隊軌跡載入失敗', error);
    }
};

function startFleetRadar() {
    if (!map.getSource('fleet-routes')) {
        map.addSource('fleet-routes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({
            id: 'fleet-routes-layer', type: 'line', source: 'fleet-routes',
            paint: { 'line-color': '#38bdf8', 'line-width': 1, 'line-opacity': 0.2 },
        });
    }

    const features = [];
    for (const flight of flightsState) {
        const route = getFlightRoute({ ...flight, route_geojson: flightTracks.get(flight.id) });
        if (!route.parts.length) continue;
        features.push(makeRouteFeature(route.parts));
        const plane = makePlaneMarker({ ...flight, routeColor: '#38bdf8' }, route.parts, 20);
        plane.duration = (route.distance / 850 + 0.5) * TIME_SCALE;
        plane.progress = Math.random();
        fleetPlanes.push(plane);
        const markerEl = plane.marker.getElement();
        markerEl.style.width = '44px';
        markerEl.style.height = '44px';
        markerEl.style.display = 'grid';
        markerEl.style.placeItems = 'center';
        markerEl.style.cursor = 'pointer';
        markerEl.setAttribute('role', 'button');
        markerEl.setAttribute('aria-label', `查看航班 ${flight.airline || ''} ${flight.flight_number || ''} ${flight.origin_code || ''} 到 ${flight.dest_code || ''}`.trim());
        markerEl.addEventListener('click', event => {
            event.stopPropagation();
            fleetPopup?.remove();
            fleetPopup = new mapboxgl.Popup({ closeButton: false }).setLngLat(plane.marker.getLngLat()).setHTML(`
                <div class="min-w-[150px]">
                    <div class="font-black text-lg text-sky-400">${escapeHtml(flight.airline)} ${escapeHtml(flight.flight_number)}</div>
                    <div class="text-xs text-gray-300 border-b border-white/10 pb-1 mb-2">${escapeHtml(flight.flight_date)}</div>
                    <div class="grid grid-cols-2 gap-2 text-xs font-bold">
                        <div class="text-gray-300">Route</div><div class="text-right text-white">${escapeHtml(flight.origin_code)} ✈️ ${escapeHtml(flight.dest_code)}</div>
                        <div class="text-gray-300">Distance</div><div class="text-right text-white">${Math.round(route.distance)} km</div>
                    </div>
                </div>`).addTo(map);
            highlightRoute(null);
            followPlane(plane, '電影運鏡 · 機隊追蹤');
        });
    }
    map.getSource('fleet-routes').setData({ type: 'FeatureCollection', features });

    let lastTime = performance.now();
    const renderFleet = time => {
        const delta = time - lastTime;
        lastTime = time;
        for (const plane of fleetPlanes) {
            plane.progress = (plane.progress + delta / plane.duration) % 1;
            updatePlaneMotion(plane, plane.progress, time, false);
        }
        fleetAnimationId = requestAnimationFrame(renderFleet);
    };
    if (fleetPlanes.length) fleetAnimationId = requestAnimationFrame(renderFleet);
}

function stopFleetRadar() {
    fleetRunVersion++;
    isFleetRadarOn = false;
    if (fleetAnimationId != null) cancelAnimationFrame(fleetAnimationId);
    fleetAnimationId = null;
    if (fleetPlanes.includes(followedPlaneObj)) {
        cinematicMode = false;
        followedPlaneObj = null;
    }
    for (const plane of fleetPlanes) plane.marker.remove();
    fleetPlanes = [];
    fleetPopup?.remove();
    fleetPopup = null;
    map?.getSource('fleet-routes')?.setData({ type: 'FeatureCollection', features: [] });
    updateFleetButton();
    setMapStatus('');
}

window.processCSVTrack = function(event) {
    const fileInput = event.target;
    const flightId = document.getElementById('csv-flight-id').value.trim();
    
    if (!flightId) {
        alert('❌ 請先填寫左側的航班 ID！(可在「近期日誌」的紅色標籤找到)');
        fileInput.value = '';
        return;
    }

    const file = fileInput.files[0];
    if (!file) return;

    const btnTextEl = document.getElementById('csv-upload-btn-text');
    if (btnTextEl) btnTextEl.innerText = '⏳ 解析與寫入中...';

    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const text = e.target.result;
            const lines = text.split('\n');
            const coords = [];

            for (let i = 1; i < lines.length; i++) {
                const line = lines[i].trim();
                if (!line) continue;

                let lat = null, lon = null, alt = 0;

                const parts = line.split('"');
                if (parts.length >= 3) {
                    const posParts = parts[1].split(',');
                    if (posParts.length >= 2) {
                        lat = parseFloat(posParts[0]);
                        lon = parseFloat(posParts[1]);
                    }
                    const restParts = parts[2].split(',');
                    if (restParts.length > 1) alt = parseFloat(restParts[1]) || 0;
                } 
                else {
                    const nums = line.match(/-?\d+\.\d+/g);
                    if (nums && nums.length >= 2) {
                        lat = parseFloat(nums[0]);
                        lon = parseFloat(nums[1]);
                    }
                }

                if (lat !== null && lon !== null && !isNaN(lat) && !isNaN(lon)) {
                    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
                        coords.push([lon, lat, alt]); 
                    }
                }
            }

            if (coords.length < 2) {
                throw new Error("解析失敗：找不到足夠的經緯度座標。請確保檔案是正確的 CSV！");
            }

            let geojson = { type: 'LineString', coordinates: coords };
            try {
                if (!window.turf) await loadScript(TURF_SCRIPT);
                if (splitRouteAtAntimeridian(coords).length === 1) {
                    const smoothed = turf.bezierSpline(turf.lineString(coords), { resolution: 10000, sharpness: 0.85 });
                    geojson = smoothed.geometry;
                }
            } catch (e) {
                console.warn("軌跡平滑化失敗，退回原始數據", e);
            }


            const { error, data } = await supabaseClient
                .from('flights')
                .update({ route_geojson: geojson })
                .eq('id', flightId)
                .select('id,route_geojson');

            if (error) throw error;
            if (data?.length !== 1) {
                throw new Error(`資料庫中找不到 ID 為 [ ${flightId} ] 的航班！請檢查數字是否打錯。`);
            }

            const saved = data[0];
            trackRequests.delete(saved.id);
            flightTracks.set(saved.id, saved.route_geojson);
            void refreshFlightView();
            alert(`🎉 成功解析 ${coords.length} 個軌跡點並永久儲存！`);

        } catch(err) {
            console.error(err);
            alert('❌ 上傳失敗: ' + err.message);
        } finally {
            if (btnTextEl) btnTextEl.innerText = '📂 選擇 CSV 並上傳';
            fileInput.value = ''; 
        }
    };
    reader.onerror = () => {
        if (btnTextEl) btnTextEl.innerText = '📂 選擇 CSV 並上傳';
        fileInput.value = '';
        alert('無法讀取 CSV 檔案。');
    };
    reader.readAsText(file);
};