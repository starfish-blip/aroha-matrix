# AROHA Journey & Sound-to-Object Architecture Map

## 1. Runtime Modules (`public/`)
- `public/aroha_journey.html` + `public/js/aroha-hopf-engine.js`: 14-chapter Hopf fibration (`S^3 -> R^3`) coupled with Chladni standing-wave interference (`1 + 1 = 3`), offscreen ping-pong FBO trails (`aroha-trail-buffer.js`), dual Scientific/Natural modes (`aroha-journey-chapters.js`), IndexedDB checkpointing (`aroha-journey-store.js`), Web Audio FFT, and Web MIDI.
- `public/aroha_sound_object.html` + `public/js/aroha-sound-object-engine.js`: 6-voice polyphonic WebGL2 signed-distance-field raymarcher condensing MIDI chords and live Mic/Guitar FFT into lit 3D standing-wave forms with watertight Wavefront `.obj` export.
- `public/js/aroha-tinylev-serial.js`: Web Serial phase-control bridge (`115200` baud) with bead-safe angular slew limiter (`180 deg/s` default) and non-blocking `0x04` round-trip ACK parser.
- `public/js/aroha-live-bus.js`: Zero-dependency `BroadcastChannel` (`aroha_live_bus`) synchronizing sculpt parameters and hardware panic state between `aroha_sound_object.html` and `aroha_journey.html`.
- `public/js/aroha-reel-recorder.js`: Local 60 FPS WebGL2 + Web Audio `.webm` recorder with 9:16 portrait safe-frame guide.

## 2. M-Audio Oxygen 61 MIDI Map
- `CC 73` (or `CC 1`): Presence / Solidify (`0..1`)
- `CC 75` (or `CC 2`): Helical Twist (`0..3.0`)
- `CC 72` (or `CC 3`): Wave Depth / Sharpness (`0..1`)
- `CC 91` (or `CC 4`): Stereo Detune (`0..12 Hz`)
- `CC 7` (or `CC 5`): Synth Volume (`0..0.5`)
- `CC 64`: Sustain Pedal (holds active 3D eigenmodes + audio voices)
- `CC 116` / `CC 118` (`>= 64`): Hardware Panic Mute (clears audio, unfreezes sculpture, resets Journey tab, sets TinyLev to Standby)
- Click **Learn** on any parameter to bind and persist custom CCs in `localStorage`.

## 3. Arduino Nano 40 kHz TinyLev Firmware & Wiring
- Firmware: `firmware/tinylev_aroha_serial/tinylev_aroha_serial.ino` (ATmega328P @ 16 MHz, Timer1 Mode 12 CTC `ICR1 = 199` -> 80 kHz half-period / 40.000 kHz full wave).
- L298N Dual H-Bridge pins:
  - Top array: `IN1 = A0 (PC0)`, `IN2 = A1 (PC1)`
  - Bottom array: `IN3 = A2 (PC2)`, `IN4 = A3 (PC3)`
  - `ENA` / `ENB` -> `5V`; common `GND` with 9V-12V transducer supply.
- Binary framing (`115200` baud):
  - RX `[0xAA, 0x01, 0..255]`: Absolute phase (`0..360 deg`)
  - RX `[0xAA, 0x02, 0|1]`: Output enable (`0` = Standby, `1` = Active 40 kHz)
  - RX `[0xAA, 0x03, delta + 128]`: Relative phase step (`1 tick = 0.9 deg`)
  - RX `[0xAA, 0x04, nonce]`: Non-blocking ping (polled `UDR0`, zero TX-ISR jitter)
  - TX `[0x55, 0x04, nonce, enabled, phaseByte]`: 5-byte firmware ACK

## 4. Verification & Release Commands
- Studio session launcher: `.\scripts\Start-ArohaStudioSession.ps1 -Port 8080`
- TinyLev USB bench test: `.\scripts\Test-TinyLevSerialBench.ps1 -ComPort COM4 -Flash -OldBootloader`
- Full 5-gate local pre-flight: `.\scripts\Release-ArohaPortal.ps1 -Port 8080`
- Production deploy + live checks: `.\scripts\Release-ArohaPortal.ps1 -Port 8080 -Deploy`
- Live HTTPS Playwright audit: `.\scripts\Verify-LiveArohaDeploy.ps1 -LiveUrl "https://starmaps13.com"`