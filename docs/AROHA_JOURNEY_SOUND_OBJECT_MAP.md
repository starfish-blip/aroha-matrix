# AROHA Journey & Sound-to-Object Architecture Map

## 1. Runtime Modules (`public/`)
- `public/aroha_journey.html` + `public/js/aroha-hopf-engine.js`: 14-chapter Hopf fibration (`S^3 -> R^3`) coupled with Chladni standing-wave interference (`1 + 1 = 3`), offscreen ping-pong FBO trails (`aroha-trail-buffer.js`), dual Scientific/Natural modes (`aroha-journey-chapters.js`), IndexedDB checkpointing (`aroha-journey-store.js`), Web Audio FFT, and Web MIDI.
- `public/aroha_sound_object.html` + `public/js/aroha-sound-object-engine.js`: 6-voice polyphonic WebGL2 signed-distance-field raymarcher condensing MIDI chords and live Mic/Guitar FFT into lit 3D standing-wave forms with watertight Wavefront `.obj` export.
- `public/js/aroha-tinylev-serial.js`: Web Serial phase-control bridge (`115200` baud) with bead-safe angular slew limiter (`180 deg/s` default) and non-blocking `0x04` round-trip ACK parser.
- `public/js/aroha-live-bus.js`: Zero-dependency `BroadcastChannel` (`aroha_live_bus`) synchronizing sculpt parameters and hardware panic state between `aroha_sound_object.html` and `aroha_journey.html`.
- `public/js/aroha-reel-recorder.js`: Local 60 FPS WebGL2 + Web Audio `.webm` recorder with 9:16 portrait safe-frame guide.

## 2. M-Audio Oxygen 61 MIDI Map (45 ms CC Slew + Live `H` Overlay)
- `CC 73` (or `CC 1`): Presence / Solidify (`0..1`)
- `CC 75` (or `CC 2`): Helical Twist (`0..3.0`)
- `CC 72` (or `CC 3`): Wave Depth / Sharpness (`0..1`)
- `CC 91` (or `CC 4`): Stereo Detune (`0..12 Hz`)
- `CC 7` (or `CC 5`): Synth Volume (`0..0.5`)
- `CC 114` (`>= 64`, Rewind): Step Maramataka lunar phase `-1` (syncs across tabs)
- `CC 115` (`>= 64`, Fast-Forward): Step Maramataka lunar phase `+1` (syncs across tabs)
- `CC 117` (`>= 64`, Play): Resolve **Auto: Tonight's Moon** from synodic epoch
- `CC 113` (`>= 64`, Loop): Cycle TinyLev motion choreography (`MIDI / Manual` -> `Breathing Sine` -> `FFT Audio Pulse` -> `Node Ladder`)
- `CC 64`: Sustain Pedal (holds active 3D eigenmodes + audio voices)
- `CC 116` / `CC 118` (`>= 64`, Stop / Record): Hardware Panic Mute (clears audio, unfreezes sculpture, resets lunar phase to Whiro, sets TinyLev to Standby)
- Press **H** (or click **MIDI Map (H)**) in `aroha_sound_object.html` to view live learned CCs, remap any control, or restore factory defaults.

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

<!-- aroha-tinylev-bom-wiring:start -->
## 5. 72-Capsule 40 kHz TinyLev Bill of Materials (BOM)

