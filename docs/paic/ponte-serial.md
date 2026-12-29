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

## Interceptação de porta usada por outro programa (2026-12-22)

**Problema:** no Windows, uma porta COM aceita um único programa aberto por vez. Com a COM58 já aberta por outro programa, a abertura pelo SerialHub falhou com "Acesso negado". O modo então chamado "Spy passivo" não resolve esse caso: ele lê duas portas livres ligadas por derivação aos fios TX e RX. Além disso, a Ponte não mostrava o tráfego, só contadores.

**Solução:**

- Novo modo **Interceptação** (`mode: "intercept"` em `bridge_start`), que usa o mesmo encaminhamento da Ponte. A é a porta real do dispositivo; B é a ponta de um par virtual (ex.: com0com COM20 ⇄ COM21) cuja outra ponta é aberta pelo programa observado. Rótulos, sentidos ("Dispositivo → Programa") e a lista de tráfego usam esses papéis.
- O histórico de blocos passa a ser preenchido também na Ponte e na Interceptação. Cada bloco traz `forwarded`, a quantidade de bytes aceita pelo outro lado (`null` na escuta). A tela sinaliza blocos encaminhados só em parte. `spy_traffic` aceita qualquer modo e continua exigindo o identificador da sessão atual.
- O início é recusado quando as duas portas são pontas opostas do mesmo par com0com, o que faria os bytes circularem. Uma porta do lado do programa sem indício de par virtual gera apenas aviso. Tipo desconhecido não é tratado como virtual.
- Com o com0com instalado, a enumeração do núcleo devolve as portas do par sem fabricante nem produto, e o nome amigável de uma ponta renomeada (`com0com - serial port emulator (COM15)`) não informa o par. O par passa a ser lido na camada Tauri pelo novo comando `virtual_serial_ports`. Ele consulta via WMI o ID do dispositivo (`COM0COM\PORT\CNCA1` → COM15, par 1, ponta A) e não abre portas. O núcleo e a CLI não mudaram. O seletor mostra "COM15 · par virtual 1 (A)". Se a consulta falhar, as portas continuam listadas sem o indício.
- "Spy passivo" foi renomeado para **Escuta por derivação**, e a atividade "Spy / Bridge" para **Ponte / Escuta** (pt/en/es). O texto de ajuda indica que a escuta não alcança uma porta aberta por outro programa.

**Limites:** DTR/RTS e mudanças de velocidade feitas pelo programa no lado virtual não são repassados ao dispositivo; cada lado usa a velocidade configurada no SerialHub. A ponte acrescenta atraso, que não foi medido. O histórico da tela continua limitado a 96 blocos no backend e 48 na tela; para rajadas longas, a recomendação é gravar em JSONL. A instalação do com0com é feita pelo usuário; nenhum driver foi instalado.

**Verificação (Windows 11):**

- `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib serial_bridge`: 6/6. Os testes conferem o histórico na Ponte com `forwarded` por bloco, o prefixo aceito em escrita parcial e a consulta por identificador nos três modos. Os testes `native_pty` dependem de Linux e não foram executados nesta etapa.
- `node --test tests/*.test.mjs`: 251/251, incluindo indícios de par virtual e bloqueio do laço.
- `npx tsc --noEmit`, `npm run build` e `cargo check --locked --manifest-path src-tauri/Cargo.toml` passaram.
- No Chromium com IPC simulado e um par com0com fictício: papéis e sentidos, bloqueio COM20 ⇄ COM21, aviso de porta não virtual, início com `mode: "intercept"`, tráfego dos dois lados com marcação de encaminhamento parcial, encerramento, e textos dos modos Ponte e Escuta.
- Antes da mudança, a COM58 (CH343 com ESP32) foi lida pela CLI por 10 s, sem transmissão: 153 bytes de log ESP-IDF e porta liberada ao final. Com a porta aberta por outro programa, a abertura retornou "Acesso negado".

**Ensaio com com0com (Windows 11, com0com instalado pelo usuário, pares CNCA0 ⇄ CNCB0 e COM15 ⇄ COM26):**

- `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib native_wmi -- --ignored`: a consulta WMI encontrou os dois pares com as duas pontas.
- `SERIALHUB_COM0COM=COM15,COM26,CNCA0,CNCB0 cargo test --locked --manifest-path src-tauri/Cargo.toml --lib native_com0com -- --ignored`: a sessão de Interceptação do backend ligou COM15 (lado do dispositivo) a CNCA0 (lado do programa). Os bytes escritos em COM26, com `00 80 FF`, chegaram intactos em CNCB0 e a resposta voltou. Contadores e histórico conferiram nos dois sentidos com `forwarded` igual ao bloco. O JSONL registrou `mode: "intercept"`, e as duas portas do SerialHub foram liberadas ao parar.
- Esse ensaio usa apenas pares virtuais. Não comprova temporização nem sinais de um dispositivo físico.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 72 aprovados, 5 ignorados (nativos/Linux).
- `node --test tests/*.test.mjs`: 252/252.

**Ensaio na interface Tauri com o ESP32-C6 (COM58, CH343):** a Interceptação entre COM58 e COM15 recebeu o log de boot do dispositivo. A sessão foi encerrada com `B · write zero`: 1.025 bytes recebidos e 15 encaminhados. A captura começou com `rst:0x1 (POWERON)`, o que indica que a placa reiniciou ao abrir a porta, provavelmente por DTR/RTS do driver; o SerialHub não aciona essas linhas.

