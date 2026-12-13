# JuraganAudio Windows Native Application Architecture

## Overview

This document outlines the architecture for migrating JuraganAudio from a Chrome extension to a Windows system-wide audio equalizer application. The design maximizes code reuse from the existing Rust DSP engine while providing native Windows audio integration.

---

## High-Level Architecture

```mermaid
flowchart TB
    subgraph User Interface Layer
        UI[Tauri Web UI]
        TRAY[System Tray Icon]
        HOTKEYS[Global Hotkeys]
    end
    
    subgraph Application Layer
        APP[Core Application]
        CONFIG[Configuration Manager]
        PRESET[Preset Manager]
    end
    
    subgraph Audio Engine Layer
        CAPTURE[Audio Capture Module]
        DSP[DSP Engine - Shared Library]
        OUTPUT[Audio Output Module]
    end
    
    subgraph Windows Audio System
        WASAPI[WASAPI]
        VAD[Virtual Audio Device]
        ENDPOINTS[Audio Endpoints]
    end
    
    UI --> APP
    TRAY --> APP
    HOTKEYS --> APP
    
    APP --> CONFIG
    APP --> PRESET
    APP --> CAPTURE
    APP --> DSP
    
    CAPTURE --> WASAPI
    WASAPI --> VAD
    VAD --> ENDPOINTS
    DSP --> OUTPUT
    OUTPUT --> WASAPI
```

---

## Technology Stack

### Core Technologies

| Component | Technology | Rationale |
|-----------|------------|-----------|
| **UI Framework** | Tauri 2.0 | Lightweight, native performance, Rust-based, smaller bundle than Electron |
| **Audio API** | WASAPI | Native Windows audio, lowest latency, direct endpoint control |
| **DSP Engine** | Rust - Shared Crate | Reuse existing code, cross-platform potential |
| **Virtual Audio** | Custom / VB-Cable | Required for capturing system audio output |
| **Build System** | Cargo + npm | Standard Rust + Tauri toolchain |

### Alternative Considerations

| Option | Pros | Cons |
|--------|------|------|
| **Electron** | Mature ecosystem | Large bundle size, higher memory |
| **Native Windows UI** | Best performance | Complex development, Windows-only |
| **.NET MAUI** | Cross-platform | Different language, no code reuse |

---

## Project Structure

```
juraganaudio-windows/
├── src-tauri/                    # Tauri backend
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── src/
│   │   ├── main.rs              # Application entry point
│   │   ├── lib.rs
│   │   ├── audio/
│   │   │   ├── mod.rs
│   │   │   ├── wasapi.rs        # WASAPI bindings
│   │   │   ├── capture.rs       # Audio capture logic
│   │   │   ├── playback.rs      # Audio output
│   │   │   └── device_enum.rs   # Device enumeration
│   │   ├── commands/
│   │   │   ├── mod.rs
│   │   │   ├── audio_cmds.rs    # Tauri commands for audio
│   │   │   └── preset_cmds.rs   # Preset management commands
│   │   ├── tray/
│   │   │   ├── mod.rs
│   │   │   └── icon.rs          # System tray handling
│   │   └── hotkeys/
│   │       ├── mod.rs
│   │       └── global.rs        # Global hotkey registration
│   └── icons/
│
├── src/                          # Frontend - React/Vue/Svelte
│   ├── main.ts
│   ├── App.tsx
│   ├── components/
│   │   ├── EQGraph/             # Reuse from extension
│   │   ├── Visualizer/          # Reuse from extension
│   │   ├── Presets/
│   │   └── Settings/
│   ├── hooks/
│   │   ├── useAudio.ts
│   │   └── usePresets.ts
│   └── styles/
│
├── crates/                       # Shared Rust crates
│   ├── juragan-dsp/             # Extracted DSP engine
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs           # Core DSP types
│   │       ├── filters/
│   │       ├── dynamics/
│   │       ├── sbr/
│   │       └── analysis/
│   │
│   └── juragan-common/          # Shared types and utilities
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs
│           ├── preset.rs
│           └── config.rs
│
├── audio-driver/                 # Optional virtual audio driver
│   └── README.md                # Instructions for VB-Cable or custom driver
│
└── Cargo.toml                    # Workspace root
```

---

## Audio Pipeline Architecture

### Capture Methods Comparison

