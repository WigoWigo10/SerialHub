# PAIC — Ponte Serial bidirecional

A aba **Spy / Bridge** permite escolher duas portas distintas e configurar velocidade, bits de dados, bits de parada, paridade e controle de fluxo em cada lado. **Iniciar ponte** abre as duas portas. Os bytes recebidos em A seguem para B e os recebidos em B seguem para A. **Parar ponte** aguarda o encerramento dos dois workers e o fechamento dos handles. A sessão continua ativa ao navegar por outras abas. O Monitor Serial e a ponte têm uso exclusivo nesta primeira etapa.

A interface mostra bytes recebidos e encaminhados em cada direção. A contagem de encaminhamento reflete os bytes aceitos pela operação de escrita do driver. Se uma escrita aceitar apenas parte do buffer e depois falhar, o prefixo aceito permanece contabilizado e a sessão é encerrada. A interface indica o lado da falha. Os bytes permanecem binários, e cada leitura pode trazer uma fração do fluxo. O encerramento aguarda I/O em andamento e depende do timeout e do comportamento do driver.

A sessão da ponte é separada do Monitor Serial. O IPC usa `bridge_start`, `bridge_status` e `bridge_stop`. A parada exige o identificador da sessão. A abertura serializa a reserva com a do Monitor Serial e os workers começam depois que os dois lados são abertos e preparados. Uma falha nesse preparo libera os recursos adquiridos.

## Verificação

No Windows, os testes Rust do backend exercitaram encaminhamento simultâneo com bytes binários, escritas parciais, falha de leitura, falha de escrita depois de aceitar um prefixo, rejeição de porta repetida e encerramento dos workers. No Chromium com IPC simulado, foram verificados o bloqueio para portas repetidas, velocidades independentes, a atualização de contadores, a navegação com a ponte ativa, a espera pelo encerramento e a apresentação de falhas. O build do frontend e os 181 testes Node passaram.

Em Ubuntu 24.04 via WSL2, dois testes usaram pares PTY independentes com o backend de abertura e encaminhamento Serial. `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib native_pty` conferiu 2.049 bytes de A para B e 1.537 de B para A, byte por byte, com contadores iguais ao recebido nas pontas. Também conferiu reabertura após parar, liberação da porta restante ao derrubar B e liberação de A se a abertura de B falhar. Os PTYs exercitam o caminho Serial do Linux. Temporização, sinais de controle e adaptadores físicos exigem bancada.

## Continuidade

A linha do tempo dos bytes, a gravação e o Spy passivo ficam para as próximas etapas. O ensaio de bancada deve usar duas portas físicas autorizadas para conferir o comportamento com o driver e o hardware.
