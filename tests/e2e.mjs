// End-to-end check of the extension in real Chrome: captures a test tone and measures the EQ.
// Usage: node tests/e2e.mjs [--long]   (CHROME_PATH selects the browser binary)
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { chromium } from 'playwright';

const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const long = process.argv.includes('--long');
const extId = [...createHash('sha256').update(extDir).digest('hex').slice(0, 32)]
    .map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');

const AUDIO_PAGE = `<!doctype html><title>Test Tone Page</title><body>tone<script>
const ctx = new AudioContext({sampleRate: 48000});
const osc = new OscillatorNode(ctx, {frequency: 1000});
const gain = new GainNode(ctx, {gain: 0.05});
osc.connect(gain).connect(ctx.destination); osc.start(); ctx.resume();
window.setPlaying = on => on ? ctx.resume() : ctx.suspend();
</script>`;
const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end(AUDIO_PAGE); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const audioUrl = `http://127.0.0.1:${server.address().port}/`;

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'juragan-e2e-'));
const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: process.env.CHROME_PATH, headless: false, viewport: { width: 800, height: 520 },
    args: ['--headless=new', `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`,
        `--allowlisted-extension-id=${extId}`, '--autoplay-policy=no-user-gesture-required', '--no-sandbox']
});
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];

let sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
check('service worker starts', sw.url().includes(extId), sw.url());
sw.on('console', m => m.type() === 'error' && errors.push('SW: ' + m.text()));

const audioPage = await context.newPage();
await audioPage.goto(audioUrl);
const popup = await context.newPage();
popup.on('console', m => m.type() === 'error' && errors.push('POPUP: ' + m.text()));
popup.on('pageerror', e => errors.push('POPUP exception: ' + e.message));
await popup.goto(`chrome-extension://${extId}/popup.html`);
await popup.evaluate(() => { localStorage.SHOW_VISUALIZER = 'true'; });
await popup.reload();
await popup.evaluate(() => {
    window.T = { status: null, tab: null, fft: null, meter: null, notices: [] };
    chrome.runtime.onMessage.addListener(m => {
        if (m.type === 'sendWorkspaceStatus') T.status = m;
        if (m.type === 'sendCurrentTabStatus') T.tab = m;
        if (m.type === 'notice' || m.type === 'wasmError') T.notices.push(m.message);
    });
    new BroadcastChannel('juragan_audio_fft').onmessage = e => {
        if (e.data.type !== 'fft') return;
        T.meter = { limiterReduction: e.data.limiterReduction, sbrActive: e.data.sbrActive };
        T.fft = e.data.fft ? Array.from(e.data.fft) : null;
        T.frames = (T.frames || 0) + 1;
    };
});
const send = msg => popup.evaluate(m => chrome.runtime.sendMessage(m).catch(() => { }), msg);
const status = async () => { await send({ type: 'getFullRefresh' }); await sleep(300); return popup.evaluate(() => T.status); };
// Level of the 1 kHz tone in dB, from the spectrum the popup receives
const toneDb = async () => { await sleep(900); return popup.evaluate(() => T.fft ? Math.max(...T.fft.slice(165, 177)) : null); };

const first = await status();
check('popup receives state before any audio', first && first.eqFilters.length === 11 && first.streams.length === 0);
check('factory presets present', first && ['Bass Boost', 'Treble', 'Loudness'].every(n => n in first.presets));
const offscreenBefore = await sw.evaluate(() => chrome.offscreen.hasDocument());
check('no offscreen document until EQ is started', offscreenBefore === false);

// Start EQ on the tone tab, the way the popup button does
const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find(t => t.title === 'Test Tone Page' || (t.url || '').startsWith(url))?.id, audioUrl)
    ?? await sw.evaluate(async () => (await chrome.tabs.query({})).map(t => t.id)[1]);
const streamId = await popup.evaluate(id => new Promise((res, rej) =>
    chrome.tabCapture.getMediaStreamId({ targetTabId: id }, s => chrome.runtime.lastError ? rej(new Error(chrome.runtime.lastError.message)) : res(s))), tabId);
