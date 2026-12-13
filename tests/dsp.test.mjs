// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { biquadCoefficients, magnitudeDb } from '../worklet/modules/biquad.js';
import { JuraganAudioFilters } from '../worklet/modules/filters.js';
import { JuraganAudioFFT } from '../worklet/modules/fft.js';
import { parseAutoEq } from '../modules/shared/autoeq.js';
import { cleanPreset, cleanPresetName, cleanFilter, BAND_COUNT } from '../modules/shared/config.js';
import { dbToGain, gainToDb } from '../modules/eq-math.js';

const FS = 48000;
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);

test('peaking filter gives its gain at the centre frequency and is flat far away', () => {
    const c = biquadCoefficients('peaking', 1000, 1, 6, FS);
    near(magnitudeDb(c, 1000, FS), 6, 0.01);
    near(magnitudeDb(c, 20, FS), 0, 0.1);
});

test('shelves reach their gain at the far end', () => {
    near(magnitudeDb(biquadCoefficients('lowshelf', 100, 0.7, 8, FS), 10, FS), 8, 0.2);
    near(magnitudeDb(biquadCoefficients('highshelf', 8000, 0.7, -5, FS), 23000, FS), -5, 0.2);
});

test('JS fallback EQ matches the predicted gain on a sine wave', () => {
    const filters = new JuraganAudioFilters(FS, BAND_COUNT);
    filters.setFilter(5, 1000, 1, 6);
    let peak = 0;
    for (let n = 0; n < FS; n++) {
        const out = filters.process(Math.sin(2 * Math.PI * 1000 * n / FS), 0);
        assert.ok(Number.isFinite(out));
        if (n > FS / 2) peak = Math.max(peak, Math.abs(out));
    }
    near(20 * Math.log10(peak), 6, 0.05);
    near(filters.peakGainDb(), 6, 0.2); // auto headroom would remove this boost
});

test('JS fallback keeps left and right channel state apart', () => {
    const filters = new JuraganAudioFilters(FS, BAND_COUNT);
    filters.setFilter(0, 100, 0.7, 12);
    for (let n = 0; n < 100; n++) filters.process(1, 0);
    assert.equal(filters.process(0, 1), 0);
});

test('fallback FFT finds a sine at the right bin with linear magnitude', () => {
    const fft = new JuraganAudioFFT(1024);
    const buffer = fft.getBuffer();
    for (let n = 0; n < 1024; n++) buffer[n] = Math.sin(2 * Math.PI * 64 * n / 1024);
    const magnitudes = fft.performFFT(buffer);
    assert.equal(magnitudes.indexOf(Math.max(...magnitudes)), 64);
    near(magnitudes[64], 256, 2); // N/4 for a Hann-windowed unit sine
});

test('AutoEq profile maps shelves and peaks onto the 11 bands', () => {
    const profile = [
        'Preamp: -6.0 dB',
        'Filter 1: ON LSC Fc 105 Hz Gain 6.5 dB Q 0.70',
        'Filter 2: ON PK Fc 180 Hz Gain -3.2 dB Q 0.55',
        'Filter 3: OFF PK Fc 500 Hz Gain 9 dB Q 1',
        'Filter 4: ON HSC Fc 10000 Hz Gain 2.0 dB Q 0.70',
        'Filter 5: ON LP Fc 18000 Hz'
    ].join('\r\n');
    const { preset, dropped } = parseAutoEq(profile);
    near(preset.gain, 0.501, 0.001);
    assert.deepEqual([preset.frequencies[0], preset.gains[0], preset.qs[0]], [105, 6.5, 0.7]);
    assert.deepEqual([preset.frequencies[1], preset.gains[1], preset.qs[1]], [180, -3.2, 0.55]);
    assert.deepEqual([preset.frequencies[10], preset.gains[10]], [10000, 2]);
    assert.equal(preset.gains[2], 0); // the OFF filter is ignored
    assert.equal(dropped, 1);        // the low-pass has no matching band
});

test('AutoEq import counts filters that do not fit and rejects other text', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `Filter ${i + 1}: ON PK Fc ${100 * (i + 1)} Hz Gain 1 dB Q 1`);
    assert.equal(parseAutoEq(lines.join('\n')).dropped, 3);
    assert.equal(parseAutoEq('hello world'), null);
});

test('imported presets are clamped to safe values', () => {
    const preset = cleanPreset({ gains: [999, 'x', null, NaN], frequencies: [-5, 1e9], qs: [0], gain: 1e9 });
    assert.equal(preset.gains.length, BAND_COUNT);
    assert.equal(preset.gains[0], 30);
    assert.equal(preset.gains[1], 0);
    assert.equal(preset.frequencies[0], 10);
    assert.equal(preset.frequencies[1], 22050);
    assert.equal(preset.qs[0], 0.2);
    assert.ok(preset.gain <= 31.7);
    assert.ok(Object.values(preset).flat().every(Number.isFinite));
    assert.equal(cleanPreset({ gains: 'no' }), null);
    assert.equal(cleanPreset(null), null);
    assert.equal(cleanFilter(undefined, 3).f, 160);
});

test('preset names are trimmed, printable and bounded', () => {
    assert.equal(cleanPresetName('  My\u0000 Preset\n '), 'My Preset');
    assert.equal(cleanPresetName('x'.repeat(500)).length, 60);
    assert.equal(cleanPresetName(42), '');
});

test('volume scale uses amplitude decibels', () => {
    near(dbToGain(6), 1.995, 0.001);
    near(gainToDb(dbToGain(-12)), -12, 1e-9);
});
