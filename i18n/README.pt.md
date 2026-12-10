<div align="center">

# Tessera

**Crie painéis de máquina diretamente no Node-RED.**

Monte uma interface de operação com dados ao vivo e conecte os widgets como nós comuns do Node-RED. O mesmo fluxo pode servir a tela da máquina e o tablet de manutenção na rede local.

[Experimentar o painel ao vivo](https://fgjcarlos.github.io/tessera/#try-the-panel) · [Instalar o Tessera](https://fgjcarlos.github.io/tessera/getting-started/) · [Ver o construtor visual](https://fgjcarlos.github.io/tessera/builder/)

[English](../README.md) · [Español](README.es.md) · **Português**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../.github/assets/screenshot-dark.png">
  <img alt="Um painel Tessera: indicadores, gauge, gráfico em tempo real, interruptores, slider e botão" src="../.github/assets/screenshot-light.png" width="860">
</picture>

</div>

## Por que Tessera

- **Construtor visual.** Arraste widgets e modelos de página para o painel real, redimensione e configure; eles viram nós do Node-RED prontos para conectar.
- **Layouts para telas reais.** Sete layouts de página com regiões redimensionáveis, ajuste à tela para IHM, navegação com barra superior ou barra lateral e um modo quiosque em tela cheia para telas fixas.
- **Bonito desde o início.** Temas claro e escuro, tipografia limpa e espaçamento cuidadoso. Sem precisar de CSS.
- **Um único contrato de mensagens.** `msg.payload` define o valor e `msg.ui` altera qualquer propriedade em tempo de execução, da mesma forma em todos os widgets.
- **Valores por nome.** Um nó `tessera-tags` guarda muitos valores do CLP; os widgets se ligam a uma tag em vez de a um fio e mostram “No data” quando uma fonte deixa de enviar.
- **Alarmas sobre tags.** Um nó `tessera-alarm-rules` dispara e normaliza alarmes a partir do valor das tags (limite, banda morta, atraso, prioridade) e avisa o seu fluxo a cada mudança, sem fios.
- **Histórico de tags.** Um nó `tessera-history` regista o valor das tags ao longo do tempo (na mudança ou a cada intervalo) num armazém integrado em disco, com retenção e limite de tamanho, ou num que um pacote de extensão adicione.
- **Reconexão de telas.** Ao se conectar ao servidor em execução, o navegador recebe os valores e o histórico dos gráficos mantidos em memória.
- **Download inicial pequeno.** O JavaScript e o CSS iniciais têm um limite de 50 KiB com gzip. O navegador prioriza os tipos de widget visíveis e pré-carrega os de outras páginas quando está ocioso. O construtor é carregado no modo de edição.
- **Mais de 2.400 ícones** do [Lucide](https://lucide.dev/icons), carregados sob demanda.

> [!NOTE]
> Tessera está em desenvolvimento inicial (v0.x). Podem ocorrer mudanças incompatíveis até a versão 1.0.

## Instalação

No diretório de usuário do Node-RED (normalmente `~/.node-red`):

```bash
npm install @fgjcarlos/node-red-tessera
```

Ou procure `@fgjcarlos/node-red-tessera` em **Manage palette → Install** no Node-RED. A categoria **tessera** aparecerá na paleta e um fluxo de demonstração em **Import → Examples**. Não precisa de todos os widgets? Desative grupos inteiros (gráficos, dados, entradas…) em **Manage palette** para manter a paleta limpa ([como](https://fgjcarlos.github.io/tessera/getting-started/#choose-whats-in-your-palette)).

## Primeiros passos

**Para vê-lo funcionando:** importe **Menu → Import → Examples → @fgjcarlos/node-red-tessera → tessera-demo**, faça o deploy e abra `http://localhost:1880/tessera`. Simula uma pequena fábrica: valores ao vivo, um gráfico, controles, uma tabela de lotes, uma página de produção com notificações e uma página de turno com gráficos de barras e pizza, uma lista de alarmes e um template, e uma página de mídia e formulários com um formulário pré-preenchido, uma imagem, uma câmera e uma página incorporada (tudo servido pelo próprio fluxo, então funciona offline).

**Do zero:**

1. Arraste um nó **stat** para o fluxo e crie uma **página** nas configurações dele.
2. Conecte qualquer número, por exemplo um inject que se repete a cada segundo.
3. Faça o deploy e abra `http://localhost:1880/tessera`.

## Construtor visual

No editor do Node-RED, abra a aba **Tessera** na barra lateral e clique em **Edit layout**. Seu painel abre com dados ao vivo: arraste widgets ou modelos de página completos da paleta, organize-os, ajuste as propriedades no inspetor e clique em **Apply**. Os novos widgets aparecem em um fluxo *Tessera UI*, com um grupo por página, prontos para conectar. Tudo são edições normais do Node-RED, que podem ser desfeitas. [Ler o guia →](https://fgjcarlos.github.io/tessera/builder/) (em inglês)

<img alt="O construtor visual do Tessera: arrastar um widget Stat da paleta para a página, renomeá-lo no inspetor, mudar a cor de destaque nas configurações do painel e aplicar" src="../.github/assets/builder.gif" width="860">

## HMI

O Tessera também desenha telas de processo: um sinótico ao vivo, cartões de equipamento com seu faceplate, alarmes e tendências, tudo vinculado por tag. A animação é o exemplo de **estação de tratamento de água**: clique em uma linha, abra o faceplate de uma bomba, pare-a e inicie-a. É um dos três aplicativos completos, junto com uma captura de cada exemplo, no [guia de exemplos](https://fgjcarlos.github.io/tessera/guides/examples/) (em inglês).

<img alt="O exemplo da estação de tratamento de água: uma visão geral da estação, um clique na linha 1, o faceplate de uma bomba com Stop e Start, e volta à visão geral" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/water-treatment.gif" width="860">

## Componentes

| | |
|---|---|
| [Stat](https://fgjcarlos.github.io/tessera/components/stat/) | Valor com unidade, limites e sparkline |
| [Text](https://fgjcarlos.github.io/tessera/components/text/) | Texto ou valor formatado, cor por estado, Markdown opcional |
| [Status](https://fgjcarlos.github.io/tessera/components/status/) | Estado de um equipamento como LED, pílula ou cartão; pisca para alarmes |
| [Progress](https://fgjcarlos.github.io/tessera/components/progress/) | Barra de progresso ou nível de tanque vertical, com limites |
| [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) | Indicador radial com zonas de aviso e alarme |
| [Chart](https://fgjcarlos.github.io/tessera/components/chart/) | Gráfico de linhas em tempo real com várias séries |
| [Bar chart](https://fgjcarlos.github.io/tessera/components/bar/) | Compara valores por categoria: agrupadas ou empilhadas, verticais ou horizontais |
| [Pie chart](https://fgjcarlos.github.io/tessera/components/pie/) | Partes de um todo, como rosca com o total ou como pizza |
| [State timeline](https://fgjcarlos.github.io/tessera/components/state-timeline/) | Marcha, espera, parada e falha ao longo do turno: uma linha de faixas coloridas por máquina, com durações e totais |
| [Table](https://fgjcarlos.github.io/tessera/components/table/) | Linhas com ordenação, busca, badges e clique na linha; modo anexar |
| [Alarm list](https://fgjcarlos.github.io/tessera/components/alarms/) | Alarmes ativos por severidade, reconhecer um ou todos, histórico |
| [Button](https://fgjcarlos.github.io/tessera/components/button/) | 4 estilos × 5 cores × 4 tamanhos, ícones e confirmação |
| [Switch](https://fgjcarlos.github.io/tessera/components/switch/) | Interruptor sincronizado entre navegadores |
| [Slider](https://fgjcarlos.github.io/tessera/components/slider/) | Valor numérico enviado ao soltar |
| [Segmented](https://fgjcarlos.github.io/tessera/components/segmented/) | De 2 a 6 opções como grupo de botões (Auto / Manual / Off) |
| [Color](https://fgjcarlos.github.io/tessera/components/color/) | Cor de uma paleta ou do seletor livre, enviada como `#rrggbb` |
| [Dropdown](https://fgjcarlos.github.io/tessera/components/dropdown/) | Escolher um valor de uma lista; busca, teclado, opções em tempo de execução |
| [Input](https://fgjcarlos.github.io/tessera/components/input/) | Campo de texto, número ou senha com validação |
| [Form](https://fgjcarlos.github.io/tessera/components/form/) | Vários campos enviados juntos, com validação |
| [Date / time](https://fgjcarlos.github.io/tessera/components/datetime/) | Escolha uma data, uma hora, ambas ou um intervalo de datas |
| [Image](https://fgjcarlos.github.io/tessera/components/image/) | Uma imagem de uma URL (atualizada) ou enviada pelo fluxo |
| [Camera](https://fgjcarlos.github.io/tessera/components/camera/) | Streams MJPEG, HLS ou de vídeo que se reconectam sozinhos |
| [Embed](https://fgjcarlos.github.io/tessera/components/embed/) | Outra página web, em um quadro isolado |
| [Template](https://fgjcarlos.github.io/tessera/components/template/) | Seu próprio componente em HTML, CSS e JavaScript, ou em Svelte |
| [Notification](https://fgjcarlos.github.io/tessera/components/notification/) | Avisos (toasts) e diálogos de confirmação, para todos ou um navegador |

Precisa de outra coisa? Escreva-a em um [Template](https://fgjcarlos.github.io/tessera/components/template/) ou publique-a como [pacote de widgets](https://fgjcarlos.github.io/tessera/guides/widget-package/), com seu próprio nó e entrada na paleta. Todas as propriedades e exemplos estão na [documentação](https://fgjcarlos.github.io/tessera) (em inglês).

## Para agentes de IA

Os agentes podem criar dashboards do Tessera com qualquer servidor MCP do Node-RED: são nós normais. Indique-lhes [`llms-full.txt`](https://fgjcarlos.github.io/tessera/llms-full.txt) (toda a documentação em texto) e [`catalog.json`](https://fgjcarlos.github.io/tessera/catalog.json) (tipos de nó, chaves de configuração, valores padrão, layouts e modelos). Um dashboard em execução serve o catálogo da versão instalada em `/tessera/catalog.json`.

## Contribuir

Contribuições são bem-vindas, de relatos de bugs a novos widgets. Comece pelo [CONTRIBUTING.md](../CONTRIBUTING.md). Se você usa um agente de IA para programar, indique o [AGENTS.md](../AGENTS.md). Issues e PRs em português também são bem-vindos.

[Reportar um bug](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) · [Sugerir uma melhoria](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

## Licença

[Apache-2.0](../LICENSE). Ícones do [Lucide](https://lucide.dev) (ISC).
