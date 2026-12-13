const FFT_CHANNEL_NAME = 'juragan_audio_fft';
const VISUALIZER_KEY = "SHOW_VISUALIZER";
const VISUALIZER_STYLE_KEY = "VISUALIZER_STYLE";
const DEFAULT_VISUALIZER_STYLE = "default";

const SAMPLE_RATE = 48000;
const WIDTH = 740;
const HEIGHT = 300;
const MIN_FREQ = 10;

let fftChannel = null;
let canvas = null;
let gl = null;
let program = null;
let vao = null;
let positionBuffer = null;
let uniformResolution = null;
let uniformTopColor = null;
let uniformMidColor = null;
let uniformBottomColor = null;
let uniformPointSize = null;
let lastCanvasWidth = 0;
let lastCanvasHeight = 0;
let currentStyle = DEFAULT_VISUALIZER_STYLE;
let peakCaps = null; // Falling peak markers of the "peak-hold" style, one y per point

if (typeof localStorage !== "undefined" && localStorage[VISUALIZER_STYLE_KEY]) {
    currentStyle = localStorage[VISUALIZER_STYLE_KEY];
}

const HEARTBEAT_MS = 1000;

// The offscreen document only produces data while it keeps hearing this heartbeat.
function sendHeartbeat() {
    if (fftChannel) fftChannel.postMessage({ type: 'popupAlive', spectrum: isVisualizerOn() });
}

// onStatus receives { limiterReduction, sbrActive } with every frame.
export function init(onStatus) {
    setupGL();

    fftChannel = new BroadcastChannel(FFT_CHANNEL_NAME);
    fftChannel.onmessage = (event) => {
        if (event.data.type !== 'fft') return;
        if (event.data.fft) updateVisualizer(event.data);
        else clearCanvas(); // EQ stopped or visualizer off
        if (onStatus) onStatus(event.data);
    };

    sendHeartbeat();
    setInterval(sendHeartbeat, HEARTBEAT_MS);
    window.addEventListener('pagehide', () => fftChannel.postMessage({ type: 'popupClosed' }));
}

export function isVisualizerOn() {
    return localStorage[VISUALIZER_KEY] === "true";
}

export function toggleVisualizer() {
    const newState = !isVisualizerOn();
    localStorage[VISUALIZER_KEY] = newState ? "true" : "false";
    sendHeartbeat();
    if (!newState) clearCanvas();
    return newState;
}

export function getVisualizerStyle() {
    return currentStyle || DEFAULT_VISUALIZER_STYLE;
}

export function setVisualizerStyle(style) {
    if (!style) return;
    currentStyle = style;
    peakCaps = null;
    localStorage[VISUALIZER_STYLE_KEY] = style;
    clearCanvas();
}

// Log frequency axis that fills the whole canvas width from the left edge
function P(e) {
    const maxFreq = 22050;
    const clamped = Math.max(MIN_FREQ, Math.min(e, maxFreq));
    const logMin = Math.log10(MIN_FREQ);
    const logMax = Math.log10(maxFreq);
    const logVal = Math.log10(clamped);
    const t = (logVal - logMin) / (logMax - logMin);
    return Math.max(0, Math.min(1, t)) * WIDTH;
}

