// Single source of truth for EQ band layout, defaults and input validation.
// Every value that reaches storage or the audio engine passes through here.

export const BAND_COUNT = 11;
export const DEFAULT_FREQUENCIES = [20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240, 20480];
export const DEFAULT_QS = [0.5, 0.55, 0.6, 0.7, 0.8, 0.9, 1.0, 1.2, 1.4, 1.6, 0.5];

// Quality modes sharpen every band by this factor (applied to the audio and the graph).
export const QUALITY_Q_SCALE = { efficient: 1, quality: 1.25, hifi: 1.5 };

const MAX_FREQUENCY = 22050;
const MAX_GAIN_DB = 30;
const MAX_MASTER_GAIN = Math.pow(10, MAX_GAIN_DB / 20);
const MAX_PRESET_NAME_LENGTH = 60;
export const MAX_IMPORTED_PRESETS = 100;

export const SBR_DEFAULTS = { enabled: false, gain: 1.0 };
export const STEREO_DEFAULTS = { width: 1, balance: 0, mono: false };
export const LIMITER_DEFAULTS = {
    enabled: true,
    attack: 0.01, // seconds. Measured: 100 ms let a +3.5 dB tone through 1.9 dB over full scale, 10 ms 0.5 dB
    threshold: 0.95,
    knee: 0.05,
    lookaheadMs: 2.0,
    detectorMode: 'peak',
    rmsTimeMs: 50
};

// Finite number inside [min, max], or the fallback when the input is not a number.
export function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
}

export function filterTypeForIndex(index) {
    if (index === 0) return 'lowshelf';
    return index === BAND_COUNT - 1 ? 'highshelf' : 'peaking';
}

export function defaultFilters() {
    return DEFAULT_FREQUENCIES.map((f, i) => ({ f, g: 0, q: DEFAULT_QS[i] }));
}

export function cleanFilter(raw, index) {
    return {
        f: clampNumber(raw?.f, 10, MAX_FREQUENCY, DEFAULT_FREQUENCIES[index]),
        g: clampNumber(raw?.g, -MAX_GAIN_DB, MAX_GAIN_DB, 0),
        q: clampNumber(raw?.q, 0.2, 11, DEFAULT_QS[index])
    };
}

export function cleanMasterGain(value) {
    return clampNumber(value, 1 / MAX_MASTER_GAIN, MAX_MASTER_GAIN, 1);
}

export function cleanSbrOptions(raw) {
    return {
        enabled: raw?.enabled === true,
        gain: clampNumber(raw?.gain, 0, 15, SBR_DEFAULTS.gain)
    };
}

export function cleanLimiterOptions(raw) {
    const d = LIMITER_DEFAULTS;
    return {
        enabled: raw?.enabled !== false,
        attack: clampNumber(raw?.attack, 0.001, 1, d.attack),
        threshold: clampNumber(raw?.threshold, 0.1, 1.2, d.threshold),
        knee: clampNumber(raw?.knee, 0, 0.5, d.knee),
        lookaheadMs: clampNumber(raw?.lookaheadMs, 0, 10, d.lookaheadMs),
        detectorMode: raw?.detectorMode === 'rms' ? 'rms' : 'peak',
        rmsTimeMs: clampNumber(raw?.rmsTimeMs, 1, 500, d.rmsTimeMs)
    };
}

export function cleanStereoOptions(raw) {
    return {
        width: clampNumber(raw?.width, 0, 2, STEREO_DEFAULTS.width),
        balance: clampNumber(raw?.balance, -1, 1, STEREO_DEFAULTS.balance),
        mono: raw?.mono === true
    };
}

// Returns a trimmed, printable name, or '' when nothing usable is left.
export function cleanPresetName(name) {
    if (typeof name !== 'string') return '';
    return name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_PRESET_NAME_LENGTH);
}

// Normalises a preset from storage or an imported file. Returns null if it is not a preset.
export function cleanPreset(raw) {
    if (!raw || !Array.isArray(raw.gains)) return null;
    const filters = DEFAULT_FREQUENCIES.map((_, i) => cleanFilter({
        f: raw.frequencies?.[i], g: raw.gains[i], q: raw.qs?.[i]
    }, i));
    return {
        frequencies: filters.map(f => f.f),
        gains: filters.map(f => f.g),
        qs: filters.map(f => f.q),
        gain: cleanMasterGain(raw.gain)
    };
}