await send({ type: 'resetFilters' });
await send({ type: 'eqTab', on: true, streamId, tabId, title: 'Test Tone Page', favIconUrl: 'javascript:alert(1)' });
await sleep(2500);
let s = await status();
check('tab is listed as streaming', s.streams.length === 1 && s.streams[0].id === tabId, JSON.stringify(s.streams));
check('unsafe favicon URL is dropped', s.streams[0]?.favIconUrl === '');
check('no capture errors', (await popup.evaluate(() => T.notices)).length === 0, JSON.stringify(await popup.evaluate(() => T.notices)));

const flat = await toneDb();
check('spectrum reaches the popup as numbers', typeof flat === 'number' && flat > -60, `1 kHz = ${flat?.toFixed(1)} dB`);

await send({ type: 'modifyFilter', index: 5, frequency: 1000, gain: 12, q: 1 });
const boosted = await toneDb();
check('EQ boost of 12 dB is heard once, not twice', Math.abs(boosted - flat - 12) < 1, `delta ${(boosted - flat).toFixed(2)} dB`);

await send({ type: 'setBypass', enabled: true });
const bypassed = await toneDb();
check('A/B bypass returns the original level', Math.abs(bypassed - flat) < 0.5, `delta ${(bypassed - flat).toFixed(2)} dB`);
await send({ type: 'setBypass', enabled: false });

await send({ type: 'setAutoHeadroom', enabled: true });
const headroom = await toneDb();
check('auto headroom removes the boost from the peak', Math.abs(headroom - flat) < 1, `delta ${(headroom - flat).toFixed(2)} dB`);
await send({ type: 'setAutoHeadroom', enabled: false });

await send({ type: 'resetFilter', index: 5 });
const afterReset = await toneDb();
s = await status();
check('single-band reset changes audio and stored state together', Math.abs(afterReset - flat) < 0.5 && s.eqFilters[5].gain === 0 && s.eqFilters[5].frequency === 1000);

await send({ type: 'setStereoOptions', options: { width: 1, balance: 1, mono: false } });
const panned = await toneDb();
check('balance fully right silences the left channel (-6 dB in the mono meter)', Math.abs(panned - flat + 6) < 1, `delta ${(panned - flat).toFixed(2)} dB`);
await send({ type: 'setStereoOptions', options: { width: 1, balance: 0, mono: false } });

await send({ type: 'setQualityMode', mode: 'hifi' });
s = await status();
check('quality mode keeps the user Q and reports the scale', s.qScale === 1.5 && s.eqFilters[5].q === 1);
await send({ type: 'setQualityMode', mode: 'efficient' });

// Tone amplitude 0.05 x 30 = 1.5, i.e. 3.5 dB over full scale. Full scale sits 26 dB above `flat`.
const limiterDefaults = { enabled: true, attack: 0.1, threshold: 0.95, knee: 0.05, lookaheadMs: 2, detectorMode: 'peak', rmsTimeMs: 50 };
await send({ type: 'modifyGain', gain: 30 });
for (const attack of [0.1, 0.01, 0.003]) {
    await send({ type: 'setLimiterOptions', options: { ...limiterDefaults, attack } });
    await sleep(900);
    const meter = await popup.evaluate(() => T.meter);
    const level = await toneDb();
    console.log(`   limiter attack ${attack * 1000} ms: reduction ${meter.limiterReduction.toFixed(2)} dB, tone at ${(level - flat - 26.02).toFixed(2)} dBFS`);
    if (attack === 0.1) check('limiter engages on a hot signal and reports reduction', meter.limiterReduction < -0.5, JSON.stringify(meter));
}
await send({ type: 'setLimiterOptions', options: limiterDefaults });
await send({ type: 'modifyGain', gain: 1 });

await send({ type: 'importPresets', presets: { '  Evil\u0000 ': { gains: [1e9, 'x'], frequencies: [-1], qs: [NaN], gain: 1e12 }, 'junk': 5 } });
await sleep(500);
s = await status();
check('imported preset is validated and clamped', s.presets['Evil'] && s.presets['Evil'].gains[0] === 30 && s.presets['Evil'].gain < 32 && !('junk' in s.presets), JSON.stringify(s.presets['Evil']));
await send({ type: 'deletePreset', preset: 'Evil' });

