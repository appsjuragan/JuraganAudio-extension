# 🎧 JuraganAudio: The Ultimate Browser Audio Engine

Experience studio-grade audio processing right in your browser. **JuraganAudio** is a high-performance, real-time audio enhancement toolkit that transforms your web listening experience with precision and power.

Built on a foundation of professional DSP principles and powered by a custom **Rust-based DSP engine**, it offers unparalleled audio quality with minimal CPU overhead.

---

## 📸 Experience the Power

*Precision EQ and Real-time Visualization*
![Main Interface](assets/ScreenShot1.png)

*Advanced Tuning and Preset Management*
![Settings & Customization](assets/ScreenShot2.png)


*Multi tabs support*
![Multi tabs support](assets/ScreenShot3.png)

*Themes and visualizers*
![Themes and visualizers](assets/ScreenShot4.png)


---

## 🔥 Why JuraganAudio?

Most browser equalizers are simple filters that can distort or muddy your audio. JuraganAudio is different. It's a full-fledged **Audio Engine** designed for audiophiles and power users who demand the best.

### 🚀 High-Performance DSP
At its core, JuraganAudio runs a custom-built **Rust DSP Engine** compiled to **WebAssembly (WASM)**. This means:
- **Zero Latency**: Real-time processing that keeps up with your music, movies, and games.
- **Extreme Precision**: Mathematical accuracy in every frequency adjustment for a professional sound.
- **Ultra Efficiency**: Studio-grade processing that won't slow down your browsing experience.

### 🎨 11-Band Parametric EQ
Take total control of your soundscape. From deep, bone-shaking bass to crystal-clear vocals, our 11-band equalizer uses professional-grade filters (Low-shelf, Peaking, and High-shelf) to shape your audio exactly how you want it.

### ✨ SBR (Spectral Band Replication)
Missing that high-end sparkle? Our SBR technology intelligently reconstructs high frequencies, bringing life back to compressed audio and low-quality streams. It's like "un-clogging" your audio for a crisp, airy finish.

---

## ✨ Key Features

- **Real-time Spectrum Visualizer**: A beautiful, responsive WebGL visualizer that shows you exactly what your audio looks like as you Hear it.
- **Intelligent Soft Limiting**: Crank the volume without fear. Our built-in soft limiter prevents harsh clipping distortion, ensuring a clean, powerful output.
- **3 Quality Modes** (they set how narrow each EQ band is; CPU use is the same):
  - ⚡ **Efficient**: Wide, smooth bands.
  - 🎵 **Quality**: Bands 25% narrower.
  - 🎧 **Hi-Fi**: Bands 50% narrower, for the most precise adjustments.
- **A/B Bypass**: One click to compare the processed sound with the original.
- **Stereo Tools**: Mono, stereo width (0–200%) and left/right balance.
- **Auto Headroom**: Lowers the volume by your largest EQ boost, so the limiter rarely has to act.
- **AutoEq Import**: Import headphone correction profiles from AutoEq or Equalizer APO (`ParametricEQ.txt`).
- **Preset Management**: Instant access to your favorite setups. Save, Export, and Import presets with ease.
- **Per-Tab Control**: Independently EQ different tabs or apply settings globally—the power is in your hands.

---

## 🛠️ Technical Excellence

- **Manifest V3 Compliant**: Built on the latest extension standards for maximum security and longevity.
- **AudioWorklet Architecture**: High-priority processing on a dedicated audio thread, ensuring no "stutter" even when your browser is under load.
- **Offscreen Processing**: Stable, persistent audio capturing that handles tab switching and background play flawlessly.

---

## 🚀 Getting Started

1. **Installation**: Load JuraganAudio in your browser (Developer Mode > Load Unpacked).
2. **Activation**: Click the JuraganAudio icon and select **"EQ this tab"**.
3. **Sculpt**: Drag the nodes on the interactive graph to find your perfect curve.
4. **Enhance**: Use the SBR toggle and Quality selector to add that final professional polish.
5. **Save**: Click the "+" to save your masterpiece as a preset.

---

## 🆕 What's New in 1.1.0

**Fixed**
- Settings and the list of equalized tabs survive service-worker restarts.
- Capture survives long pauses (the offscreen document is no longer closed after 30 s of silence).
- Every popup message was handled twice by the audio engine; it is now handled once.
- "Stop EQ" in the Active Tabs list, double-click reset of a band, and the Visualizer FPS setting now work.
- The EQ curve is drawn from the same filter maths as the audio.
- The Vol scale shows true decibels (20·log10).
- The JS fallback engine works when WASM cannot load.
- Default limiter attack is 10 ms (100 ms let loud peaks through).

**New visualizers**
- Mirror Mountain, LED Blocks, Neon Glow, Radial and Peak Hold (11 styles in total).

**Faster**
- No FFT and no memory allocation on the audio thread; spectrum data is sent as binary, only while the popup is open.
- The offscreen audio document is created only when a tab is equalized.

**Safer**
- The `tabs` permission and `web_accessible_resources` are gone: the extension no longer has access to the titles and
  URLs of all tabs, and websites cannot probe its files.
- Imported presets and every message value are validated and clamped before they reach storage or the audio engine.

---

## 🧪 Testing

```bash
node --test tests/dsp.test.mjs          # DSP maths, AutoEq parser, validation
npm i playwright && node tests/e2e.mjs  # loads the extension in Chrome and measures the audio
```

Set `CHROME_PATH` to a Chrome for Testing or Chromium binary for the end-to-end test. Add `--long` to also check
that capture survives 40 s of silence.

---

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---
*Crafted with ❤️ and precision by **AppsJuragan inc.***
