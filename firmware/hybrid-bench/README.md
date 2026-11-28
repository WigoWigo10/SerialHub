# Bancada híbrida com a ESP32-C6

A ESP envia o mesmo JSON pela UART a 921600 baud (8N1) e pelo MQTT no tópico `serialhub/bench/events`. Um ensaio tem 600 eventos, a 20 Hz, cada um com identificador do ensaio (`run`), número de sequência (`seq`) e tempo monotônico na placa (`source_us`). O ensaio Serial de 500 Hz continua no [firmware anterior](../serial-bench/README.md).

Use **ESP32C6 Dev Module**, Arduino ESP32 3.3.7, PubSubClient 2.8, flash 4 MB em DIO e USB CDC On Boot desabilitado. Na raiz do repositório:

```powershell
$board = 'esp32:esp32:esp32c6:FlashSize=4M,FlashMode=dio,CDCOnBoot=default,UploadSpeed=230400'
$build = Join-Path $env:TEMP ('serialhub-hybrid-' + [guid]::NewGuid())
arduino-cli compile -b $board --build-path $build firmware/hybrid-bench/hybrid_bench
arduino-cli upload -b $board --input-dir $build -p COM58 firmware/hybrid-bench/hybrid_bench
```

O coletor usa PySerial 3.5 e, no modo híbrido, Paho MQTT 2.1.0. Feche outros monitores da porta. Para testar apenas a UART:

```powershell
$capture = Join-Path $env:TEMP ('hybrid-serial-' + [guid]::NewGuid())
python -B firmware/hybrid-bench/capture.py --port COM58 --serial-only --output $capture
```

Para o teste híbrido, use Wi-Fi de 2,4 GHz e um broker MQTT/TCP de bancada alcançável pela ESP. Configure o SSID, a senha do Wi-Fi, o endereço do broker na rede e a porta em um JSON fora do repositório. Se o broker exigir credenciais, informe também `mqtt_user` e `mqtt_password`. A configuração é enviada por USB após a assinatura no PC e permanece em memória até o reset. Use um broker dedicado na rede de bancada, pois este firmware de teste usa TCP sem TLS e publica em QoS 0.

```json
{
  "ssid": "rede-de-bancada",
  "password": "senha-do-wifi",
  "broker_host": "endereco-do-pc-na-rede",
  "broker_port": 21883
}
```

Reinicie a ESP antes de repetir um ensaio híbrido, para limpar a configuração anterior. Rode:

```powershell
$capture = Join-Path $env:TEMP ('hybrid-capture-' + [guid]::NewGuid())
python -B firmware/hybrid-bench/capture.py --port COM58 --config "$env:LOCALAPPDATA/SerialHub/Bench/wifi.json" --output $capture
```

Se o broker usar endereços distintos para o PC e a placa, informe `--broker-client-host` para o coletor. O resumo verifica perdas, duplicatas e igualdade dos payloads por sequência. Registra mínimo, mediana, p95 por posto mais próximo e máximo da diferença **MQTT menos Serial** entre as observações no PC. A diferença inclui o caminho de recepção e o agendamento do coletor. Calcule essas métricas apenas para as sequências recebidas nos dois canais e leia os valores junto com a contagem de perdas. Se a fila do firmware encher, a ESP continua emitindo pela UART, e o resumo contabiliza os descartes da fila.

### Diagnóstico de desconexões

O coletor salva `diagnostics.log` no diretório do ensaio. As linhas `# DIAG` incluem o tempo monotônico da placa em microssegundos, o nome do evento, seu valor e a sequência quando disponível. `WIFI_DOWN` registra o código de motivo do ESP32 e `WIFI_RSSI` registra o sinal em dBm aproximadamente a cada cinco segundos enquanto o Wi-Fi estiver conectado. `MQTT_DOWN`, `MQTT_DOWN_WIFI`, `MQTT_CONNECT_FAILED` e `MQTT_PUBLISH_FAILED` registram o estado do PubSubClient. `MQTT_PUBLISH_FAILED` também indica qual sequência falhou. `DIAG_DROPS` indica o total de descartes na fila de diagnóstico desde o boot. O arquivo de diagnóstico contém somente eventos e marcadores do ensaio.

