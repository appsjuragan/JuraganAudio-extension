# JuraganAudio Chrome Extension to Windows Tauri App - Deep Conversion Analysis

## Executive Summary

This document provides a comprehensive analysis of what is required to convert the JuraganAudio Chrome extension into a Windows desktop application using Tauri. The analysis covers code reuse opportunities, architectural changes, new components needed, and a detailed implementation roadmap.

---

## 1. Current Architecture Analysis

### 1.1 Chrome Extension Components

```mermaid
flowchart TB
    subgraph UI Layer
        POPUP[Popup HTML/CSS]
        EQ[EQ Graph - SVG]
        VIZ[Visualizer - WebGL2]
        PRESETS[Presets Manager]
    end
    
    subgraph Extension Core
        SW[Service Worker]
        OFFSCREEN[Offscreen Document]
    end
    
    subgraph Audio Pipeline
        AC[AudioContext 48kHz]
        AW[AudioWorklet]
        WASM[Rust DSP WASM]
    end
    
    subgraph Browser APIs
        TC[tabCapture API]
        STORAGE[chrome.storage]
        MSG[chrome.runtime messaging]
    end
    
    POPUP --> SW
    SW --> OFFSCREEN
    OFFSCREEN --> AC
    AC --> AW
    AW --> WASM
    TC --> AC
```

### 1.2 Key Files and Their Roles

| File | Purpose | Lines | Reusability |
|------|---------|-------|-------------|
| [`offscreen.js`](offscreen.js) | Audio context management, WASM loading | ~300 | **Low** - Chrome-specific |
| [`service-worker.js`](service-worker.js) | Extension background logic | ~200 | **Low** - Chrome-specific |
| [`modules/main.js`](modules/main.js) | Popup UI controller | ~615 | **Medium** - UI logic reusable |
| [`modules/eq-graph.js`](modules/eq-graph.js) | SVG EQ visualization | ~460 | **High** - Framework agnostic |
| [`modules/visualizer.js`](modules/visualizer.js) | WebGL2 spectrum analyzer | ~400 | **High** - WebGL2 portable |
| [`modules/presets.js`](modules/presets.js) | Preset management | ~130 | **Medium** - Storage adapter needed |
| [`modules/eq-math.js`](modules/eq-math.js) | Frequency/Gain math utilities | ~60 | **High** - Pure math |
| [`src/dsp/`](src/dsp/) | Rust DSP engine | ~800 | **Very High** - Core reuse |

### 1.3 Rust DSP Engine Structure

```mermaid
flowchart LR
    subgraph src/dsp/src
        LIB[lib.rs - Main Processor]
        CONFIG[config.rs - Constants]
        
        subgraph filters/
            IIR[iir.rs - Biquad Filters]
            FIR[fir.rs - FIR Filters]
        end
        
        subgraph dynamics/
            COMP[compressor.rs - Limiter/Comp]
            LIM[limiter.rs - Lookahead]
        end
        
        subgraph analysis/
            FFT[fft.rs - Spectrum Analysis]
        end
        
        subgraph sbr/
            SBR[sbr.rs - Spectral Band Replication]
        end
    end
    
    LIB --> IIR
    LIB --> COMP
    LIB --> FFT
    LIB --> SBR
```

---

## 2. Target Tauri Architecture

### 2.1 High-Level Design

```mermaid
flowchart TB
    subgraph Tauri Application
        subgraph Frontend - Web UI
            UI[React/Vue/Svelte UI]
            EQ[EQ Graph Component]
            VIZ[Visualizer Component]
            SETTINGS[Settings Panel]
        end
        
        subgraph Tauri Core
            COMMANDS[Rust Commands]
            TRAY[System Tray]
            HOTKEYS[Global Hotkeys]
        end
        
        subgraph Audio Engine
            CAPTURE[WASAPI Loopback]
            DSP[DSP Processor]
            OUTPUT[WASAPI Output]
        end
    end
    
    subgraph Windows OS
        WASAPI[WASAPI]
        DEVICES[Audio Endpoints]
    end
    
    UI --> COMMANDS
    TRAY --> COMMANDS
    HOTKEYS --> COMMANDS
    COMMANDS --> CAPTURE
    CAPTURE --> DSP
    DSP --> OUTPUT
    OUTPUT --> WASAPI
    WASAPI --> DEVICES
```

### 2.2 Proposed Project Structure

