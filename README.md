<div align="center">
  <img src="./Icon2-SerialHub.png" width="128" height="128" alt="SerialHub Logo">
  
  # SerialHub 🚀

  **A desktop monitor for serial and MQTT data, with live analysis and bench capture for embedded development.**

  [![Tauri Version](https://img.shields.io/badge/Tauri-v2.0-2496ED?logo=tauri&logoColor=white)](https://v2.tauri.app/)
  [![Rust](https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white)](https://www.rust-lang.org/)
  [![React](https://img.shields.io/badge/React-18.0-61DAFB?logo=react&logoColor=black)](https://react.dev/)
  [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
  [![GitHub Stars](https://img.shields.io/github/stars/WigoWigo10/SerialHub?style=social)](https://github.com/WigoWigo10/SerialHub/stargazers)

  [Features](#features) • [Showcase](#showcase) • [Tech Stack](#stack) • [Getting Started](#setup) • [Roadmap](#roadmap)

</div>

---

## <a name="features"></a>✨ Why SerialHub?

* **Serial terminal** with ANSI rendering, ASCII and HEX views, command history, DTR/RTS controls, and session logging. USB devices are identified by VID/PID when the system provides those identifiers.
* **MQTT monitor** with TCP, TLS, WS and WSS, optional client certificates, a topic explorer, numeric charts, and recording to JSON Lines with the original payload bytes.
* **Bench captures** with a metrics CSV and run summary. Hybrid capture groups Serial, MQTT and metrics and correlates messages that carry `run` and `seq`.
* **Live Serial analysis** with a numeric-field chart from incoming JSON objects or delimited lines while the analyzer panel is open.
* **Serial bridge** with independent settings for two ports, bidirectional byte forwarding, and separate receive and forwarding counters.
* **Passive Serial Spy** to observe two receive inputs with a timestamped HEX history.
* **Bridge and Spy recording** to JSON Lines with original bytes, source port, timestamp and forwarding count.
* **Bluetooth LE explorer** to scan for devices, connect, browse GATT services, and read or monitor characteristic values in HEX.
* **Dashboard** with CPU and memory use, network rates, power and battery information where available, and Serial traffic counters.
* **Desktop interface** with light and dark themes, contextual help, and English, Brazilian Portuguese, and Spanish translations.

### What's new in v1.3.0

This version brings together the Serial and MQTT bench tools, device identification, the updated Dashboard, and the revised capture controls and help. In the Serial terminal, click the output to focus it. Use `Ctrl+A` to select retained history, `Ctrl+↑` or `Ctrl+↓` to select by line, and `Ctrl+C` to copy. The send field keeps its own selection and command history.

---

## <a name="showcase"></a>📸 Interface Preview

### 📊 Hardware & Telemetry Dashboard
Monitor host telemetry and Serial traffic from the Dashboard. Start a metrics or hybrid capture from the same screen.
![Dashboard Page](./docs/assets/SerialHub-DashboardPage.png)

<br />

### 🖥️ Professional Serial Terminal
The `xterm.js` terminal supports zooming, ANSI colors, scrollback selection, and batched updates from the Serial connection.
![Serial Terminal](./docs/assets/SerialHub-SerialPage.png)

<br />

### ⚙️ Global Configuration
Tailor the experience to your needs. Switch between English, Portuguese, and Spanish, toggle dark/light themes, and manage global application settings effortlessly.
![Settings Page](./docs/assets/SerialHub-SettingsPage.png)

---

## <a name="stack"></a>🛠️ Tech Stack

* **Backend:** [Rust](https://www.rust-lang.org/) + [Tauri v2](https://v2.tauri.app/) (System-level performance & safety).
* **Frontend:** [React](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/) + [Tailwind CSS](https://tailwindcss.com/).
* **Terminal Engine:** [xterm.js](https://xtermjs.org/) (Standard-compliant terminal rendering).
* **State Management:** [Zustand](https://zustand-demo.pmnd.rs/) (Persisted settings and telemetry).

---

## <a name="setup"></a>🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (^20.19.0 or >=22.12.0)
- [Rust & Cargo](https://www.rust-lang.org/tools/install) (current stable toolchain)
- WebView2 (Windows) or WebKitGTK (Linux)
- A Bluetooth LE adapter for BLE operations. Linux uses BlueZ and requires the D-Bus development library to build the BLE backend (`libdbus-1-dev` on Ubuntu).

### Installation & Development
1. **Clone the repository:**

```bash
git clone https://github.com/WigoWigo10/SerialHub.git
cd SerialHub
```

2. **Install dependencies:**
```bash
npm ci
```


3. **Run in dev mode:**
```bash
npm run tauri dev
```



### Building for Release

Build with Tauri on the target platform to produce the executable and platform bundles:

```bash
npm run tauri build
```

Linux validation includes Ubuntu 24.04 on WSL2, with a `.deb` build and Serial tests. Desktop and USB validation on native Linux remain planned. [Linux validation notes](docs/paic/etapa-09-portabilidade-linux.md)

---

## 🧩 Project Structure

```text
SerialHub/
├── src/
│   ├── components/    # UI Components (Sidebar, Dashboard, Terminal)
│   ├── stores/        # Global State (Zustand)
│   ├── hooks/         # Custom React hooks (i18n, events)
│   └── App.tsx        # Main Layout & Routing
├── src-tauri/
│   ├── src/
│   │   ├── commands/  # Rust Logic (Serial Port, Hardware Stats)
│   │   └── lib.rs     # Tauri Plugin & Bridge configuration
│   └── capabilities/  # Security permissions
├── crates/
│   ├── serialhub-core/ # Shared Serial operations
│   └── serialhub-cli/  # Port listing and receive-only monitoring
└── README.md

```

---

## <a name="roadmap"></a>🗺️ Roadmap

### Planned for v1.4 or later

* [ ] Bluetooth LE writes, recording, and comparison with Serial and MQTT captures.
* [x] Live traffic timeline for the active Serial bridge.
* [x] Serial protocol analysis with configurable frames and decoding in the terminal and data plotter.
* [ ] Frame decoding in the bridge traffic panel (both directions).
* [ ] Native Linux desktop and USB validation.

### Future integration: industrial interfaces and protocols

RS-485/RS-422 adapters already appear as ordinary COM ports. These items add bus-oriented tools on top of them:

* [ ] Modbus RTU/ASCII master in a dedicated "Modbus" page: read/write functions 01–06, 15 and 16, automatic CRC/LRC, response and exception checking, register table (int16, uint16, int32, float32 with byte/word order) and polling into the data plotter.
* [ ] Modbus address scan (1–247) on the same page.
* [ ] Modbus TCP on the same page.
* [ ] RS-485 port options: echo suppression for half-duplex adapters, RTS direction control with configurable delays, and port presets such as 8E1/8N2.
* [ ] Modbus RTU decoding in the bridge traffic panel (by expected length and CRC; frames that do not close are marked as uncertain).
* [ ] CAN frames through serial slcan/Lawicel adapters.

Not planned: DMX512, Profibus and IO-Link (they need timing or hardware a USB serial adapter does not provide), and electrical bus measurements.

---

## 📄 License

This project is licensed under the **MIT License**.

## 🤝 Contributing

Contributions are welcome! Feel free to open an issue or submit a pull request for any features or bug fixes.
