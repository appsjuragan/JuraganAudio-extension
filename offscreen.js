// Offscreen document: owns the AudioContext, the captured tab streams and the spectrum analyser.

const SAMPLE_RATE = 48000;
const ANALYSER_FFT_SIZE = 8192;
const POPUP_TIMEOUT_MS = 3000;
const IDLE_METER = { limiterReduction: 0, sbrActive: false };

const statusChannel = new BroadcastChannel('juragan_audio_fft');
const streams = new Map(); // tabId -> { stream, source }

let audioContext = null;
let workletNode = null;
let analyser = null;
let spectrum = null;
let audioReady = null;   // Promise shared by concurrent callers
let dspState = null;     // Latest state, replayed when the worklet is ready
let meter = IDLE_METER;

let popupSeenAt = 0;
let popupWantsSpectrum = false;
let statusTimer = null;

function send(message) {
    return chrome.runtime.sendMessage(message).catch(() => { });
}

function initAudio() {
    audioReady ??= (async () => {
        audioContext = new AudioContext({ latencyHint: "playback", sampleRate: SAMPLE_RATE });
        await audioContext.audioWorklet.addModule(chrome.runtime.getURL('worklet/audio-processor.js'));

        // If WASM cannot be compiled the worklet falls back to its JS engine.
        const wasmModule = await fetch(chrome.runtime.getURL('worklet/juragan_audio_dsp_bg.wasm'))
            .then(response => response.arrayBuffer())
            .then(bytes => WebAssembly.compile(bytes))
            .catch(() => undefined);

        workletNode = new AudioWorkletNode(audioContext, 'juragan-audio-processor', {
            outputChannelCount: [2],
            processorOptions: { wasmModule }
        });
        workletNode.port.onmessage = ({ data }) => {
            if (data.type === 'status') meter = { limiterReduction: data.limiterReduction, sbrActive: data.sbrActive };
            else if (data.type === 'wasmError') send(data);
        };
        workletNode.connect(audioContext.destination);

        analyser = audioContext.createAnalyser();
        analyser.fftSize = ANALYSER_FFT_SIZE;
        analyser.smoothingTimeConstant = 0.75;
        workletNode.connect(analyser);
        spectrum = new Float32Array(analyser.frequencyBinCount);

        if (dspState) workletNode.port.postMessage({ type: 'state', ...dspState });
    })().catch(err => {
        audioReady = null; // Allow a retry on the next capture
        throw err;
    });
    return audioReady;
}

async function startStream({ streamId, tabId }) {
    if (streams.has(tabId)) return;
    try {
        await initAudio();
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
            video: false
        });
        if (audioContext.state === 'suspended') await audioContext.resume();

        const source = audioContext.createMediaStreamSource(stream);
        source.connect(workletNode);
        streams.set(tabId, { stream, source });
        stream.getAudioTracks()[0]?.addEventListener('ended', () => stopStream(tabId));
        send({ type: "streamStarted", tabId });
    } catch (err) {
        send({ type: "captureError", tabId, error: err.message });
    }
}

function stopStream(tabId) {
    const entry = streams.get(tabId);
    if (entry) {
        streams.delete(tabId);
        entry.stream.getTracks().forEach(track => track.stop());
        entry.source.disconnect();
        if (streams.size === 0) {
            audioContext.suspend();
            meter = IDLE_METER;
        }
    }
    // Always reported, so the service worker drops the tab even if we never had it.
    send({ type: "streamEnded", tabId });
}

// Only messages the service worker addressed to us; the popup's own messages also arrive here.
chrome.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id !== chrome.runtime.id || msg?.target !== 'offscreen') return;
    if (msg.type === 'dspState') {
        dspState = msg.state;
        workletNode?.port.postMessage({ type: 'state', ...dspState });
    } else if (msg.type === 'startStream') {
        startStream(msg);
    } else if (msg.type === 'stopStream') {
        stopStream(msg.tabId);
    }
});

// Feeds the popup's indicators and visualizer. It stops by itself when the popup's
// heartbeat stops, so nothing runs in the background after the popup closes.
function statusLoop() {
    statusTimer = null;
    if (Date.now() - popupSeenAt > POPUP_TIMEOUT_MS) return;

    const message = { type: 'fft', ...meter };
    if (popupWantsSpectrum && analyser && streams.size > 0) {
        analyser.getFloatFrequencyData(spectrum); // dB per bin
        message.fft = spectrum; // Structured clone copies the typed array as binary
    }
    statusChannel.postMessage(message);
    statusTimer = setTimeout(statusLoop, 1000 / (dspState?.visualizerFps || 30));
}

statusChannel.onmessage = ({ data }) => {
    if (data.type === 'popupAlive') {
        popupSeenAt = Date.now();
        popupWantsSpectrum = data.spectrum === true;
        if (!statusTimer) statusLoop();
    } else if (data.type === 'popupClosed') {
        popupSeenAt = 0;
    }
};