```
juraganaudio-tauri/
├── src-tauri/                          # Tauri Rust backend
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── build.rs
│   ├── src/
│   │   ├── main.rs                     # Entry point
│   │   ├── lib.rs
│   │   ├── audio/
│   │   │   ├── mod.rs
│   │   │   ├── wasapi.rs               # WASAPI FFI bindings
│   │   │   ├── capture.rs              # Loopback capture
│   │   │   ├── playback.rs             # Audio output
│   │   │   ├── device_manager.rs       # Device enumeration
│   │   │   └── format.rs               # Audio format utilities
│   │   ├── commands/
│   │   │   ├── mod.rs
│   │   │   ├── audio_commands.rs       # Tauri audio commands
│   │   │   ├── preset_commands.rs      # Preset management
│   │   │   └── config_commands.rs      # Configuration
│   │   ├── tray/
│   │   │   ├── mod.rs
│   │   │   └── menu.rs                 # Tray menu
│   │   ├── hotkeys/
│   │   │   ├── mod.rs
│   │   │   └── manager.rs              # Hotkey registration
│   │   └── state/
│   │       ├── mod.rs
│   │       └── app_state.rs            # Shared application state
│   └── icons/
│
├── src/                                # Frontend
│   ├── main.ts                         # Entry point
│   ├── App.tsx                         # Root component
│   ├── components/
│   │   ├── EQGraph/
│   │   │   ├── EQGraph.tsx             # Port from eq-graph.js
│   │   │   ├── hooks.ts
│   │   │   └── types.ts
│   │   ├── Visualizer/
│   │   │   ├── Visualizer.tsx          # Port from visualizer.js
│   │   │   ├── shaders.ts
│   │   │   └── types.ts
│   │   ├── Presets/
│   │   │   ├── PresetManager.tsx
│   │   │   └── PresetList.tsx
│   │   ├── Settings/
│   │   │   ├── SettingsPanel.tsx
│   │   │   ├── AudioSettings.tsx
│   │   │   └── LimiterSettings.tsx
│   │   └── Layout/
│   │       ├── Header.tsx
│   │       └── SystemTray.tsx
│   ├── hooks/
│   │   ├── useAudio.ts                 # Audio state management
│   │   ├── usePresets.ts               # Preset operations
│   │   └── useConfig.ts                # Configuration
│   ├── stores/
│   │   ├── audioStore.ts               # Audio state
│   │   └── presetStore.ts              # Preset state
│   ├── utils/
│   │   ├── eq-math.ts                  # Port from eq-math.js
│   │   └── tauri-api.ts                # Tauri API wrappers
│   └── styles/
│       ├── variables.css               # Port from extension
│       ├── components.css
│       └── layout.css
│
├── crates/                             # Shared Rust crates
│   ├── juragan-dsp/                    # Extracted DSP engine
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs                  # Core processor
│   │       ├── filters/
│   │       │   ├── mod.rs
│   │       │   ├── iir.rs              # Port from src/dsp
│   │       │   └── fir.rs
│   │       ├── dynamics/
│   │       │   ├── mod.rs
│   │       │   ├── compressor.rs
│   │       │   └── limiter.rs
│   │       ├── analysis/
│   │       │   ├── mod.rs
│   │       │   └── fft.rs
│   │       ├── sbr/
│   │       │   ├── mod.rs
│   │       │   └── processor.rs
│   │       └── config.rs
│   │
│   └── juragan-common/                 # Shared types
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs
│           ├── preset.rs               # Preset data structures
│           ├── config.rs               # Configuration types
│           └── audio.rs                # Audio-related types
│
├── Cargo.toml                          # Workspace root
├── package.json
├── vite.config.ts
└── tsconfig.json
```

---

## 3. Component Conversion Analysis

### 3.1 DSP Engine Conversion

#### Current State: WASM-Bindgen Tied

The current DSP code in [`src/dsp/src/lib.rs`](src/dsp/src/lib.rs) is tightly coupled to WASM:

```rust
// Current - WASM specific
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct JuraganAudioDSP { ... }

#[wasm_bindgen]
impl JuraganAudioDSP {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: f32) -> Self { ... }
}
```

#### Required Changes

1. **Remove WASM bindings from core DSP**
2. **Create feature-gated WASM support**
3. **Add native audio buffer processing**

