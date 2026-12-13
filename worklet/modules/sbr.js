export class JuraganAudioSBR {
    constructor() {
        this.sbrEnabled = false;
        this.sbrActive = false;
        this.sbrUserGain = 1.0;

        // Envelope followers (per channel)
        this.envFastL = 0.0;
        this.envSlowL = 0.0;
        this.tailL = 0.0;
        this.envFastR = 0.0;
        this.envSlowR = 0.0;
        this.tailR = 0.0;

        // Two-stage high-pass filter state (cascaded for steeper roll-off)
        // Stage 1 HP
        this.hp1L = { x1: 0, y1: 0 };
        this.hp1R = { x1: 0, y1: 0 };
        // Stage 2 HP
        this.hp2L = { x1: 0, y1: 0 };
        this.hp2R = { x1: 0, y1: 0 };

        // Noise HP state (per channel, independent noise seeds)
        this.noiseHpL = 0; this.noiseX1L = 0;
        this.noiseHpR = 0; this.noiseX1R = 0;

        // --- Tuned parameters for warm, non-metallic SBR ---

        // HP filter coefficient: higher = higher cutoff frequency
        // At 48kHz, 0.82 ≈ 11kHz cutoff per stage, cascaded ≈ steeper roll-off
        // This ensures only the very top "air band" feeds the harmonic generator,
        // preventing mid-range content from creating harsh/metallic artifacts.
        this.alphaHpf = 0.82;

        // Envelope follower time constants
        this.alphaFast = 0.88;   // Fast attack (slightly slower to reduce spikiness)
        this.alphaSlow = 0.995;  // Slow reference (smoother baseline)

        // Tail decay — how long synthesized shimmer lingers
        this.tailDecay = 0.9992;

        // Soft-clip waveshaper knee — prevents harsh harmonic edges
        this.softClipThreshold = 0.4;
    }

    setOptions(enabled, gain) {
        this.sbrEnabled = enabled;
        if (!enabled) this.sbrActive = false;
        if (gain !== undefined) this.sbrUserGain = gain;
    }

    detectSBR(magnitudes, sampleRate) {
        if (!this.sbrEnabled) {
            this.sbrActive = false;
            return;
        }

        const binSize = sampleRate / 8192; // FFT Size is 8192 (4096*2)

        const refStart = Math.floor(2000 / binSize);
        const refEnd = Math.floor(4500 / binSize);
        const cutStart = Math.floor(8000 / binSize);
        const cutEnd = Math.floor(12000 / binSize);
        const highStart = Math.floor(14000 / binSize);
        const highEnd = Math.floor(18000 / binSize);

        let sumRef = 0, countRef = 0;
        for (let i = refStart; i < refEnd && i < magnitudes.length; i++) {
            sumRef += magnitudes[i];
            countRef++;
        }

        let sumCut = 0, countCut = 0;
        for (let i = cutStart; i < cutEnd && i < magnitudes.length; i++) {
            sumCut += magnitudes[i];
            countCut++;
        }

        let sumHigh = 0, countHigh = 0;
        for (let i = highStart; i < highEnd && i < magnitudes.length; i++) {
            sumHigh += magnitudes[i];
            countHigh++;
        }

        const avgRef = countRef > 0 ? sumRef / countRef : 0.0001;
        const avgCut = countCut > 0 ? sumCut / countCut : 0;
        const avgHigh = countHigh > 0 ? sumHigh / countHigh : 0;

        if (avgRef > 0.002) {
            const hifiRatio = avgHigh / avgRef;
            const cutoffRatio = avgCut / avgRef;

            if (hifiRatio > 0.02) {
                this.sbrActive = false;
                return;
            }

            if (cutoffRatio < 0.04) {
                this.sbrActive = true;
            } else {
                this.sbrActive = false;
            }
        }
    }

    /**
     * Soft-clip waveshaper: produces smoother, more musical harmonics
     * compared to hard rectification (Math.abs). Uses tanh-like curve
     * that smoothly saturates, avoiding the harsh discontinuity at zero
     * crossing that causes metallic artifacts.
     */
    softClip(x) {
        const t = this.softClipThreshold;
        const ax = Math.abs(x);
        if (ax <= t) {
            // Below threshold: gentle quadratic curve
            return (x * x) / (2.0 * t);
        }
        // Above threshold: compressed output with smooth transition
        return ax - t * 0.5;
    }

    processBlock(blockL, blockR, blockSize) {
        if (!this.sbrEnabled || !this.sbrActive) return;

        // Reduced base makeup gain for less aggressive SBR
        const makeup = 0.5 * this.sbrUserGain;

        for (let i = 0; i < blockSize; i++) {
            let l = blockL[i];
            let r = blockR[i] || l;

            // 1. Two-stage cascaded High Pass Filter (steeper roll-off → cleaner air band)
            // Stage 1
            let hp1L = this.alphaHpf * (this.hp1L.y1 + l - this.hp1L.x1);
            this.hp1L.x1 = l; this.hp1L.y1 = hp1L;

            let hp1R = this.alphaHpf * (this.hp1R.y1 + r - this.hp1R.x1);
            this.hp1R.x1 = r; this.hp1R.y1 = hp1R;

            // Stage 2
            let hpL = this.alphaHpf * (this.hp2L.y1 + hp1L - this.hp2L.x1);
            this.hp2L.x1 = hp1L; this.hp2L.y1 = hpL;

            let hpR = this.alphaHpf * (this.hp2R.y1 + hp1R - this.hp2R.x1);
            this.hp2R.x1 = hp1R; this.hp2R.y1 = hpR;

            // 2. Harmonic Generator — soft-clip waveshaper (warm saturation, not harsh rectification)
            let harmL = this.softClip(hpL);
            let harmR = this.softClip(hpR);

            // 3. Transient Detection with smoothed envelope
            this.envFastL = this.alphaFast * this.envFastL + (1.0 - this.alphaFast) * harmL;
            this.envSlowL = this.alphaSlow * this.envSlowL + (1.0 - this.alphaSlow) * harmL;

            this.envFastR = this.alphaFast * this.envFastR + (1.0 - this.alphaFast) * harmR;
            this.envSlowR = this.alphaSlow * this.envSlowR + (1.0 - this.alphaSlow) * harmR;

            // 4. Pulse Stretcher — reconstruct shimmer with gentler trigger
            let triggerL = Math.max(0, this.envFastL - this.envSlowL * 1.8);
            let triggerR = Math.max(0, this.envFastR - this.envSlowR * 1.8);

            // Trigger the tail or decay it
            if (triggerL > this.tailL) this.tailL = triggerL;
            else this.tailL *= this.tailDecay;

            if (triggerR > this.tailR) this.tailR = triggerR;
            else this.tailR *= this.tailDecay;

            // 5. Synthesis — gentler gain curve (sqrt for smooth ramp, lower multiplier)
            let synGainL = Math.min(1.0, Math.sqrt(this.tailL * 8.0));
            let synGainR = Math.min(1.0, Math.sqrt(this.tailR * 8.0));

            // 6. Shaped noise — gentler "air" contribution
            // Use different random seeds per channel for stereo width
            let nL = (Math.random() * 2.0 - 1.0);
            let nR = (Math.random() * 2.0 - 1.0);
            this.noiseHpL = 0.2 * (this.noiseHpL + nL - this.noiseX1L);
            this.noiseX1L = nL;
            this.noiseHpR = 0.2 * (this.noiseHpR + nR - this.noiseX1R);
            this.noiseX1R = nR;

            // 7. Mix: Original + warm harmonics + subtle air fizz
            blockL[i] = l + (harmL * synGainL * makeup) + (this.noiseHpL * synGainL * makeup * 0.08);
            if (blockR) blockR[i] = r + (harmR * synGainR * makeup) + (this.noiseHpR * synGainR * makeup * 0.08);
        }
    }
}
