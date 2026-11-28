# PAIC — Histórico de ensaios de bancada

O primeiro passo do mês 5 permite reabrir as capturas que o SerialHub encerrou. No Dashboard, em **Capturas de bancada → Histórico de ensaios**, o usuário escolhe a pasta que contém `summary.json`. É possível abrir mais de uma captura para comparação. A lista acompanha a janela até o aplicativo ser fechado. Remover uma captura da lista só afeta a visualização.

## Formato e proveniência

O comando IPC `read_bench_summary` lê, em uma tarefa bloqueante isolada, somente o `summary.json` da pasta escolhida. O arquivo tem limite de 256 KiB e é lido no formato já produzido pelo gravador. O leitor distingue ausência, falha de leitura e formato inválido. A interface mostra o local selecionado, o que permite reabrir pastas movidas ou copiadas. Abrir o mesmo UUID novamente atualiza sua entrada na lista.

Os números vêm do resumo registrado no encerramento. Blocos Serial recebidos são lotes do leitor e podem conter frações de linhas ou várias linhas. Mensagens MQTT recebidas são publicações observadas pela sessão. Na captura híbrida, pares e eventos de um único canal usam a chave `run` e `seq`. O total de eventos identificados em um canal é a soma dos pares com os eventos exclusivos daquele canal. Ausências nos dois canais só são calculáveis entre sequências observadas. Descartes nas filas de captura medem o caminho interno do software. A mediana e o p95 representam a diferença entre observações de chegada no PC. Quando o limite da correlação é atingido, a tela sinaliza contadores parciais.

## Metadados para o catálogo persistente

| Campo | Uso |
| --- | --- |
| UUID da captura | Chave única. Reabrir a mesma captura atualiza sua referência de pasta. |
| Pasta selecionada | Local atual de `summary.json` e dos arquivos brutos. Permite relocalizar capturas copiadas ou movidas. |
| Modo e duração em ms | Exibição, filtro e comparação de capturas de métricas, MQTT e híbridas. |
| Data de início ou término em UTC | Ordenação cronológica. Deve ser opcional para resumos antigos, que não têm esse campo explícito. |
| Versão do formato e do SerialHub | Identifica regras de leitura e a versão que produziu a captura. Deve ser opcional para os arquivos existentes. |
| Contagens e correlação | Campos exibidos na comparação, com correlação opcional e indicador de resultado parcial. `summary.json` é a fonte dos contadores. |

O próximo passo do catálogo é persistir esses metadados localmente e permitir relocalizar uma pasta. Os arquivos brutos permanecem na pasta de captura e podem ser conferidos independentemente do catálogo.

## Verificação no Windows

Na janela WebView2 de release, reabri pelo seletor de pastas uma captura híbrida de 23/11/2026. Os arquivos originais confirmaram 2.515 blocos Serial RX, 220 publicações MQTT, 199 amostras de métricas, 220 pares e 980 eventos exclusivos da Serial. O resumo registrou duração de 203.305 ms e zero descartes nas filas do aplicativo. Essa pasta contém uma rodada somente Serial e uma híbrida. Os números da pasta representam as duas rodadas.

Também abri uma captura MQTT, reabri o mesmo UUID, cancelei a seleção, selecionei uma pasta sem resumo, naveguei entre telas e removi uma entrada da lista. A captura original permaneceu intacta. Os testes Rust cobriram resumos dos três modos, uma pasta copiada e arquivos ausentes, incompatíveis, incompletos e grandes demais.

`npm run build`, os 178 testes Node e `cargo build --locked --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol` passaram. `cargo test --locked --manifest-path src-tauri/Cargo.toml` teve 56 aprovações e dois testes de broker marcados como ignorados pelo runner padrão. A verificação usou arquivos existentes e ficou concentrada no Windows. O catálogo persistente e a verificação no Linux continuam pendentes.
