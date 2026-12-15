// Equirectangular, like the local land mask. Place the seam in the widest
// unused longitude gap so Pacific trips stay together across +/-180.
function wrappedProjection(flights) {
    const longitudes = new Set();
    let north = -90, south = 90;
    for (const flight of flights) {
        for (const part of flight.routeParts) {
            for (const [lon, lat] of part) {
                longitudes.add(lon);
                north = Math.max(north, lat);
                south = Math.min(south, lat);
            }
        }
    }
    const sorted = Array.from(longitudes).sort((a, b) => a - b);
    if (!sorted.length) return null;
    let gap = 0, start = sorted[0];
    sorted.forEach((x, i) => {
        const previous = i ? sorted[i - 1] : sorted.at(-1) - 360;
        if (x - previous > gap) {
            gap = x - previous;
            start = x;
        }
    });
    const width = 360 - gap, height = north - south;
    const pad = Math.max(2, width * .08, height * .1);
    return {
        viewBox: [start - pad, -north - pad, width + 2 * pad, height + 2 * pad].join(' '),
        x: lon => lon < start ? lon + 360 : lon,
    };
}

function drawReplay(chart, flights) {
    const projection = wrappedProjection(flights);
    if (!projection) return null;
    chart.setAttribute('viewBox', projection.viewBox);
    chart.innerHTML = [-540, -180, 180, 540].map(x =>
        `<image href="assets/wrapped/land.png" x="${x}" y="-90" width="360" height="180"/>`
    ).join('');
    const paths = flights.map(flight => {
        const path = document.createElementNS(chart.namespaceURI, 'path');
        let d = '';
        for (const part of flight.routeParts) {
            let previous;
            for (const [lon, lat] of part) {
                const x = projection.x(lon);
                // Never join separate track parts or bridge the viewport seam.
                d += previous == null || Math.abs(x - previous) > 180 ? 'M' : 'L';
                d += x.toFixed(4) + ' ' + (-lat).toFixed(4);
                previous = x;
            }
        }
        path.setAttribute('d', d);
        path.style.stroke = flight.routeColor;
        path.style.visibility = 'hidden';
        chart.append(path);
        return path;
    });

    // Keep dash and path distances in the same SVG coordinate system.
    // A non-scaling stroke would repeat the dash at desktop zoom levels.
    const marker = document.createElementNS(chart.namespaceURI, 'circle');
    marker.setAttribute('fill', '#fff');
    marker.setAttribute('stroke', '#071929');
    chart.append(marker);
    const resize = () => {
        const scale = chart.getScreenCTM()?.a;
        if (!scale) return;
        chart.style.setProperty('--unit', 1 / scale);
        marker.setAttribute('r', 5 / scale);
        marker.setAttribute('stroke-width', 2 / scale);
    };
    let last = -1, length;
    function trace(index, fraction) {
        const active = paths[index];
        if (last !== index) {
            for (let i = Math.max(0, Math.min(last, index)); i <= Math.max(last, index); i++) {
                const path = paths[i];
                path.style.visibility = i <= index ? 'visible' : 'hidden';
                path.classList.toggle('current', i === index);
                path.style.strokeDasharray = 'none';
            }
            last = index;
            length = active.getTotalLength();
        }
        const point = active.getPointAtLength(length * fraction);
        marker.setAttribute('cx', point.x);
        marker.setAttribute('cy', point.y);
        active.style.strokeDasharray = fraction === 1 ? 'none' : length * fraction + ' ' + length;
    }
    return { trace, resize };
}