| Qty | Component | Specification / Notes |
| :--- | :--- | :--- |
| 72 (+4 spares) | 40 kHz Ultrasonic Transducer Capsules | Standard `10.0 mm` open-type transmitters (e.g., TCT40-10T, T40-10, or MA40S4S); verify `+` polarity marking on housing/pin before soldering. |
| 1 | Arduino Nano (ATmega328P, 16 MHz) | Classic `5V` AVR Nano (Mini-USB or USB-C; ATmega328P / Old Bootloader). Avoid Nano Every (ATmega4809) without rewriting Timer1 registers. |
| 1 | L298N Dual H-Bridge Driver Module | Standard dual-channel module with onboard `5V` regulator and `ENA` / `ENB` jumper caps fitted. |
| 1 | Regulated Bench DC Power Supply | `9V` to `12V` DC, current-limited (`>= 1.5 A` rating; typical active draw is about `0.25 A - 0.65 A` depending on supply voltage and capsule batch). |
| 2 | 3D-Printed Hemisphere Bowls (`tinylev_bowl_print_x2.stl`) | `36` sockets per bowl (`6 + 12 + 18` rings at `52.0 mm` focal radius), PLA or PETG, `0.20 mm` layers, no supports. |
| 3 | 3D-Printed Standoff Pillars (`tinylev_pillar_print_x3.stl`) | `87.0 mm` lug-to-lug coaxial posts with keyed alignment bosses. |
| 1 | 3D-Printed Focal Calibration Jig (`tinylev_focal_jig_print_x1.stl`) | Alignment ruler with `lambda/2` (`~4.29 mm`) nodal notches around `(0, 0, 0)`. |
| 3 sets | M3 Mounting Hardware | `M3 x 105 mm` threaded rods (or long M3 screws) with `6` M3 nuts and `6` washers. |
| ~3 m | Bus & Hookup Wire | `24-26 AWG` tinned copper wire for parallel ring rails plus `22 AWG` stranded silicone wire for L298N outputs and power. |
| 1 pack | Levitation Test Media | `1.5 mm - 2.5 mm` expanded polystyrene (EPS) foam beads or micropipette water droplets. |

## 6. L298N Dual H-Bridge & Arduino Nano Wiring Table

| Source Pin | Destination Pin | Signal / Rail | Wiring Notes |
| :--- | :--- | :--- | :--- |
| `Arduino Nano A0 (PC0)` | `L298N IN1` | Top Array Phase A (`40 kHz`) | Driven directly by `TIMER1_CAPT_vect` on `PORTC` bit 0. |
| `Arduino Nano A1 (PC1)` | `L298N IN2` | Top Array Phase B (`40 kHz` inv) | Complementary differential leg for Top Array (`PORTC` bit 1). |
| `Arduino Nano A2 (PC2)` | `L298N IN3` | Bottom Array Phase A (`40 kHz` shift) | Phase-delayed channel driven by `TIMER1_CAPT` / `TIMER1_COMPB`. |
| `Arduino Nano A3 (PC3)` | `L298N IN4` | Bottom Array Phase B (`40 kHz` inv) | Complementary differential leg for Bottom Array (`PORTC` bit 3). |
| `L298N ENA` | `L298N +5V` | Channel A Enable | Keep onboard `ENA` jumper cap installed. |
| `L298N ENB` | `L298N +5V` | Channel B Enable | Keep onboard `ENB` jumper cap installed. |
| `L298N OUT1` | `Top Bowl (+) Bus` | Top 36 Capsules Positive | Orient all 36 `+` capsule pins toward the Lug 0 notch. |
| `L298N OUT2` | `Top Bowl (-) Bus` | Top 36 Capsules Return | Parallel ring bus soldered across rear `-` pins of Top Bowl. |
| `L298N OUT3` | `Bottom Bowl (+) Bus` | Bottom 36 Capsules Positive | Orient all 36 `+` capsule pins toward the Lug 0 notch. |
| `L298N OUT4` | `Bottom Bowl (-) Bus` | Bottom 36 Capsules Return | Parallel ring bus soldered across rear `-` pins of Bottom Bowl. |
| `Bench PSU +9V..+12V` | `L298N +12V (VMS)` | Transducer Drive Supply | Keep `5V-EN` regulator jumper fitted when running `<= 12V`. |
| `Bench PSU (-)` | `L298N GND` + `Nano GND` | Common System Ground | Tie PSU ground, L298N `GND`, and Nano `GND` together. |
| `PC USB Port` | `Arduino Nano USB` | `5V` Logic + `115200` Serial | Powers ATmega328P and carries Web Serial `[0xAA, cmd, val]` frames. |

## 7. Pre-Power Multimeter & Commissioning Checklist