```rust
// Target - Feature gated
#[cfg(feature = "wasm")]
use wasm_bindgen::prelude::*;

pub struct JuraganAudioProcessor {
    filters_l: Vec<BiquadFilter>,
    filters_r: Vec<BiquadFilter>,
    dynamics: DynamicsProcessor,
    sbr: SBRProcessor,
    // ...
}

// Native implementation
impl JuraganAudioProcessor {
    pub fn process_block(&mut self, left: &mut [f32], right: &mut [f32]) {
        // Process all samples in-place
        for i in 0..left.len() {
            // Apply filters
            for filter in &mut self.filters_l {
                left[i] = filter.process(left[i]);
            }
            for filter in &mut self.filters_r {
                right[i] = filter.process(right[i]);
            }
            // Apply gain
            left[i] *= self.gain;
            right[i] *= self.gain;
        }
        // SBR and dynamics
        self.sbr.process_block(left, right);
        self.dynamics.process_block(left, right);
    }
}

// WASM wrapper (feature gated)
#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub struct JuraganAudioDSP {
    inner: JuraganAudioProcessor,
}
```

#### Files Requiring Modification

| File | Changes Required |
|------|------------------|
| [`src/dsp/src/lib.rs`](src/dsp/src/lib.rs) | Remove `#[wasm_bindgen]` attributes, add feature gates |
| [`src/dsp/src/dynamics/compressor.rs`](src/dsp/src/dynamics/compressor.rs) | Remove `#[wasm_bindgen]` from `DetectorMode` enum |
| [`src/dsp/Cargo.toml`](src/dsp/Cargo.toml) | Add feature flags, optional dependencies |

#### New Cargo.toml Structure

```toml
[package]
name = "juragan-dsp"
version = "2.0.0"
edition = "2021"

[lib]
name = "juragan_dsp"
crate-type = ["cdylib", "rlib", "staticlib"]

[features]
default = []
wasm = ["wasm-bindgen", "js-sys", "web-sys"]

[dependencies]
# Core DSP - always required
rustfft = "6.1"
num-traits = "0.2"

# Optional WASM support
wasm-bindgen = { version = "0.2", optional = true }
js-sys = { version = "0.3", optional = true }
web-sys = { version = "0.3", optional = true }
console_error_panic_hook = { version = "0.1", optional = true }
```

### 3.2 Audio Capture - WASAPI Integration

#### New Component Required

The entire audio capture system needs to be built from scratch. This is the most significant new development effort.

#### WASAPI Loopback Architecture

```mermaid
sequenceDiagram
    participant App as Tauri App
    participant Capture as WASAPI Capture
    participant DSP as DSP Engine
    participant Output as WASAPI Output
    
    App->>Capture: Initialize loopback on device
    Capture->>Capture: GetDefaultAudioEndpoint - render
    Capture->>Capture: Initialize with LOOPBACK flag
    
    loop Audio Processing
        Capture->>App: Audio buffer ready
        App->>DSP: process_block - left, right
        DSP->>App: Processed buffer
        App->>Output: Write to output device
    end
```

#### Key WASAPI Components

```rust
// src-tauri/src/audio/wasapi.rs

use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;

pub struct WasapiLoopback {
    device: IMMDevice,
    audio_client: IAudioClient,
    capture_client: IAudioCaptureClient,
    format: WAVEFORMATEX,
    buffer_frames: u32,
}

impl WasapiLoopback {
    pub fn new(device_id: Option<&str>) -> Result<Self, AudioError> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)?;
            
            let enumerator: IMMDeviceEnumerator = 
                CoCreateInstance(&CLSID_MMDeviceEnumerator, None, CLSCTX_ALL)?;
            
            let device = match device_id {
                Some(id) => enumerator.GetDevice(id)?,
                None => enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?
            };
            
            let audio_client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = audio_client.GetMixFormat()?;
            
            // Initialize for loopback capture
            audio_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                10000000,  // 1 second buffer
                0,
                Some(&*format),
                None,
            )?;
            
            let capture_client: IAudioCaptureClient = audio_client.GetService()?;
            let buffer_frames = audio_client.GetBufferSize()?;
            
            Ok(Self {
                device,
                audio_client,
                capture_client,
                format: *format,
                buffer_frames,
            })
        }
    }
    
    pub fn start(&self) -> Result<(), AudioError> {
        unsafe { self.audio_client.Start()? }
        Ok(())
    }
    
    pub fn get_buffer(&self) -> Result<AudioBuffer, AudioError> {
        unsafe {
            let mut buffer_ptr = std::ptr::null_mut();
            let mut num_frames = 0;
            let mut flags = 0;
            
            self.capture_client.GetBuffer(
                &mut buffer_ptr,
                &mut num_frames,
                &mut flags,
                None,
                None,
            )?;
            
            // Convert to interleaved stereo f32
            let channels = self.format.nChannels as usize;
            let samples = std::slice::from_raw_parts(
                buffer_ptr as *const f32,
                num_frames as usize * channels,
            );
            
            // Deinterleave to left/right
            let mut left = Vec::with_capacity(num_frames as usize);
            let mut right = Vec::with_capacity(num_frames as usize);
            
            for chunk in samples.chunks(channels) {
                left.push(chunk[0]);
                right.push(chunk.get(1).copied().unwrap_or(chunk[0]));
            }
            
            self.capture_client.ReleaseBuffer(num_frames)?;
            
            Ok(AudioBuffer { left, right, frames: num_frames as usize })
        }
    }
}
```