export function updateVisualizer(data) {
    if (!isVisualizerOn()) return;

    const n = data.fft || data.data;
    if (!n || n.length === 0) return;

    if (!gl || !program) {
        setupGL();
    }
    if (!gl || !program) return;
    if (!resizeCanvasToDisplaySize()) return;

    const isLight = document.body.classList.contains("light-mode");
    // High Gain (Peaks) = Red, Mid Gain = Yellow, Low Gain (Base) = Green (All 75% transparent)
    const topColor = isLight ? "rgba(220, 38, 38, 0.85)" : "rgba(239, 68, 68, 0.35)";
    const midColor = isLight ? "rgba(202, 138, 4, 0.85)" : "rgba(250, 204, 21, 0.35)";
    const bottomColor = isLight ? "rgba(22, 163, 74, 0.85)" : "rgba(34, 197, 94, 0.35)";

    const scaleX = gl.canvas.width / WIDTH;
    const scaleY = gl.canvas.height / HEIGHT;
    const points = buildSpectrumPoints(n, scaleX, scaleY);
    if (points.length < 2) {
        clearCanvas();
        return;
    }

    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.uniform2f(uniformResolution, gl.canvas.width, gl.canvas.height);

    gl.clear(gl.COLOR_BUFFER_BIT);

    const baseY = HEIGHT * scaleY;
    switch (currentStyle) {
        case "bars": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildBarsArray(points, baseY), gl.LINES);
            break;
        }
        case "dots": {
            gl.uniform1f(uniformPointSize, 5);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildLineArray(points), gl.POINTS);
            break;
        }
        case "mirror-bars": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildMirrorBarsArray(points, baseY / 2), gl.LINES);
            break;
        }
        case "mountain": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildMountainArray(points, baseY), gl.TRIANGLE_STRIP);
            break;
        }
        case "mirror-mountain": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildMirrorBarsArray(points, baseY / 2), gl.TRIANGLE_STRIP);
            break;
        }
        case "led-blocks": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildBlocksArray(points, baseY, gl.canvas.width, scaleY), gl.TRIANGLES);
            break;
        }
        case "neon": {
            const line = buildLineArray(points);
            // Wide, faint point sprites under the line read as a glow
            for (const [size, alpha] of [[14, 0.05], [8, 0.1], [4, 0.2]]) {
                gl.uniform1f(uniformPointSize, size * scaleY);
                setColorUniforms(`rgba(244, 114, 182, ${alpha})`, `rgba(168, 85, 247, ${alpha})`, `rgba(34, 211, 238, ${alpha})`);
                drawWithMode(line, gl.POINTS);
            }
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms("#f9a8d4", "#c4b5fd", "#67e8f9");
            drawWithMode(line, gl.LINE_STRIP);
            break;
        }
        case "radial": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildRadialArray(points, gl.canvas.width / 2, baseY / 2, baseY), gl.LINES);
            break;
        }
        case "peak-hold": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildBarsArray(points, baseY), gl.LINES);
            gl.uniform1f(uniformPointSize, 3 * scaleY);
            setColorUniforms("#ffffff", "#ffffff", "#ffffff");
            drawWithMode(buildPeakCapsArray(points, scaleY), gl.POINTS);
            break;
        }
        case "fancy-line": {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildLineArray(points), gl.LINE_STRIP);
            gl.uniform1f(uniformPointSize, 7);
            setColorUniforms("#f472b6", "#a855f7", "rgba(0, 0, 0, 0)");
            drawWithMode(buildLineArray(points), gl.POINTS);
            break;
        }
        case "default":
        default: {
            gl.uniform1f(uniformPointSize, 1);
            setColorUniforms(topColor, midColor, bottomColor);
            drawWithMode(buildLineArray(points), gl.LINE_STRIP);
            break;
        }
    }
}

function setupGL() {
    canvas = document.getElementById("visualizerCanvas");
    if (!canvas) return;

    gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
    if (!gl) return;

    const vertexSource = `#version 300 es
    in vec2 a_position;
    uniform vec2 u_resolution;
    uniform float u_pointSize;
    out float v_y;
    void main() {
        vec2 zeroToOne = a_position / u_resolution;
        vec2 clip = vec2(zeroToOne.x * 2.0 - 1.0, 1.0 - zeroToOne.y * 2.0);
        v_y = zeroToOne.y;
        gl_PointSize = u_pointSize;
        gl_Position = vec4(clip, 0.0, 1.0);
    }
    `;

    const fragmentSource = `#version 300 es
    precision mediump float;
    in float v_y;
    uniform vec4 u_topColor;
    uniform vec4 u_midColor;
    uniform vec4 u_bottomColor;
    out vec4 outColor;
    void main() {
        float t = clamp(v_y, 0.0, 1.0);
        vec4 color = t < 0.5
            ? mix(u_topColor, u_midColor, t * 2.0)
            : mix(u_midColor, u_bottomColor, (t - 0.5) * 2.0);
        outColor = color;
    }
    `;

    const vertexShader = createShader(gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = createShader(gl.FRAGMENT_SHADER, fragmentSource);
    if (!vertexShader || !fragmentShader) return;

    program = createProgram(vertexShader, fragmentShader);
    if (!program) return;

    vao = gl.createVertexArray();
    positionBuffer = gl.createBuffer();

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);

    const positionLocation = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

    uniformResolution = gl.getUniformLocation(program, "u_resolution");
    uniformTopColor = gl.getUniformLocation(program, "u_topColor");
    uniformMidColor = gl.getUniformLocation(program, "u_midColor");
    uniformBottomColor = gl.getUniformLocation(program, "u_bottomColor");
    uniformPointSize = gl.getUniformLocation(program, "u_pointSize");

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    resizeCanvasToDisplaySize();
    clearCanvas();
}