`# DONE <run> <count> <descartados>` marca o fim da emissão Serial e informa quantos eventos ficaram de fora da fila MQTT. `# MQTT_DRAINED <run> <escritas_aceitas> <falhas>` indica que todos os eventos enfileirados tiveram uma tentativa concluída. O sucesso de `publish()` em QoS 0 indica aceitação da escrita pelo cliente. A contagem de mensagens recebidas no PC confirma a entrega ao assinante.

O coletor aguarda o fim da fila por até 45 segundos após `# DONE`. Depois de `# MQTT_DRAINED`, aguarda todos os eventos do ensaio ou até mais cinco segundos para receber os dados pendentes. Se o prazo para esvaziar a fila expirar, salva o resultado parcial com `firmware_mqtt_drain_status` igual a `timeout` e sai com código 1. O firmware retorna `# BUSY` a um novo comando de ensaio enquanto a fila anterior estiver pendente. Para abandonar um ensaio preso, reinicie a ESP e envie a configuração novamente. O coletor mantém a espera de dois segundos com versões anteriores do firmware.

Em 19/11/2026, o firmware foi compilado e gravado na ESP32-C6 da COM58. O modo somente Serial entregou 600 de 600 eventos, sem lacunas, registros inválidos ou duplicatas. O coletor também foi exercitado contra um Mosquitto local com uma UART simulada e comparou os payloads byte a byte.

No ensaio físico híbrido `4d94966a`, a placa publicou por Wi-Fi para um Mosquitto temporário no PC, com autenticação de bancada e MQTT/TCP em QoS 0. O coletor recebeu 600 de 600 registros em cada canal, na ordem de 0 a 599. Os 600 payloads coincidiram byte a byte, sem lacunas, duplicatas, registros inválidos ou descartes na fila da placa. A diferença dos tempos de recepção no PC teve mediana de 50,61 ms, mínimo de 1,49 ms e máximo de 272,33 ms. Foi uma única execução, coletada pelo script Python.

## Repetição física e verificação na GUI

Uma rodada adicional com a configuração original recebeu 600 eventos pela Serial e 295 pelo MQTT, com 252 descartes na fila da placa. O firmware de bancada foi recompilado com o modo de economia de energia do Wi-Fi desativado e `TCP_NODELAY` aplicado ao socket após cada conexão MQTT. A taxa de publicação, o tamanho da fila e o QoS 0 foram preservados.

O coletor recebeu 600 eventos pela COM58 em cada uma das três rodadas seguintes. Todos os payloads pareados coincidiram byte a byte.

| Ensaio | Recebidos via MQTT | Descartes na fila da ESP | Mediana (ms) | p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| `531c4529` | 600/600 | 0 | 9,65 | 38,67 |
| `752c9824` | 484/600 | 83 | 9,02 | 43,37 |
| `80ca5b86` | 600/600 | 0 | 14,11 | 67,55 |

No ensaio `17d6b39c`, a GUI Tauri no Windows abriu a COM58 a 921600 baud e assinou `serialhub/bench/events` no Mosquitto local. Um observador temporário registrou os eventos da WebView, e o REC da aplicação criou `serial_COM58_921600baud_2026-11-19_10-03-52-059.log`. O arquivo gravou o comando `START` e os 600 registros Serial na ordem de 0 a 599. A sessão MQTT da GUI recebeu os 62 eventos que o broker encaminhou ao aplicativo, todos iguais aos pares Serial. A ESP desconectou do broker durante a rodada e relatou 536 descartes na fila. A GUI permaneceu conectada e registrou zero descartes no histórico.

O fluxo simultâneo e a gravação Serial foram verificados. A entrega dos 600 eventos por MQTT permanece instável nesta bancada. Correlacione a próxima captura com o motivo de desconexão Wi-Fi, o RSSI e o retorno de `publish()` na ESP para localizar as perdas restantes.

## Retomada em 23/11/2026

No Windows, o firmware encontrado na COM58 entregou 600 eventos no modo Serial e, no ensaio híbrido de referência, 600 via Serial e 493 via MQTT. Os 493 pares coincidiram integralmente. A versão da placa não publicou o marcador de drenagem e informou 69 descartes na fila.

O firmware atual deste diretório foi compilado com Arduino ESP32 3.3.7 e PubSubClient 2.8. A gravação na ESP32-C6 foi validada por hash pelo esptool. Em uma nova rodada com Mosquitto temporário autenticado, chegaram 600 eventos Serial e 138 MQTT, todos os pares idênticos. A placa informou 460 descartes na fila e duas falhas de publicação. O diagnóstico registrou falhas de reconexão MQTT mesmo com RSSI entre −45 e −48 dBm durante parte do ensaio.