#### Audio Thread Architecture

```rust
// src-tauri/src/audio/capture.rs

use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
use crossbeam::channel::{Sender, Receiver};

pub struct AudioProcessor {
    capture: WasapiLoopback,
    output: WasapiOutput,
    dsp: JuraganAudioProcessor,
    running: Arc<AtomicBool>,
}

impl AudioProcessor {
    pub fn run(&mut self) {
        self.capture.start().unwrap();
        self.output.start().unwrap();
        
        while self.running.load(Ordering::Relaxed) {
            match self.capture.get_buffer() {
                Ok(mut buffer) => {
                    // Process through DSP
                    self.dsp.process_block(&mut buffer.left, &mut buffer.right);
                    
                    // Send to output
                    self.output.write(&buffer.left, &buffer.right).unwrap();
                    
                    // Send FFT data to UI (throttled)
                    // self.send_fft_data(&buffer);
                }
                Err(e) => {
                    eprintln!("Capture error: {:?}", e);
                    break;
                }
            }
        }
    }
}
```

### 3.3 UI Component Migration

#### Components and Migration Effort

| Component | Source | Effort | Notes |
|-----------|--------|--------|-------|
| EQ Graph | [`modules/eq-graph.js`](modules/eq-graph.js) | **Low** | SVG-based, uses Snap.svg - portable |
| Visualizer | [`modules/visualizer.js`](modules/visualizer.js) | **Low** | WebGL2 - portable |
| Presets | [`modules/presets.js`](modules/presets.js) | **Medium** | Needs storage adapter |
| Settings | [`modules/main.js`](modules/main.js:469-588) | **Medium** | Needs Tauri command integration |
| Theme | [`styles/`](styles/) | **Low** | CSS is portable |

#### EQ Graph Migration Example

```typescript
// src/components/EQGraph/EQGraph.tsx

import { useEffect, useRef } from 'react';
import Snap from 'snapsvg';
import { freqToX, gainToY } from '../../utils/eq-math';

interface EQGraphProps {
    filters: FilterConfig[];
    gain: number;
    sampleRate: number;
    onFilterChange: (index: number, freq: number, gain: number, q: number) => void;
    onGainChange: (gain: number) => void;
}

export function EQGraph({ filters, gain, sampleRate, onFilterChange, onGainChange }: EQGraphProps) {
    const svgRef = useRef<SVGSVGElement>(null);
    const snapRef = useRef<Snap.Element | null>(null);
    
    useEffect(() => {
        if (!svgRef.current) return;
        
        const snap = Snap(svgRef.current);
        snapRef.current = snap;
        
        // Draw grid
        drawGrid(snap);
        
        // Draw filter curves
        drawFilterCurves(snap, filters, sampleRate);
        
        // Draw filter handles
        filters.forEach((filter, index) => {
            const x = freqToX(filter.frequency, sampleRate);
            const y = gainToY(filter.gain);
            drawFilterHandle(snap, x, y, index, (newX, newY) => {
                const newFreq = xToFreq(newX, sampleRate);
                const newGain = yToGain(newY);
                onFilterChange(index, newFreq, newGain, filter.q);
            });
        });
        
    }, [filters, gain, sampleRate]);
    
    return (
        <svg 
            ref={svgRef} 
            id="eqSvg" 
            width={WIDTH} 
            height={HEIGHT}
        />
    );
}
```

### 3.4 Chrome Extension APIs to Tauri Equivalents