function resizeCanvasToDisplaySize() {
    if (!canvas || !gl) return false;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const displayWidth = Math.round(rect.width * dpr);
    const displayHeight = Math.round(rect.height * dpr);

    if (displayWidth === 0 || displayHeight === 0) return false;

    if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
    }

    if (displayWidth !== lastCanvasWidth || displayHeight !== lastCanvasHeight) {
        gl.viewport(0, 0, displayWidth, displayHeight);
        lastCanvasWidth = displayWidth;
        lastCanvasHeight = displayHeight;
    }

    return true;
}

function clearCanvas() {
    if (!gl) return;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
}

function buildSpectrumPoints(bins, scaleX, scaleY) {
    const points = [];
    for (let i = 0; i < bins.length; i++) {
        const freq = (i * SAMPLE_RATE) / (bins.length * 2);
        if (freq <= 0) continue;

        const rawX = P(freq);
        if (rawX > WIDTH) break;
        const x = rawX * scaleX;

        let db = bins[i];
        if (db < -100) db = -100;
        if (db > 0) db = 0;

        const amplitude = ((db + 100) / 100) * HEIGHT * scaleY;
        const y = (HEIGHT * scaleY) - amplitude;
        points.push({ x, y, amplitude });
    }

    const decimated = [];
    const threshold = 2 * scaleX;
    for (let i = 0; i < points.length; i++) {
        const point = points[i];
        if (decimated.length === 0) {
            decimated.push(point);
            continue;
        }
        const last = decimated[decimated.length - 1];
        if (point.x - last.x < threshold) {
            if (point.y < last.y) {
                last.y = point.y;
                last.amplitude = point.amplitude;
            }
        } else {
            decimated.push(point);
        }
    }

    return decimated;
}

function buildLineArray(points) {
    const flat = new Float32Array(points.length * 2);
    for (let i = 0; i < points.length; i++) {
        flat[i * 2] = points[i].x;
        flat[i * 2 + 1] = points[i].y;
    }
    return flat;
}

function buildBarsArray(points, baseY) {
    const flat = new Float32Array(points.length * 4);
    for (let i = 0; i < points.length; i++) {
        const offset = i * 4;
        flat[offset] = points[i].x;
        flat[offset + 1] = baseY;
        flat[offset + 2] = points[i].x;
        flat[offset + 3] = points[i].y;
    }
    return flat;
}

function buildMirrorBarsArray(points, centerY) {
    const flat = new Float32Array(points.length * 4);
    for (let i = 0; i < points.length; i++) {
        const offset = i * 4;
        const half = points[i].amplitude / 2;
        flat[offset] = points[i].x;
        flat[offset + 1] = centerY - half;
        flat[offset + 2] = points[i].x;
        flat[offset + 3] = centerY + half;
    }
    return flat;
}

function buildMountainArray(points, baseY) {
    const flat = new Float32Array(points.length * 4);
    for (let i = 0; i < points.length; i++) {
        const offset = i * 4;
        flat[offset] = points[i].x;
        flat[offset + 1] = baseY;
        flat[offset + 2] = points[i].x;
        flat[offset + 3] = points[i].y;
    }
    return flat;
}

const BLOCK_COLUMNS = 48;
const BLOCK_HEIGHT = 8;
const BLOCK_GAP = 2;