O executável Windows de release do SerialHub gravou uma rodada de 600 eventos somente Serial e outra de 600 eventos híbridos na mesma captura. Na rodada híbrida, o arquivo MQTT registrou 220 eventos, todos pareados byte a byte, com zero descartes nas filas de captura da aplicação. A placa informou 376 descartes, 222 escritas aceitas e duas falhas de publicação. O analisador exibiu o campo `seq` e reteve as 300 amostras mais recentes. O CSV teve 199 amostras. A mediana da diferença de chegada dos pares da aplicação foi 33,02 ms e o p95 foi 19,84 s. As janelas foram feitas na mesma bancada e a sessão MQTT da placa continuou instável. Os arquivos brutos ficaram fora do Git.


## Comparação de duas redes de bancada em 23/11/2026

O teste no Windows manteve a ESP32-C6 da COM58, o firmware já gravado, os 600 eventos a 20 Hz e o mesmo Mosquitto temporário com MQTT/TCP autenticado em QoS 0. O broker escutou no IPv4 do PC em cada rede, na porta 21883. A placa foi reiniciada entre as rodadas. O coletor de referência foi `python -B firmware/hybrid-bench/capture.py --port COM58 --config <configuração local> --output <pasta do ensaio>`. O log do broker confirmou a assinatura local e permitiu contar as publicações da placa recebidas e encaminhadas ao coletor.

| Rede e rodada | Serial | MQTT no broker | MQTT no coletor | Descartes na fila da ESP | Falhas de publicação |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original, tentativa inicial | Ensaio não iniciou | 0 | 0 | — | — |
| Original, `db08cf77` | 600 | 85 | 85 | 512 | 3 |
| Segunda, `a048a13f` | 600 | 121 | 121 | 477 | 2 |
| Segunda, `1caadd11` | 600 | 600 | 600 | 0 | 0 |

Na tentativa inicial, a ESP obteve IP por Wi-Fi, mas reportou falhas de conexão MQTT antes de começar a emitir os 600 eventos. Nas outras rodadas, todos os payloads pareados pelo coletor coincidiram byte a byte. Nas duas rodadas incompletas, uma desconexão MQTT precedeu os descartes na fila da placa. O firmware não registrou quedas do Wi-Fi nessas rodadas, com RSSI observado entre −50 e −42 dBm na rede original e entre −49 e −46 dBm na segunda. A segunda rede também completou uma rodada com RSSI entre −55 e −47 dBm. As contagens localizam as perdas observadas antes da recepção no broker. A amostra ainda não determina a causa das desconexões nem estabelece a confiabilidade de cada rede.

Uma rodada adicional na segunda rede, `17b1597b`, usou o REC MQTT do executável Tauri de release em paralelo com o coletor de referência. O Serial recebeu 600 eventos. A fila da placa descartou 60, e o broker recebeu 540 e encaminhou os mesmos 540 a cada assinante. O `mqtt.jsonl` do SerialHub registrou os 540 eventos do ensaio com timestamp, tópico, QoS 0 e bytes do payload, sem descartes na fila de captura. O painel reteve os 500 mais recentes e contabilizou 40 remoções do histórico. Antes de encerrar a captura, o arquivo ainda aparecia com 0 bytes. O conteúdo foi verificado após o encerramento pelo REC. As evidências brutas e as configurações das redes ficaram fora do Git.

## Medição da fila e das chamadas MQTT

O firmware registra no `diagnostics.log` as medições abaixo. O formato dos eventos JSON e dos marcadores `# DONE` e `# MQTT_DRAINED` permanece o mesmo.

