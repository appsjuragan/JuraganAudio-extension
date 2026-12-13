// Real-time audio processing: stereo tools -> EQ -> gain -> SBR -> limiter.
// The Rust/WASM engine does the work; the JS modules mirror it as a fallback.

import './polyfill.js';
import init, { JuraganAudioDSP } from './juragan_audio_dsp.js';
import { JuraganAudioFilters } from './modules/filters.js';
import { JuraganAudioFFT } from './modules/fft.js';
import { JuraganAudioDynamics } from './modules/dynamics.js';
import { JuraganAudioSBR } from './modules/sbr.js';

const NUM_FILTERS = 11;
const FILTER_TYPE_IDS = { lowshelf: 0, peaking: 1, highshelf: 2 };
// The WASM harmonic generator is harsher than the JS one, so it gets less gain.
const WASM_SBR_GAIN_SCALE = 0.6;
const STATUS_HZ = 15;
const FALLBACK_FFT_SIZE = 8192;

class JuraganAudioProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.wasmModule = options?.processorOptions?.wasmModule;

        this.filters = new JuraganAudioFilters(sampleRate, NUM_FILTERS);
        this.dynamics = new JuraganAudioDynamics(sampleRate);
        this.sbr = new JuraganAudioSBR();
        this.fft = null; // Only built if the JS fallback needs SBR detection

        this.outputGain = 1.0;
        this.bypass = false;
        this.stereo = { width: 1, balance: 0, mono: false };
        this.stereoActive = false;
        this.limiterOptions = null;
        this.scratchL = new Float32Array(128);
        this.scratchR = new Float32Array(128);

        this.samplesPerStatus = sampleRate / STATUS_HZ;
        this.samplesSinceStatus = 0;

        this.wasmDSP = null;
        this.wasmLoaded = false;

        this.port.onmessage = (event) => {
            if (event.data.type === 'state') this.applyState(event.data);
        };
        this.loadWasmModule();
    }

    async loadWasmModule() {
        try {
            await init({ module_or_path: this.wasmModule });
            this.wasmDSP = new JuraganAudioDSP(sampleRate);
            this.wasmLoaded = true;
            this.syncWasm();
        } catch (e) {
            this.reportWasmFailure(e);
        }
    }

    reportWasmFailure(error) {
        console.error('WASM DSP unavailable, using the JS engine:', error);
        this.wasmLoaded = false;
        this.port.postMessage({ type: 'wasmError', message: 'WASM DSP failed. Audio is running on the slower JS engine.' });
    }

    // One message carries the whole DSP state, so UI and audio cannot drift apart.
    applyState(state) {
        state.filters.forEach((f, i) => this.filters.setFilter(i, f.f, f.q * state.qScale, f.g));

        const headroomDb = state.autoHeadroom ? this.filters.peakGainDb() : 0;
        this.outputGain = state.gain * Math.pow(10, -headroomDb / 20);

        this.bypass = state.bypass;
        this.stereo = state.stereoOptions;
        this.stereoActive = this.stereo.mono || this.stereo.width !== 1 || this.stereo.balance !== 0;

        this.sbr.setOptions(state.sbrOptions.enabled, state.sbrOptions.gain);
        this.limiterOptions = state.limiterOptions;
        this.dynamics.setLimiterOptions(this.limiterOptions.enabled, this.limiterOptions.attack);

        this.syncWasm();
    }

    syncWasm() {
        if (!this.wasmLoaded) return;
        this.filters.filters.forEach((f, i) => {
            this.wasmDSP.set_filter(i, FILTER_TYPE_IDS[f.type], f.frequency, f.q, f.gain);
        });
        this.wasmDSP.set_gain(this.outputGain);
        this.wasmDSP.set_sbr_options(this.sbr.sbrEnabled, this.sbr.sbrUserGain * WASM_SBR_GAIN_SCALE);

        const limiter = this.limiterOptions;
        if (!limiter) return;
        this.wasmDSP.set_limiter_options(limiter.enabled, limiter.attack);
        this.wasmDSP.set_limiter_params(
            limiter.threshold,
            limiter.knee,
            limiter.detectorMode === 'rms' ? 1 : 0,
            limiter.lookaheadMs,
            limiter.rmsTimeMs
        );
    }

    // Mid/side width, mono fold-down and balance, written to the scratch buffers.
    applyStereo(leftIn, rightIn, blockSize) {
        if (this.scratchL.length !== blockSize) {
            this.scratchL = new Float32Array(blockSize);
            this.scratchR = new Float32Array(blockSize);
        }
        const { balance, mono } = this.stereo;
        const width = mono ? 0 : this.stereo.width;
        const leftGain = balance > 0 ? 1 - balance : 1;
        const rightGain = balance < 0 ? 1 + balance : 1;
        for (let i = 0; i < blockSize; i++) {
            const mid = (leftIn[i] + rightIn[i]) * 0.5;
            const side = (leftIn[i] - rightIn[i]) * 0.5 * width;
            this.scratchL[i] = (mid + side) * leftGain;
            this.scratchR[i] = (mid - side) * rightGain;
        }
    }

    processJs(leftIn, rightIn, leftOut, rightOut, blockSize) {
        const gain = this.outputGain;
        for (let i = 0; i < blockSize; i++) leftOut[i] = this.filters.process(leftIn[i], 0) * gain;
        if (rightOut !== leftOut) {
            for (let i = 0; i < blockSize; i++) rightOut[i] = this.filters.process(rightIn[i], 1) * gain;
        }
        this.sbr.processBlock(leftOut, rightOut, blockSize);
        this.dynamics.processBlock(leftOut, rightOut, blockSize);

        if (this.sbr.sbrEnabled) {
            this.fft ??= new JuraganAudioFFT(FALLBACK_FFT_SIZE);
            const buffer = this.fft.getBuffer();
            buffer.copyWithin(0, blockSize);
            const offset = buffer.length - blockSize;
            for (let i = 0; i < blockSize; i++) buffer[offset + i] = (leftOut[i] + rightOut[i]) * 0.5;
        }
    }

    readJsStatus() {
        if (this.sbr.sbrEnabled && this.fft) {
            this.sbr.detectSBR(this.fft.performFFT(this.fft.getBuffer()), sampleRate);
        }
        const minGain = this.dynamics.getMinReduction();
        this.dynamics.resetMinReduction();
        return {
            limiterReduction: minGain < 1.0 ? 20 * Math.log10(minGain) : 0,
            sbrActive: this.sbr.sbrActive
        };
    }

    // Limiter and SBR indicators only; the spectrum comes from an AnalyserNode.
    postStatus(blockSize) {
        this.samplesSinceStatus += blockSize;
        if (this.samplesSinceStatus < this.samplesPerStatus) return;
        this.samplesSinceStatus = 0;

        let status = { limiterReduction: 0, sbrActive: false };
        if (!this.bypass) {
            status = this.wasmLoaded
                ? { limiterReduction: this.wasmDSP.get_reduction_db(), sbrActive: this.wasmDSP.is_sbr_active() }
                : this.readJsStatus();
        }
        this.port.postMessage({ type: 'status', ...status });
    }

    process(inputs, outputs) {
        const input = inputs[0];
        const output = outputs[0];
        if (!input || input.length === 0) return true;

        const blockSize = input[0].length;
        let leftIn = input[0];
        let rightIn = input[1] || input[0];
        const leftOut = output[0];
        const rightOut = output[1] || output[0];

        if (this.bypass) {
            leftOut.set(leftIn);
            if (rightOut !== leftOut) rightOut.set(rightIn);
            this.postStatus(blockSize);
            return true;
        }

        if (this.stereoActive) {
            this.applyStereo(leftIn, rightIn, blockSize);
            leftIn = this.scratchL;
            rightIn = this.scratchR;
        }

        if (this.wasmLoaded) {
            try {
                this.wasmDSP.process_stereo(leftIn, rightIn, leftOut, rightOut);
            } catch (e) {
                this.reportWasmFailure(e);
            }
        }
        if (!this.wasmLoaded) this.processJs(leftIn, rightIn, leftOut, rightOut, blockSize);

        this.postStatus(blockSize);
        return true;
    }
}

registerProcessor('juragan-audio-processor', JuraganAudioProcessor);