1. **Array Shorts & Capacitance Check (Unpowered):** Set multimeter to resistance (`20 k-ohm` range) and probe across `Top Bowl (+)` / `(-)` and `Bottom Bowl (+)` / `(-)`. Because piezo capsules are capacitive, resistance typically climbs above `10 k-ohm` as the meter charges the parallel bank; a reading below `10 ohm` indicates a solder bridge or crushed lead.
2. **Inter-Array & Frame Isolation (Unpowered):** Confirm open circuit (`OL`) between `Top Bowl` rails and `Bottom Bowl` rails, and verify `OL` between all bus wires and the M3 steel mounting rods.
3. **36-Capsule Polarity Audit (Unpowered):** Visually verify every capsule in the Top Bowl has its marked `+` pin on the `OUT1` bus, and every capsule in the Bottom Bowl has its `+` pin on the `OUT3` bus.
4. **Common Ground & L298N Jumpers (Unpowered):** Confirm `< 0.5 ohm` continuity between `Arduino Nano GND`, `L298N GND`, and `Bench PSU (-)`. Verify `ENA`, `ENB`, and `5V-EN` jumper caps are seated.
5. **USB-Only Logic & `0x04` Ping Check (12V PSU OFF):** Connect only the Nano USB cable to the PC. Run `.\scripts\Test-TinyLevSerialBench.ps1 -ComPort COMx` to confirm round-trip `[0x55, 0x04, ...]` ACKs and verify `0.0V` on `A0`–`A3` in Standby.
6. **Dry Output Check (`9.0V` Supply, Arrays Disconnected):** Set bench PSU to `9.0V` with a `0.5 A` current limit before connecting `L298N +12V`. Briefly toggle `40kHz Drive` on in `aroha_sound_object.html` and check for `~4.0V - 4.5V` AC RMS (`40.0 kHz` on a scope/counter) across `OUT1-OUT2` and `OUT3-OUT4` (the L298N bipolar output stage typically drops `~1.8V - 2.5V` from the rail).
7. **First Bead Capture (`9V` -> `11V`):** Return to `Standby`, connect the Top and Bottom array leads, activate `40kHz Drive` at `0 deg` phase, and place a `~2 mm` EPS foam bead at `(0, 0, 0)` using the calibration jig. If the bead snaps to an off-center node `~2.1 mm` above or below focus, swap `OUT3` and `OUT4` (or set `180 deg` phase) to align acoustic phase polarity.
<!-- aroha-tinylev-bom-wiring:end -->

<!-- aroha-maramataka-choreo-doc:start -->
## 8. Maramataka Synodic Estimator, Node Choreographer & Master CLI

- **Pure-JS Synodic Estimator (`public/js/aroha-journey-chapters.js`):**
  - `estimateSynodicLunarState(date)` computes synodic age (`0 - 29.53 days`), lunar day (`1 - 30`), phase angle (`0 - 360 deg`), illumination percentage, and waxing/waning state from the `2024-01-11T11:57:00Z` New Moon epoch (`29.530588853`-day mean synodic month).
  - Selecting **Auto: Tonight's Moon** (`value="auto"`) in either `aroha_journey.html` or `aroha_sound_object.html` resolves the current synodic night onto the closest preset and syncs both tabs over `BroadcastChannel`.
- **5 Maramataka Presets & TinyLev Motion Modes (`public/js/aroha-tinylev-choreographer.js`):**
  - **Whiro:** Baseline stillness (`0.00 mm` datum, `midi` mode, `120 deg/s` slew limit).
  - **Tirea:** First crescent (`breathe` sine `90 deg +- 45 deg` @ `0.25 Hz`, `150 deg/s` slew limit).
  - **Tangaroa:** Tidal surge (`pulse` FFT audio drive `180 deg + 110 deg`, `210 deg/s` slew limit).
  - **Rakaunui:** Full-moon mirror symmetry (`breathe` sine `180 deg +- 85 deg` @ `0.32 Hz`, `180 deg/s` slew limit).
  - **Mutuwhenua:** Dark-moon release (`ladder` 4-step node cycle `180 deg +- 60 deg` @ `0.22 Hz`, `140 deg/s` slew limit).
  - Axial pressure-node shift is displayed live in millimeters (`Node: +X.XX mm`, where `360 deg = lambda/2 ~= 4.29 mm` at `40.000 kHz`).
