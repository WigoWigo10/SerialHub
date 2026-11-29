# PAIC — Histórico de ensaios de bancada

O primeiro passo do mês 5 permite reabrir as capturas que o SerialHub encerrou. No Dashboard, em **Capturas de bancada → Histórico de ensaios**, o usuário escolhe a pasta que contém `summary.json`. É possível abrir mais de uma captura para comparação. Remover uma captura exclui apenas sua entrada do catálogo.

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

## Persistência e relocalização

O catálogo grava um JSON versionado no armazenamento local do perfil WebView, com UUID, pasta selecionada e os campos do resumo usados pela comparação. A lista é restaurada ao abrir o aplicativo, inclusive quando a pasta original estiver indisponível. Os arquivos originais continuam na pasta de captura. A data e a versão da captura permanecem opcionais na proposta para o banco. Os resumos atuais ainda não fornecem esses campos de forma explícita.

**Localizar pasta novamente** abre o seletor para uma entrada do catálogo. A nova pasta precisa conter um resumo com o mesmo UUID. Após a leitura, o caminho e os contadores são atualizados juntos. Se o UUID divergir ou o arquivo estiver incompleto, a entrada anterior é preservada. Um catálogo com versão desconhecida ou formato inválido é preservado e a interface avisa sobre a falha. Alterações na lista só são exibidas após a escrita no armazenamento local.

## Verificação no Windows

Na janela WebView2 de release, reabri pelo seletor de pastas uma captura híbrida de 23/11/2026. Os arquivos originais confirmaram 2.515 blocos Serial RX, 220 publicações MQTT, 199 amostras de métricas, 220 pares e 980 eventos exclusivos da Serial. O resumo registrou duração de 203.305 ms e zero descartes nas filas do aplicativo. Essa pasta contém uma rodada somente Serial e uma híbrida. Os números da pasta representam as duas rodadas.

Também abri uma captura MQTT, reabri o mesmo UUID, cancelei a seleção, selecionei uma pasta sem resumo, naveguei entre telas e removi uma entrada da lista. A captura original permaneceu intacta. Os testes Rust cobriram resumos dos três modos, uma pasta copiada e arquivos ausentes, incompatíveis, incompletos e grandes demais.

`npm run build`, os 178 testes Node e `cargo build --locked --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol` passaram na etapa de reabertura. `cargo test --locked --manifest-path src-tauri/Cargo.toml` teve 56 aprovações e dois testes de broker marcados como ignorados pelo runner padrão. A verificação usou arquivos existentes e ficou concentrada no Windows.

Para validar a persistência, usei a janela WebView2 de release com um perfil de teste. Importei uma cópia do resumo híbrido de novembro, fechei o aplicativo e movi a pasta de teste. Ao reabrir, os números permaneceram visíveis. A relocalização rejeitou o resumo MQTT de outro UUID e aceitou a nova pasta da captura correta. Reinícios adicionais confirmaram a atualização do caminho e a remoção da entrada. O hash do resumo permaneceu igual. Passaram o build do frontend, o build Windows de release e os 181 testes Node, incluindo armazenamento indisponível e catálogo inválido. A validação do catálogo no Linux continua pendente.