| Chrome API | Current Usage | Tauri Equivalent |
|------------|---------------|------------------|
| `chrome.storage.local` | Presets, settings | `tauri-plugin-store` or file-based JSON |
| `chrome.runtime.sendMessage` | Component communication | Tauri `invoke` + events |
| `chrome.tabCapture` | Audio capture | WASAPI loopback |
| `chrome.tabs` | Tab management | **Not needed** - system-wide audio |
| `AudioContext` | Audio processing | Native Rust DSP |
| `AudioWorklet` | DSP thread | Native Rust audio thread |
| `BroadcastChannel` | FFT data to popup | Tauri events |

---

## 4. New Components Required

### 4.1 System Tray Integration

The application runs primarily from the system tray with a right-click context menu.

**Context Menu Items:**
1. **Show App Window** - Opens the main configuration window
2. **Enable/Disable Effect** - Toggle the audio processing on/off
3. **Enable/Disable Visualizer** - Toggle the spectrum visualizer
4. **Close** - Exit the application completely

```rust
// src-tauri/src/tray/menu.rs

use tauri::{
    AppHandle, Manager,
    tray::{TrayIcon, TrayIconBuilder},
    menu::{Menu, MenuItem, CheckMenuItem},
    image::Image,
};

pub fn setup_tray(app: &AppHandle) -> Result<TrayIcon, Box<dyn std::error::Error>> {
    // Menu items
    let show_window = MenuItem::with_id(app, "show_window", "Show App Window", true, None::<&str>)?;
    
    let toggle_effect = CheckMenuItem::with_id(
        app,
        "toggle_effect",
        "Enable Effect",
        true,
        true,  // Default checked - effect enabled
        None::<&str>
    )?;
    
    let toggle_visualizer = CheckMenuItem::with_id(
        app,
        "toggle_visualizer",
        "Enable Visualizer",
        true,
        false,  // Default unchecked
        None::<&str>
    )?;
    
    let quit = MenuItem::with_id(app, "quit", "Close", true, None::<&str>)?;
    
    let menu = Menu::with_items(app, &[&show_window, &toggle_effect, &toggle_visualizer, &quit])?;
    
    let tray = TrayIconBuilder::new()
        .icon(Image::from_bytes(include_bytes!("../../icons/icon.png"))?)
        .menu(&menu)
        .menu_on_left_click(false)  // Right-click for menu
        .tooltip("JuraganAudio - System Audio Equalizer")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show_window" => {
                if let Some(window) = app.get_webview_window("main") {
                    window.show().unwrap();
                    window.set_focus().unwrap();
                    window.unminimize().unwrap();
                }
            }
            "toggle_effect" => {
                let state = app.state::<AppState>();
                let new_state = state.toggle_processing();
                update_tray_icon(app, new_state);
            }
            "toggle_visualizer" => {
                let state = app.state::<AppState>();
                state.toggle_visualizer();
                app.emit("visualizer-toggled", state.is_visualizer_enabled()).unwrap();
            }
            "quit" => {
                let state = app.state::<AppState>();
                state.shutdown();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // Double-click to show window
            if let tauri::tray::TrayIconEvent::DoubleClick { .. } = event {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    window.show().unwrap();
                    window.set_focus().unwrap();
                }
            }
        })
        .build(app)?;
    
    Ok(tray)
}

fn update_tray_icon(app: &AppHandle, effect_enabled: bool) {
    if let Some(tray) = app.tray_by_id("main") {
        let icon_bytes = if effect_enabled {
            include_bytes!("../../icons/icon-active.png")
        } else {
            include_bytes!("../../icons/icon-inactive.png")
        };
    }
}
```

**Application Behavior:**
- **Startup**: App starts minimized to tray
- **Window Close**: Clicking X minimizes to tray instead of quitting
- **Tray Icon**: Shows current effect state with different icons
- **Double-click**: Opens main window
- **Right-click**: Shows context menu

```rust
// src-tauri/src/main.rs - Window close behavior

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            setup_tray(&app.handle())?;
            
            // Handle window close - minimize to tray
            if let Some(window) = app.get_webview_window("main") {
                let app_handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            win.hide().unwrap();
                        }
                    }
                });
            }
            
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

### 4.2 Global Hotkeys

```rust
// src-tauri/src/hotkeys/manager.rs

use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, hotkey::{HotKey, Modifiers, Code}};

