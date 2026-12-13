// Service worker (Manifest V3): owns the settings, persists them and drives the offscreen audio engine.

import { state, initState, saveEq, saveSession, cleanVisualizerFps } from './modules/service_worker/state.js';
import { ensureOffscreen, resetOffscreen, sendToOffscreen, pushDspState } from './modules/service_worker/offscreen.js';
import {
    sendFullStatus, notify, handleSavePreset, handleDeletePreset, handleImportPresets
} from './modules/service_worker/messaging.js';
import {
    BAND_COUNT, QUALITY_Q_SCALE, cleanFilter, cleanMasterGain, cleanPreset,
    cleanSbrOptions, cleanLimiterOptions, cleanStereoOptions, defaultFilters
} from './modules/shared/config.js';

const MAX_TITLE_LENGTH = 200;

function isBandIndex(index) {
    return Number.isInteger(index) && index >= 0 && index < BAND_COUNT;
}

function isStreaming(tabId) {
    return state.streams.some(s => s.id === tabId);
}

function removeStream(tabId) {
    state.streams = state.streams.filter(s => s.id !== tabId);
    saveSession();
    sendFullStatus();
}

// Saves a setting, pushes it to the audio engine and refreshes the popup.
function applySetting(storageItems) {
    if (storageItems) chrome.storage.local.set(storageItems);
    pushDspState();
    sendFullStatus();
}

function applyEq(filters, gain) {
    state.filters = filters;
    state.gain = gain;
    saveEq();
    applySetting();
}

const handlers = {
    // --- From the offscreen document ---
    streamStarted: () => sendFullStatus(),
    streamEnded: (msg) => removeStream(msg.tabId),
    captureError(msg) {
        removeStream(msg.tabId);
        notify("Could not capture this tab: " + msg.error);
    },

    // --- From the popup ---
    async eqTab(msg) {
        if (msg.on === false) {
            let tabId = msg.tabId;
            if (!Number.isInteger(tabId)) {
                const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
                tabId = activeTab?.id;
            }
            if (Number.isInteger(tabId)) sendToOffscreen({ type: 'stopStream', tabId });
            return;
        }
        if (typeof msg.streamId !== 'string' || !Number.isInteger(msg.tabId)) return;

        await ensureOffscreen();
        if (isStreaming(msg.tabId)) return;
        // Title and icon are captured once here, so the broad "tabs" permission is not needed.
        state.streams.push({
            id: msg.tabId,
            title: String(msg.title || 'Tab').slice(0, MAX_TITLE_LENGTH),
            favIconUrl: /^https?:\/\//.test(msg.favIconUrl) ? msg.favIconUrl : ''
        });
        saveSession();
        await pushDspState();
        sendToOffscreen({ type: 'startStream', streamId: msg.streamId, tabId: msg.tabId });
    },

    modifyFilter(msg) {
        if (!isBandIndex(msg.index)) return;
        state.filters[msg.index] = cleanFilter({ f: msg.frequency, g: msg.gain, q: msg.q }, msg.index);
        chrome.storage.local.set({ ["filter" + msg.index]: JSON.stringify(state.filters[msg.index]) });
        pushDspState(); // No status broadcast: the popup is mid-drag and already shows this value
    },
    modifyGain(msg) {
        state.gain = cleanMasterGain(msg.gain);
        chrome.storage.local.set({ GAIN: JSON.stringify(state.gain) });
        pushDspState();
    },
    resetFilter(msg) {
        if (!isBandIndex(msg.index)) return;
        state.filters[msg.index].g = 0;
        applySetting({ ["filter" + msg.index]: JSON.stringify(state.filters[msg.index]) });
    },
    resetFilters: () => applyEq(defaultFilters(), 1),
    preset(msg) {
        // Prefer the stored copy; data sent by the popup is validated like an import.
        const preset = cleanPreset(state.presets[msg.preset] ?? msg.presetData);
        if (!preset) return;
        applyEq(preset.frequencies.map((f, i) => ({ f, g: preset.gains[i], q: preset.qs[i] })), preset.gain);
    },

    setQualityMode(msg) {
        if (!Object.hasOwn(QUALITY_Q_SCALE, msg.mode)) return;
        state.qualityMode = msg.mode;
        applySetting({ QUALITY_MODE: msg.mode });
    },
    setSbrOptions(msg) {
        state.sbrOptions = cleanSbrOptions(msg.options);
        applySetting({ SBR_OPTIONS: JSON.stringify(state.sbrOptions) });
    },
    setLimiterOptions(msg) {
        state.limiterOptions = cleanLimiterOptions(msg.options);
        applySetting({ LIMITER_OPTIONS: JSON.stringify(state.limiterOptions) });
    },
    setStereoOptions(msg) {
        state.stereoOptions = cleanStereoOptions(msg.options);
        applySetting({ STEREO_OPTIONS: state.stereoOptions });
    },
    setAutoHeadroom(msg) {
        state.autoHeadroom = msg.enabled === true;
        applySetting({ AUTO_HEADROOM: state.autoHeadroom });
    },
    setVisualizerFps(msg) {
        state.visualizerFps = cleanVisualizerFps(msg.fps);
        applySetting({ VISUALIZER_FPS: state.visualizerFps });
    },
    setBypass(msg) {
        state.bypass = msg.enabled === true;
        saveSession();
        applySetting();
    },

    savePreset: handleSavePreset,
    deletePreset: handleDeletePreset,
    importPresets: handleImportPresets,
    getFullRefresh: () => sendFullStatus(),

    async fullReset() {
        await Promise.all([chrome.storage.local.clear(), chrome.storage.sync.clear(), chrome.storage.session.clear()]);
        await resetOffscreen(); // Stops all audio
        await initState();
        sendFullStatus();
    }
};

// Messages can arrive before storage has loaded (the worker is restarted often), so all wait on this.
const ready = initState();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !msg || msg.target === 'offscreen') return;

    if (msg.type === 'isTabStreaming') {
        ready.then(() => sendResponse({ streaming: isStreaming(msg.tabId) }));
        return true; // Keep the channel open for the async response
    }
    if (Object.hasOwn(handlers, msg.type)) {
        ready.then(() => handlers[msg.type](msg)).catch(e => console.error(msg.type, e));
    }
});

chrome.tabs.onRemoved.addListener((tabId) => {
    ready.then(() => { if (isStreaming(tabId)) removeStream(tabId); });
});