```mermaid
flowchart LR
    subgraph Method 1 - Loopback
        L1[Audio Endpoint] --> L2[WASAPI Loopback]
        L2 --> L3[DSP Processing]
        L3 --> L4[Same Endpoint]
    end
    
    subgraph Method 2 - Virtual Cable
        V1[System Audio] --> V2[Virtual Input]
        V2 --> V3[DSP Processing]
        V3 --> V4[Virtual Output]
        V4 --> V5[Physical Output]
    end
    
    subgraph Method 3 - APO
        A1[System Audio] --> A2[Audio Processing Object]
        A2 --> A3[DSP Engine]
        A3 --> A4[Audio Endpoint]
    end
```

### Recommended Approach: WASAPI Loopback + Virtual Cable

**Primary Method - WASAPI Loopback:**
- Captures audio being played on any output device
- No virtual driver needed for basic functionality
- Works with all applications automatically

**Secondary Method - Virtual Audio Device:**
- For advanced use cases requiring routing control
- Can use VB-Cable (free) or develop custom driver
- Allows per-application audio routing

### WASAPI Integration Design

```rust
// src-tauri/src/audio/wasapi.rs

use windows::Win32::Media::Audio::*;
use windows::Win32::Foundation::*;

pub struct WasapiCapture {
    device: IMMDevice,
    audio_client: IAudioClient,
    capture_client: IAudioCaptureClient,
    format: WAVEFORMATEX,
}

impl WasapiCapture {
    pub fn new_loopback(device_id: Option<&str>) -> Result<Self, AudioError> {
        // Initialize WASAPI for loopback capture
        let enumerator = unsafe { CoCreateInstance(&CLSID_MMDeviceEnumerator)? };
        
        let device = if let Some(id) = device_id {
            enumerator.GetDevice(id)?
        } else {
            enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?
        };
        
        let audio_client: IAudioClient = device.Activate()?;
        
        // Get mix format
        let format = unsafe { audio_client.GetMixFormat()? };
        
        // Initialize for loopback capture
        unsafe {
            audio_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                10000000, // 1 second buffer
                0,
                format,
                None,
            )?;
        }
        
        let capture_client: IAudioCaptureClient = 
            unsafe { audio_client.GetService()? };
        
        Ok(Self {
            device,
            audio_client,
            capture_client,
            format,
        })
    }
    
    pub fn start(&self) -> Result<(), AudioError> {
        unsafe { self.audio_client.Start() }
    }
    
    pub fn get_buffer(&self) -> Result<AudioBuffer, AudioError> {
        // Get next buffer from capture client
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
            
            // Convert to Rust slice
            let samples = std::slice::from_raw_parts(
                buffer_ptr as *const f32,
                num_frames as usize * 2, // Stereo
            );
            
            Ok(AudioBuffer {
                samples: samples.to_vec(),
                frames: num_frames as usize,
            })
        }
    }
}
```

---

## DSP Engine Extraction

### Shared Crate Structure

```rust
// crates/juragan-dsp/src/lib.rs

pub mod filters;
pub mod dynamics;
pub mod sbr;
pub mod analysis;
pub mod config;

pub use filters::iir::BiquadFilter;
pub use dynamics::compressor::DynamicsProcessor;
pub use sbr::SBRProcessor;
pub use analysis::fft::FftAnalyzer;

/// Core DSP processor that can be used in both WASM and native contexts
pub struct JuraganAudioProcessor {
    filters_l: Vec<BiquadFilter>,
    filters_r: Vec<BiquadFilter>,
    dynamics: DynamicsProcessor,
    sbr: SBRProcessor,
    gain: f32,
    sample_rate: f32,
}

impl JuraganAudioProcessor {
    pub fn new(sample_rate: f32) -> Self {
        Self {
            filters_l: (0..11).map(|_| BiquadFilter::new(sample_rate)).collect(),
            filters_r: (0..11).map(|_| BiquadFilter::new(sample_rate)).collect(),
            dynamics: DynamicsProcessor::new(sample_rate),
            sbr: SBRProcessor::new(sample_rate),
            gain: 1.0,
            sample_rate,
        }
    }
    
    /// Process a stereo buffer in-place
    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        // Apply EQ filters
        for i in 0..left.len() {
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
        
        // Apply SBR if enabled
        self.sbr.process_block(left, right, self.sbr.is_enabled());
        
        // Apply dynamics/limiting
        self.dynamics.process_block(left, right);
    }
    
    // Configuration methods
    pub fn set_filter(&mut self, index: usize, freq: f32, q: f32, gain: f32, filter_type: FilterType) { ... }
    pub fn set_gain(&mut self, gain: f32) { ... }
    pub fn set_sbr_enabled(&mut self, enabled: bool) { ... }
    pub fn set_limiter_params(&mut self, params: LimiterParams) { ... }
}
```

