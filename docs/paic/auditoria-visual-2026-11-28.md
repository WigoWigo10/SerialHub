# Auditoria visual e de interação do SerialHub

28/11/2026, America/Manaus. SerialHub 1.2.1, checkout `01890c6`, branch `feature/linux-compatibility`. Aplicação Tauri de release em Windows/WebView2, em instância com perfil isolado. A inspeção em execução usou a janela padrão de 1200 × 800 e os temas claro e escuro.

## Diagnóstico

As funções mais relacionadas ao trabalho do usuário seguem caminhos diferentes. A gravação Serial fica dentro de **Avançado**, a gravação MQTT fica acima da conexão, e métricas e captura híbrida ficam no **Dashboard**. Duas telas controlam a mesma sessão de bancada sem indicar o tipo ativo. O rodapé mostra a Serial, embora permaneça visível em todos os modos. Esses pontos prejudicam a leitura de estado antes de qualquer mudança estética.

Usei a janela real para verificar os seis destinos do menu e cruzar os rótulos com a árvore de acessibilidade. Para MQTT, usei um Mosquitto restrito ao loopback e dados fictícios. A implementação foi inspecionada também nos estados que dependem de dispositivo, tráfego, configuração ou falha. Nas tabelas, **Janela** indica observação na aplicação, e **Código** identifica o comportamento deduzido do caminho implementado.

## Achados por prioridade