// LED-meter look: wide columns built from stacked segments (two triangles each).
function buildBlocksArray(points, baseY, canvasWidth, scale) {
    const columnWidth = canvasWidth / BLOCK_COLUMNS;
    const levels = new Float32Array(BLOCK_COLUMNS).fill(-1);
    for (const point of points) {
        const column = Math.min(BLOCK_COLUMNS - 1, Math.floor(point.x / columnWidth));
        if (point.amplitude > levels[column]) levels[column] = point.amplitude;
    }
    // Bass bins are sparse on a log axis; a column without a bin repeats its neighbour
    for (let column = 1; column < BLOCK_COLUMNS; column++) {
        if (levels[column] < 0) levels[column] = levels[column - 1];
    }

    const step = (BLOCK_HEIGHT + BLOCK_GAP) * scale;
    const height = BLOCK_HEIGHT * scale;
    const gap = BLOCK_GAP * scale;
    const flat = [];
    for (let column = 0; column < BLOCK_COLUMNS; column++) {
        const left = column * columnWidth + gap / 2;
        const right = (column + 1) * columnWidth - gap / 2;
        for (let level = 0; level + height <= levels[column]; level += step) {
            const bottom = baseY - level;
            const top = bottom - height;
            flat.push(left, bottom, right, bottom, left, top, left, top, right, bottom, right, top);
        }
    }
    return new Float32Array(flat);
}

// Spectrum wrapped around a ring, mirrored left/right: bass at the top, treble at the bottom.
function buildRadialArray(points, centerX, centerY, baseY) {
    const innerRadius = baseY * 0.14;
    const maxLength = baseY * 0.34;
    const flat = new Float32Array(points.length * 8);
    for (let i = 0; i < points.length; i++) {
        const angle = Math.PI * (i / points.length);
        const outerRadius = innerRadius + (points[i].amplitude / baseY) * maxLength;
        const sin = Math.sin(angle), cos = -Math.cos(angle);
        for (const side of [1, -1]) {
            const offset = i * 8 + (side === 1 ? 0 : 4);
            flat[offset] = centerX + side * sin * innerRadius;
            flat[offset + 1] = centerY + cos * innerRadius;
            flat[offset + 2] = centerX + side * sin * outerRadius;
            flat[offset + 3] = centerY + cos * outerRadius;
        }
    }
    return flat;
}

const PEAK_FALL_PER_FRAME = 1.5; // CSS pixels

// Markers that jump up with the signal and then fall slowly.
function buildPeakCapsArray(points, scale) {
    if (!peakCaps || peakCaps.length !== points.length) {
        peakCaps = Float32Array.from(points, point => point.y);
    }
    const flat = new Float32Array(points.length * 2);
    for (let i = 0; i < points.length; i++) {
        // y grows downwards, so the smaller value is the higher peak
        peakCaps[i] = Math.min(peakCaps[i] + PEAK_FALL_PER_FRAME * scale, points[i].y);
        flat[i * 2] = points[i].x;
        flat[i * 2 + 1] = peakCaps[i];
    }
    return flat;
}

function drawWithMode(points, mode) {
    if (!points || points.length === 0) return;
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
    gl.drawArrays(mode, 0, points.length / 2);
}

function setColorUniforms(topColor, midColor, bottomColor) {
    gl.uniform4fv(uniformTopColor, parseColorToVec4(topColor));
    gl.uniform4fv(uniformMidColor, parseColorToVec4(midColor));
    gl.uniform4fv(uniformBottomColor, parseColorToVec4(bottomColor));
}

function parseColorToVec4(color) {
    if (color.startsWith("#")) {
        const hex = color.replace("#", "");
        const size = hex.length === 3 ? 1 : 2;
        const r = parseInt(hex.substring(0, size).repeat(size === 1 ? 2 : 1), 16);
        const g = parseInt(hex.substring(size, size * 2).repeat(size === 1 ? 2 : 1), 16);
        const b = parseInt(hex.substring(size * 2, size * 3).repeat(size === 1 ? 2 : 1), 16);
        return [r / 255, g / 255, b / 255, 1];
    }

    const match = color.match(/rgba?\(([^)]+)\)/);
    if (match) {
        const parts = match[1].split(",").map((part) => parseFloat(part.trim()));
        const [r, g, b, a = 1] = parts;
        return [r / 255, g / 255, b / 255, a];
    }

    return [1, 1, 1, 1];
}

function createShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

function createProgram(vertexShader, fragmentShader) {
    const shaderProgram = gl.createProgram();
    gl.attachShader(shaderProgram, vertexShader);
    gl.attachShader(shaderProgram, fragmentShader);
    gl.linkProgram(shaderProgram);
    if (!gl.getProgramParameter(shaderProgram, gl.LINK_STATUS)) {
        console.error(gl.getProgramInfoLog(shaderProgram));
        gl.deleteProgram(shaderProgram);
        return null;
    }
    return shaderProgram;
}