### Cargo.toml for Shared Crate

```toml
# crates/juragan-dsp/Cargo.toml
[package]
name = "juragan-dsp"
version = "1.0.0"
edition = "2021"

[dependencies]
# Core DSP
rustfft = "6.1"
num-traits = "0.2"

# Optional WASM support
wasm-bindgen = { version = "0.2", optional = true }
js-sys = { version = "0.3", optional = true }

[features]
default = []
wasm = ["wasm-bindgen", "js-sys"]
```

---

## UI Component Migration

### Components to Reuse

| Component | Source | Migration Effort |
|-----------|--------|------------------|
| EQ Graph | [`eq-graph.js`](modules/eq-graph.js) | Low - SVG-based, framework agnostic |
| Visualizer | [`visualizer.js`](modules/visualizer.js) | Low - WebGL2, portable |
| Presets | [`presets.js`](modules/presets.js) | Medium - Needs storage adapter |
| Styles | [`styles/`](styles/) | Low - CSS is portable |

### Frontend Architecture

```typescript
// src/hooks/useAudio.ts
import { invoke } from '@tauri-apps/api/tauri';
import { listen } from '@tauri-apps/api/event';

interface AudioDevice {
    id: string;
    name: string;
    isDefault: boolean;
}

interface FilterState {
    frequency: number;
    gain: number;
    q: number;
    type: 'peaking' | 'lowshelf' | 'highshelf';
}

export function useAudio() {
    const [devices, setDevices] = useState<AudioDevice[]>([]);
    const [activeDevice, setActiveDevice] = useState<string | null>(null);
    const [filters, setFilters] = useState<FilterState[]>([]);
    const [isProcessing, setIsProcessing] = useState(false);
    
    // Get available audio devices
    const refreshDevices = async () => {
        const deviceList = await invoke<AudioDevice[]>('get_audio_devices');
        setDevices(deviceList);
    };
    
    // Start audio processing on a device
    const startProcessing = async (deviceId: string) => {
        await invoke('start_audio_processing', { deviceId });
        setIsProcessing(true);
    };
    
    // Stop processing
    const stopProcessing = async () => {
        await invoke('stop_audio_processing');
        setIsProcessing(false);
    };
    
    // Update filter
    const updateFilter = async (index: number, filter: Partial<FilterState>) => {
        await invoke('set_filter', { index, ...filter });
        setFilters(prev => {
            const updated = [...prev];
            updated[index] = { ...updated[index], ...filter };
            return updated;
        });
    };
    
    // Listen for audio events
    useEffect(() => {
        const unlisten = listen('fft-data', (event) => {
            // Update visualizer
        });
        
        return () => { unlisten.then(f => f()); };
    }, []);
    
    return {
        devices,
        activeDevice,
        filters,
        isProcessing,
        refreshDevices,
        startProcessing,
        stopProcessing,
        updateFilter,
    };
}
```

---

## System Integration

### System Tray

```rust
// src-tauri/src/tray/mod.rs

use tauri::{
    AppHandle, Manager,
    tray::{TrayIcon, TrayIconBuilder},
    menu::{Menu, MenuItem},
};

pub fn setup_tray(app: &AppHandle) -> Result<TrayIcon, Box<dyn std::error::Error>> {
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "Show Window", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Toggle EQ", true, None::<&str>)?;
    
    let menu = Menu::with_items(app, &[&show, &toggle, &quit])?;
    
    let tray = TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => app.exit(0),
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    window.show().unwrap();
                    window.set_focus().unwrap();
                }
            }
            "toggle" => {
                // Toggle audio processing
            }
            _ => {}
        })
        .build(app)?;
    
    Ok(tray)
}
```

### Global Hotkeys

```rust
// src-tauri/src/hotkeys/global.rs

use tauri::{AppHandle, Manager};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, hotkey::{HotKey, Modifiers, Code}};

pub fn register_hotkeys(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let manager = GlobalHotKeyManager::new()?;
    
    // Toggle EQ: Ctrl+Shift+E
    let toggle_eq = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyE);
    
    // Next preset: Ctrl+Shift+Right
    let next_preset = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowRight);
    
    // Previous preset: Ctrl+Shift+Left
    let prev_preset = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowLeft);
    
    manager.register(toggle_eq)?;
    manager.register(next_preset)?;
    manager.register(prev_preset)?;
    
    // Handle hotkey events
    let app_handle = app.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |event| {
        match event.id {
            0 => { /* Toggle EQ */ },
            1 => { /* Next preset */ },
            2 => { /* Previous preset */ },
            _ => {}
        }
    }));
    
    Ok(())
}
```