**Causa e correção:** reproduzido sem hardware com `COM15 ⇄ CNCA0` e nenhum programa na CNCB0, com o mesmo resultado (1.025/15, `write zero`). Com a outra ponta do par fechada, o com0com aceita poucos bytes e as escritas seguintes não são aceitas no timeout de 50 ms. Mudança de contrato: na Ponte e na Interceptação, escrita que aceita zero bytes ou expira (`WriteZero`, `TimedOut`, `WouldBlock`) deixa de encerrar a sessão. O restante do bloco é descartado e contado em "Recebidos e não encaminhados", e cada ocorrência incrementa `stalled_writes` no sentido correspondente. A tela avisa que o destino não está lendo. Os demais erros de escrita continuam encerrando a sessão com o prefixo aceito contabilizado.

**Verificação da correção:** teste de unidade com destino que aceita zero bytes (a sessão continua, sem falha, `forwarded` 0 em cada bloco); `SERIALHUB_COM0COM=COM15,COM26,CNCA0,CNCB0 cargo test --locked --manifest-path src-tauri/Cargo.toml --lib native_com0com -- --ignored --test-threads=1`: 2/2. O teste com o programa fechado confirma que a sessão sobrevive e que, depois de abrir a CNCB0, os bytes seguintes chegam inteiros. Os testes nativos usam as mesmas portas e devem rodar com `--test-threads=1`. `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 73 aprovados, 6 ignorados; `node --test tests/*.test.mjs`: 252/252; `npm run build` ok.

**Pendente:** repetir o ensaio na interface Tauri com o programa observado aberto na COM26 antes de iniciar a Interceptação.

**Portas virtuais na barra lateral do Monitor Serial:** as pontas com0com apareciam em "Outros Dispositivos", recolhido por padrão, porque o núcleo as lista como tipo desconhecido. A barra lateral agora consulta `virtual_serial_ports` sempre que a lista de portas muda e mostra a seção recolhível **Pares virtuais** (aberta por padrão), com cada porta como "com0com · par 1 (A) ⇄ COM26". Só saem de "Outros Dispositivos" as portas confirmadas pelo ID do dispositivo; tipo desconhecido sem essa evidência continua lá, e o objeto da porta não é alterado. A varredura de portas (`scanPorts`) não mudou, preservando o teste de ordem das respostas. Verificação: `node --test tests/*.test.mjs` 253/253, com novo teste de separação e apresentação; Chromium com IPC simulado reproduzindo a lista desta máquina (4 portas em Pares virtuais, 7 em Outros, recolher com `aria-expanded`/`inert`).

## Linha do tempo do tráfego (2026-12-28)

**Problema:** o painel "Tráfego capturado" mostrava só uma lista com os últimos blocos (96 no backend, 48 na tela). Com tráfego intenso a lista era sobrescrita, e não dava para ver rajadas, pausas ou o tempo de resposta entre os lados.

**Solução:**
- Backend (`src-tauri/src/serial_bridge.rs`): uma contagem por intervalo de 100 ms, nos dois sentidos, com bytes, bytes encaminhados, blocos, envios parciais, envios travados e a marca de falha.
  - Cobre o minuto que termina no intervalo mais recente, até 600 intervalos, e guarda só intervalos com tráfego.
  - Conta todo bloco lido, inclusive os que depois saem da lista. Funciona em Escuta, Ponte e Interceptação.
  - Se o relógio voltar, o bloco é contado no intervalo mais recente, sem desordenar a série.
- Contrato: `spy_traffic` ganhou os campos `timeline` (intervalos `{start_ms, sides[2], fault}`, do mais antigo ao mais novo) e `bucket_ms`. Os campos existentes continuam iguais. A gravação JSON Lines não mudou.
- Interface (`BridgeTimeline.tsx` e `src/lib/bridgeTimeline.ts`):
  - duas faixas, A → B e B → A, com bytes por intervalo de 100 ms ou agrupados por 1 s;
  - laranja para envio parcial ou travado, vermelho para falha;
  - detalhes ao passar o mouse; clicar filtra a lista para o intervalo e avisa quando os blocos já saíram dela;
  - pausa junto com a lista.
- Lista: cada bloco mostra "+N ms" desde o anterior. Quando o lado muda, mostra "X respondeu em N ms". Depois de um salto na sequência (blocos sobrescritos), o intervalo não é exibido.

**Verificação:**
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 85 passaram, 7 ignorados. Os testes novos cobrem a contagem por intervalo, os blocos sobrescritos ainda contados, o limite de um minuto, o relógio que volta e a falha marcada uma vez.
- Teste nativo ignorado com o par com0com CNCA0⇄CNCB0, apenas em escuta: `SERIALHUB_TIMELINE_PAIR=CNCA0,CNCB0 cargo test --locked --manifest-path src-tauri/Cargo.toml -- --ignored native_com0com_timeline`. Cinco rajadas de 40 bytes, a cada 250 ms, ficaram em cinco intervalos distintos, com os 200 bytes contados.
- `node --test tests/*.test.mjs`: 287/287. `tests/bridge-timeline.test.mjs` cobre o agrupamento, os limites do minuto, o tempo de resposta e o salto de sequência.
- `npx tsc --noEmit`, `npm run build` e `git diff --check`: sem erros.
- Chromium com backend Tauri simulado: as faixas, o filtro por intervalo (3 blocos), "respondeu em 12 ms", "+3 ms" e o agrupamento em 60 barras de 1 s funcionaram.

**Limites:**
- Os horários são os de entrega da leitura pelo sistema: aproximados, não medem o silêncio entre quadros no fio.
- As barras só respondem ao mouse; a lista continua acessível pelo teclado.
- A linha do tempo não vai para a gravação.
- A ponte completa (dois pares) não foi testada nesta entrega. O teste nativo usou uma direção em escuta no par autorizado.
- Não houve teste no app Tauri nativo.
