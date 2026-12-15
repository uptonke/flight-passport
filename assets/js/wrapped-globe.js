// Unit sphere, north along +Y. The texture and tracks use the same camera basis.
function globePoint([lon, lat]) {
    const u = lon * Math.PI / 180, v = lat * Math.PI / 180;
    return [Math.cos(v) * Math.sin(u), Math.sin(v), Math.cos(v) * Math.cos(u)];
}

function globeTrack(flight) {
    const points = [];
    let distance = 0;
    for (const part of flight.routeParts) {
        // Decimate dense GPS tracks for display only. Preserve ends and breaks.
        const stride = Math.ceil(part.length / 450);
        for (let i = 0; i < part.length; i++) {
            if (i % stride && i !== part.length - 1) continue;
            const [x, y, z] = globePoint(part[i]);
            const previous = points.at(-1);
            if (i) distance += Math.hypot(x - previous.x, y - previous.y, z - previous.z);
            points.push({ x, y, z, start: !i, distance });
        }
    }
    for (const p of points) p.t = distance ? p.distance / distance : 1;
    // Center even a sparse, two-point track without moving either endpoint.
    const at = points.findIndex(p => p.t >= .5);
    let mid = points[at];
    if (at > 0 && !mid.start) {
        const before = points[at - 1];
        const t = (.5 - before.t) / (mid.t - before.t);
        const x = before.x + t*(mid.x - before.x);
        const y = before.y + t*(mid.y - before.y);
        const z = before.z + t*(mid.z - before.z);
        const length = Math.hypot(x, y, z);
        if (length > 1e-8) mid = { x: x/length, y: y/length, z: z/length };
    }
    const lon = Math.atan2(mid.x, mid.z), lat = Math.asin(mid.y);
    const extent = points.reduce((max, p) => Math.max(max,
        Math.acos(Math.min(1, Math.max(-1, mid.x * p.x + mid.y * p.y + mid.z * p.z)))), 0);
    return { points, lon, lat, extent };
}

// Ease the view toward arrival on short hops. Keep long routes centered
// so the departure doesn't rotate behind the horizon.
function globeTarget(track, progress) {
    const { lon, lat, extent } = track;
    const end = track.points.at(-1);
    const delta = Math.atan2(end.x, end.z) - lon;
    const pan = Math.max(0, 1 - extent * 2) * progress * .5;
    const fit = .8 / Math.sin(Math.min(Math.PI / 2, Math.max(.1, extent)));
    return {
        lon: lon + Math.atan2(Math.sin(delta), Math.cos(delta)) * pan,
        lat: lat + (Math.asin(end.y) - lat) * pan,
        zoom: Math.max(.8, Math.min(1.04, fit) * (.8 + .2 * progress)),
    };
}

