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