| Diagnóstico | Medição |
| --- | --- |
| `MQTT_QUEUE_PEAK` | Maior profundidade observada na fila de 32 posições, por janela de aproximadamente cinco segundos. A leitura após cada enfileiramento pode ocorrer depois de um consumo concorrente. Um descarte confirma fila cheia. |
| `MQTT_QUEUE_FULL` | Primeiro descarte de cada ensaio e sua sequência. |
| `MQTT_PUBLISH_ATTEMPTS` e `MQTT_PUBLISH_MAX_US` | Quantidade de chamadas de `publish()` concluídas na janela e duração máxima em microssegundos, com a sequência da chamada mais lenta. A última janela é registrada antes de `# MQTT_DRAINED`. |
| `MQTT_PUBLISH_SLOW_US` e `MQTT_LOOP_SLOW_US` | Chamadas de `publish()` ou `mqtt.loop()` que levaram pelo menos 50 ms, o intervalo de emissão. Uma publicação lenta inclui a sequência. |
| `MQTT_CONNECT_US` | Duração de cada chamada de `connect()`, inclusive falhas. O resultado aparece no diagnóstico de conexão seguinte. |
| `MQTT_OFFLINE_US` | Intervalo entre detectar a queda da sessão MQTT e concluir a reconexão. Inclui as tentativas e a espera entre elas. |

Para ordenar os eventos, use o timestamp monotônico do diagnóstico. Para estimar o início de uma chamada lenta, subtraia a duração do timestamp que indica seu término. A medição de `publish()` cobre o trabalho local da chamada em QoS 0. Use o log do Mosquitto para confirmar a recepção.

### Verificação na ESP32-C6 em 23/11/2026

O firmware instrumentado compilou com Arduino ESP32 3.3.7 e PubSubClient 2.8. O esptool verificou a gravação por hash na COM58. No Windows, foram feitas duas rodadas na segunda rede com o mesmo Mosquitto e os mesmos 600 eventos a 20 Hz. O coletor recebeu 600 eventos Serial em cada rodada. Todos os payloads recebidos por MQTT coincidiram byte a byte com a Serial.

| Ensaio | MQTT recebido no broker e no coletor | Pico observado da fila | Descartes na fila | Maior duração de `publish()` |
| --- | ---: | ---: | ---: | ---: |
| `71f39e2c` | 413/600 | 32 | 178 | 10,010 s |
| `ee3d4d93` | 600/600 | 1 | 0 | 2,645 ms |

Na primeira rodada, a publicação da sequência 388 levou 10,010 s e falhou. A fila encheu cerca de 1,65 s após o início dessa chamada. Houve três falhas de publicação, e `mqtt.loop()` também levou cerca de 10 s em uma chamada. A ESP detectou a queda MQTT cerca de 38,4 s após o primeiro descarte e reconectou em 257 ms. O firmware registrou 419 escritas aceitas, das quais 413 apareceram no broker. A placa não registrou queda de Wi-Fi ou perda de diagnósticos.

O código de `NetworkClient::write()` no Arduino ESP32 3.3.7 faz até dez esperas consecutivas de um segundo sem progresso de escrita, o que é compatível com as durações observadas. O ensaio não determina por que o socket deixou de aceitar escritas. Os cinco testes de `python -B -m unittest discover -s tests -p test_hybrid_capture.py` passaram, incluindo a preservação dos diagnósticos quando chegam divididos entre leituras da Serial.

### Comparação com a ESP32-S3 na COM61 em 23/11/2026

O esptool confirmou uma ESP32-S3 com 16 MB de flash quad na COM61 e verificou a gravação por hash. O mesmo código-fonte foi compilado para a S3 com Arduino ESP32 3.3.7 e PubSubClient 2.8. No Windows, a S3 usou a ponte UART a 921600 baud, a mesma rede de bancada, o mesmo Mosquitto temporário autenticado e 600 eventos a 20 Hz por rodada, em QoS 0. O coletor de referência comparou MQTT e Serial byte a byte.

```powershell
$board = 'esp32:esp32:esp32s3:FlashSize=16M,FlashMode=dio,CDCOnBoot=default,UploadSpeed=230400'
$build = Join-Path $env:TEMP ('serialhub-hybrid-s3-' + [guid]::NewGuid())
arduino-cli compile -b $board --build-path $build firmware/hybrid-bench/hybrid_bench
arduino-cli upload -b $board --input-dir $build -p COM61 firmware/hybrid-bench/hybrid_bench
```

| Ensaio | Serial | MQTT no broker e coletor | Pico observado da fila | Maior duração de `publish()` |
| --- | ---: | ---: | ---: | ---: |
| `442edd36` | 600 | 600 | 1 | 2,812 ms |
| `898fe075` | 600 | 600 | 1 | 3,003 ms |
| `a90a5ac5` | 600 | 600 | 5 | 255,879 ms |

