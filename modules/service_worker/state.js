import {
    BAND_COUNT, DEFAULT_FREQUENCIES, DEFAULT_QS, QUALITY_Q_SCALE,
    clampNumber, cleanFilter, cleanMasterGain, cleanPreset, cleanPresetName,
    cleanSbrOptions, cleanLimiterOptions, cleanStereoOptions, defaultFilters
} from '../shared/config.js';

export const PRESETS_PREFIX = "PRESETS.";

const FACTORY_PRESETS = {
    "Bass Boost": { frequencies: DEFAULT_FREQUENCIES, gains: [8, 6.5, 5, 3, 1, 0, 0, 0, 0, 0, 0], qs: DEFAULT_QS, gain: 1 },
    "Treble": { frequencies: DEFAULT_FREQUENCIES, gains: [0, 0, 0, 0, 0, 0, 1, 3, 5, 7, 8], qs: DEFAULT_QS, gain: 1 },
    "Loudness": { frequencies: DEFAULT_FREQUENCIES, gains: [6, 4, 3, 0, -1, -2, -1, 0, 3, 5, 7], qs: DEFAULT_QS, gain: 1 }
};

export const state = {
    gain: 1,
    filters: defaultFilters(),
    presets: {},
    streams: [], // [{ id, title, favIconUrl }] for tabs being equalized
    qualityMode: 'efficient',
    sbrOptions: cleanSbrOptions(),
    limiterOptions: cleanLimiterOptions(),
    stereoOptions: cleanStereoOptions(),
    autoHeadroom: false,
    bypass: false,
    visualizerFps: 30
};

// Older versions stored some values as JSON strings; corrupt entries fall back to defaults.
function parseStored(value) {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return undefined; }
}

export function cleanVisualizerFps(value) {
    return Math.round(clampNumber(value, 15, 120, 30));
}

export async function initState() {
    const [local, sync, session] = await Promise.all([
        chrome.storage.local.get(null),
        chrome.storage.sync.get(null),
        chrome.storage.session.get(null)
    ]);

    state.gain = cleanMasterGain(parseStored(local.GAIN));
    state.filters = defaultFilters().map((_, i) => cleanFilter(parseStored(local["filter" + i]), i));
    state.qualityMode = Object.hasOwn(QUALITY_Q_SCALE, local.QUALITY_MODE) ? local.QUALITY_MODE : 'efficient';
    state.sbrOptions = cleanSbrOptions(parseStored(local.SBR_OPTIONS));
    state.limiterOptions = cleanLimiterOptions(parseStored(local.LIMITER_OPTIONS));
    state.stereoOptions = cleanStereoOptions(local.STEREO_OPTIONS);
    state.autoHeadroom = local.AUTO_HEADROOM === true;
    state.visualizerFps = cleanVisualizerFps(local.VISUALIZER_FPS);

    // Session data survives service-worker restarts but not browser restarts.
    state.streams = Array.isArray(session.STREAMS) ? session.STREAMS : [];
    state.bypass = session.BYPASS === true;

    state.presets = {};
    for (const key in sync) {
        if (!key.startsWith(PRESETS_PREFIX)) continue;
        const name = cleanPresetName(key.slice(PRESETS_PREFIX.length));
        const preset = cleanPreset(sync[key]);
        if (name && preset) state.presets[name] = preset;
    }
    // Factory presets come back if deleted; a user preset with the same name wins.
    for (const name in FACTORY_PRESETS) {
        state.presets[name] ??= cleanPreset(FACTORY_PRESETS[name]);
    }
}

export function saveEq() {
    const items = { GAIN: JSON.stringify(state.gain) };
    for (let i = 0; i < BAND_COUNT; i++) items["filter" + i] = JSON.stringify(state.filters[i]);
    return chrome.storage.local.set(items);
}

export function saveSession() {
    return chrome.storage.session.set({ STREAMS: state.streams, BYPASS: state.bypass });
}

// Everything the audio engine needs, sent as one message.
export function dspState() {
    return {
        gain: state.gain,
        filters: state.filters,
        qScale: QUALITY_Q_SCALE[state.qualityMode],
        sbrOptions: state.sbrOptions,
        limiterOptions: state.limiterOptions,
        stereoOptions: state.stereoOptions,
        autoHeadroom: state.autoHeadroom,
        bypass: state.bypass,
        visualizerFps: state.visualizerFps
    };
}