// Render an orthographic sphere in a single fragment pass. No map service,
// continuous animation loop or on-device texture readback.
function nightRenderer(canvas, image) {
    const gl = canvas.getContext('webgl', { antialias: false, depth: false, alpha: true });
    if (!gl) throw new Error('WebGL unavailable');
    const program = gl.createProgram();
    function attach(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER, `
        attribute vec2 corner;
        varying vec2 uv;
        void main() {
            uv = corner;
            gl_Position = vec4(corner, 0., 1.);
        }`);
    attach(gl.FRAGMENT_SHADER, `
        precision highp float;
        varying vec2 uv;
        uniform vec2 scale;
        uniform mat3 basis;
        uniform sampler2D night;
        void main() {
            vec2 pos = uv * scale;
            float r = length(pos);
            vec3 limb = vec3(.22, .64, 1.);
            if (r > 1.) {
                float glow = .68 * exp(-32. * (r-1.));
                gl_FragColor = vec4(limb * glow, glow);
                return;
            }
            vec3 normal = vec3(pos, sqrt(max(0., 1. - r*r)));
            vec3 p = basis * normal;
            vec2 geo = vec2(.5 + atan(p.x, p.z) / 6.2831853,
                            .5 - asin(clamp(p.y,-1.,1.)) / 3.14159265);
            vec3 light = texture2D(night, geo).rgb;
            float dawn = max(0., dot(normal, vec3(-.56, .77, .3)));
            vec3 sea = vec3(.025, .13, .21) * (.4 + dawn);
            vec3 air = limb * pow(1. - normal.z, 3.) * (.42 + dawn);
            gl_FragColor = vec4(light * vec3(1.45, 1.25, .84) + sea + air, 1.);
        }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Night texture unavailable');
    const basis = gl.getUniformLocation(program, 'basis');
    const scale = gl.getUniformLocation(program, 'scale');
    return (matrix, radius) => {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(scale, canvas.width / (2 * radius), canvas.height / (2 * radius));
        gl.uniformMatrix3fv(basis, false, matrix);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
}

function globeCamera(lon, lat) {
    const c = Math.cos(lon), s = Math.sin(lon), a = Math.cos(lat), b = Math.sin(lat);
    return [c, 0, -s, -s*b, a, -c*b, s*a, b, c*a];
}

function drawTrails(ctx, matrix, radius, tracks, flights, index, progress) {
    const [ex, , ez, nx, ny, nz, fx, fy, fz] = matrix;
    const width = ctx.canvas.width, height = ctx.canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    const unit = width / ctx.canvas.clientWidth;
    let head, origin, destination;
    for (let i = 0; i <= index; i++) {
        const active = i === index;
        ctx.beginPath();
        let previous;
        for (const p of tracks[i].points) {
            if (active && p.t > progress && !previous) break;
            const visible = fx*p.x + fy*p.y + fz*p.z >= 0;
            const x = radius * (ex*p.x + ez*p.z);
            const y = -radius * (nx*p.x + ny*p.y + nz*p.z);
            if (visible && !p.start && previous) {
                const t = active && p.t > progress ? (progress - previous.t) / (p.t - previous.t) : 1;
                const dx = x - previous.x, dy = y - previous.y;
                const px = previous.x + t*dx, py = previous.y + t*dy;
                ctx.lineTo(px, py);
                if (active) head = { x: px, y: py, angle: Math.atan2(dy, dx) };
                if (t < 1) break;
            } else if (visible) ctx.moveTo(x, y);
            previous = visible ? { x, y, t: p.t } : null;
            if (active && p === tracks[i].points[0]) origin = previous;
        }
        ctx.strokeStyle = flights[i].routeColor;
        ctx.globalAlpha = active ? 1 : .6;
        ctx.lineWidth = (active ? 3 : 1.5) * unit;
        ctx.stroke();
    }
    const end = tracks[index].points.at(-1);
    if (fx*end.x + fy*end.y + fz*end.z >= 0) {
        destination = { x: radius*(ex*end.x + ez*end.z), y: -radius*(nx*end.x + ny*end.y + nz*end.z) };
    }
    const label = (point, code, side) => {
        if (!point || !code) return;
        ctx.fillStyle = '#ffdc88';
        ctx.beginPath();
        ctx.arc(point.x, point.y, 4*unit, 0, Math.PI*2);
        ctx.fill();
        ctx.font = 'bold ' + 14*unit + 'px monospace';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4*unit;
        ctx.strokeStyle = '#071929';
        const y = point.y + (side > 0 ? 25 : -15)*unit;
        ctx.strokeText(code, point.x, y);
        ctx.fillStyle = '#fff';
        ctx.fillText(code, point.x, y);
    };
    const side = origin && destination && origin.y > destination.y ? 1 : -1;
    label(origin, flights[index].origin_code, side);
    label(destination, flights[index].dest_code, -side);
    if (head && progress < 1) {
        ctx.translate(head.x, head.y);
        ctx.rotate(head.angle);
        ctx.scale(unit, unit);
        ctx.fillStyle = '#fff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(11, 0);
        for (const [x,y] of [[-8,-6],[-5,0],[-8,6]]) ctx.lineTo(x,y);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
    }
    ctx.restore();
}

let renderNight;
function globeReplay(flights, flat) {
    const earth = byId('earth'), trails = byId('trails'), globe = byId('globe');
    const chart = byId('chart'), toggle = byId('switchView');
    let tracks;
    const ctx = trails.getContext('2d');
    let enabled = false, index = 0, progress = 0, frame, camera, disposed = false;
    let lastTime, previousWidth, previousHeight;
    let reduced = motion.matches;
    const sizeObserver = new ResizeObserver(() => {
        if (enabled && (previousWidth !== globe.clientWidth || previousHeight !== globe.clientHeight)) resize();
    });
    sizeObserver.observe(globe);

    function render() {
        frame = null;
        const now = performance.now();
        const smoothing = 1 - Math.exp(-Math.min(now - (lastTime || 0), 100) / 65);
        lastTime = now;
        const target = globeTarget(tracks[index], progress);
        if (!camera || motion.matches) camera = target;
        const delta = target.lon - camera.lon;
        const dx = Math.atan2(Math.sin(delta), Math.cos(delta));
        const dy = target.lat - camera.lat, dz = target.zoom - camera.zoom;
        if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > .003) {
            camera.lon += dx * smoothing;
            camera.lat += dy * smoothing;
            camera.zoom += dz * smoothing;
            frame = requestAnimationFrame(render);
        } else {
            camera = target;
        }
        const basis = globeCamera(camera.lon, camera.lat);
        const radius = Math.min(earth.width, earth.height) * camera.zoom / 2;
        renderNight(basis, radius);
        drawTrails(ctx, basis, radius, tracks, flights, index, progress);
    }
    function resize() {
        if (!enabled) return flat.resize();
        const { clientWidth: w, clientHeight: h } = globe;
        const ratio = Math.min(devicePixelRatio, 2, 1100 / Math.max(w,h));
        if (!w || !h) return;
        previousWidth = w;
        previousHeight = h;
        for (const canvas of [earth, trails]) {
            canvas.width = Math.round(w * ratio);
            canvas.height = Math.round(h * ratio);
        }
        cancelAnimationFrame(frame);
        render();
    }
    function display(on) {
        enabled = on;
        cancelAnimationFrame(frame);
        frame = null;
        globe.hidden = !on;
        chart.style.display = on ? 'none' : '';
        toggle.textContent = on ? '平面地圖' : '3D 地球';
        resize();
        if (!on) flat.trace(index, progress);
    }
    function fail() {
        renderNight = null;
        toggle.hidden = true;
        display(false);
    }
    function respectMotion() {
        reduced = motion.matches;
        if (reduced && enabled) display(false);
    }
    motion.addEventListener('change', respectMotion);
    toggle.hidden = true;
    toggle.onclick = () => display(!enabled);
    display(false);
    earth.addEventListener('webglcontextlost', fail);
    const observer = new IntersectionObserver(entries => {
        if (!entries.some(e => e.isIntersecting)) return;
        observer.disconnect();
        const image = new Image();
        image.src = 'assets/wrapped/night.webp';
        image.decode().then(() => {
            if (disposed) return;
            tracks = flights.map(globeTrack);
            renderNight ??= nightRenderer(earth, image);
            toggle.hidden = false;
            if (!motion.matches) display(true);
        }).catch(() => { if (!disposed) fail(); });
    }, { rootMargin: '75% 0px' });
    observer.observe(chart);
    // WebKit can discard the buffer when the first draw happens off screen.
    const visibility = new IntersectionObserver(entries => {
        if (enabled && entries.some(e => e.isIntersecting) && !frame) render();
    });
    visibility.observe(globe);
    return {
        resize,
        trace(i, fraction) {
            if (motion.matches !== reduced) respectMotion();
            index = i;
            progress = fraction;
            if (!enabled) return flat.trace(index, progress);
            if (!frame) render();
        },
        dispose() {
            disposed = true;
            motion.removeEventListener('change', respectMotion);
            observer.disconnect();
            visibility.disconnect();
            sizeObserver.disconnect();
            cancelAnimationFrame(frame);
            earth.removeEventListener('webglcontextlost', fail);
        },
    };
}