---

## Configuration & Persistence

### Configuration Schema

```rust
// crates/juragan-common/src/config.rs

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub audio: AudioConfig,
    pub ui: UiConfig,
    pub presets: Vec<Preset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioConfig {
    pub capture_device: Option<String>,
    pub output_device: Option<String>,
    pub sample_rate: u32,
    pub buffer_size: u32,
    pub auto_start: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UiConfig {
    pub theme: Theme,
    pub show_visualizer: bool,
    pub visualizer_style: String,
    pub minimize_to_tray: bool,
    pub start_minimized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Preset {
    pub name: String,
    pub filters: Vec<FilterConfig>,
    pub gain: f32,
    pub sbr_enabled: bool,
    pub sbr_gain: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilterConfig {
    pub frequency: f32,
    pub gain: f32,
    pub q: f32,
    #[serde(rename = "type")]
    pub filter_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Theme {
    Dark,
    Light,
    System,
}
```

### Storage Location

```
Windows: %APPDATA%\JuraganAudio\
├── config.json          # Application settings
├── presets/             # User presets
│   ├── bass-boost.json
│   └── vocal-clarity.json
└── cache/               # Temporary files
```

---

## Implementation Phases

### Phase 1: Core Infrastructure
- [ ] Create Tauri project structure
- [ ] Extract DSP engine into shared crate
- [ ] Implement basic WASAPI loopback capture
- [ ] Create minimal working UI with EQ graph

### Phase 2: Audio Pipeline
- [ ] Complete WASAPI integration
- [ ] Implement real-time audio processing
- [ ] Add device enumeration and selection
- [ ] Handle sample rate conversion

### Phase 3: UI Migration
- [ ] Port EQ graph component
- [ ] Port visualizer component
- [ ] Implement preset management UI
- [ ] Add settings panel

### Phase 4: System Integration
- [ ] System tray functionality
- [ ] Global hotkeys
- [ ] Auto-start on boot
- [ ] Minimize to tray

### Phase 5: Polish & Distribution
- [ ] Installer creation
- [ ] Code signing
- [ ] Auto-update mechanism
- [ ] Documentation

---

## Dependencies

### Cargo Dependencies

```toml
# src-tauri/Cargo.toml
[dependencies]
tauri = { version = "2", features = ["tray-icon", "global-shortcut"] }
tauri-plugin-shell = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tokio = { version = "1", features = ["full"] }

# Windows audio
windows = { version = "0.54", features = [
    "Win32_Media_Audio",
    "Win32_System_Com",
    "Win32_Foundation",
] }

# Global hotkeys
global-hotkey = "0.5"

# Internal crates
juragan-dsp = { path = "../crates/juragan-dsp" }
juragan-common = { path = "../crates/juragan-common" }
```

### NPM Dependencies

```json
{
  "dependencies": {
    "@tauri-apps/api": "^2.0.0",
    "react": "^18.2.0",
    "snapsvg": "^0.5.1"
  },
  "devDependencies": {
    "@tauri-apps/cli": "^2.0.0",
    "typescript": "^5.0.0",
    "vite": "^5.0.0"
  }
}
```

---

## Comparison: Extension vs Native App

| Feature | Chrome Extension | Windows Native |
|---------|-----------------|----------------|
| **Audio Scope** | Chrome tabs only | All system audio |
| **Latency** | ~20-50ms | ~5-15ms |
| **Permissions** | Chrome permissions | Admin for driver |
| **Distribution** | Chrome Web Store | Direct download |
| **Updates** | Automatic | Built-in updater |
| **Code Reuse** | N/A | ~70% DSP code |
| **Development** | Web technologies | Rust + Web UI |

---

## Next Steps

1. **Initialize Tauri Project**: `npm create tauri-app@latest juraganaudio-windows`
2. **Extract DSP Crate**: Move DSP code to `crates/juragan-dsp`
3. **Implement WASAPI Capture**: Start with loopback capture
4. **Port UI Components**: Begin with EQ graph
5. **Iterate**: Add features incrementally

This architecture provides a solid foundation for a professional Windows audio equalizer while maximizing code reuse from your existing Chrome extension.