- **Master CLI & Ship Shortcuts (`scripts/`):**
  - `.\scripts\Invoke-ArohaSuite.ps1 -Action status` — Repo branch, COM ports, OpenSCAD path, and Git status.
  - `.\scripts\Invoke-ArohaSuite.ps1 -Action verify` — All 5 local Playwright, Offline PWA, and portal suites.
  - `.\scripts\Invoke-ArohaSuite.ps1 -Action studio` — Localhost dual-tab Chromium launcher (Web MIDI + Web Serial + 9:16 Reel Recorder).
  - `.\scripts\Invoke-ArohaSuite.ps1 -Action bench -ComPort COM4 -Flash -OldBootloader` — Flash and verify `0x04` round-trip firmware ACKs.
  - `.\scripts\Invoke-ArohaSuite.ps1 -Action cad -ExportStl` — Acoustic audit and OpenSCAD STL export into `hardware/stl/`.
  - `.\scripts\Ship-ArohaSuite.ps1 -Port 8080 -Ship` — Allowlist stage, commit, Vercel production deploy, live HTTPS Playwright check, and `git push`.
  - `.\scripts\Check-ArohaLiveStatus.ps1` — Fast post-deploy DNS, Vercel edge header, MIME, and `/sw.js` precache audit.
  - `.\scripts\Convert-ArohaReelToMp4.ps1` — Local `ffmpeg` conversion of recorded 9:16 `.webm` reels to `1080x1920` H.264/AAC `.mp4`.
<!-- aroha-maramataka-choreo-doc:end -->

<!-- aroha-tinylev-commissioning:start -->
## 9. 72-Capsule TinyLev Soldering, Polarity & Commissioning Runbook

1. **Dry-Fit & Polarity Sorting (72 Capsules):**
   - Inspect all 72 capsules (`36` Top Bowl + `36` Bottom Bowl) before seating. On standard `10 mm` transmitters (TCT40-10T / T40-10 / MA40S4S), the `+` pin is marked by a molded `+` sign, a wider solder ring, or the outer-can ground distinction—verify against your batch datasheet.
   - Seat all 36 capsules per bowl flush against the `1.725 mm` internal shoulder (`52.0 mm` focal radius) with every `+` pin pointing radially outward toward the Lug 0 alignment notch.
2. **Concentric Parallel Bus Wiring (Per Bowl):**
   - Form three concentric rings (`6`, `12`, and `18` capsules) using bare `24-26 AWG` tinned copper wire for the outer `+` ring rail and insulated `26 AWG` jumper arcs for the inner `-` ring rail so `+` and `-` rails never cross uninsulated.
   - Tie the three `+` rings together into a single `22 AWG` red silicone lead (`OUT1` for Top Bowl, `OUT3` for Bottom Bowl) and the three `-` rings into a single `22 AWG` black silicone lead (`OUT2` for Top Bowl, `OUT4` for Bottom Bowl).
   - Tack each capsule rim with a tiny dot of hot glue or flexible silicone adhesive on the rear face only after continuity passes.
3. **Mechanical Frame Assembly:**
   - Slide the three `87.0 mm` standoff pillars onto `M3 x 105 mm` threaded rods, index the anti-rotation key bosses into the Top and Bottom Bowl lug pockets (aligning both Lug 0 polarity notches on the same vertical axis), and snug M3 washers/nuts evenly.
4. **Bench Power-Up & First Bead Capture:**
   - Flash and verify firmware first with `12V` PSU disconnected: `.\scripts\Invoke-ArohaSuite.ps1 -Action bench -ComPort COM4 -Flash -OldBootloader`.
   - Connect `L298N` (`A0..A3`, common `GND`, `ENA`/`ENB` jumpers fitted), set bench PSU to `9.0V` (`0.5 A` current limit), and open `aroha_sound_object.html`.
   - Click **Connect Nano** -> **40kHz Drive: On**, hold a `1.5 mm - 2.5 mm` EPS foam bead on an acoustically transparent mesh/tweezer tip at `(0, 0, 0)` using the focal jig, and release gently into the center pressure node.
   - If the bead locks `~2.1 mm` above or below center focus, flip `OUT3` and `OUT4` (or set `180 deg` phase) so top and bottom hemispheres meet out-of-phase at `(0, 0, 0)`.
<!-- aroha-tinylev-commissioning:end -->