pub fn register_hotkeys(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let manager = GlobalHotKeyManager::new()?;
    
    let hotkeys = vec![
        (0, HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyE)),      // Toggle EQ
        (1, HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowRight)), // Next preset
        (2, HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowLeft)),  // Prev preset
        (3, HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowUp)),    // Volume up
        (4, HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowDown)),  // Volume down
    ];
    
    for (_, hotkey) in &hotkeys {
        manager.register(*hotkey)?;
    }
    
    let app_handle = app.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |event| {
        match event.id {
            0 => app_handle.state::<AppState>().toggle_processing(),
            1 => app_handle.state::<AppState>().next_preset(),
            2 => app_handle.state::<AppState>().prev_preset(),
            3 => app_handle.state::<AppState>().adjust_gain(0.1),
            4 => app_handle.state::<AppState>().adjust_gain(-0.1),
            _ => {}
        }
    }));
    
    Ok(())
}
```

### 4.3 Configuration Persistence

```rust
// crates/juragan-common/src/config.rs

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub audio: AudioConfig,
    pub ui: UiConfig,
    pub presets: Vec<Preset>,
    pub last_preset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioConfig {
    pub capture_device_id: Option<String>,
    pub output_device_id: Option<String>,
    pub buffer_size: u32,
    pub auto_start: bool,
    pub limiter: LimiterConfig,
    pub sbr: SbrConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UiConfig {
    pub theme: String,
    pub show_visualizer: bool,
    pub visualizer_style: String,
    pub minimize_to_tray: bool,
    pub start_minimized: bool,
    pub window_bounds: Option<WindowBounds>,
}

impl AppConfig {
    pub fn load() -> Result<Self, ConfigError> {
        let path = Self::config_path()?;
        let content = std::fs::read_to_string(path)?;
        Ok(serde_json::from_str(&content)?)
    }
    
    pub fn save(&self) -> Result<(), ConfigError> {
        let path = Self::config_path()?;
        let content = serde_json::to_string_pretty(self)?;
        std::fs::write(path, content)?;
        Ok(())
    }
    
    fn config_path() -> Result<PathBuf, ConfigError> {
        let app_data = std::env::var("APPDATA")?;
        Ok(PathBuf::from(app_data).join("JuraganAudio").join("config.json"))
    }
}
```

---

## 5. Dependencies Analysis

### 5.1 Rust Dependencies

```toml
# Cargo.toml - Workspace root

[workspace]
members = [
    "src-tauri",
    "crates/juragan-dsp",
    "crates/juragan-common",
]

# src-tauri/Cargo.toml
[dependencies]
# Tauri core
tauri = { version = "2", features = ["tray-icon", "global-shortcut"] }
tauri-plugin-shell = "2"
tauri-plugin-store = "2"          # For settings persistence

# Async runtime
tokio = { version = "1", features = ["full"] }

# Serialization
serde = { version = "1", features = ["derive"] }
serde_json = "1"

# Windows audio
windows = { version = "0.54", features = [
    "Win32_Media_Audio",
    "Win32_System_Com",
    "Win32_Foundation",
    "Win32_System_Threading",
] }

# Global hotkeys
global-hotkey = "0.5"

# Crossbeam for audio thread
crossbeam = "0.8"

# Internal crates
juragan-dsp = { path = "../crates/juragan-dsp" }
juragan-common = { path = "../crates/juragan-common" }

# crates/juragan-dsp/Cargo.toml
[dependencies]
rustfft = "6.1"
num-traits = "0.2"

# Optional WASM support
wasm-bindgen = { version = "0.2", optional = true }
js-sys = { version = "0.3", optional = true }

[features]
default = []
wasm = ["wasm-bindgen", "js-sys"]
```

### 5.2 NPM Dependencies

```json
{
  "name": "juraganaudio-tauri",
  "version": "2.0.0",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "tauri": "tauri"
  },
  "dependencies": {
    "@tauri-apps/api": "^2.0.0",
    "@tauri-apps/plugin-shell": "^2.0.0",
    "@tauri-apps/plugin-store": "^2.0.0",
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "zustand": "^4.5.0",
    "snapsvg": "^0.5.1",
    "@types/snapsvg": "^0.5.0"
  },
  "devDependencies": {
    "@tauri-apps/cli": "^2.0.0",
    "typescript": "^5.3.0",
    "vite": "^5.0.0",
    "@vitejs/plugin-react": "^4.2.0",
    "@types/react": "^18.2.0",
    "@types/react-dom": "^18.2.0"
  }
}
```

---

## 6. Implementation Roadmap

### Phase 1: Foundation

- [ ] Initialize Tauri project structure
- [ ] Create Cargo workspace
- [ ] Extract DSP crate from WASM bindings
- [ ] Add feature flags for WASM vs native
- [ ] Create `juragan-common` crate with shared types

### Phase 2: Audio Pipeline

- [ ] Implement WASAPI device enumeration
- [ ] Implement WASAPI loopback capture
- [ ] Implement WASAPI output playback
- [ ] Create audio processing thread
- [ ] Integrate DSP engine with audio pipeline
- [ ] Handle sample rate conversion if needed

### Phase 3: Tauri Commands

- [ ] Implement audio device commands
- [ ] Implement filter control commands
- [ ] Implement preset commands
- [ ] Implement configuration commands
- [ ] Add FFT data event emission

### Phase 4: UI Migration

- [ ] Set up React/Vite frontend
- [ ] Port EQ graph component
- [ ] Port visualizer component
- [ ] Port preset management UI
- [ ] Port settings panel
- [ ] Port CSS styles

### Phase 5: System Integration

- [ ] Implement system tray
- [ ] Implement global hotkeys
- [ ] Add auto-start functionality
- [ ] Add minimize to tray
- [ ] Handle window state persistence

### Phase 6: Polish & Distribution

- [ ] Create Windows installer (MSI/NSIS)
- [ ] Add application icon
- [ ] Implement auto-update mechanism
- [ ] Add crash reporting
- [ ] Write user documentation

---

## 7. Risk Assessment

### High Risk Items

| Risk | Impact | Mitigation |
|------|--------|------------|
| WASAPI complexity | High | Use proven patterns from existing projects, thorough testing |
| Audio latency issues | High | Careful buffer management, configurable buffer sizes |
| Driver conflicts | Medium | Fallback mechanisms, graceful error handling |
| Sample rate mismatches | Medium | Implement rubato resampling (already in dependencies) |

### Medium Risk Items

| Risk | Impact | Mitigation |
|------|--------|------------|
| UI framework migration | Medium | Incremental port, maintain component parity |
| Preset format compatibility | Low | Keep JSON format compatible with extension |
| Windows version compatibility | Medium | Test on Windows 10/11, define minimum version |

---

## 8. Code Reuse Summary

```mermaid
pie title Code Reuse Estimate
    "Direct Reuse - DSP Engine" : 70
    "Direct Reuse - UI Components" : 60
    "Direct Reuse - Styles" : 90
    "New Code - WASAPI Audio" : 100
    "New Code - Tauri Integration" : 100
    "Modified - DSP Bindings" : 30
