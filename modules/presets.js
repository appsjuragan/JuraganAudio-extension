import { parseAutoEq } from './shared/autoeq.js';

const MAX_IMPORT_BYTES = 1024 * 1024;

let presetsCache = {};

export function updatePresetsUI(userPresets, onPresetClick, currentFilters, currentGain) {
    // The service worker already merges the factory presets in.
    const allPresets = userPresets || {};
    presetsCache = allPresets; // Cache for export

    const select = document.getElementById("presetSelect");
    if (!select) return;

    select.innerHTML = '<option value="" disabled selected>Select preset</option>';

    const keys = Object.keys(allPresets);
    let matchedPreset = null;

    if (currentFilters && currentFilters.length > 0) {
        matchedPreset = keys.find(key => {
            const p = allPresets[key];
            if (!p || !p.frequencies || !p.gains || !p.qs) return false;

            const presetGain = (p.gain !== undefined) ? p.gain : 1;
            const liveGain = (currentGain !== undefined) ? currentGain : 1;
            if (Math.abs(presetGain - liveGain) > 0.05) return false;

            if (p.frequencies.length !== currentFilters.length) return false;

            for (let i = 0; i < currentFilters.length; i++) {
                const f = currentFilters[i];
                if (Math.abs(p.frequencies[i] - f.frequency) > 1) return false;
                if (Math.abs(p.gains[i] - f.gain) > 0.1) return false;
                if (Math.abs(p.qs[i] - f.q) > 0.05) return false;
            }
            return true;
        });
    }

    keys.forEach(key => {
        const option = document.createElement("option");
        option.value = key;
        option.innerText = key;
        select.appendChild(option);
    });

    const input = document.getElementById("presetNameInput");

    if (matchedPreset) {
        select.value = matchedPreset;
        if (input && document.activeElement !== input) {
            input.value = matchedPreset;
        }
    } else {
        select.value = "";
        // If no match, clear input? Or assume "dirty"?
        // User Request: "if non dirty preset, stay preset name selection...".
        if (input && document.activeElement !== input) {
            input.value = "";
        }
    }

    select.onchange = () => {
        const key = select.value;
        const presetData = allPresets[key];
        // Pass BOTH key and data
        if (onPresetClick) onPresetClick(key, presetData);

        if (input) input.value = key;
    };
}

export async function exportPresets(name) {
    let presets = presetsCache;
    // Fallback if empty cache (only user presets usually exported from storage, but here we export cache which helps)
    if (!presets || Object.keys(presets).length === 0) {
        return false;
    }

    const blob = new Blob([JSON.stringify(presets, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const filename = name ? `JuraganAudio_${name.replace(/\s+/g, '_')}.json` : "JuraganAudio_presets.json";
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();

    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 100);

    return true;
}

// Reads a JuraganAudio JSON export, or an Equalizer APO / AutoEq "ParametricEQ.txt" profile.
// onPresets(presets, droppedFilters) or onError(message) is called once.
export function importPresets(file, onPresets, onError) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
        onError("That file is too large to be a preset file.");
        return;
    }

    const reader = new FileReader();
    reader.onerror = () => onError("Could not read that file.");
    reader.onload = (e) => {
        const text = e.target.result;
        try {
            const presets = JSON.parse(text);
            if (presets && typeof presets === 'object') onPresets(presets, 0);
            else onError("No presets found in that file.");
        } catch {
            const autoEq = parseAutoEq(text);
            if (!autoEq) {
                onError("Not a preset file: expected JSON or an AutoEq ParametricEQ.txt profile.");
                return;
            }
            const name = file.name.replace(/\.[^.]+$/, '');
            onPresets({ [name]: autoEq.preset }, autoEq.dropped);
        }
    };
    reader.readAsText(file);
}
