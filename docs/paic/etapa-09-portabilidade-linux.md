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

## Alimentação e automação Serial

O Dashboard usa os atributos disponíveis em `/sys/class/power_supply` no Linux. A alimentação externa é independente do carregamento. O percentual de várias baterias é ponderado pela energia quando todas a informam. A autonomia é apresentada para uma bateria em descarga quando a fonte externa está offline e o driver fornece tempo restante ou dados suficientes para estimá-lo. A economia de energia permanece indisponível nessa integração. Uma leitura direta com o mesmo código no WSL2 identificou bateria a 100%, tomada ativa e carregamento inativo. A descarga estimada e as configurações com várias baterias foram cobertas com atributos simulados.

No Linux, o modo `pty` cria seu próprio pseudo-terminal e verifica recepção binária, término por duração, SIGINT e reabertura da mesma porta. A saída do script usa um diretório novo para as evidências.

```bash
cargo build --locked --manifest-path crates/serialhub-cli/Cargo.toml
python3 -B scripts/serial_integration.py pty --exe crates/serialhub-cli/target/debug/serialhub --duration 3 --output /tmp/serialhub-pty-evidence
```

Na validação de 23/11/2026, os códigos foram 0, 130 e 0. Os bytes da recepção foram conferidos integralmente. Passaram também os 13 testes do harness Python nos dois sistemas, 55 testes do backend no Ubuntu e 54 no Windows. A leitura de telemetria Linux foi verificada diretamente e ainda precisa de conferência visual no Dashboard. A taxa da tela e o inventário detalhado de hardware Linux continuam pendentes.
