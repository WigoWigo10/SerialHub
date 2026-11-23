# Etapa 9 — Portabilidade para Linux

## Validação inicial em WSL2

O commit `ebe5909` foi testado em uma cópia isolada no filesystem do Ubuntu 24.04 LTS x86_64 no WSL2, com Rust 1.93.0, Node 24.11.1 e WebKitGTK 2.52.6.

| Verificação | Resultado |
| --- | --- |
| `npm ci`, `node --test tests/*.test.mjs` e `npm run build` | Instalação reproduzida, 175 testes aprovados e build concluído |
| `cargo test --locked --manifest-path` para núcleo, CLI e Tauri | 16, 23 e 51 testes aprovados, respectivamente |
| CLI em pseudo-terminal do Linux | 2.048 bytes exatos por ensaio. Saída 0 por duração e 130 por SIGINT |
| `scripts/mqtt_loopback.py` com Mosquitto 2.0.18 local | Dois testes de integração aprovados. TLS, mTLS, WS e WSS com QoS 1 e LWT, além da gravação via TCP |
| `npm run tauri build -- --debug --bundles deb --ci -- --locked` | Gerou `SerialHub_1.2.1_amd64.deb`; o executável abriu o Monitor Serial no WSLg |

O teste do pseudo-terminal exercita a API Serial e a CLI do Linux. A placa USB, a instalação do pacote, o AppImage e a execução em Linux nativo continuam pendentes. O WSLg informou avisos do EGL/Mesa, embora a interface tenha sido renderizada.
