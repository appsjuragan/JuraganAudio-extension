import { biquadCoefficients, magnitudeDb } from './biquad.js';

// 64 log-spaced probe frequencies, 20 Hz to 20 kHz, for the peak-boost estimate.
const PROBE_FREQUENCIES = Array.from({ length: 64 }, (_, i) => 20 * Math.pow(1000, i / 63));

// JS mirror of the EQ: source of the values pushed to WASM, and the fallback DSP.
export class JuraganAudioFilters {
    constructor(sampleRate, numFilters) {
        this.sampleRate = sampleRate;
        this.filters = Array.from({ length: numFilters }, (_, index) => ({
            type: index === 0 ? 'lowshelf' : (index === numFilters - 1 ? 'highshelf' : 'peaking'),
            frequency: 1000, gain: 0, q: 1,
            b0: 1, b1: 0, b2: 0, a1: 0, a2: 0,
            x1: [0, 0], x2: [0, 0], y1: [0, 0], y2: [0, 0]
        }));
    }

    setFilter(index, frequency, q, gain) {
        const filter = this.filters[index];
        if (!filter) return;
        filter.frequency = frequency;
        filter.q = q;
        filter.gain = gain;
        Object.assign(filter, biquadCoefficients(filter.type, frequency, q, gain, this.sampleRate));
    }

    // Largest boost of the whole EQ curve in dB (0 when the curve only cuts).
    peakGainDb() {
        let peak = 0;
        for (const frequency of PROBE_FREQUENCIES) {
            let sum = 0;
            for (const filter of this.filters) sum += magnitudeDb(filter, frequency, this.sampleRate);
            if (sum > peak) peak = sum;
        }
        return peak;
    }

    // Runs one sample through every band. channel is 0 (left) or 1 (right).
    process(input, channel) {
        let sample = input;
        for (const f of this.filters) {
            const output = f.b0 * sample + f.b1 * f.x1[channel] + f.b2 * f.x2[channel]
                - f.a1 * f.y1[channel] - f.a2 * f.y2[channel];
            f.x2[channel] = f.x1[channel]; f.x1[channel] = sample;
            f.y2[channel] = f.y1[channel]; f.y1[channel] = output;
            sample = output;
        }
        return sample;
    }
}