// Service worker restart must not lose the streaming tab
const cdp = await context.newCDPSession(popup);
const browserCdp = await context.browser()?.newBrowserCDPSession?.().catch(() => null);
let stopped = false;
try {
    const c = browserCdp || cdp;
    const { targetInfos } = await c.send('Target.getTargets');
    const swTarget = targetInfos.find(t => t.type === 'service_worker' && t.url.includes(extId));
    if (swTarget) { await c.send('Target.closeTarget', { targetId: swTarget.targetId }); stopped = true; }
} catch (e) { console.log('   (could not stop the worker: ' + e.message + ')'); }
await sleep(1500);
s = await status();
check(`state survives a service worker restart${stopped ? '' : ' (restart not forced)'}`, s && s.streams.length === 1 && s.eqFilters[5].frequency === 1000);
const stillPlaying = await toneDb();
check('audio keeps flowing after the restart', typeof stillPlaying === 'number' && Math.abs(stillPlaying - flat) < 1);

const before = await popup.evaluate(() => T.frames);
await sleep(1000);
const fps = (await popup.evaluate(() => T.frames)) - before;
check('visualizer frame rate follows the setting (30 fps)', fps > 20 && fps < 40, `${fps} frames/s`);

if (long) {
    await audioPage.evaluate(() => setPlaying(false));
    await sleep(40000);
    sw = context.serviceWorkers()[0] || sw;
    const alive = await popup.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then(c => c.length));
    await audioPage.evaluate(() => setPlaying(true));
    const resumed = await toneDb();
    check('capture survives 40 s of silence (paused media)', alive === 1 && Math.abs(resumed - flat) < 1, `offscreen docs ${alive}`);
}

// --- Real UI interactions ---
await popup.bringToFront();
await popup.click('#bypassButton');
await sleep(500);
s = await status();
check('A/B button toggles bypass and lights up', s.bypass === true && await popup.evaluate(() => document.getElementById('bypassButton').classList.contains('on')));
await popup.click('#bypassButton');

const profile = 'Preamp: -6.0 dB\nFilter 1: ON LSC Fc 105 Hz Gain 6.5 dB Q 0.70\nFilter 2: ON PK Fc 180 Hz Gain -3.2 dB Q 0.55\nFilter 3: ON HSC Fc 10000 Hz Gain 2.0 dB Q 0.70\n';
await popup.setInputFiles('#importPresetsFile', { name: 'HD 600 ParametricEQ.txt', mimeType: 'text/plain', buffer: Buffer.from(profile) });
await sleep(800);
s = await status();
check('AutoEq profile imports through the Import button', s.presets['HD 600 ParametricEQ']?.gains[0] === 6.5, JSON.stringify(Object.keys(s.presets)));
await popup.selectOption('#presetSelect', 'HD 600 ParametricEQ');
await sleep(600);
s = await status();
check('selecting the imported preset applies it', s.eqFilters[0].frequency === 105 && s.eqFilters[10].gain === 2 && Math.abs(s.gain - 0.501) < 0.01);
const withProfile = await toneDb();
check('preamp of the profile is applied to the audio (-6 dB at 1 kHz, bands are elsewhere)', Math.abs(withProfile - flat + 6) < 1.2, `delta ${(withProfile - flat).toFixed(2)} dB`);

const dot = await popup.locator('#eqSvg circle.filterDot').nth(5).boundingBox();
await popup.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
await popup.mouse.down();
await popup.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2 - 50, { steps: 6 });
await popup.mouse.up();
await sleep(600);
s = await status();
check('dragging a band up 50 px raises it about 10 dB', Math.abs(s.eqFilters[5].gain - 10) < 1.5, `gain ${s.eqFilters[5].gain.toFixed(2)} dB`);

await popup.click('#settingsToggle');
await popup.evaluate(() => { document.getElementById('stereoMono').checked = true; document.getElementById('stereoWidth').value = 150; });
await popup.click('#settingsOkBtn');
await sleep(600);
s = await status();
check('settings dialog saves the stereo tools', s.stereoOptions.mono === true && s.stereoOptions.width === 1.5, JSON.stringify(s.stereoOptions));
await send({ type: 'deletePreset', preset: 'HD 600 ParametricEQ' });
await send({ type: 'setStereoOptions', options: {} });
await send({ type: 'resetFilters' });

await send({ type: 'eqTab', on: false, tabId });
await sleep(800);
s = await status();
check('Stop EQ from the tab list stops the stream', s.streams.length === 0);

check('no console errors in popup or service worker', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
await context.close(); server.close();
process.exit(results.every(Boolean) ? 0 : 1);
