# Inkcard

Android app (plus future tooling) for pushing pictures to the Inkcard BLE
e-ink card over Bluetooth LE. The card accepts a raw 400x600 4bpp image
through a vendor-modified Nordic-UART-like GATT service.

Repo layout:

- `android/` — the Android app (`com.inkcard.sender`).
- Other tools (Python raw-HCI sender, image converters) will be added later.

## The card

- BLE peripheral, name `Inkcard-A1`, advertised service UUID `0000dd0a-...`.
  The app lists only advertisers of `0xDD0A`, so other devices never show up.
  Known unit: static random address `F2:60:31:31:81:96`.
- The card advertises in short bursts after its button is pressed, then goes
  silent. A connection must land inside that awake window; outside of it the
  card never answers CONNECT_IND even though scan responses arrive fine.
- Advertisement (`ADV_IND`, connectable, 19 bytes):
  `02010603030ADD0B09496E6B636172642D4131`
  (flags LE general discoverable without BR/EDR, complete 16-bit UUID list
  `0xDD0A`, complete local name `Inkcard-A1`).
- Scan response (22 bytes):
  `15FFB9059681313160F2910001040190025800F06419`
  (manufacturer specific, company `0x05B9`; bytes `96 81 31 31 60 F2` repeat
  the card address LSB first; the last 12 bytes repeat the state block
  `91 00 01 04 01 90 02 58 00 F0 64 19`).
- GATT layout (Nordic UART style; the app finds the pair by shape, but the
  real card uses these handles):
  - Service `0x1800` (GAP), service `0x1801` (GATT).
  - Service `6e400001-b5a3-f393-e0a9-e50e24dcca9e`, handle `0x000B`.
  - RX characteristic `...0002` (write + write-without-response),
    value handle `0x000D`. UUID bytes go over the air LSB first.
  - TX characteristic `...0003` (notify), value handle `0x000F`,
    CCCD handle `0x0010`.
- Display: 400 wide x 600 high, 4 bits per pixel, high nibble first.
  120000 bytes per image, sent as 500 chunks of 240 bytes.

### Send recipe (must be exact, the card drops the link otherwise)

1. Connect, MTU request 517 (card answers 247, so every ATT write fits).
2. Connection priority HIGH (~7.5 ms) during discovery, then BALANCED
   (~45 ms) + 2M PHY + 500 ms settle before streaming.
3. Subscribe to the TX CCCD (handle `0x0010`, value `0x0001`).
4. Write `AC 00 00 CA` (with response) on RX (handle `0x000D`).
5. Wait for the state notify, 12 bytes:
   `91 00 01 04 | width-BE | height-BE | chunk-BE | battery | tail`.
   Example: `91 00 01 04 01 90 02 58 00 f0 63 19` means 400x600,
   chunk 240, battery 99 (`0x63`), tail `0x19`. Battery 100 shows as `0x64`.
   Only the 4-byte prefix is matched; the rest is decoded, never compared.
6. Stream 500 chunks as `AC 02 seqHi seqLo + 240 bytes`, write-without-response,
   paced ~9 ms, max 3 in flight (wait for a write completion before sending
   more). A probe connection (steps 1-5, then hang up) reads the state without
   sending any image.
7. Wait for the done notify `91 02 00 19`, then disconnect.

A short connection before the first image acts as registration; after that the
card accepts images in later connections too.

### Image format (.icp)

- Raw 120000 bytes, no header. Two pixels per byte, high nibble first.
- Palette indices: 0 black, 1 white, 2 yellow, 3 red, 5 blue, 6 green.
  Index 4 renders as white. The card masks every nibble with `& 0x07`, so
  8-15 mirror 0-7 (8 black, 9 white, 10 yellow, 11 red, 12 white, 13 blue,
  14 green, 15 white).
- The physical panel hides a few edge pixels behind a rounded mask
  (about 8 px top/left/right, 9 px bottom); keep motives away from the edges.

## The app

Screens: scan (`MainActivity`) -> send (`SendActivity`) -> editor
(`EditorActivity`) -> dither (`DitherActivity`).

- Scan shows only `0xDD0A` cards (starred, stable order). Tapping a card opens
  a short probe connection and displays battery + resolution.
- Send takes a `.icp` file (exactly 120000 bytes) or the editor output kept in
  `current.icp`, shows a preview, then `scan -> connect -> send -> done`.
- Editor loads PNG/SVG, crops with one-finger pan and a mode toggle for two
  fingers (zoom vs rotate about the finger midpoint), double-tap toggles
  fit-whole / 1:1, plus a letterbox background color. Output is 400x600
  `crop.png`.
- Dither converts `crop.png` with a selectable method (None first, then
  alphabetical: Atkinson, Bayer, Burkes, Floyd-Steinberg, Jarvis, Sierra,
  Stucki), preview, undo, save `.icp` or use it for sending.
- Status lines stay minimal: start / progress / done (battery shown next to
  the device). Details go to logcat tag `InkcardSender`.

## SDK setup

Prerequisites (exact versions the project builds with):

- JDK 17.
- Android SDK with platform `android-34` and build-tools `34.0.0`.
- Gradle 8.7.
- `com.caverock:androidsvg:1.4` (SVG import) plus AndroidX appcompat,
  core-ktx and kotlinx-coroutines — resolved from `google()`/`mavenCentral()`.

Point the build at the SDK in either of these ways:

- `android/local.properties` with one line:
  `sdk.dir=/path/to/android-sdk`, or
- environment: `export ANDROID_HOME=/path/to/android-sdk`
  (`ANDROID_SDK_ROOT` works too).

`local.properties` is machine-specific and intentionally not committed.

## Build, test, install

From `android/` (Gradle runs offline once dependencies are cached):

```sh
gradle :app:testDebugUnitTest :app:assembleDebug --offline
```

- Unit tests: `DitherTest` (all dither modes, white stays white, pack order),
  `StateLogTest` (state-notify log formatting regression).
- APK: `android/app/build/outputs/apk/debug/app-debug.apk`.
- Install on a device (Pixel 4a reference serial shown, use yours from
  `adb devices`):

```sh
adb -s 09101JECB01662 install -r app/build/outputs/apk/debug/app-debug.apk
adb -d logcat -d | grep InkcardSender
```