```

### Estimated Reuse by Category

| Category | Lines of Code | Reusable | New/Modified |
|----------|---------------|----------|--------------|
| Rust DSP Engine | ~800 | ~750 (94%) | ~50 (6%) |
| JavaScript UI | ~2,000 | ~1,200 (60%) | ~800 (40%) |
| CSS Styles | ~1,500 | ~1,350 (90%) | ~150 (10%) |
| WASAPI Audio | 0 | 0 | ~500 (100% new) |
| Tauri Commands | 0 | 0 | ~300 (100% new) |
| System Integration | 0 | 0 | ~200 (100% new) |

---

## 9. Key Decisions Required

Before implementation begins, the following decisions should be made:

1. **Frontend Framework**: React vs Vue vs Svelte
   - Recommendation: **React** - Large ecosystem, good TypeScript support

2. **Audio Capture Method**: Pure WASAPI vs Virtual Cable
   - Recommendation: **WASAPI Loopback** - No driver installation required

3. **Preset Storage**: File-based vs tauri-plugin-store
   - Recommendation: **File-based JSON** - Easier import/export, compatible with extension

4. **Minimum Windows Version**: Windows 10 vs Windows 11
   - Recommendation: **Windows 10 1903+** - WASAPI loopback works reliably

5. **Update Mechanism**: Built-in vs external
   - Recommendation: **Tauri built-in updater** - Simple, secure

---

## 10. Next Steps

1. **Review and approve this analysis**
2. **Set up initial Tauri project structure**
3. **Begin DSP crate extraction**
4. **Prototype WASAPI loopback capture**
5. **Incrementally port UI components**

This analysis provides the foundation for a successful conversion from Chrome extension to Windows desktop application using Tauri.
