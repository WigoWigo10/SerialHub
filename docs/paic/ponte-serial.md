# PAIC — Ponte Serial bidirecional

A aba **Spy / Bridge** permite escolher duas portas distintas e configurar velocidade, bits de dados, bits de parada, paridade e controle de fluxo em cada lado. **Iniciar ponte** abre as duas portas. Os bytes recebidos em A seguem para B e os recebidos em B seguem para A. **Parar ponte** aguarda o encerramento dos dois workers e o fechamento dos handles. A sessão continua ativa ao navegar por outras abas. O Monitor Serial e a ponte têm uso exclusivo nesta primeira etapa.

A interface mostra bytes recebidos e encaminhados em cada direção. A contagem de encaminhamento reflete os bytes aceitos pela operação de escrita do driver. Se uma escrita aceitar apenas parte do buffer e depois falhar, o prefixo aceito permanece contabilizado e a sessão é encerrada. A interface indica o lado da falha. Os bytes permanecem binários, e cada leitura pode trazer uma fração do fluxo. O encerramento aguarda I/O em andamento e depende do timeout e do comportamento do driver.

A sessão da ponte é separada do Monitor Serial. O IPC usa `bridge_start`, `bridge_status` e `bridge_stop`. A parada exige o identificador da sessão. A abertura serializa a reserva com a do Monitor Serial e os workers começam depois que os dois lados são abertos e preparados. Uma falha nesse preparo libera os recursos adquiridos.

## Verificação

No Windows, os testes Rust do backend exercitaram encaminhamento simultâneo com bytes binários, escritas parciais, falha de leitura, falha de escrita depois de aceitar um prefixo, rejeição de porta repetida e encerramento dos workers. No Chromium com IPC simulado, foram verificados o bloqueio para portas repetidas, velocidades independentes, a atualização de contadores, a navegação com a ponte ativa, a espera pelo encerramento e a apresentação de falhas. O build do frontend e os 181 testes Node passaram.

Em Ubuntu 24.04 via WSL2, dois testes usaram pares PTY independentes com o backend de abertura e encaminhamento Serial. `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib native_pty` conferiu 2.049 bytes de A para B e 1.537 de B para A, byte por byte, com contadores iguais ao recebido nas pontas. Também conferiu reabertura após parar, liberação da porta restante ao derrubar B e liberação de A se a abertura de B falhar. Os PTYs exercitam o caminho Serial do Linux. Temporização, sinais de controle e adaptadores físicos exigem bancada.

## Spy passivo

O modo **Spy passivo** usa os mesmos seletores de portas e os ajustes de velocidade, bits e paridade. As duas portas funcionam como entradas independentes. O backend desativa o controle de fluxo e inicia somente leitores. A captura indica a porta de origem, o horário de recebimento no PC e os bytes em HEX. A passividade elétrica depende da derivação e dos adaptadores de bancada. O driver pode alterar linhas de controle ao abrir a porta.

O IPC preserva o modo Ponte como padrão de `bridge_start`. No modo Spy, `spy_traffic` consulta blocos após uma sequência, no contexto da sessão. A sequência indica a ordem em que os blocos entraram no histórico. Cada bloco corresponde a uma leitura Serial de até 1.024 bytes. O backend retém até 96 blocos, com contagem de remoções por limite, e a interface apresenta os 48 mais recentes. Parar mantém o histórico disponível até iniciar outra sessão.

No Ubuntu 24.04 via WSL2, `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib serial_bridge::tests` conferiu a captura exata em cada entrada virtual, o timeout ao tentar ler bytes de volta nas duas pontas, a retenção após parar e a rejeição do identificador quando uma nova sessão é iniciada. No Chromium no Windows com IPC simulado, foram exercitados a troca de modo, a identificação da origem, os valores HEX e horários, a indicação de remoção e a retenção após parar. O modo Ponte voltou a ser testado nas duas verificações.

## Gravação em JSON Lines

Marcar **Gravar sessão em JSONL** antes de iniciar a Ponte ou a escuta abre o diálogo de arquivo. O nome sugerido combina modo, portas e timestamp em UTC. O arquivo é criado exclusivamente e um caminho existente é recusado. Cancelar o diálogo mantém a sessão parada.

A primeira linha identifica o modo, a sessão e as duas portas. Cada linha de dados identifica a entrada, o instante de recebimento no PC, os bytes originais e a quantidade aceita para encaminhamento pelo driver. No Spy essa quantidade é zero. Se houver escrita parcial, os primeiros `forwarded` bytes do bloco correspondem ao prefixo aceito. Blocos das duas origens aparecem conforme entram na fila de gravação, e o horário representa a chegada.

A fila de gravação retém até 256 blocos e o escritor trabalha em uma tarefa dedicada. Quando a fila enche, o tráfego da sessão continua e a interface indica gravação parcial e quantos blocos ficaram de fora. O encerramento drena a fila e grava um registro final com os contadores. Uma falha de disco pode impedir a presença desse registro. A duração do fechamento depende do driver e do disco.

Os testes no Ubuntu via WSL2 compararam os bytes dos arquivos JSONL com os enviados a cada par PTY, nos modos Ponte e Spy. No Windows, um teste confirmou que o arquivo existente conserva o conteúdo e que um encaminhamento parcial preserva os bytes recebidos e a contagem do prefixo aceito. A interface com IPC simulado confirmou cancelamento do diálogo, nome sugerido, indicação de gravação parcial e exibição do caminho após parar.

## Continuidade

A linha do tempo da ponte ativa fica para a próxima etapa. O ensaio de bancada deve usar duas portas físicas autorizadas para conferir o comportamento com o driver e o hardware.