| Prioridade | Local e evidência | Efeito | Ajuste verificável |
| --- | --- | --- | --- |
| Alta | **Captura de outro modo aparece como se fosse a da tela atual.** Janela: iniciar “Capturar métricas” no Dashboard e navegar para MQTT mostra “Gravando” e “Encerrar captura” no lugar do REC MQTT. Encerrar pelo MQTT finalizou uma sessão `metrics`, com `metrics.csv` e zero registros MQTT gravados. | O operador pode supor que está gravando mensagens ou encerrar a captura de outro modo por engano. | Mostrar **Métricas**, **MQTT** ou **Híbrida** no estado ativo, no botão de encerramento e no resumo. Identificar os arquivos produzidos e o destino. [Controle compartilhado](../../src/components/bench/BenchCaptureControls.tsx#L66) |
| Alta | **Conexão, sincronização e gravação ficam sem um estado comum.** Janela: o MQTT desconectado mostrou “Sincronização: Ao vivo”. Conectado ao Mosquitto, o botão mudou para “Desconectar” e o rodapé continuou “Pronto”. Ao desconectar, a árvore e o gráfico permaneceram com os últimos valores sem indicação de dados anteriores. Código: o rodapé observa somente conexão e REC da Serial. | É difícil saber se o broker está conectado, se há assinatura ou se uma captura continua ativa ao mudar de tela. Valores antigos podem parecer atuais. | Distinguir estado Serial, estado MQTT, estado da sincronização interna e captura ativa. Identificar dados da sessão anterior. O estado vazio deve indicar se falta conectar, assinar ou receber a primeira publicação. [Rodapé](../../src/components/layout/StatusBar.tsx#L10) · [Estado MQTT](../../src/components/pages/MqttPage.tsx#L778) |
| Alta | **Elementos recolhidos continuam na árvore de acessibilidade.** Janela: com “Mostrar Configurações Avançadas” e “Outros dispositivos” recolhidos, os controles ASCII/HEX, REC, parâmetros e uma porta continuavam expostos. Código: o recolhimento usa altura e opacidade e mantém os elementos montados sem `inert`. | A interface visual e a árvore de acessibilidade apresentam conjuntos diferentes de controles. O teclado pode alcançar itens recortados. | Excluir controles recolhidos de foco e da árvore. Expor estado expandido e manter o foco em posição previsível. [Painel avançado](../../src/components/layout/Sidebar.tsx#L266) · [Outros dispositivos](../../src/components/layout/Sidebar.tsx#L419) |
| Alta | **Diálogos MQTT sem comportamento modal completo.** Janela: Esc não fechou Last Will. Código: os painéis de conexão, TLS, perfil e LWT usam camadas visuais. Os diálogos de edição não definem semântica de diálogo, confinamento do foco ou retorno de foco ao abrir/fechar. | Um diálogo que bloqueia visualmente o fundo não orienta a navegação por teclado de forma equivalente. | Usar um componente modal comum, com nome, foco inicial, confinamento, Esc quando permitido e retorno ao controle que abriu. [TLS](../../src/components/pages/MqttPage.tsx#L864) · [Perfil](../../src/components/pages/MqttPage.tsx#L941) · [LWT](../../src/components/pages/MqttPage.tsx#L991) |
| Alta | **“Ocultar Gráfico” e “Parar e Apagar” têm o mesmo efeito nos dados.** Janela: os dois botões aparecem no mesmo cabeçalho. Código: ambos chamam `removeChart`, que exclui a série e suas amostras. Só “Parar” apresenta um toast específico. | O rótulo “Ocultar” dá a entender que será possível recuperar o gráfico com o histórico armazenado. | Usar uma única ação com o efeito explícito ou manter visibilidade e retenção em estados distintos. Testar a reabertura. [Ações da página](../../src/components/pages/MqttPage.tsx#L468) · [Store](../../src/stores/mqttSessionStore.ts#L52) |
| Média | **REC Serial, formatação e parâmetros de porta são tratados como um único bloco avançado.** Janela: abrir o ícone de ajustes revela ASCII/HEX, tempo, REC e, depois, data bits, stop bits, paridade e fluxo. | Para uma ação rotineira como gravar, é preciso conhecer um ícone e abrir opções de baixo nível. | Colocar REC perto do terminal ou da conexão. Agrupar formato da tela, parâmetros da porta e captura em regiões distintas. [Sidebar](../../src/components/layout/Sidebar.tsx#L216) |
| Média | **Histórico e árvore têm controles de limpeza visualmente separados e com efeitos pouco evidentes.** Janela: a lixeira e “Limpar tópicos e gráficos” aparecem em linhas diferentes do Explorer. Código: a lixeira limpa apenas o buffer de histórico, sem esvaziar a árvore que ocupa o painel. A segunda ação limpa a árvore, últimos valores e gráficos. | A lixeira pode reduzir apenas o contador, e o operador pode achar que a ação falhou. | Nomear o alvo de cada ação por extenso, mostrar retorno que explique o que mudou e decidir se o histórico precisa de uma visualização própria. [Explorer](../../src/components/pages/MqttPage.tsx#L768) · [Store](../../src/stores/mqttSessionStore.ts#L52) |
| Média | **Alguns controles se parecem com indicadores.** Código: DTR e RTS são elementos `div` clicáveis no mesmo conjunto dos LEDs TX/RX. Retain de publicação e de LWT também é montado em `div` clicável. Na árvore MQTT, nós expansíveis não têm botão de expansão e as ações de copiar/gráfico inativo só ficam visíveis ao passar o mouse. | A ação e o estado atual podem passar despercebidos. O código não oferece a mesma operação por teclado. | Usar botões de alternância para DTR/RTS, caixas de seleção para Retain e controles de expansão com estado e foco visível. Revelar as ações da árvore no foco. [LEDs](../../src/components/ui/LedIndicator.tsx#L22) · [Retain](../../src/components/pages/MqttPage.tsx#L708) · [Árvore](../../src/components/mqtt/TopicTree.tsx#L79) |
| Média | **Bluetooth LE e Spy/Bridge parecem destinos operacionais.** Janela: os dois abrem telas de bloqueio com a promessa “Beta v1.2”, apesar de o rodapé identificar 1.2.1. Há mensagem duplicada entre a lateral e o centro. | A navegação gasta dois destinos principais com funcionalidades indisponíveis e aumenta a dúvida sobre suporte. | Tirar os destinos do menu principal ou marcar “Em desenvolvimento” antes de navegar. Usar uma única mensagem sem versão futura desatualizada. [Menu](../../src/components/layout/ActivityBar.tsx#L33) · [Áreas vazias](../../src/App.tsx#L133) |
| Média | **O analisador parece uma ação sobre o conteúdo já exibido.** Janela: “Analisar dados” no topo abre um painel no fim do terminal, com “Campo —” e zero amostras. Código: começa a escutar na montagem e descarta o próprio buffer quando é fechado ou quando a identidade da sessão muda. | Quem abriu a análise depois de receber dados pode esperar que o gráfico use o terminal existente. | Explicar “Análise ao vivo” e quando a amostragem começa. Definir o que o botão faz ao fechar/reabrir e se quer reaproveitar dados já capturados. [Terminal](../../src/components/layout/TerminalArea.tsx#L316) · [Analisador](../../src/components/bench/SerialAnalyzer.tsx#L14) |
| Média | **Mudanças de parâmetros com conexão ativa podem reabrir a porta.** Código: mudar baud, data bits, stop bits, paridade ou fluxo chama `open_port` na porta atual antes de salvar a seleção. A troca física não foi exercitada. | O usuário pode interpretar a alteração como preferência para a próxima conexão, enquanto a sessão atual é afetada. | Identificar na interface a aplicação imediata e seu estado, ou agrupar as alterações sob um comando explícito de aplicação. [Parâmetros](../../src/components/layout/Sidebar.tsx#L190) |
| Média | **Dashboard mistura carregamento e indisponibilidade.** Janela: ao abrir, “Carregando...” apareceu com 0 MHz, 0 GB, “Nenhuma GPU reconhecida” e alimentação “Indisponível”. Após a chegada das amostras, a GPU integrada e a bateria foram exibidas. | A tela sugere diagnóstico de hardware antes da primeira amostra. | Usar estados distintos para inicialização, valor real, informação indisponível e dispositivo ausente. [Dashboard](../../src/components/pages/DashboardPage.tsx#L219) |
| Baixa | **Nomes e traduções seguem convenções diferentes.** Janela: a interface em português combina “CLIENT ID”, “USER”, “PASS”, “EXPLORER”, “GRAPHICS & AI” e “Last Will”. Código: “Parar e Apagar” e “Ocultar Gráfico” estão fixos em português. Os seletores de tema/idioma indicam a opção selecionada por classe e ícone, sem estado equivalente no botão. | Dificulta aprender os termos e identificar a seleção sem depender da aparência. | Usar uma convenção de glossário, traduzir os rótulos da série MQTT e anunciar seleção de preferência e destino ativo. [Gráfico](../../src/components/mqtt/MqttChart.tsx#L32) · [Configurações](../../src/components/pages/SettingsPage.tsx#L52) |
| Baixa | **Preferência de atualização visual não é acessível na interface.** Código: `dashboardRefreshRate` é persistida e usada na barra de memória, mas o setter não tem chamada em componentes. A versão também é repetida com valor fixo em telas que já compartilham a barra de versão. | Há uma configuração interna sem entrada visível e múltiplos lugares para manter o mesmo número de versão. | Decidir se atualização visual é automática ou configurável. Se exposta, descrever que controla a animação da barra. Obter a versão do mesmo dado do rodapé. [Preferência](../../src/stores/settingsStore.ts#L71) · [Uso no Dashboard](../../src/components/pages/DashboardPage.tsx#L219) |

## Inventário de telas e controles

### Navegação e estado compartilhado

| Local | Controle ou elemento | Comportamento |
| --- | --- | --- |
| Barra esquerda, de cima para baixo | Monitor Serial, MQTT/IoT, Bluetooth LE, Spy/Bridge, Dashboard | Selecionam o espaço de trabalho. A seleção muda o realce do ícone. Clicar novamente no destino ativo alterna a lateral em Serial, Bluetooth e Spy. |
| Barra esquerda, base | Engrenagem de Configurações | Abre as preferências. A área anterior é escondida. O terminal permanece montado, e o MQTT permanece montado depois da primeira visita. |
| Borda esquerda da área de trabalho | Aba de expansão | Aparece quando a lateral está fechada nos modos com barra. Reabre a lateral. O selo de estado do terminal também a reabre por clique. |
| Rodapé global | Versão, SO, estado e REC Serial | Identifica o aplicativo e a plataforma. Mostra a porta Serial quando ativa, “Pronto” em repouso e REC para a gravação Serial. |
| Canto inferior direito | Notificações | Retorno transitório de operações e erros. Há exceções locais, como cópia MQTT no centro inferior e resumo de captura no próprio painel. |
| Barra de título do Windows | Minimizar, maximizar/restaurar, fechar, menu do sistema | Controles nativos da janela. A configuração declara mínimo de 800 × 600. [Configuração Tauri](../../src-tauri/tauri.conf.json#L17) |

### Monitor Serial

| Local | Controle ou elemento | Comportamento |
| --- | --- | --- |
| Lateral, topo | Ajustes, atualizar lista e baud rate | Ajustes revela o bloco avançado. Atualizar reenumera portas, com estado de processamento. Baud rate é visível por padrão e parte de 115200. |
| Lateral, bloco avançado | ASCII, HEX e Mostrar tempo | Alteram a apresentação do terminal. O log Serial usa os bytes de recepção e marca a transmissão, independentemente da apresentação. |
| Lateral, bloco avançado | Gravar log (REC) | Abre **Salvar arquivo** e sugere nome com porta, baud e timestamp. Depois oferece parar. A interface acompanha o estado de gravação e erros. |
| Lateral, bloco avançado | Data bits, stop bits, paridade e fluxo | Selecionam a configuração Serial. Podem reabrir uma porta conectada. |
| Lateral, lista rolável | Dispositivos e Outros dispositivos | Cartões iniciam a conexão ao clique. Exibem COM, categoria ou identificação USB conforme os metadados. A dica de ferramenta mostra campos adicionais. Portas agrupadas aparecem ao expandir a segunda lista. |
| Lateral, rodapé | Desconectar | Aparece com sessão ativa. Aguarda a operação e informa o estado pendente. |
| Terminal, cabeçalho | Analisar dados, confirmação de cópia e estado Serial | Abre o painel de análise. Indica conexão, desconexão ou transição. O aviso de cópia é temporário. |
| Terminal, área central | Saída, seleção, zoom e retorno ao fim | xterm com seleção/cópia, zoom via Ctrl + roda e botão flutuante de retorno ao fim. Clique no terminal pode encaminhar o foco à entrada do comando. |
| Terminal, painel abaixo da saída | Campo, amostras, gráfico e mensagem vazia | Seletor de campo numérico, contador e gráfico por linha. Aceita JSON numérico ou linhas com delimitadores. Retém até 300 amostras. |
| Barra de comando, embaixo | Limpar, ECHO, comando, fim de linha e Enviar | Limpa o conteúdo visível. Alterna eco local. O campo envia com Enter e percorre histórico com setas. O fim de linha oferece NONE, LF e CRLF. Enviar depende de conexão, texto e disponibilidade da operação. |
| Barra de comando, direita | DTR, RTS, TX, RX | DTR e RTS alteram os pinos da sessão ativa. TX/RX somente sinalizam tráfego. |

### MQTT / IoT

| Local | Controle ou elemento | Comportamento |
| --- | --- | --- |
| Acima da conexão | REC MQTT, Encerrar captura, estado, destino e resumo | Abre **Selecionar pasta**, inicia a gravação MQTT e mostra o resumo ao final. Usa a sessão compartilhada com métricas e híbrida. |
| Cartão de conexão, primeira faixa | Perfil, transporte, broker, porta e caminho WS | Perfil abre lista de salvos e “Novo perfil”. Selecionar perfil preenche os parâmetros. TCP/TLS/WS/WSS são explícitos. O caminho aparece nos transportes WebSocket. Perfis antigos podem exigir revisão. |
| Cartão de conexão, segunda faixa | Client ID, usuário, senha, olho, cadeado, caveira | Campos da sessão, mostrar/ocultar senha, diálogo TLS e diálogo LWT. Parte do formulário fica desabilitada enquanto conecta ou está conectado. A faixa de perfil ativo tem ação de sair do perfil. |
| Cartão de conexão, direita | Conectar, Desconectar, Cancelar conexão | Inicia e encerra a sessão. Durante a tentativa, uma camada mostra o endpoint e oferece cancelar. Recuperação da conexão exige nova tentativa após erro fatal. |
| Abaixo, coluna esquerda superior | Assinaturas, campo de filtro, inscrever e chips | Inscrever depende de conexão e sincronização. O chip mostra o filtro, copia-o de volta ao campo ao clique e tem um × para cancelar. |
| Abaixo, coluna esquerda inferior | Publicar, tópico, payload, Retain e Enviar | Envia texto com QoS 0. Retain alterna a retenção no broker. O botão depende de sessão conectada e monitor sincronizado. |
| Abaixo, coluna direita superior | Explorer, TXT/HEX, lixeira, limpar tópicos e gráficos | A árvore apresenta os valores mais recentes. TXT expande JSON quando aplicável. HEX apresenta bytes originais e recolhe campos virtuais. Os dois controles de limpeza afetam coleções diferentes. |
| Explorer, faixas de diagnóstico | Histórico, tópicos, bytes, descartes, sincronização e fila | Mostram ocupação, descartes e fase da ponte de eventos. O triângulo expande o detalhamento. Falha de sincronização apresenta tentativa de restabelecimento. |
| Explorer, linhas e área de gráficos | Expandir nó, copiar, gráfico, lixeira e × | Expandir abre subtópicos ou campos. Copiar segue o modo TXT/HEX. Tópicos numéricos oferecem gráfico. O gráfico aparece abaixo da árvore, com valor, linha, eixos e dica ao cursor. |
| Diálogo TLS | CA, certificado, chave, procurar, limpar, cancelar, confirmar | Seleciona arquivos e valida presença. Explica confiança e certificado do cliente opcional. Limpar tira os caminhos, e Cancelar recupera os valores anteriores. |
| Diálogo de perfil | Nome, resumo do endereço, cancelar e salvar | Grava a configuração local sem senha. A lista traz remoção por ícone de lixeira, revelado ao passar o mouse. |
| Diálogo Last Will | Tópico, mensagem, QoS, Retain, limpar quando ativo, cancelar e salvar | Configura o testamento usado na conexão. Cancelar restaura o estado anterior à edição. |

### Dashboard, Configurações e telas indisponíveis

| Tela e posição | Controle ou elemento | Comportamento |
| --- | --- | --- |
| Dashboard, cabeçalho direito | Capturar métricas, Captura híbrida e Encerrar captura | Selecionam pasta e controlam a sessão de bancada. Métricas gera CSV e resumo. Híbrida agrega arquivos Serial, MQTT, métricas, correlação e resumo. |
| Dashboard, primeira seção | CPU, marca, fornecedor, frequência, núcleos, threads e carga | Exibe leitura do host e histórico visual curto da carga. |
| Dashboard, segunda seção | GPU/NPU e RAM | Classificação e nomes conforme detecção; detalhes e velocidade da RAM, percentagem, usados e total. Barra da memória tem animação. |
| Dashboard, terceira seção | Energia, bateria, rede e Bluetooth | Mostra fonte, estado da carga, nível e, quando disponíveis, economia e autonomia. Rede lista interfaces e RX/TX. Bluetooth indica detecção de hardware. Os cards de energia/rede estão alinhados pelo topo, permitindo alturas distintas. |
| Dashboard, fim | Telemetria da porta Serial | Sem conexão, mostra estado vazio. Com porta, mostra COM, duração e totais TX/RX. |
| Configurações, topo e centro | Modo Escuro, Modo Claro e três cartões de idioma | Tema e idioma são aplicados imediatamente e persistidos. Inglês, português e espanhol têm cartão e ícone visual de seleção. |
| Configurações, fim | Sobre, botão do repositório e tecnologias | Exibe descrição do aplicativo e tecnologias. O botão abre o repositório no navegador padrão. |
| Bluetooth LE e Spy/Bridge | Lateral com prévia bloqueada e aviso no centro | Entradas funcionam como páginas informativas. A prévia desfocada da lateral não oferece operações. |

## Sessão e cobertura

Objetivo da sessão: explorar a navegação Serial, MQTT e Dashboard com a janela Tauri no Windows e um broker local para identificar ações difíceis de localizar e estados que divergem entre telas. Configurações e os dois modos bloqueados foram verificados na mesma sessão.

| Horário local aproximado | Tipo | Observação |
| --- | --- | --- |
| 15:16–15:17 | BUG | Serial: REC oculto visualmente foi exposto na árvore de acessibilidade. O painel do analisador abriu com zero amostras. |
| 15:17–15:18 | BUG | MQTT: o estado vazio já exibia “Ao vivo” e Esc manteve Last Will aberto. |
| 15:17–15:18 | NOTE | Bluetooth e Spy exibiram aviso de bloqueio. Configurações aplicou o tema claro, e foi possível retornar ao terminal. |
| 15:18–15:19 | BUG | MQTT: conexão e assinatura funcionaram no broker local, o rodapé permaneceu “Pronto” e o tópico numérico gerou um gráfico com duas ações de fechamento. |
| 15:19–15:20 | BUG | Uma captura de métricas iniciada no Dashboard apareceu no MQTT como “Gravando” e foi encerrada de lá. O resumo local confirmou modo `metrics` e oito amostras. |
| 15:20–15:21 | NOTE | A publicação pelo botão Enviar apareceu na árvore. A alternância para HEX exibiu os bytes do payload. |
| Depois de 15:21 | NOTE | Configurações retornou ao tema escuro, aplicou inglês e espanhol e voltou ao português na mesma instância. |

O Terminal Serial e o analisador foram exercitados no estado desconectado. Conexão Serial, transmissão, DTR/RTS e gravação Serial com hardware ficaram na revisão de código. A COM3 exibida era alheia à bancada e permaneceu fechada. A sessão visual MQTT validou TCP local, assinatura, publicação, Explorer, HEX e abertura de gráfico. Modo TLS/mTLS/WS/WSS, erros, cópia real de dados, operações destrutivas e criação de perfil foram mapeados pelo código. Os três idiomas foram alternados nas Configurações, sem revisar todas as telas em cada idioma. Não houve validação no tamanho mínimo, em Linux/WebKitGTK, nem medição sistemática de contraste ou acessibilidade. As evidências brutas com nomes e caminhos locais permanecem na pasta temporária da instância.

O frontend compilou com `npm run build`. O executável da sessão foi gerado por `cargo build --locked --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol`. Os 175 testes Node existentes passaram. A auditoria documenta o comportamento observado e as propostas para a implementação posterior.

## Sequência de reorganização

1. **Identificar estado e sessão.** Exibir tipo de captura, conexão do destino atual, destino dos arquivos e resultado. Critério: começar em Dashboard, navegar para MQTT e Serial e reconhecer a mesma sessão e seu efeito sem interpretar o caminho do arquivo.
2. **Reagrupar ações por tarefa.** Em Serial, separar conexão/parâmetros de REC e da apresentação do terminal. Em MQTT, manter conexão e assinatura em primeiro plano, mover configuração TLS/LWT e diagnósticos para zonas claramente identificadas, e posicionar REC junto ao monitor. No Dashboard, distinguir telemetria instantânea de ações de bancada.
3. **Corrigir semântica, foco e ações equivalentes.** Usar componentes de diálogo, expansão, alternância e seleção coerentes. Testar recolhimento e retorno de foco por teclado. Dar nomes que correspondam à limpeza de histórico, à remoção de gráficos e aos estados de captura.
4. **Ajustar hierarquia visual e estados vazios.** Revisar os destinos provisórios, cabeçalhos, termos traduzidos, tamanhos de rótulos e layouts com menos espaço. Exercitar as jornadas nos dois temas, em 800 × 600 e no Linux.

## Primeiros ajustes implementados

- **Serial.** O botão Gravar log fica no cabeçalho do terminal, junto de Analisar dados. Durante o REC, aparece como Parar gravação e a dica mostra o caminho. O seletor de arquivo conserva a sugestão de nome do backend. As áreas Avançado e Outros dispositivos saem do foco e da árvore de acessibilidade ao recolher.
- **Dashboard e MQTT.** O Dashboard tem a seção Capturas de bancada próxima ao topo. No MQTT, a faixa de captura fica abaixo da conexão. O botão de encerramento e o resumo identificam Métricas, MQTT ou Híbrida. O resumo de métricas mostra o modo e a duração.
- **Dicas.** Navegação, cartões de dispositivos Serial, controles principais do terminal e ações de conexão e visualização MQTT passam a usar um componente comum. A dica acompanha o tema, abre por ponteiro ou foco de teclado, é dispensável com Esc e preserva quebras de linha da identificação do dispositivo. O componente posiciona a dica na área visível da janela.

Na instância Windows/WebView2 de release, verifiquei a nova posição do REC, a abertura e o cancelamento do seletor de arquivo, o tooltip de navegação via Tab e Esc e o encerramento no MQTT de uma captura Métricas iniciada no Dashboard. A compilação do frontend e do executável release passou. Os 175 testes Node passaram, incluindo o teste que confere a passagem dos metadados USB para a dica. A gravação Serial com hardware permanece sem exercício neste ajuste.

### Ajuda contextual

Os botões de interrogação ficam ao lado do baud rate, no painel do analisador Serial, no seletor de transporte MQTT e nas áreas de captura do MQTT e do Dashboard. Os textos descrevem o que selecionar, que dados o recurso usa ou que arquivos produz. As dicas estão disponíveis em português, inglês e espanhol.

O botão abre a ajuda por clique, toque, Enter ou Espaço. Um segundo acionamento, Esc ou clique fora fecha a dica. As dicas comuns continuam abrindo por ponteiro ou foco. A ajuda contextual usa o mesmo componente de dica e pode aparecer acima do botão quando falta espaço abaixo.

Na build Windows/WebView2, abri os cinco pontos de ajuda e verifiquei a abertura por clique e Espaço, o fechamento com Esc, pelo segundo clique e ao mudar de controle. `npm run build`, a compilação Tauri de release e os 175 testes Node passaram.

### Transições das dicas

A dica automática aguarda 250 ms de ponteiro sobre o controle. A saída aguarda 120 ms, permitindo cruzar o espaço até a dica ou retornar ao controle. O foco de teclado e o acionamento do botão de ajuda não usam a espera de ponteiro. A entrada combina opacidade e deslocamento de 3 px em 160 ms. A saída dura 100 ms e pode ser revertida ao voltar ao controle. A interface respeita a preferência do sistema por movimento reduzido.

Na build do frontend em Chromium no Windows, verifiquei passagem rápida que não abre a dica, transição com opacidade intermediária, travessia para a dica sem fechamento, retorno durante a saída, acionamento da ajuda por clique, clique fora, foco por Tab, Esc e preferência por movimento reduzido.

A build Tauri de release também passou. No WebView2, abri a ajuda do baud rate e confirmei seu fechamento por Esc. Os 175 testes Node passaram.

### Formatação das dicas

As dicas aceitam texto simples ou linhas estruturadas com título em negrito, texto e cor opcional. O tema adapta o contraste de cada cor. Na ajuda de transporte MQTT, âmbar destaca os modos sem criptografia, verde identifica os modos criptografados e azul destaca o caminho WebSocket. As explicações de velocidade, analisador e capturas usam a mesma formatação. Nas portas Serial, produto, fabricante, VID, PID e dados disponíveis do catálogo têm rótulos em negrito e ficam em linhas próprias.

Na build Chromium no Windows, conferi a separação vertical, o peso do texto e as três cores no tema claro e no escuro, além da regressão de abertura e fechamento. Confirmei a dica de transporte na janela WebView2 de release. O teste do cartão USB confirma que os metadados chegam ao tooltip em campos separados. O build do frontend, o build Tauri de release e os 175 testes Node passaram.

### Animações e feedback das ações

Uma enumeração rápida podia concluir antes de o ícone de Atualizar lista girar. O clique agora mantém o feedback visual por pelo menos 650 ms. A lista é atualizada assim que o backend responde e o botão volta a aceitar cliques ao terminar a consulta. Em consultas mais demoradas, o ícone continua girando enquanto houver trabalho pendente.

Os painéis de configurações avançadas e de outros dispositivos voltaram a expandir e recolher suavemente. O acesso por teclado é removido no início do recolhimento. O terminal voltou a animar o aviso de cópia e mostra movimento apenas no ícone durante a gravação. A desconexão mostra um indicador de espera. As animações de entrada que não eram geradas pelo Tailwind ganharam regras para telas, seleções, gráficos e diálogos. Os efeitos respeitam a preferência por movimento reduzido.

No Chromium no Windows, a verificação com IPC simulado cobriu enumeração imediata e lenta, expansão e recolhimento dos dois painéis, foco, gravação, cópia, desconexão, Configurações, Dashboard, diálogo Last Will e movimento reduzido. Na janela WebView2 de release, confirmei a rotação durante a enumeração local, a transição das configurações avançadas e a entrada de Configurações. `npm run build`, `cargo build --locked --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol` e os 175 testes Node passaram. A sessão WebView2 limitou-se à enumeração de portas. A validação no Linux permanece pendente.

### Seleção no terminal Serial

Clicar na saída mantém o foco no terminal. O campo de envio é acessado separadamente e mantém seus atalhos. Na saída, Ctrl+A seleciona o histórico que ainda está no buffer. Ctrl+↑ e Ctrl+↓ selecionam linhas em torno do ponto inicial, acompanham a extremidade da seleção ao rolar e reduzem o intervalo ao inverter o sentido. Arrastar seleciona texto, duplo clique marca uma palavra e Shift+clique estende a seleção. Ctrl+C e clique direito copiam sem desmarcar. Esc limpa a seleção. O botão de ajuda do cabeçalho apresenta os atalhos.

No Chromium no Windows, com dados Serial e clipboard simulados, a verificação cobriu seleção de 88 linhas, incluindo linhas fora da área visível, extensão, inversão, rolagem, arraste, Shift+clique, duplo clique, cópia, Esc, navegação por Tab e seleção independente no campo de envio. `npm run build` e os 178 testes Node passaram. A operação com hardware, o clipboard nativo e a execução no Linux ficaram fora dessa verificação.

### Verificação de Limpar Terminal

O comando antigo `xterm.clear()` preservava a linha sob o cursor. Confirmei isso executando o método com uma linha final sem quebra. O commit `7ea6a76` passou a enfileirar `reset()` depois da saída já recebida, o que também apaga a linha atual.

No Chromium no Windows, com IPC simulado, acionei Limpar Terminal com uma linha sem quebra, histórico de 180 linhas selecionado e rolado, redimensionamento e troca de escala, tela alternativa ANSI e rajada com saída enfileirada antes e depois do clique. A área visível, a rolagem e a seleção ficaram vazias após a limpeza. Ao receber novos dados, a seleção de todo o histórico retornou apenas a saída nova. `npm run build` passou. Este teste não cobriu WebView2 nativo, Linux ou hardware.

### Versão 1.3.0

O README e a seção Sobre descrevem monitoramento Serial e MQTT, gravação de sessões, análise ao vivo e telemetria. As telas de Bluetooth LE e Spy/Bridge indicam planejamento para a v1.4 ou posterior, sem data definida. O rodapé usa a versão fornecida pelo Tauri e compartilha com Configurações a mesma versão da configuração de build.

No Windows, `npm run tauri build -- --bundles nsis --ci -- --locked` gerou `SerialHub_1.3.0_x64-setup.exe`. A janela WebView2 de release exibiu a versão no rodapé e em Configurações, a descrição de Sobre e o planejamento nos três idiomas. Os 178 testes Node e as verificações de animações, seleção e limpeza no Chromium passaram. O instalador foi gerado sem instalação, e a validação desta versão no Linux ficou pendente.

### Coluna adaptável e diálogos acessíveis no MQTT

Com a largura mínima da janela (800 px), a coluna fixa de 320 px deixava cerca de 400 px para o explorador de tópicos. Os diálogos de TLS, LWT e Salvar perfil não eram identificados como diálogos, não fechavam com Esc e permitiam que o Tab saísse do painel. A opção Retain do LWT era um `div` clicável, sem acesso pelo teclado.

A coluna de assinaturas e publicação passou a medir 288 px a partir de 1024 px e 320 px a partir de 1280 px. Abaixo de 1024 px, os dois painéis ficam lado a lado acima do explorador, que ocupa toda a largura com altura mínima de 28rem, e a página ganha rolagem vertical. O componente `ModalDialog` aplica `role="dialog"`, `aria-modal` e título associado, fecha com Esc ou clique fora, mantém o Tab no painel e devolve o foco a quem abriu o diálogo. Quando a origem sai da tela, como no item do menu de perfis, o foco vai para o botão Perfil. O overlay é `fixed`, para continuar visível com a página rolada. Os campos do LWT têm rótulos associados, e Retain virou checkbox acessível.

No Chromium no Windows, via Playwright, com a build de produção servida por `vite preview` e IPC simulado, medi 712 px de largura para o explorador em 800×600, 816 px em 1200×800 e 1024 px em 1440×800, sem rolagem horizontal. Nos três diálogos conferi foco inicial, 15 Tab e 15 Shift+Tab sem sair do painel, Esc, retorno do foco e Retain pela barra de espaço. Esc no LWT descartou o tópico digitado, e o diálogo aberto com a página rolada ficou visível. O primeiro teste revelou o overlay `absolute` deslocado na página rolada e a perda de foco ao fechar Salvar perfil, ambos corrigidos antes da medição final. Os erros de console vieram do IPC simulado, que devolve snapshots vazios. `npm run build` e os 181 testes Node passaram. Não houve teste automatizado do componente, pois o projeto não tem DOM simulado. O tema claro, a WebView2 nativa, leitores de tela e o Linux ficaram fora desta verificação.

### Fluxos dos perfis MQTT

A revisão encontrou estes problemas:
- Digitar a senha desativava o perfil carregado.
- Excluir o perfil ativo mantinha a barra "Perfil ativo".
- Nomes repetidos eram aceitos, e o perfil ativo era identificado pelo nome.
- Não havia como atualizar um perfil.
- A lista não funcionava pelo teclado.
- A exclusão era imediata, sem confirmação.
- `savedTopics` era gravado, mas nunca lido.
- Logs `[SEC-DEBUG]` escreviam no console os caminhos de certificados.

O perfil ativo passou a ser identificado pelo id, e `addProfile` devolve o id criado. Editar a configuração marca o perfil como alterado, sem desativá-lo. A senha não conta como alteração, pois não é persistida. Com perfil ativo, o diálogo de salvar oferece "Atualizar perfil" e "Salvar como novo". Nomes repetidos são recusados, sem diferenciar maiúsculas nem espaços extras.

Sair do perfil, ou excluir o perfil ativo, limpa o perfil, a marca de alteração, o perfil em revisão de transporte e os tópicos pendentes. A lista usa botões, tem mensagem para lista vazia e fecha com Esc devolvendo o foco ao botão Perfil. A lixeira tem nome acessível, aparece com foco e pede um segundo acionamento, cancelado quando o foco sai.

Ao carregar um perfil, os tópicos salvos válidos ficam pendentes, sem repetição e dentro dos limites de tópico e de assinaturas. Eles são assinados uma vez por sessão, quando a sessão está conectada e o monitor está ativo. Cada assinatura carrega a identidade da sessão, e o resultado é informado em avisos separados de sucesso e falha. Ao salvar conectado, o perfil grava as assinaturas ativas. Desconectado, preserva os tópicos pendentes. As regras ficaram em `src/lib/mqttProfiles.ts`, com testes em `tests/mqtt-profiles.test.mjs`. Em `tests/mqtt-session.test.mjs`, a contagem estática de operações com `expectedSessionId` passou de 3 para 4, por causa da restauração.

No Chromium no Windows, via Playwright, a build de produção rodou com IPC simulado com estado (sessões, eventos `mqtt-state` e falha forçada em um tópico) e credenciais fictícias. Conferi:
- carregamento pelo teclado;
- perfil mantido após digitar a senha;
- assinatura de `lab/#` e aviso da falha de `falha/x`, com repetidos e valores inválidos descartados;
- nenhuma repetição na mesma sessão e nova restauração após reconectar;
- marca de alteração, atualização, recusa de nome repetido, "Salvar como novo" e ausência de senha no armazenamento;
- Esc no menu, exclusão com confirmação e desistência;
- remoção da barra ao excluir o perfil ativo, saída do perfil sem restauração e mensagem de lista vazia.

`npm run build` e os 188 testes Node passaram. Este teste não cobriu broker real, WebView2 nativa, Linux ou leitor de tela.

### Reorganização da tela MQTT

Os tooltips do seletor TXT/HEX usavam termos técnicos e o caractere "�". O seletor tinha texto de 10 px, e a opção inativa parecia desabilitada. A revisão da tela encontrou outros problemas:
- Enviar não indicava visualmente quando estava desabilitado.
- Retain da publicação não funcionava pelo teclado.
- A coluna de horário da árvore mudava de posição.
- O cartão REC MQTT ocupava uma faixa inteira.
- As estatísticas exibiam bytes crus em duas faixas.
- O formulário de conexão permanecia completo durante a conexão.
- Rótulos misturavam inglês e português.

O seletor agora é um grupo nomeado, com texto de 12 px, maior contraste e tooltips que explicam cada modo sem jargão. REC MQTT foi para o cabeçalho do Explorador em versão compacta (`BenchCaptureControls compact`), que mostra caminhos e resumos apenas no title. O Painel continua com a versão completa.

A sincronização e a retenção ocupam uma linha, com tamanhos formatados por `formatBytes` (base 1024). Os descartes de retenção e da fila aparecem somados e destacados acima de zero, e os detalhes ficam em um painel expansível.

Conectado, o formulário dá lugar a uma linha com broker, transporte (âmbar sem TLS), client ID, usuário, TLS/mTLS, LWT e Desconectar. Os botões TLS e LWT têm rótulo. Assinar tem rótulo, funciona com Enter, exige tópico e limpa o campo após o sucesso. Os chips usam botões com nomes acessíveis, e os tópicos pendentes do perfil aparecem enquanto não há conexão.

A publicação tem QoS 0, 1 e 2, Retain como checkbox acessível e Enviar com estado desabilitado. A árvore usa colunas fixas para horário e ações. O horário aparece nas mensagens reais e não nos campos derivados de JSON. Antes, passar o mouse em qualquer ponto da árvore mostrava as ações de todas as linhas; agora só a linha sob o cursor. Os rótulos Usuário, Senha, Explorador e Reter foram traduzidos em pt, en e es.

No Chromium no Windows, via Playwright, com a build de produção e IPC simulado com estado, conferi:
- Enviar desabilitado e com cursor de bloqueio antes da conexão;
- rótulos traduzidos e botões TLS e LWT;
- linha de conexão com 58 px;
- assinatura por Enter, com campo limpo e botão bloqueado sem tópico;
- cancelamento pelo chip;
- Retain pela barra de espaço e publicação com `qos: 1` e `retain: true`;
- horários alinhados na mesma coluna em TXT e HEX;
- seletor com 24 px e texto de 12 px;
- tooltip HEX em duas linhas curtas e painel de detalhes;
- tema claro em 1366×768 e 800×600, sem rolagem horizontal;
- ações visíveis apenas na linha sob o cursor.

`npm run build` e os 190 testes Node passaram, incluindo `tests/formatters.test.mjs`. Este teste não cobriu broker real, WebView2 nativa, Linux, leitor de tela ou captura real em disco.

## Gráficos MQTT: dados, fluxos e disposição

Na revisão no navegador apareceram estes problemas:
- A árvore oferecia gráfico para `0x10`, que era plotado como 0 por causa de `parseFloat`. Valores como `12abc` e `23.5°C` também eram aceitos.
- "Ocultar" e "Parar" apagavam a série do mesmo jeito.
- Um gráfico de tópico ignorava valores não numéricos sem avisar. Um gráfico de campo JSON era apagado sem aviso, e o mesmo ocorria quando o tópico saía da retenção.
- O ícone de gráfico continuava disponível com o limite de 3 já atingido.
- Os gráficos ocupavam 160 px cada e reduziam o Explorador à metade.
- O eixo Y tinha 30 px e cortava valores como 101850. O eixo X repetia horários.
- As cores mudavam conforme a posição. O tooltip e a grade eram sempre escuros.
- Os títulos dos botões estavam fixos em português.

O que mudou:
- **Dados** (`src/lib/mqttRetention.ts`): `parseChartNumber` só aceita números decimais, inclusive com expoente. Rejeita hex, unidades, texto residual, `Infinity` e vazio. A árvore e o gráfico usam a mesma regra. Cada ponto guarda o texto original (`label`, até 24 caracteres), então `21.00` aparece como `21.00`.
- **Contrato de séries**: `MqttChartSeries` ganhou `skipped`, `hidden` e `colorIndex`. `colorIndex` é o menor índice livre e fica estável enquanto a série existir.
- **Descartes**: `MqttDiscards` ganhou `charts`, que conta cada série liberada pela retenção. Isso ocorre quando o tópico é removido, quando o campo some ou quando o campo deixa de ser numérico. A regra de liberação não mudou, mas a liberação agora é contabilizada, aparece em Descartes e nos detalhes e gera aviso na tela. Um gráfico de tópico mantém as amostras e conta as publicações ignoradas, mostradas no indicador "ignorados".
- **Fluxo**: Ocultar (`setChartHidden`) mantém a coleta. O gráfico oculto vira um chip com Mostrar e Parar. "Parar e apagar" remove a série. O ícone da árvore alterna entre mostrar e ocultar e só oferece "Iniciar" enquanto houver vaga.
- **Disposição**: o Explorador continua `flex-1`. A seção "Gráficos n/3" tem chips, Recolher/Expandir e uma grade `auto-fit` com cartões de 176 px. Em 1366×768 os três gráficos ficam lado a lado sem rolagem. Em 800×600 a página rola na vertical.
- **Componente** (`MqttChart.tsx`, `mqttChartFormat.ts`):
  - eixo Y com 56 px e notação compacta (101,9 mil);
  - eixo X com segundos inteiros distintos;
  - texto de 11 px;
  - linha sem pontos, apenas um ponto no último valor;
  - tooltip e grade conforme o tema;
  - botões com `type`, `aria-label` e textos traduzidos em pt, en e es.

Verificação:
- `npm run build` passou.
- `node --test tests/*.test.mjs` teve 197 testes aprovados e nenhuma falha. O total inclui os novos testes de parsing estrito, `skipped`, ocultação com coleta, reuso de cores e contagem de séries liberadas em `tests/mqtt-retention.test.mjs`, além de `tests/mqtt-charts.test.mjs`.
- `git diff --check` passou.
- Dois ajustes de teste foram necessários:
  - `discards` passou a incluir `charts: 0`, uma extensão documentada do contrato;
  - `parseChartNumber` foi injetado no contexto VM do teste de `TopicTree`.
- No Chromium no Windows, via Playwright, com a build de produção e IPC simulado, nos temas escuro e claro:
  - `lab/hex=0x10` e `lab/unidade=23.5°C` não oferecem gráfico;
  - o contador fica em 3/3 e o 4º ícone some, voltando quando um gráfico é parado;
  - ao receber `n/d`, o gráfico de `lab/temp` mostra "1 ignorados" e mantém as amostras;
  - um gráfico oculto continua coletando e volta mostrando o valor 30, recebido enquanto estava oculto;
  - `rssi` não numérico encerra a série com aviso;
  - não houve rolagem horizontal em 800×600;
  - não houve erros de página.

Limites: a verificação não cobriu broker real, WebView2 nativa, leitor de tela nem Linux. Em 800×600 os gráficos ficam abaixo da dobra e exigem rolagem.

## Painel: disposição, estado inicial e taxa Serial

Revisão no Chromium com estatísticas simuladas, que mostrou estes problemas:
- O conteúdo tinha 1336 px de altura para uma área visível de 744 px. A telemetria Serial ficava no fim da página, cerca de 600 px abaixo da área visível.
- Antes da primeira leitura de `system-stats`, a tela mostrava zeros inventados: 0 MHz, 0 núcleos, 0.0% e 0.0 GB.
- O gráfico de CPU começava com 120 zeros fictícios.
- Havia textos em inglês ou fixos em pt-BR: "Dashboard", "Central Processing Unit", "Graphics & AI", "Carregando...", "Buscando..." e "Online".
- Alguns rótulos tinham 10 px.
- Os bytes eram formatados por três funções diferentes.
- O cartão de RAM usava o ícone de energia.
- A frequência ficava verde acima de 3000 MHz, um limite arbitrário.
- A carga da CPU não tinha papel acessível.

Mudanças:
- **Disposição:**
  - cabeçalho compacto;
  - telemetria Serial logo abaixo dele, seguida das capturas de bancada;
  - hardware depois, em seções com `h2` e `aria-labelledby`.
- **Estado inicial:** sem leitura, `stats` fica `null`. A tela mostra "—" e o aviso "Aguardando a primeira leitura do sistema…". O gráfico de CPU usa apenas amostras reais, ancoradas à direita.
- **Textos:**
  - títulos traduzidos em pt, en e es;
  - em pt, a navegação e o título dizem "Painel";
  - rótulos com no mínimo 12 px;
  - estado desconectado legível, com uma dica de ação.
- **Coerência:**
  - `formatBytes` de `src/lib/formatters.ts` em todos os tamanhos e taxas;
  - ícone `MemoryStick` na RAM;
  - frequência sem destaque arbitrário;
  - carga da CPU e uso de RAM com `role="meter"`.
- **Taxa por segundo:** `src/lib/dashboardTelemetry.ts` calcula TX/RX em B/s a partir dos contadores acumulados do `settingsStore`, lidos a cada 1 s. Quando os contadores zeram numa nova sessão, a taxa vira "—" em vez de ficar negativa. O cálculo acontece só no frontend, sem mudança no backend nem no IPC.

Verificação:
- `npm run build` passou.
- `node --test tests/*.test.mjs` passou com 200 testes e nenhuma falha. O total inclui o novo `tests/dashboard-telemetry.test.mjs`.
- `git diff --check` passou.
- Chromium no Windows, via Playwright, com a build de produção, IPC simulado e a porta fictícia `SIM-PORT`. Nenhuma porta real foi aberta. Testei os temas escuro e claro, em 1366×768 e 800×600, e confirmei:
  - placeholders antes da primeira leitura, sem gráfico inventado;
  - medidor de CPU com nome e valor acessíveis;
  - nenhum texto abaixo de 12 px;
  - com 2048 B/s de RX e 128 B/s de TX simulados, o Painel mostrou "2 KB/s" e "127–128 B/s";
  - telemetria Serial terminando em 200 px mesmo em 800×600;
  - nenhuma rolagem horizontal e nenhum erro de página.

Limites: a verificação não cobriu porta Serial real, WebView2 nativa, leitor de tela nem Linux. Os contadores de TX/RX dependem dos eventos `serial-data` e `serial-tx` já existentes.

## Bluetooth LE: retenção, representação e controles

**Problema.** A tela de notificações GATT limitava o histórico a 100 eventos e retirava os mais antigos sem contagem, apresentava valores apenas em HEX, mantinha valores de uma sessão encerrada sem identificar a origem, repetia alertas a cada falha transitória da verificação de conexão (2 s), mostrava mensagem genérica sem detalhe para erros desconhecidos e não oferecia limpar, pausar ou copiar. O botão "Ler" não identificava a característica para leitores de tela e o selo de transporte usava 11 px.

**Solução.**

- `src/lib/bleFormat.ts`: `appendRetained` (retenção com contagem explícita de retirados), `bytesToText` (UTF-8 derivado dos bytes originais; sequências inválidas marcadas com U+FFFD e sinalizadas), `gattName` (subconjunto dos nomes do Bluetooth SIG, somente para UUIDs na base Bluetooth), `nextFailureStreak` (alerta apenas na 3ª falha transitória consecutiva) e `errorDetail`.
- `BluetoothPage.tsx`: valores lidos e notificados guardados como bytes; seletor HEX/TXT; contador "Retirados do histórico da tela · limite 100" ao lado do contador de eventos perdidos no backend; ao desconectar ou perder a conexão, assinaturas são encerradas e os valores ficam marcados como da conexão anterior com o dispositivo; pausar exibição (a recepção continua e os novos eventos são contados), copiar e limpar; painel de notificações redimensionável (`resize-y`); nomes SIG em serviços, características e anúncios; operação em andamento indicada no cabeçalho; alerta com botão de fechar e detalhe do erro desconhecido; `aria-label` de "Ler" com nome e UUID; selo com 12 px.
- Nenhuma alteração no contrato IPC `ble_*` nem no backend.

**Verificação (2026-12-16).**

- `npm run build`: aprovado.
- `node --test tests/*.test.mjs`: 205/205 aprovados, incluindo o novo `tests/ble-format.test.mjs` (5 testes).
- `git diff --check`: sem problemas.
- Chromium (Playwright) com IPC Tauri simulado e dispositivo fictício, sem adaptador Bluetooth real: tema escuro 1366×768 e claro 800×600. Leitura `4F 6C C3 A1` exibida como HEX e como `TXT · Olá`; bytes `41 FF 42` exibidos com aviso de UTF-8 inválido; 240 notificações simuladas mantiveram 100 na tela e contaram 140 retiradas; pausa congelou a lista e contou 80 novos eventos; duas falhas `timeout` seguidas não geraram alerta, a terceira gerou e a conexão foi mantida; perda de conexão gerou alerta fechável e o aviso de valores da conexão anterior; nenhum texto abaixo de 12 px, sem overflow horizontal e sem erros de página.

**Limites.** Sem teste com adaptador e dispositivo BLE reais. A lista de nomes SIG é parcial; UUIDs fora dela continuam exibidos crus. A cópia usa `navigator.clipboard` e não foi verificada no WebView do Tauri.

## Spy / Bridge: retenção, texto dos blocos e motivo de bloqueio

**Problema.** A lista do Spy mantinha 48 blocos e descartava, sem contagem, os excedentes de cada consulta e os mais antigos da tela; só o contador de sobrescritas do backend (histórico de 96 blocos) aparecia. Os blocos eram exibidos apenas em HEX. Ao trocar de modo com a sessão parada, o resultado da última sessão sumia. O botão Iniciar ficava desativado por até seis motivos sem indicar qual. Erros desconhecidos apareciam crus e sem botão de fechar. Os cartões não mostravam a porta real nem a taxa, e a diferença entre recebidos e encaminhados ficava implícita. O baud rate não sugeria valores comuns, o seletor de porta repetia o nome do grupo em rótulo oculto, o modo selecionado só se distinguia pela borda e o título do espaço usava "Spy Bridge".

**Solução.**

- `src/lib/serialTraffic.ts`: `chunkText` decodifica cada bloco isoladamente a partir dos bytes, torna caracteres de controle visíveis (`\r`, `\n`, `\t`, `\0`, `\xNN`) e distingue UTF-8 inválido de caractere partido no fim do bloco, sem unir blocos vizinhos; `startBlocker` retorna o primeiro impedimento para iniciar (estado desconhecido, Monitor Serial conectado, porta ausente ou fora da lista, portas iguais, baud inválido).
- `SpyTraffic.tsx`: guarda bytes; retenção por `appendRetained` com contador "Retirados do histórico da tela · limite 48" ao lado das sobrescritas do backend; HEX/TXT; tamanho do bloco; nome real da porta; pausar (captura continua e novos blocos são contados), copiar e limpar; lista redimensionável; aviso de que cada linha é um bloco lido, não uma mensagem.
- `BridgePage.tsx`: resultado da última sessão permanece visível com o rótulo "Última sessão · <modo>"; linha com o motivo de bloqueio ligada ao botão por `aria-describedby`; resumo "A: porta · baud ↔ B: porta · baud" no cabeçalho; cartões "COM → COM" com taxa recebida (B/s, via `byteRates`) e "Recebidos e não encaminhados"; alerta fechável com contexto e detalhe; `datalist` de baud rates comuns; seletor nomeado pelo `legend`; modo selecionado com fundo e peso.
- Traduções pt/en/es; `ws_spy_title` passa a "Spy / Bridge" e o título do tráfego deixa de citar só HEX.
- Nenhuma alteração nos comandos `bridge_*`, `spy_traffic` e `list_ports` nem no backend.

**Verificação (2026-12-16).**

- `npm run build`: aprovado.
- `node --test tests/*.test.mjs`: 209/209 aprovados, incluindo o novo `tests/serial-traffic.test.mjs` (4 testes).
- `git diff --check`: sem problemas.
- Chromium (Playwright) com IPC Tauri simulado e portas fictícias `SIM-A`/`SIM-B`, sem abrir porta real: motivo de bloqueio passou por "Porta A: selecione uma porta", "Porta B: selecione uma porta", "Selecione duas portas distintas" e desapareceu com a configuração válida; falha simulada no início mostrou contexto e detalhe e foi fechada; ponte simulada com 2048 B/s e 128 B/s exibiu "2 KB/s", "129 B/s" e 16 bytes não encaminhados; ao trocar para Spy, a sessão anterior ficou marcada como "Última sessão · Ponte Serial"; 150 blocos simulados mantiveram 48 na tela e contaram 102 retirados, além de 12 sobrescritas do backend; TXT mostrou `OK\r\n`, aviso de UTF-8 inválido e aviso de caractere partido; pausa congelou a lista; sem texto abaixo de 12 px, sem overflow em 1366×768 e 800×600, sem erros de página.

**Limites.** Sem teste com portas, pares virtuais ou hardware reais. A taxa usa os totais consultados a cada ~350 ms com janela mínima de ~1 s e não substitui medição no dispositivo. "Recebidos e não encaminhados" inclui bytes em trânsito durante a sessão. A cópia usa `navigator.clipboard` e não foi verificada no WebView do Tauri. Tema claro não foi capturado nesta rodada.

## Configurações: recursos locais, semântica, preferências e tema do sistema

**Problema.** Bandeiras e ícones eram carregados de `hatscripts.github.io` e `cdn.simpleicons.org`, liberados na CSP: quebravam offline, expunham o IP a terceiros a cada abertura e alargavam `img-src`. Tema e idioma eram botões sem estado acessível; as bandeiras tinham `alt` em inglês redundante; havia texto de 10 px, animações de escala sem respeito a movimento reduzido, selo "React 18" fixo, falha silenciosa ao abrir o repositório, título e espaçamentos desproporcionais, rótulos em caixa alta/Title Case e "España" para o idioma `es`. Preferências persistidas do Monitor e do Painel (exibição, eco local, horário, atualização visual) não tinham lugar central — a atualização visual do Painel não tinha nenhum controle na interface. Não havia opção de seguir o tema do Windows.

**Solução.**

- SVGs originais copiados para `src/assets/settings/` (origem e licenças em `SOURCES.md`) e referenciados por `new URL(..., import.meta.url)`; `img-src` de `csp` e `devCsp` passa a `'self' data:`, com teste de regressão em `tests/desktop-security.test.mjs`.
- `SettingsPage.tsx`: tema e idioma como grupos de rádio nativos (estado anunciado, setas do teclado), imagens decorativas com `alt=""`, textos ≥ 12 px, sem animações de escala, selos sem número de versão, alerta com o endereço quando `openUrl` falha, cabeçalho e seções compactos, títulos em sentence case, "Español" sem país; nova seção "Monitor e Painel" ligada aos mesmos campos do store e "Restaurar padrões" com confirmação em `ModalDialog` (tema e idioma não mudam).
- Tema "Sistema": `settingsStore` ganha `themePreference` (`dark | light | system`) persistido, `theme` continua sendo o tema aplicado (consumidores inalterados); `startThemeSync` resolve a preferência na abertura sem animação e acompanha `prefers-color-scheme`. Persistência passa à versão 1; `migrateSettings` preserva o tema já escolhido e os demais campos.

**Verificação (2026-12-16).**

- `npm run build` (inclui `tsc`): aprovado.
- `node --test tests/*.test.mjs`: 214/214 aprovados, incluindo o novo `tests/settings-preferences.test.mjs` (4 testes: migração v0→v1, tema do sistema na abertura e em mudanças, preferência explícita ignorando o sistema, restauração sem alterar tema/idioma) e o novo teste de CSP.
- `git diff --check`: sem problemas.
- Chromium (Playwright) com IPC Tauri simulado, 800×600, movimento reduzido: estado v0 `{theme: 'light', viewMode: 'HEX', ...}` migrado para v1 com `themePreference: 'light'` e campos preservados; seleção "Sistema" aplicou escuro e mudou para claro ao alternar `prefers-color-scheme`; restaurar padrões voltou ASCII/eco desligado/Automático mantendo tema e idioma; falha simulada do `openUrl` mostrou o endereço; 7 imagens carregadas do pacote local; sem texto abaixo de 12 px, sem overflow e sem erros de página. As únicas requisições externas observadas eram scripts injetados pelo antivírus local no navegador de teste, não pelo app.

**Limites.** Tema do sistema não verificado no WebView2 do Tauri nem com a troca real de tema do Windows. Abertura do repositório pelo `plugin-opener` não verificada no app empacotado.

## Painel: cartão de energia (PowerCard)

**Problema.** Antes da primeira leitura do sistema o cartão mostrava "Alimentação · Indisponível", sem distinguir espera de ausência de dado. Com bateria presente e fonte/carga desconhecidas, o estado também virava "Indisponível" ao lado da porcentagem. Bateria baixa era indicada só pela cor da barra, com ícone sempre verde. A barra não tinha `aria-valuetext`, a autonomia "< 1 min" não era traduzida e a lógica de estado não tinha testes. O cartão de Rede usava `span` como título, enquanto o de energia usava `h3`.

**Solução.**

- `src/lib/powerStatus.ts`: `describePower(status, waiting)` separa espera, indisponível, sem bateria, carregando, descarregando, carga completa, conectada sem carregar e o novo "Estado de carga desconhecido"; calcula fonte, nível (baixa < 20%, média < 50%) e alerta de bateria baixa apenas sem carregar. `formatRemaining` recebe o texto traduzido para menos de um minuto.
- `PowerCard.tsx`: recebe `waiting` do Painel (`!stats`) e mostra "Aguardando a primeira leitura do sistema…" e "—"; texto "Bateria baixa" com `role="status"`, ícone `BatteryWarning` e cor do ícone acompanhando o nível; `aria-valuetext` com porcentagem e estado; detalhes omitidos quando não há dado e cartão mais compacto sem bateria.
- `DashboardPage.tsx`: passa `waiting` e usa `h3` no título do cartão de Rede.
- Traduções pt/en/es: `dash_charge_unknown`, `dash_battery_low`, `dash_remaining_under_minute`.
- Sem alteração no backend (`power.rs`) nem no evento `system-stats`.

**Verificação (2026-12-16).**

- `npm run build` (inclui `tsc`): aprovado.
- `node --test tests/*.test.mjs`: 219/219 aprovados, incluindo o novo `tests/power-status.test.mjs` (5 testes).
- `git diff --check`: sem problemas.
- Chromium (Playwright) com IPC Tauri simulado e eventos `system-stats` fictícios, 1366×768: espera ("Aguardando a primeira leitura do sistema…", "—"); desktop sem bateria ("Sem bateria", Tomada); notebook carregando a 8% (sem alerta de bateria baixa, `aria-valuetext` "8% · Carregando"); descarregando a 12% ("Descarregando · Bateria baixa", autonomia "menos de 1 min"); fonte e carga desconhecidas ("Estado de carga desconhecido" com 62%); energia não informada ("Indisponível"). Cartão de Rede com `h3`; nenhum texto abaixo de 12 px; sem erros de página.

**Limites.** Sem teste com bateria real nem no WebView2 do Tauri; os estados foram simulados no navegador.

## Monitor Serial (2026-12-16)

**Problemas:** colagem de JSON reinterpretava o conteúdo (`JSON.parse`/`stringify` perdia precisão de inteiros grandes, `1.0` virava `1`, chaves repetidas sumiam) e havia `console.log`; não existia envio HEX; o scrollback de 10.000 linhas descartava sem aviso; carimbo de tempo sem milissegundos; DTR/RTS eram `div` clicáveis (sem teclado, sem `aria-pressed`, clicáveis desconectado, rótulo invisível no tema claro); toggles sem `aria-pressed` e selects avançados sem rótulo associado; pílula de status era `div` clicável; zoom só por Ctrl+roda e não persistido; textos de 9–10 px; "ECHO" e opções de fim de linha fixas, fim de linha não persistido; botão Enviar desabilitado parecia ativo; baud limitado a 8 valores e bits de dados só 7/8; barra de comandos sem quebra em 800 px; erros crus nos toasts.

**Solução:**
- Novo comando IPC `write_serial_bytes(content: Vec<u8>, expected_session_id)` (registrado em `lib.rs` e `permissions/serialhub.toml`). Compartilha `write_bytes` com `write_serial`: mesma checagem de sessão, captura, gravação e eventos `serial-tx`/`serial-sent`; rejeita lista vazia. O frontend confere bytes aceitos = bytes enviados e não reenvia.
- `src/lib/serialActions.ts`: `parseHexBytes` (pares com espaço/vírgula/`0x`, rejeita o envio inteiro se houver token inválido ou dígitos ímpares), `lineEndingBytes`, `sendSerialBytes`, `flattenPastedJson` (remove só quebras e indentação, sem parse).
- CommandBar: seletor TXT/HEX com validação e contagem de bytes; fim de linha, formato e tamanho da fonte persistidos no settingsStore (`lineEnding`, `sendFormat`, `terminalFontSize`, incluídos em `DISPLAY_DEFAULTS`; estados v1 antigos recebem os padrões no merge); layout com quebra; Enviar com estilo desabilitado; erros com contexto.
- LedIndicator: DTR/RTS como `button` com `aria-pressed`, desabilitados sem conexão; rótulo de 12 px legível nos dois temas.
- Sidebar: baud com mais taxas (74880, 250000, 1000000…) e opção "Outro…" validada (50–4.000.000); bits de dados 5–8 (backend já aceitava); `htmlFor`/`id` nos selects; `aria-pressed` em ASCII/HEX e tempo; textos ≥ 12 px; toasts contextualizados.
- TerminalArea: carimbo `HH:MM:SS.mmm`; aviso explícito com contagem mínima das linhas removidas pelo limite do scrollback (zera ao limpar); pílula de status vira `button` quando a barra lateral está fechada, com `role=status`; zoom Ctrl+= / Ctrl+− / Ctrl+0 persistido.

**Verificação (Windows 11, local):** `cargo check --locked` e `cargo test --locked --manifest-path src-tauri/Cargo.toml` (69 passaram, 3 ignorados); `npm run build` ok; `node --test tests/*.test.mjs` 226/226 (novo `tests/serial-monitor.test.mjs`; `settings-preferences` ampliado; stub do teste de paleta do terminal ganhou `onLineFeed`/`clampTerminalFont`); `git diff --check` ok. Chromium 800×600 com IPC simulado (sem porta real): HEX `0x0A FF 00` + CRLF → `write_serial_bytes [10,255,0,13,10]`; HEX inválido bloqueia Enviar; JSON colado preserva `12345678901234567890` e `1.0`; DTR por teclado → `set_control_pin`; zoom 16 → 14 persistido; aviso de scrollback aparece e some ao limpar; sem rolagem horizontal.

**Limites:** a contagem de linhas removidas é mínima (linhas com quebra automática não são contadas separadamente). Não houve teste com hardware nem alteração real de DTR/RTS.

## Monitor Serial: macros (2026-12-17)

**Entrega:** faixa "Macros" entre o terminal e a barra de comandos, recolhida por padrão (estado salvo). Macros globais (não dependem da porta), até 9, com atalhos Alt+1…Alt+9 ativos só com o Monitor Serial visível e sem diálogo aberto.
- Modelo e regras em `src/lib/serialMacros.ts`: nome (≤ 32), conteúdo (≤ 4096), TXT ou HEX (mesmo `parseHexBytes` do envio manual), fim de linha e repetição opcional **sempre limitada** (100 ms–1 h; 1–1000 envios).
- Envio pelo mesmo caminho do botão Enviar (`write_serial` / `write_serial_bytes`, sessão esperada e bytes aceitos conferidos, sem reenvio). A repetição espera cada envio, para no primeiro erro (toast com "n/total"), no botão Parar, ao desconectar ou trocar de sessão.
- Persistência: `macros` e `macrosOpen` no settingsStore; ao ler, `sanitizeMacros` descarta entradas malformadas, inválidas, duplicadas e excedentes. "Restaurar padrões de exibição" não apaga macros.
- JSON em macro TXT: enviado literalmente; colar JSON com várias linhas aplica só a remoção de quebras/indentação.
- Ajuste: com a barra lateral aberta (~500 px), o campo de comando ficava espremido; o grupo de envio agora quebra linha e o campo tem largura mínima.

**Verificação:** `npm run build` ok; `node --test tests/*.test.mjs` 231/231 (novo `tests/serial-macros.test.mjs`); `git diff --check` ok. Chromium 800×600 com IPC simulado: faixa inicia recolhida; JSON colado preservou `12345678901234567890` e `1.0` e foi enviado com CRLF via `write_serial`; intervalo 50 ms bloqueou Salvar; macro HEX com repetição 3× / 150 ms via Alt+2 gerou exatamente 3 `write_serial_bytes [85,170,1,0]`; macros persistiram após recarregar.

**Fluxos adicionais verificados (Chromium, IPC simulado):** editar e salvar; Esc cancela sem salvar; nova macro vazia com Salvar desabilitado; excluir; nome com HTML exibido como texto; "Nova macro" desabilitado com 9 macros; Parar com a faixa aberta e recolhida (nenhum envio após parar); desconexão no meio da repetição interrompe e desabilita os botões; Alt+1 desconectado, em outra tela ou com diálogo aberto não envia; aceitação parcial interrompe na 3ª tentativa com toast "2/50"; foco preso no modal; tema claro legível.
**Correções desses testes:** macros persistidas inválidas eram descartadas sem aviso; agora a faixa informa "{n} macro(s) salva(s) inválida(s) ignorada(s)". Durante um envio manual as macros ficavam clicáveis e geravam toast "outro envio em andamento"; agora ficam desabilitadas (o botão Parar de uma repetição continua ativo).

**Limites:** sem teste com hardware; o eco do terminal mostra os bytes enviados, mas não o nome da macro.

## Barra de status inferior (2026-12-17)

**Problemas:** o motivo de falha da Serial enviado pelo backend (`serialError`) nunca era exibido; a barra só falava da Serial, inclusive na tela MQTT; texto de 10 px com contraste abaixo de 4,5:1 (slate-400/500/600); sem `role="status"`; "Conectado a (COM7)" com parênteses e sem parâmetros; ícone Wi-Fi para Serial; "REC" fixo; sistema operacional via `userAgent` ocupando espaço; versão vazia se `getVersion` devolvesse valor vazio. À parte: `src/stores/macroStore.ts` (chave `serialhub-macros`) e a vista `'MACROS'` do `uiStore` existiam desde o commit inicial sem nenhum consumidor.

**Solução:** lógica pura em `src/lib/statusBar.ts` (`serialFrame`, `describeSerial`, `describeMqtt`). A barra (`<footer>`) mostra "Conectado a COM7 · 115200 8N1" (RTS/CTS quando houver), "Serial desconectada: <motivo>" em vermelho quando o backend informa erro, o estado do MQTT só quando há sessão ou falha (conectando, conectado, desconectando, falhou, sem resposta) e "GRAV" com o caminho do arquivo no tooltip e para leitores de tela. Texto 12 px, cores com contraste ≥ 4,5:1 nos dois temas, `role="status"`, ícones Plug/Unplug/alerta. Sistema operacional removido. `macroStore.ts` removido e `'MACROS'` retirado do `uiStore`.

**Verificação (Windows 11, local):** `npm run build` ok; `node --test tests/*.test.mjs` 234/234 (novo `tests/status-bar.test.mjs`); `git diff --check` ok. Chromium 800×600 com IPC simulado: conectado com gravação e MQTT; erro da Serial e falha TLS do MQTT exibidos; MQTT conectando e oculto após cancelar; todo texto da barra em 12 px; cores no tema claro slate-600/emerald-700/red-700; versão "v1.3.0"; sem rolagem horizontal.

**Limites:** estados de Bluetooth LE e Spy / Bridge não entram na barra nesta etapa. Sem teste em WebView/hardware.

## Barra de atividades lateral (2026-12-17)

**Problemas:** clicar de novo na tela ativa (Monitor Serial, Bluetooth LE, Spy / Bridge) recolhia a barra lateral sem indicação nem `aria-expanded`; nenhum sinal do que rodava em outras telas; ícone de Configurações e botão de reabrir com contraste ~2,5:1 no tema claro; contêiner `div` em vez de `nav`; botão de reabrir só com `title`; "MQTT / IoT" fixo; modo legado `'monitor'` sem uso; `icon: any`; lista de exclusões duplicada no App; sem rolagem em janelas baixas; tela não lembrada ao reabrir; sem atalhos. Durante os testes: os atalhos globais (Ctrl+1..6 e Alt+1..9 das macros) não funcionavam com o foco no terminal, porque o xterm consome a tecla antes da fase de bolha.

**Solução:**
- `src/lib/activityIndicators.ts`: ordem das telas, telas com barra lateral, `restorableActivity`, `shortcutActivity` e indicadores de Serial, MQTT, Bluetooth LE e Bridge.
- `src/stores/activityStatusStore.ts` (não persistido): Bluetooth LE e Spy / Bridge publicam um resumo do estado local; o Bridge consulta `bridge_status` uma vez na montagem para refletir um Bridge já em execução.
- ActivityBar como `<nav>`, ponto de estado por tela (verde conectado/em execução, âmbar conectando, vermelho erro, vermelho pulsando gravando) refletido no nome acessível; tooltip com atalho, estado e dica de recolher/mostrar; `aria-expanded` e `aria-keyshortcuts`; ícones slate-600/slate-400; `overflow-y-auto`.
- Atalhos Ctrl+1..6 (ignorados com diálogo aberto); listeners de Ctrl e Alt em fase de captura.
- Última tela salva (`activityMode`, exceto Configurações) e validada ao carregar (`restorableMode` no `merge`, preservando os demais campos).
- App: modo `'monitor'` removido, `showSidebar` derivado de uma regra só; botão de reabrir com `type`, `aria-label`, `aria-expanded` e contraste adequado.

**Verificação (Windows 11, local):** `npm run build` ok; `node --test tests/*.test.mjs` 240/240 (novo `tests/activity-bar.test.mjs`; `settings-preferences` ampliado); `git diff --check` ok. Chromium com IPC simulado: indicadores e nomes acessíveis ("Monitor Serial, gravando · COM7", "MQTT / IoT, conectando…", "Spy / Bridge, em execução · COM5 ⇄ COM6"); recolher/mostrar com `aria-expanded`; Ctrl+5/2/6 a partir do terminal focado; Configurações não salva como tela inicial; Spy restaurado após recarregar; Alt+1 da macro com terminal focado envia 1 vez; erros de Serial e MQTT refletidos; tema claro slate-600; janela de 300 px com rolagem e Configurações alcançável.

**Limites:** indicador de Bluetooth LE coberto só por teste unitário (fluxo BLE não simulado no navegador). Atalhos e indicadores sem teste no WebView do Tauri.

## Painel (2026-12-17)

**Problemas:** BOM duplicado em `DashboardPage.tsx`; histórico de CPU zerado e aviso "Aguardando…" a cada retorno ao Painel (o listener vivia na página); página inteira redesenhada a cada leitura de 500 ms; lista de rede sem filtro; rótulo de Bluetooth sugeria estado atual, mas vem de verificação WMI única na abertura; contraste baixo (emerald-500 e slate-400 no tema claro).

**Solução:** última leitura e histórico (`CPU_HISTORY`) em `systemStatsStore`, alimentado por `useSystemStats` em `App` com `listenSafely`; cartões separados que leem apenas seus campos; interfaces com tráfego ordenadas pela taxa e ociosas recolhidas em "Sem tráfego (n)" (`aria-expanded`); Bluetooth "Presente/Não encontrado" com dica visível e `title`; emerald-700/slate-600 no tema claro; BOM único e CRLF restaurados.

**Mudança de contrato:** o evento `system-stats` deixou de enviar os campos legados `has_battery`, `bat_percent` e `is_charging` (sem consumidores; energia segue em `power`).

**Verificação:** `node --test tests/*.test.mjs` 244/244 (novo `tests/system-stats.test.mjs`); `npm run build` ok; `cargo check --locked` e `cargo test --locked` (src-tauri) ok, 69 passados e 3 ignorados; `git diff --check` sem erros. Chromium com IPC simulado: leituras recebidas fora do Painel aparecem ao abri-lo sem aviso de espera; histórico preservado após sair e voltar (6 pontos); 8 interfaces ociosas recolhidas e expansíveis; tema claro CPU rgb(4,120,87) e texto secundário rgb(71,85,105).

**Limites:** sem teste no WebView do Tauri nem com dados reais de WMI/rede. A frequência da CPU exibida (item 7 da revisão) ainda precisa ser medida no aplicativo real.

## Temas: miniatura da interface e alto contraste (2026-12-17)

**Pedido:** a escolha de tema mostrava só um retângulo de cor; faltava um modo de alto contraste para os temas claro e escuro.

**Solução:**
- `ThemePreview` desenha uma miniatura da interface (barra de atividades, terminal, barra de comando e barra de status) com as cores fixas de cada tema; "Sistema" divide claro e escuro na diagonal; a miniatura acompanha o interruptor de alto contraste.
- Interruptor "Alto contraste" separado de Escuro/Claro/Sistema. Sem escolha explícita (`highContrast: null`), acompanha `prefers-contrast: more` do Windows; "Seguir o Windows" volta a esse modo.
- As famílias de cor usadas na interface (slate e 15 cores de estado) passaram a vir de variáveis CSS geradas por `src/styles/contrastPalette.js` no `tailwind.config.js`. O tema normal mantém os valores do Tailwind; a classe `contrast-more` no `<html>` troca neutros e cores de estado, sem editar cada componente.
- Foco com contorno de 3 px (azul no claro, amarelo no escuro); terminal com paletas próprias e `minimumContrastRatio` 7.

**Persistência:** novo campo `highContrast` (`true`, `false` ou `null`). Valores inválidos e configurações antigas viram `null` (seguir o sistema); a preferência do sistema não é persistida. Demais campos preservados.

**Verificação:** `node --test tests/*.test.mjs` 251/251 (novo `tests/high-contrast.test.mjs`: razões WCAG das paletas — texto ≥ 7:1 e bordas ≥ 3:1 nos neutros, cores de estado ≥ 4,5:1 no claro e ≥ 7:1 no escuro —, sincronização com o sistema e validação da persistência); `npm run build` ok; `git diff --check` sem erros. Chromium com IPC simulado: três miniaturas; interruptor aplica `contrast-more`; texto secundário rgb(241,245,249) no escuro e rgb(15,23,42) no claro; escolha mantida após recarregar; terminal com fundo branco puro no claro.

**Limites:** cores fixas em SVG e estilos inline (por exemplo, o gráfico de CPU do Painel) não mudam com o alto contraste. Modo `forced-colors` do Windows não foi tratado. Sem teste no WebView do Tauri nem com o alto contraste real do Windows ativado.

## Remoção da opção "Atualização visual" (2026-12-22)

**Problema:** a opção de Configurações escolhia a taxa (Automático, 15, 30, 60 ou 120 Hz) apenas da animação curta da barra de RAM do Painel. Exigia um comando Tauri dedicado (`display_refresh_rate`), consultado a cada 2 s, e foi considerada desnecessária pelo usuário.

**Solução:**

- Removidos o seletor de Configurações, a preferência `dashboardRefreshRate` (store, padrões e persistência), o hook `useDisplayRefreshRate`, o comando `display_refresh_rate` (`src-tauri/src/display.rs`, registro e permissão) e as traduções correspondentes.
- A barra de RAM mantém a transição de 160 ms, com teto fixo de 120 Hz (`DASHBOARD_BAR_MAX_HZ`), equivalente ao antigo modo Automático. `prefers-reduced-motion` continua desativando a animação.
- Contrato de persistência: valores antigos de `dashboardRefreshRate` salvos em `serialhub-settings` são descartados ao carregar e não são mais gravados; as demais preferências são preservadas.

**Verificação:** `node --test tests/*.test.mjs` 248/248 (4 testes de taxas removidos, 1 teste novo de descarte da preferência antiga); `npx tsc --noEmit` sem erros; `npm run build` ok; `cargo check --locked --manifest-path src-tauri/Cargo.toml` ok; `git diff --check` limpo.

**Limites:** a feature `Win32_Graphics_Gdi` do crate `windows` deixou de ser usada, mas o `Cargo.toml` não foi alterado para não mexer em manifest e lockfile nesta correção. Não houve teste no app Tauri real.

## Monitor Serial: busca e filtro no terminal (2026-12-22)

**Problema:** o terminal não tinha busca nem filtro. A saída existe apenas no buffer do xterm, com 10.000 linhas de scrollback.

**Solução:**

- Dependência nova `@xterm/addon-search` ^0.15.0, addon oficial compatível com `@xterm/xterm` ^5.5. Só ela entrou no `package.json` e no `package-lock.json`. O terminal passa a usar `allowProposedApi: true`, exigido pelas decorações de resultado.
- Barra de busca aberta por **Ctrl+F** ou pelo botão "Buscar": diferenciar maiúsculas, expressão regular, Enter/Shift+Enter para próxima e anterior, Esc para fechar, contador "n de m" (limite de 1.000 destaques) com `role="status"`, destaques e marcas na régua.
  - O Ctrl+F é tratado também no tratador de teclas do xterm, que interrompe a propagação das teclas que consome.
  - Com dados chegando, a contagem não rola a tela sozinha; o status indica "novos dados: Enter atualiza".
- Filtro de linhas "Só estas" e "Ocultar", com a mesma expressão. Uma lista é exibida sobre o terminal, relida do buffer no máximo a cada 250 ms, com as últimas 2.000 linhas e a contagem "Filtro: x de y linhas retidas". Desligar o filtro volta ao terminal completo.
- Lógica pura em `src/lib/terminalSearch.ts`:
  - texto literal ou regex; erro para regex inválida e para padrão que casa com vazio;
  - no modo HEX, `0d0a` e `0D 0A` viram `0D\s+0A`, respeitando a fronteira dos bytes;
  - quebras visuais são juntadas em linhas lógicas;
  - linhas em branco ficam fora do filtro;
  - a última linha, possivelmente incompleta, é reavaliada quando o restante chega.
- Busca e filtro agem só sobre o texto apresentado. Bytes, gravação e analisador não mudam. O conteúdo além das 10.000 linhas já descartadas não é pesquisável.

**Verificação (Windows 11, local):**

- `node --test tests/*.test.mjs`: 259/259, com novo `tests/terminal-search.test.mjs` (6 testes). O teste do terminal em `serial-audit` recebeu um substituto do addon no harness, sem alterar as verificações.
- `npx tsc --noEmit` e `npm run build` passaram.
- Chromium com IPC simulado e eventos `serial-data` injetados:
  - Ctrl+F com foco no terminal abre a busca e foca o campo;
  - "httpd" retorna 1 de 2 e, depois do Enter, 2 de 2, com decorações;
  - regex inválida informa o erro;
  - `^[EW] ` filtra 3 de 5 linhas e "Ocultar" mostra 2 de 5;
  - uma linha recebida com o filtro ativo aparece na lista;
  - no modo HEX, `0d0a` encontra 1 de 2 e `0d0` informa o erro;
  - Esc remove os destaques.
- Durante o teste foram corrigidos o Ctrl+F consumido pelo xterm e a contagem que incluía as linhas vazias abaixo do cursor.

**Limites:** o Ctrl+F não foi testado no WebView2 do app Tauri. No modo HEX o monitor não insere quebras de linha, então o filtro trata a saída como uma única linha lógica e é pouco útil; a busca continua funcionando. O timestamp faz parte do texto pesquisado.

## Destaque de linhas por regra no terminal (2026-12-22)

**Problema:** em logs longos (ex.: ESP-IDF com `LOG_COLORS` desligado), erros e avisos não se distinguem das demais linhas.

**Solução:** nova seção "Destaques do terminal" em Configurações. Cada regra tem texto ou expressão regular, diferenciação de maiúsculas, cor (vermelho, amarelo, verde, azul, roxo, cinza), ativação e prioridade; vale a primeira regra que combinar. Há modelos "ESP-IDF" (`^E \(\d+\)` e `^W \(\d+\)`) e "erro/aviso", com limite de 20 regras de até 200 caracteres. Padrões inválidos ficam salvos com erro visível e não pintam.

- As regras são persistidas em `highlightRules` (`serialhub-settings`) e validadas na leitura (`sanitizeHighlightRules`); os demais campos salvos não mudam.
- A pintura usa decorações do xterm (`registerDecoration`), sem alterar o texto nem os bytes recebidos. Mudança de regras, tema, alto contraste, largura ou modo de visualização repinta todo o histórico retido; dados novos só avaliam as linhas concluídas desde a última pintura (a linha do cursor espera terminar). Linhas descartadas do scrollback descartam suas decorações.
- No modo HEX não há pintura, porque a saída não tem quebras de linha.
- Paletas por tema com contraste mínimo de 4,5:1 (7:1 no alto contraste), conferido em teste.

**Verificação:** `node --test tests/*.test.mjs` 268/268 (inclui `tests/terminal-highlight.test.mjs`, 9 testes: validação, saneamento, prioridade, modelos, linha incompleta, contraste, pintura incremental com terminal simulado, persistência); `npx tsc --noEmit`; `npm run build`; `git diff --check`. Chromium com backend Tauri simulado: linhas `E (20)` e `W (30)` pintadas, `I` e a linha parcial sem cor; regex `([` mostra "Expressão regular inválida.".

**Limites:** não testado no WebView2 do app Tauri nem com dados reais da placa. O fundo cobre as células com texto, não a largura toda da linha.

## Gatilhos do monitor Serial (2026-12-22)

**Problema:** para reagir a eventos no log (por exemplo `Guru Meditation` ou `E (`) era preciso ficar olhando o terminal.

**Solução:** seção "Gatilhos" em Configurações, com interruptor geral "Gatilhos ativos" lembrado entre sessões do app (`triggersEnabled`) e até 10 regras persistidas em `triggers`, validadas na leitura.

- Cada regra tem texto ou expressão regular, diferenciação de maiúsculas, ações e limites. As ações são: notificar (aviso no app e notificação do Windows), som (bipe gerado no app), pausar a rolagem do terminal e enviar uma macro. A regra tem ainda um intervalo mínimo entre disparos (1 a 3600 s, padrão 5 s) e um máximo por conexão (1 a 1000, padrão 20). Regras sem ação, com expressão inválida ou com limites fora da faixa mostram o erro e não disparam.
- A avaliação roda num hook global (`useSerialTriggers`), em qualquer tela. Só linhas completas recebidas (RX) contam, separadas por CR, LF ou CRLF mesmo quando divididas entre leituras (`SerialLineSplitter`). Eco local e envios não disparam. Linhas acima de 8 KiB são descartadas. As regras disparam de forma independente.
- A macro é enviada uma vez por disparo, sem a repetição configurada nela, presa à sessão em que o gatilho disparou (`sendPayload(payload, sessionId)`), sem reenvio em caso de falha. O caminho de envio foi movido de `MacroBar.tsx` para `src/lib/macroSend.ts` e é compartilhado.
- Contadores e intervalos recomeçam a cada sessão Serial. O cabeçalho do terminal mostra os disparos da conexão atual. Os últimos 20 disparos aparecem na seção e não são persistidos.

**Dependência:** `tauri-plugin-notification` / `@tauri-apps/plugin-notification` fixados em `~2.4`, a maior faixa compatível com o Tauri 2.11.3 já travado. A 2.8.1 exigiria atualizar o Tauri e cerca de 120 pacotes; essa resolução foi descartada. No `Cargo.lock` entram o plugin, `notify-rust`, `tauri-winrt-notification`, `mac-notification-sys` e o `zbus` 6 com `zbus_macros`, `zbus_utils`, `zcheapstr`, `zocket` e `zruntime` (organização z-galaxy, mantenedora do zbus). `futures-lite` 2.7.0 e `libc` 0.2.192 são atualizados por exigência desses pacotes. Permissões concedidas: só `notification:allow-is-permission-granted`, `allow-request-permission` e `allow-notify`.

**Verificação:** `node --test tests/*.test.mjs` 276/276, incluindo `tests/serial-triggers.test.mjs` com 5 testes: separação de linhas, validação e saneamento, intervalo, limite e reinício por sessão, interruptor lembrado e histórico limitado, macro presa à sessão do disparo. `cargo test --locked --manifest-path src-tauri/Cargo.toml` 80 aprovados e 6 ignorados; `npx tsc --noEmit`; `npm run build`; `git diff --check`. Chromium com backend Tauri simulado: linha dividida entre leituras disparou só quando completa, segunda ocorrência dentro do intervalo não disparou, `write_serial` saiu com `expectedSessionId` 3, notificação, aviso, contador e histórico apareceram.

**Limites:** a notificação nativa do Windows e o som não foram testados no app Tauri real. A avaliação roda na interface: com a janela minimizada ou em segundo plano, o sistema pode atrasar os disparos. O intervalo usa o relógio da interface, não o instante de chegada dos bytes na porta. Uma macro com repetição é enviada só uma vez pelo gatilho. O separador de linhas do "Analisar dados" continua próprio, porque o teste dele carrega o módulo isolado.

## Checksum/CRC no envio, nas macros e em calculadora (2026-12-22)

**Problema:** protocolos binários (Modbus RTU, quadros próprios) exigem checksum no fim do quadro, e não havia como calculá-lo nem conferi-lo no app.

**Solução:**
- `src/lib/checksum.ts` com SUM-8, XOR-8, LRC (Modbus ASCII), CRC-8, CRC-8/MAXIM, CRC-16/MODBUS, CRC-16/CCITT-FALSE, CRC-16/XMODEM e CRC-32. Os parâmetros seguem o catálogo CRC RevEng. A ordem padrão no quadro é little-endian para o CRC-16/MODBUS e big-endian para os demais, com botão para inverter.
- Envio em HEX: seletor de checksum ao lado do campo (salvo em `sendChecksum`, conferido na leitura). O campo mostra o valor antes de enviar (`+ C5 CD · 8 bytes`). O checksum é calculado sobre os bytes digitados e entra antes do fim de linha. Em TXT o seletor não aparece.
- Macros HEX ganham o campo opcional `checksum: { algorithm, swap } | null`. Botão, repetição e gatilhos enviam o quadro com checksum. Macros antigas sem o campo continuam válidas; escolha malformada descarta a macro na leitura (com o aviso de macros ignoradas que já existe); TXT com checksum é rejeitado.
- Painel "Checksum" no terminal: bytes em HEX ou TXT, colados ou vindos da seleção do terminal. A tabela mostra todos os algoritmos sobre os bytes digitados. A conferência do fim do quadro indica se os últimos 1, 2 ou 4 bytes conferem, com o esperado e o recebido.

**Verificação:** `node --test tests/*.test.mjs` 281/281. Inclui `tests/checksum.test.mjs` (vetores de referência sobre "123456789", quadro Modbus `01 03 00 00 00 0A` resultando em `C5 CD`, ordem e inversão, conferência de quadro, leitura de escolhas salvas) e novo caso em `tests/serial-macros.test.mjs` (checksum antes do fim de linha, macros antigas, escolha inválida). Também `npx tsc --noEmit`, `npm run build` e `git diff --check`. Chromium com backend Tauri simulado: prévia `+ C5 CD` e `+ CD C5` invertida; `write_serial_bytes` recebeu `01 03 00 00 00 0a c5 cd`; painel com "confere" e "esperado C5 CD, recebido C5 CE"; editor de macro HEX com o seletor e 10 bytes (6 + CRC + CRLF).

**Limites:** não há conferência automática de quadros recebidos, porque não existe enquadramento confiável: uma leitura não é um quadro, e o silêncio do Modbus RTU não é medido pela interface. A conferência é manual, sobre bytes escolhidos pelo usuário. Algoritmos com parâmetros livres não estão incluídos. Não houve teste com equipamento Modbus real.

## Plotter com várias séries (Analisar dados, 2026-12-22)

**Problema:** o painel "Analisar dados" acompanhava só um campo por vez, com janela fixa de 300 amostras, e não exportava os dados.

**Solução:**
- Formatos novos em `src/lib/serialAnalyzer.ts`:
  - pares `nome:valor` e `nome=valor` separados por espaço, vírgula ou ponto e vírgula. Os nomes são guardados literalmente em `Map`, inclusive `constructor`.
  - números separados por espaço, numerados como `#n`.
  - JSON e colunas com `,`, `;` ou tabulação seguem como antes.
- Cada amostra registra a hora de chegada. A janela pode ser de 300 (padrão), 1000 ou 3000 amostras. As amostras descartadas pela janela são contadas e exibidas.
- No painel:
  - até 8 séries com paleta fixa (Okabe-Ito) e o último valor de cada uma;
  - eixo X por linha ou hora;
  - pausa que congela a tela enquanto a captura continua;
  - escala Y automática ou fixa, com aviso quando mín. ≥ máx.;
  - eixo Y direito por série.
- Acima de 1000 pontos, o desenho é reduzido por amostragem. O CSV usa todas as amostras da janela.
- Exportação CSV pelo novo comando `save_text_file` em `src-tauri/src/commands/file_cmd.rs`:
  - o diálogo de salvar é aberto no Rust; a interface envia só um nome sugerido (sem pastas) e o conteúdo, e o comando só grava no caminho escolhido pelo usuário (resposta a uma revisão de segurança automática);
  - grava num arquivo temporário vizinho e depois renomeia;
  - recusa caminho vazio e conteúdo acima de 32 MiB;
  - foi registrado em `lib.rs` e em `permissions/serialhub.toml`.
- O CSV tem as colunas `line,time` (ISO) e uma coluna por série. Uma linha sem o campo deixa a célula vazia. Nos nomes, separadores (`,` `;`), aspas e caracteres de controle viram `_`, e nomes iniciados (após espaços) por `= + - @` recebem `'` antes, contra injeção de fórmula.

**Verificação:**
- `node --test tests/*.test.mjs`: 284/284. Os casos novos de `tests/serial-analyzer.test.mjs` cobrem pares, colunas por espaço, relógio `12:30:45` ignorado, janelas, descartes e CSV.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 82 passaram, 6 ignorados.
- `npx tsc --noEmit`, `npm run build` e `git diff --check`: sem erros.
- Chromium com backend Tauri simulado:
  - 1500 linhas `temp:… hum=… p=…` resultaram em "Amostras 300/300 · Descartadas 1200";
  - duas séries desenhadas, uma no eixo direito;
  - o CSV foi entregue a `save_text_file` com 302 linhas (antes da mudança do diálogo para o Rust) e o cabeçalho `line,time,temp,hum`;
  - a emissão de mais 3000 linhas levou cerca de 0,5 s, contando a atualização da tela. É só uma observação, não uma medição de desempenho.

**Limites:**
- A redução do desenho por amostragem pode ocultar picos isolados. O CSV não é reduzido.
- As escolhas do painel não são salvas.
- A hora registrada é a de chegada do evento na interface, não a do dispositivo.
- Não houve teste no app Tauri nativo nem gravação real de arquivo pelo diálogo; o comando Rust foi testado com arquivos temporários.

## Quadros de protocolo configuráveis (2026-12-29)

**Problema:** o terminal mostrava os bytes como chegavam, e o analisador só separava linhas de texto. Protocolos binários não tinham delimitação: uma leitura da porta pode trazer meio quadro ou vários.

**Solução:**
- `src/lib/serialFrames.ts`: perfis de quadro e um decodificador incremental (`FrameDecoder`), com três modos de delimitação.
  - **Delimitador:** fim obrigatório e início opcional.
  - **Tamanho fixo:** sincronia opcional.
  - **Cabeçalho com campo de tamanho:** sincronia, mais a posição do campo, 1 ou 2 bytes, a ordem de bytes e um ajuste; tamanho total = valor + ajuste.
- Checksum opcional no fim do quadro (antes do delimitador), com os algoritmos de `checksum.ts` e o byte inicial coberto.
  - Nos modos com sincronia ou tamanho, um checksum errado indica desalinhamento: o decodificador descarta 1 byte e procura de novo.
  - No modo delimitador, o quadro é entregue marcado como inválido.
- Contadores explícitos: quadros, checksum inválido, tamanho inválido, longos demais e bytes descartados. Uma sincronia ou um fim partido entre leituras é preservado.
- Limites:
  - 4096 bytes por quadro, 10 perfis e 32 campos;
  - campos u8, i8, u16, i16, u32, i32, f32, hex e texto, com escala, soma e unidade;
  - os nomes são literais.
- Configurações → "Quadros de protocolo":
  - editor de perfis, com erros explicados;
  - copiar JSON para a área de transferência;
  - importar JSON: o perfil importado recebe um id novo e não substitui os existentes, e o excedente ao limite é contado.
- Terminal → "Quadros": escolha do perfil, contadores, tabela dos últimos 200 quadros (horário, checksum, campos e HEX), pausa e limpeza. O botão "Editar perfis" leva à seção.
- "Analisar dados": nova "Origem", que pode ser "Linhas de texto" ou um perfil. Os campos numéricos de quadros válidos viram séries `perfil.campo`, e o eixo X passa a contar quadros (`SerialAnalyzerBuffer.addSample`).
- `scripts/send_test_frames.py`: envia quadros de exemplo para uma porta de teste explícita e recusa COM3. A cada 5 quadros, um sai corrompido; entre alguns quadros vai lixo; e cada quadro é dividido em duas escritas. `--profile` imprime o perfil em JSON, em UTF-8.
- Os bytes originais continuam sendo a fonte: terminal, gravação e envio não mudam.
- Correção feita durante a verificação: o `FramePanel` recebia a mesma `key` do analisador, irmão no mesmo nível, e isso deixava painéis duplicados ao trocar a origem. Agora cada painel tem uma chave própria.

**Verificação:**
- `node --test tests/*.test.mjs`: 297/297. `tests/serial-frames.test.mjs` cobre:
  - padrões HEX e validação por modo;
  - cabeçalho com tamanho e CRC-16/MODBUS em leituras partidas e em dois quadros numa leitura só;
  - ressincronização depois de lixo e de CRC inválido;
  - tamanho inválido, tamanho fixo byte a byte, fatiamento sem sincronia;
  - delimitador partido, quadro marcado, quadro longo demais;
  - campos além do quadro, nomes literais, f32 e importação sem confiar no formato.

  `tests/serial-analyzer.test.mjs` cobre `addSample`.
- `npx tsc --noEmit`, `npm run build` e `git diff --check`: sem erros.
- Nativo, par com0com CNCA0⇄CNCB0:
  - `send_test_frames.py --port CNCA0 --count 30` escreveu 30 quadros (6 corrompidos) e 12 bytes de lixo;
  - um leitor pyserial em CNCB0 recebeu os 252 bytes em 31 leituras;
  - o `FrameDecoder` com o perfil impresso pelo script recuperou os 24 quadros bons, contou 6 checksums inválidos e descartou 59 bytes (mais 1 guardado), com as temperaturas esperadas.

  Esse teste valida o decodificador sobre bytes reais do driver, não a interface nativa.
- Chromium com backend Tauri simulado, usando os mesmos 252 bytes em leituras de tamanhos variados:
  - perfil importado em Configurações;
  - painel com "Quadros 24 · Checksum inválido 6 · Descartados 59 B · Aguardando 1 B" e 24 linhas;
  - plotter com 24 amostras da série `teste.temp`;
  - abrir e fechar os painéis sem sobras.

**Limites:**
- Não há delimitação por pausa na linha: no Windows, com adaptador USB, ela não é confiável.
- Nos modos com sincronia, um quadro com CRC errado não é exibido, só contado, porque pode ser desalinhamento.
- A decodificação na ponte (dois sentidos) fica para outra entrega.
- O perfil ativo do painel não é salvo.
- Não houve teste no app Tauri nativo; abrir o app em CNCB0 com o script em CNCA0 fica com o usuário.

## Contraste das áreas novas (2026-12-29)

**Escopo:** linha do tempo e lista da ponte, painel "Quadros", controles novos do "Analisar dados" e a seção "Quadros de protocolo". Medido em Chromium com backend Tauri simulado, nas quatro combinações: claro e escuro, com e sem alto contraste.
- Texto: WCAG 1.4.3, 4,5:1, calculado sobre as cores computadas e os fundos compostos. Placeholders incluídos; controles desativados, isentos.
- Elementos gráficos: WCAG 1.4.11, 3:1.

**Encontrado e corrigido:**
- Paleta do plotter (entrega anterior): era a mesma nos dois temas. No claro, o laranja `#E69F00` dava 2,25:1 na linha e na legenda; no escuro, o azul `#0072B2` dava 3,9:1 na legenda.
  - Agora há uma paleta por tema, derivada de Okabe-Ito, com 4,5:1 ou mais em cada cor.
  - A legenda usa texto neutro; a cor fica no ícone.
- Linha do tempo:
  - as cores eram fixas no SVG e não seguiam o tema nem o alto contraste, e o vermelho de falha, transparente, dava 2,1–2,7:1;
  - agora as cores são classes `fill-*`, que seguem o tema e as variáveis de alto contraste. A falha virou duas faixas sólidas, o laranja passou a `amber-700` no claro (4,8:1) e o intervalo selecionado ganhou contorno (`stroke-violet-*`).
- Textos `slate-500` no escuro: a coluna "#" do painel "Quadros" (4,24:1) e o tamanho dos tipos fixos (3,75:1) passaram a `slate-600`/`slate-400`.
- Placeholders no claro (2,54:1) nos campos novos: agora `placeholder:text-slate-500`/`slate-400`.
- Uso da linha do tempo:
  - em 100 ms, cada barra tinha cerca de 1 px de alvo e se deslocava a cada consulta;
  - agora o clique e o ponteiro escolhem o intervalo com tráfego mais próximo, numa tolerância de cerca de 8 px (`nearestActiveBar`, com teste);
  - os números do intervalo aparecem numa linha de texto abaixo da faixa, e o clique filtra o intervalo descrito, mesmo que a faixa tenha andado.

**Resultado após as correções:** nenhuma falha de texto nas quatro combinações (136 textos por combinação). Elementos gráficos da linha do tempo de 4,6:1 a 14,6:1. `node --test` 298/298, `tsc` e `npm run build` sem erros.

**Limites:**
- Os placeholders com o mesmo padrão nas seções que já existiam (gatilhos, destaques, macros) não foram alterados.
- As barras continuam acessíveis só pelo mouse; a lista de blocos é o caminho pelo teclado.
- O fundo de destaque do intervalo sob o ponteiro (1,2–1,9:1) é só uma indicação de passagem; o estado selecionado é indicado pelo contorno e pela linha "Lista filtrada".
- Não houve verificação no WebView2 do app nativo nem com leitor de tela.
