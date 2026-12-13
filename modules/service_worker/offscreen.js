import { state, dspState, saveSession } from './state.js';
import { send } from './messaging.js';

let creating = null; // Shared promise so concurrent callers create only one document

export async function ensureOffscreen() {
    if (await chrome.offscreen.hasDocument()) return;
    creating ??= chrome.offscreen.createDocument({
        url: 'offscreen.html',
        // USER_MEDIA keeps the document alive while a tab is captured but silent (paused video).
        reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
        justification: 'Captures tab audio, equalizes it and plays it back',
    }).then(() => {
        // A new document has no streams, whatever the last session recorded.
        state.streams = [];
        return saveSession();
    }).finally(() => { creating = null; });
    await creating;
}

export async function resetOffscreen() {
    if (!(await chrome.offscreen.hasDocument())) return;
    try {
        await chrome.offscreen.closeDocument();
    } catch (e) {
        console.error("Error closing offscreen document:", e);
    }
}

// `target` stops the offscreen document from also acting on the popup's own messages.
export function sendToOffscreen(message) {
    return send({ ...message, target: 'offscreen' });
}

export async function pushDspState() {
    if (await chrome.offscreen.hasDocument()) sendToOffscreen({ type: 'dspState', state: dspState() });
}
