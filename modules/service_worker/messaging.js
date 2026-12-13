import { state, PRESETS_PREFIX } from './state.js';
import {
    QUALITY_Q_SCALE, MAX_IMPORTED_PRESETS, filterTypeForIndex, cleanPreset, cleanPresetName
} from '../shared/config.js';

// sendMessage rejects when no other extension page is open; that is not an error here.
export function send(message) {
    return chrome.runtime.sendMessage(message).catch(() => { });
}

// Shows a toast in the popup, if it is open.
export function notify(message) {
    send({ type: "notice", message });
}

export async function sendFullStatus() {
    // If Chrome closed the offscreen document, its streams are gone too.
    if (state.streams.length && !(await chrome.offscreen.hasDocument())) state.streams = [];

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const current = activeTab && state.streams.find(s => s.id === activeTab.id);
    if (current && activeTab.title) current.title = activeTab.title;

    send({
        type: "sendWorkspaceStatus",
        eqFilters: state.filters.map((f, i) => ({ frequency: f.f, gain: f.g, q: f.q, type: filterTypeForIndex(i) })),
        streams: state.streams,
        gain: state.gain,
        qualityMode: state.qualityMode,
        qScale: QUALITY_Q_SCALE[state.qualityMode],
        sbrOptions: state.sbrOptions,
        limiterOptions: state.limiterOptions,
        stereoOptions: state.stereoOptions,
        autoHeadroom: state.autoHeadroom,
        bypass: state.bypass,
        visualizerFps: state.visualizerFps,
        presets: state.presets
    });
    send({ type: "sendCurrentTabStatus", streaming: Boolean(current) });
}

async function storePresets(presets) {
    const items = {};
    for (const name in presets) items[PRESETS_PREFIX + name] = presets[name];
    try {
        await chrome.storage.sync.set(items);
    } catch (e) {
        notify("Could not save: " + e.message); // e.g. sync storage quota reached
        return false;
    }
    Object.assign(state.presets, presets);
    return true;
}

export async function handleSavePreset(msg) {
    const name = cleanPresetName(msg.preset);
    if (!name) return;
    const preset = {
        frequencies: state.filters.map(f => f.f),
        gains: state.filters.map(f => f.g),
        qs: state.filters.map(f => f.q),
        gain: state.gain
    };
    if (await storePresets({ [name]: preset })) notify("Preset '" + name + "' saved.");
    sendFullStatus();
}

export async function handleDeletePreset(msg) {
    const name = cleanPresetName(msg.preset);
    await chrome.storage.sync.remove(PRESETS_PREFIX + name);
    delete state.presets[name];
    sendFullStatus();
}

// Imported files are untrusted: every preset is validated and clamped before it is stored.
export async function handleImportPresets(msg) {
    const accepted = {};
    let count = 0;
    for (const key of Object.keys(msg.presets || {})) {
        const name = cleanPresetName(key);
        const preset = cleanPreset(msg.presets[key]);
        if (!name || !preset) continue;
        accepted[name] = preset;
        if (++count >= MAX_IMPORTED_PRESETS) break;
    }
    if (count === 0) {
        notify("No valid presets found in that file.");
        return;
    }
    if (await storePresets(accepted)) notify(count + (count === 1 ? " preset imported." : " presets imported."));
    sendFullStatus();
}
