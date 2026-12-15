const TURF_SCRIPT = 'https://unpkg.com/@turf/turf@6.5.0/turf.min.js';

function isRoutePosition(position) {
    return Array.isArray(position) && Number.isFinite(position[0]) && Number.isFinite(position[1])
        && Math.abs(position[0]) <= 180 && Math.abs(position[1]) <= 90;
}

function splitRouteAtAntimeridian(positions) {
    if (positions.length < 2) return [];
    const parts = [];
    let part = [positions[0]];

    for (const position of positions.slice(1)) {
        const previous = part.at(-1);
        const difference = position[0] - previous[0];
        if (Math.abs(difference) <= 180) {
            part.push(position);
            continue;
        }

        const edge = difference > 0 ? -180 : 180;
        const unwrapped = position[0] + (edge === 180 ? 360 : -360);
        if (unwrapped === previous[0]) {
            part.push([edge, ...position.slice(1)]);
            continue;
        }

        const ratio = (edge - previous[0]) / (unwrapped - previous[0]);
        const boundary = [edge, previous[1] + (position[1] - previous[1]) * ratio];
        if (Number.isFinite(previous[2]) && Number.isFinite(position[2])) {
            boundary.push(previous[2] + (position[2] - previous[2]) * ratio);
        }
        if (ratio > 0) part.push(boundary);
        if (part.length > 1) parts.push(part);
        part = [[-edge, ...boundary.slice(1)]];
        if (ratio < 1) part.push(position);
    }

    if (part.length > 1) parts.push(part);
    return parts;
}

function routeParts(geojson) {
    const geometry = geojson?.type === 'Feature' ? geojson.geometry : geojson;
    const coordinates = geometry?.coordinates;
    if (!Array.isArray(coordinates)) return [];
    if (geometry.type === 'LineString') return splitRouteAtAntimeridian(coordinates.filter(isRoutePosition));
    if (geometry.type === 'MultiLineString') {
        return coordinates.filter(Array.isArray).flatMap(part => splitRouteAtAntimeridian(part.filter(isRoutePosition)));
    }
    return [];
}

function makeRouteFeature(parts) {
    const geometry = parts.length === 1
        ? { type: 'LineString', coordinates: parts[0] }
        : { type: 'MultiLineString', coordinates: parts };
    return { type: 'Feature', properties: {}, geometry };
}

function getFlightRoute(flight) {
    const uploaded = routeParts(flight.route_geojson);
    if (uploaded.length) {
        const distance = turf.length(makeRouteFeature(uploaded));
        if (distance > 0) return { parts: uploaded, distance, recorded: true };
    }

    const origin = airportDB[flight.origin_code]?.coords;
    const destination = airportDB[flight.dest_code]?.coords;
    if (!isRoutePosition(origin) || !isRoutePosition(destination)) return { parts: [], distance: null };
    const distance = turf.distance(origin, destination);
    if (!distance) return { parts: [], distance };
    try {
        return { parts: routeParts(turf.greatCircle(origin, destination, { npoints: 250 })), distance };
    } catch (error) {
        console.warn('大圓航線無法取樣', error);
        return { parts: splitRouteAtAntimeridian([origin, destination]), distance };
    }
}
