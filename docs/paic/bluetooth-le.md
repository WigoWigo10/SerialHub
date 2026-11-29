# PAIC — Explorador Bluetooth LE

A aba Bluetooth LE permite buscar dispositivos, conectar a um deles, descobrir serviços e características GATT e ler as características que oferecem leitura. O valor é exibido em HEX a partir dos bytes retornados pelo sistema. A conexão fica disponível ao navegar entre telas e pode ser encerrada no explorador. A busca parte de uma ação do usuário.

## Integração

`btleplug` 0.13.5 usa WinRT no Windows e BlueZ no Linux. A biblioteca fica no backend Tauri e as operações permanecem na janela principal. O núcleo Serial e a CLI não dependem de BLE. A comunicação usa sete comandos IPC para iniciar, consultar e cancelar a busca, conectar, consultar o estado da conexão, desconectar e ler uma característica. Não é necessário associar o periférico a uma COM.

O resultado da busca é apresentado após o encerramento da coleta, que dura até oito segundos após o início da descoberta ou termina por cancelamento. As chamadas nativas têm limites separados para inicialização, encerramento e consulta dos dados. O cancelamento sinaliza a tarefa para encerrar a busca no sistema. O resultado é limitado a 128 dispositivos. A lista é local à busca e os identificadores usados pela GUI não servem como identidade persistente. No Linux, eventos de descoberta vindos apenas do cache inicial do BlueZ ficam fora da lista. O comportamento de descoberta depende dos eventos que o adaptador e a biblioteca expõem.

O backend valida a identidade da busca para conectar e a identidade da sessão para ler ou desconectar. O acesso à característica é feito por identificador da sessão e somente a partir do conjunto encontrado na descoberta GATT. O encerramento tenta liberar a sessão e aguarda a tarefa de busca. Falhas do sistema são registradas na interface por códigos traduzidos.

## Verificação

No Chromium no Windows, com IPC simulado, foram verificados busca acionada pelo usuário, cancelamento, conexão, descoberta GATT, distinção de características legíveis, leitura binária `00 80 FF`, navegação, desconexão explícita, perda da conexão e ausência de adaptador. No WebView2 no Windows, o adaptador WinRT encerrou uma busca cancelada e encontrou quatro dispositivos em uma busca completa. O teste nativo ficou restrito à descoberta, sem selecionar periféricos encontrados.

`npm run build` e os 181 testes Node passaram. `cargo build --locked --manifest-path src-tauri/Cargo.toml` passou no Windows. `cargo test --locked --manifest-path src-tauri/Cargo.toml` teve 58 testes aprovados e dois testes de broker ignorados pela execução padrão. Os testes BLE verificaram o prazo sem anúncios e o encerramento por cancelamento.

Em uma cópia isolada no Ubuntu 24.04 WSL2, `cargo check --locked --manifest-path src-tauri/Cargo.toml` passou com Rust 1.93.0, compilando o backend BlueZ. A descoberta e a leitura com adaptador Linux continuam pendentes.

### Identificação quando falta o nome

O nome anunciado é opcional. Um anúncio com nome em branco agora permite usar o nome conhecido pelo sistema. Após conexão explícita, o explorador tenta atualizar o nome se a busca ainda não o conhecia. A lista mostra o endereço recebido, indica endereços aleatórios quando o backend fornece esse tipo e exibe os IDs de empresa informados no anúncio. O endereço é uma referência da busca e pode mudar. O ID de empresa identifica o formato ou a organização associada ao anúncio e não determina o modelo do dispositivo.

Na busca nativa no Windows, apareceram cinco cartões com endereço, dos quais três continham ID de empresa. A simulação confirmou o rótulo para endereço aleatório, o ID em HEX e a atualização de nome após estabelecer a conexão. Passaram o build do frontend, o build Windows, 181 testes Node, 60 testes Rust e `cargo check --locked` no Ubuntu 24.04 WSL2. A descoberta nativa no Linux e a atualização do nome após uma conexão física permanecem pendentes.

### Enumeração nativa de nomes no Windows

