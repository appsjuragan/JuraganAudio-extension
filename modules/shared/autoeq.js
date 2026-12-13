import { BAND_COUNT, DEFAULT_FREQUENCIES, DEFAULT_QS } from './config.js';

const PREAMP_LINE = /^Preamp:\s*(-?[\d.]+)\s*dB/i;
const FILTER_LINE = /^Filter\s*\d*:\s*ON\s+(PK|LSC?|HSC?)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+(-?[\d.]+)\s*dB(?:\s+Q\s+([\d.]+))?/i;
const ENABLED_FILTER = /^Filter\s*\d*:\s*ON\b/i;
const DEFAULT_SHELF_Q = 0.707;

// Converts an Equalizer APO / AutoEq "ParametricEQ.txt" profile to a preset.
// The engine has 1 low shelf, 9 peaking bands and 1 high shelf; filters beyond
// that are counted in `dropped`. Returns null when the text holds no filters.
export function parseAutoEq(text) {
    const preset = {
        frequencies: [...DEFAULT_FREQUENCIES],
        gains: new Array(BAND_COUNT).fill(0),
        qs: [...DEFAULT_QS],
        gain: 1
    };
    const lastBand = BAND_COUNT - 1;
    let nextPeakingBand = 1;
    let lowShelfUsed = false, highShelfUsed = false;
    let parsed = 0, dropped = 0;

    for (const line of String(text).split(/\r?\n/)) {
        const preamp = line.trim().match(PREAMP_LINE);
        if (preamp) {
            preset.gain = Math.pow(10, parseFloat(preamp[1]) / 20);
            continue;
        }
        const filter = line.trim().match(FILTER_LINE);
        if (!filter) {
            if (ENABLED_FILTER.test(line.trim())) dropped++; // A type the engine has no band for (LP, HP, notch...)
            continue;
        }

        const type = filter[1].toUpperCase();
        let band = -1;
        if (type === 'PK' && nextPeakingBand < lastBand) band = nextPeakingBand++;
        else if (type.startsWith('LS') && !lowShelfUsed) { band = 0; lowShelfUsed = true; }
        else if (type.startsWith('HS') && !highShelfUsed) { band = lastBand; highShelfUsed = true; }

        if (band < 0) { dropped++; continue; }
        preset.frequencies[band] = parseFloat(filter[2]);
        preset.gains[band] = parseFloat(filter[3]);
        preset.qs[band] = filter[4] ? parseFloat(filter[4]) : DEFAULT_SHELF_Q;
        parsed++;
    }
    return parsed > 0 ? { preset, dropped } : null;
}