Os 1.800 pares coincidiram byte a byte. Não houve descartes na fila, falhas de publicação, perdas de diagnósticos ou desconexões durante as três rodadas. Antes do primeiro ensaio, uma tentativa de conexão demorou cerca de 1,5 s e falhou, e a placa conectou na tentativa seguinte. A terceira rodada registrou duas chamadas de publicação acima de 50 ms, sem saturar a fila.

Nestas rodadas, a S3 completou três de três ensaios e a C6 completou um de dois com entrega integral no mesmo protocolo. A comparação usou uma placa de cada modelo, em momentos diferentes. Ela justifica usar a S3 como referência de bancada e mantém em aberto se os bloqueios da C6 dependem da placa, da pilha de rede ou das condições naquele momento. Os arquivos brutos ficaram fora do Git.

### Seis rodadas adicionais com a ESP32-S3 em 23/11/2026

No Windows, a COM61 executou seis rodadas de 600 eventos a 20 Hz, com o firmware já gravado, o Mosquitto local autenticado e MQTT/TCP em QoS 0. A placa e a sessão do broker foram reiniciadas entre as rodadas. O coletor recebeu todos os 3.600 eventos pela Serial. O Mosquitto recebeu e encaminhou os mesmos 3.600 eventos pelo MQTT, todos iguais aos pares Serial byte a byte.

| Ensaio | MQTT no broker e coletor | Pico observado da fila | Maior duração de `publish()` |
| --- | ---: | ---: | ---: |
| `93e45e26` | 600/600 | 2 | 130,253 ms |
| `bc224c05` | 600/600 | 1 | 54,209 ms |
| `64a17a3b` | 600/600 | 1 | 13,467 ms |
| `2c3bdf3d` | 600/600 | 1 | 11,923 ms |
| `8525708b` | 600/600 | 1 | 2,838 ms |
| `c940fb7b` | 600/600 | 6 | 348,176 ms |

Não houve descartes na fila, falhas de publicação ou desconexões durante a emissão e a drenagem. Antes da primeira rodada, houve uma falha de conexão MQTT seguida de sucesso. A duração de cada rodada foi de cerca de 30 segundos de emissão. A estabilidade de uma sessão contínua e a recuperação diante de uma interrupção do broker permanecem sem medição neste lote.

Em separado, `python -B -m unittest discover -s tests` passou nos 18 testes e `cargo test --locked --manifest-path src-tauri/Cargo.toml bench_capture::tests` passou nos quatro testes unitários de captura. O harness `python -B scripts/mqtt_loopback.py --mosquitto <executável local>` passou no teste do backend que gravou 620 payloads binários em `mqtt.jsonl` e no teste de conexão, assinatura, entrega em QoS 1 e LWT por TLS, mTLS, WS e WSS. Esses testes do backend usaram um Mosquitto separado no loopback, sem a ESP e sem a GUI.

### Interrupção controlada do broker na ESP32-S3

No ensaio `26cc71b9`, o Mosquitto dedicado foi interrompido após 100 publicações e voltou a aceitar conexões 4,33 s depois. A ESP mediu 4,43 s da detecção da queda MQTT até a reconexão. A interface Wi-Fi permaneceu associada e a Serial entregou os 600 eventos. O Mosquitto recebeu 543, e o assinante de referência Paho recebeu 518 após refazer a assinatura. Os 518 pares tinham os mesmos bytes na Serial e no MQTT.

A publicação da sequência 101 falhou. As sequências 134–189 foram descartadas porque a fila da ESP encheu. O coletor também perdeu outras 25 sequências entre 102 e 126, durante a retomada. O cliente MQTT do SerialHub encerra a sessão em caso de erro fatal de I/O e precisa de uma nova conexão. O teste da placa usou Paho para observar a retomada no broker.

### Visibilidade do REC MQTT durante a captura

O escritor do SerialHub passou a esvaziar o buffer MQTT aproximadamente um segundo depois de receber o primeiro registro de cada lote pendente. O encerramento também esvazia qualquer saldo. Isso deixa `mqtt.jsonl` legível enquanto o REC está ativo e mantém as escritas agrupadas. O flush entrega os dados ao sistema operacional, sem uma sincronização física do arquivo a cada intervalo.

No Windows, o teste em Rust de uma publicação isolada reproduziu o arquivo vazio antes da correção e passou depois. O harness `python -B scripts/mqtt_loopback.py --mosquitto <executável local>` confirmou os 620 registros binários no arquivo ainda com o REC ativo e comparou seus bytes após o encerramento.