O backend combina anúncios BLE do `btleplug` com a enumeração WinRT de endpoints Bluetooth LE pelo `DeviceWatcher`. Dados do Windows complementam nomes ausentes quando o endereço coincide. Endpoints nomeados que o Windows conhece como presentes, pareados, conectados ou conectáveis podem aparecer com a indicação **Listado pelo Windows** quando não houve anúncio observado naquela rodada. O sistema pode manter informações de dispositivos fora de alcance. Endereços temporários sem correspondência exata permanecem com a identificação do anúncio. [API de cliente GATT no Windows](https://learn.microsoft.com/en-us/windows/uwp/devices-sensors/gatt-client) · [Propriedades dos endpoints](https://learn.microsoft.com/en-us/windows/apps/develop/devices-sensors/device-information-properties)

O teste nativo optativo `cargo test --locked --manifest-path src-tauri/Cargo.toml native_discovery_includes_windows_names_without_duplicate_addresses -- --ignored --nocapture` encontrou 12 entradas, duas com nome e uma proveniente somente da enumeração do Windows, sem endereços duplicados. A interface foi exercitada no Chromium com IPC simulado. Passaram a build do frontend, a build Windows, 181 testes Node, 61 testes Rust na execução padrão e a checagem de compilação no Ubuntu 24.04 WSL2. A verificação da janela WebView2 completa com a mudança de enumeração ficou pendente.

### Presença durante a busca e Bluetooth clássico

A lista apresenta primeiro os dispositivos detectados na rodada. Entram nesse grupo os anúncios BLE observados e os endpoints que o Windows informa como presentes ou conectados. Quando há RSSI, o sinal mais forte aparece primeiro. A seção **Salvos no Windows** contém os dispositivos pareados cuja presença não foi detectada. O resultado é uma fotografia da busca. O IPC inclui `present` e `transport` (`le` ou `classic`) em cada dispositivo.

No Windows, a busca também enumera endpoints de Bluetooth clássico. O nome do sistema complementa os resultados quando há correspondência de endereço. Dispositivos encontrados exclusivamente por Bluetooth clássico são identificados no cartão e podem ser gerenciados pelo Windows. O botão **Conectar** e o comando de conexão do explorador exigem BLE. Para procurar um celular, abra a tela de pareamento Bluetooth do aparelho durante a busca. A visibilidade depende do modo detectável que o sistema do celular expõe. [Protocolos Bluetooth no Windows](https://learn.microsoft.com/en-us/windows/uwp/devices-sensors/aep-service-class-ids) · [Descoberta no Android](https://developer.android.com/develop/connectivity/bluetooth/find-bluetooth-devices)

Na rodada nativa no Windows, o teste optativo acima encontrou 11 dispositivos, com nove detectados e dois somente salvos. Três eram de Bluetooth clássico. O teste confirmou a ordem por presença e a ausência de endereços duplicados. No Chromium com IPC simulado, os grupos apareceram na ordem esperada e o cartão clássico ficou sem botão de conexão GATT. Passaram `npm run build`, 181 testes Node, 62 testes Rust na execução padrão e `cargo check --locked --manifest-path src-tauri/Cargo.toml` na cópia isolada do Ubuntu 24.04 WSL2. A identificação física do celular e a rodada na janela WebView2 permanecem pendentes.

### Identificação visual e intensidade do sinal

Os cartões usam uma faixa lateral e um rótulo de protocolo. Bluetooth LE aparece em ciano e Bluetooth clássico em violeta, nos temas claro e escuro. A leitura em dBm é acompanhada por barras e por um rótulo acessível. A escala visual do SerialHub usa três barras a partir de −60 dBm, duas de −75 dBm até abaixo de −60 dBm, e uma abaixo de −75 dBm. Quando o backend não fornece uma leitura, o cartão mostra **Sem RSSI**. A potência recebida varia com as antenas, o transmissor e obstáculos. Estimar a distância requer medições ou calibração adequadas. [Bluetooth SIG sobre RSSI e distância](https://www.bluetooth.com/blog/proximity-and-rssi/)

`npm run build` e os 181 testes Node passaram no Windows. Em Chromium com IPC simulado, foram conferidos os dois estilos, os três níveis, o estado sem leitura, o texto acessível e a largura da barra lateral nos dois temas.

### Atualização da lista de dispositivos

Depois da primeira busca concluída, o botão passa a mostrar **Atualizar lista**. Enquanto a nova rodada está em andamento, os cartões anteriores permanecem visíveis e as ações de conexão aguardam o fim da busca. Um resultado bem-sucedido atualiza os cartões pelo endereço e pelo protocolo, inclui novos resultados e remove os que ficaram ausentes na rodada. Sem endereço, o cartão continua identificado apenas dentro da busca. Endereços aleatórios que mudam entre rodadas produzem novos cartões.

O backend mantém a última busca concluída com sucesso e seus identificadores de conexão. Uma busca cancelada sinaliza `cancelled` no IPC após o encerramento da descoberta. A interface preserva a lista anterior ao cancelar ou se a nova busca falhar.

Em Chromium no Windows, com IPC simulado, foram verificados os cartões durante a busca, a preservação do mesmo cartão e de seus detalhes abertos após mudar de posição, a entrada e a remoção de resultados, o cancelamento, a falha e o uso dos identificadores da última lista válida ao conectar.

## Continuidade

O próximo ensaio físico pode usar uma ESP32-S3 ou C6 anunciando um serviço GATT de bancada e uma característica de leitura com bytes conhecidos. A comparação deve conferir o valor anunciado, o HEX lido e os estados antes e depois de desligar a placa. Notificações contínuas, escrita, gravação e correlação com Serial e MQTT pertencem aos próximos marcos.
