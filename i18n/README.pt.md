<div align="center">

# Tessera

**Dashboards do Node-RED que parecem uma IHM de verdade.**

Arraste, solte e faça o deploy. Cada widget é um nó do Node-RED.

[**Experimente no navegador**](https://fgjcarlos.github.io/tessera/#try-the-panel) · [Instalar](https://fgjcarlos.github.io/tessera/getting-started/) · [Componentes](#componentes) · [Exemplos](https://fgjcarlos.github.io/tessera/guides/examples/) · [Documentação](https://fgjcarlos.github.io/tessera/) (em inglês)

[English](../README.md) · [Español](README.es.md) · **Português**

<img alt="Uma estação de tratamento de água no Tessera: o operador abre a linha 1, a bomba de alimentação falha e fica vermelha com um alarme, o operador o reconhece e volta à visão geral" src="../.github/assets/water-treatment.gif" width="860">

</div>

```bash
cd ~/.node-red && npm install @fgjcarlos/node-red-tessera
```

Reinicie o Node-RED e importe **Examples → tessera-demo**. Você também pode instalar pelo **Manage palette**, sem terminal.

> [!NOTE]
> Tessera está em desenvolvimento inicial (v0.x). Podem ocorrer mudanças incompatíveis até a versão 1.0. É um dashboard, não um SCADA completo nem um sistema validado: [o que o Tessera não é](https://fgjcarlos.github.io/tessera/what-tessera-is-not/).

## Construa arrastando, com dados ao vivo

Abra a aba **Tessera** na barra lateral do Node-RED e clique em **Edit layout**. Arraste um widget, ou uma tag do CLP direto da lista, para a sua página real. Mude o nome, escolha a cor de destaque e clique em **Apply & deploy**: já está funcionando, e é um nó normal do seu fluxo, que você pode conectar, agrupar e desfazer. [Ver o construtor visual →](https://fgjcarlos.github.io/tessera/builder/)

<img alt="O construtor visual do Tessera: arrastar a tag Tank/Level para a página, renomear o novo widget, mudar a cor de destaque, fazer o deploy, e o widget mostra seu valor ao vivo" src="../.github/assets/builder.gif" width="860">

## Desenhe a sua planta, não só cartões

- **Sinóticos ao vivo.** Os tanques enchem, as bombas giram e a água circula. Use a biblioteca de símbolos ou [importe seu próprio SVG](https://fgjcarlos.github.io/tessera/guides/svg-import/).
- **Cartões de equipamento com faceplate.** Uma bomba, válvula ou tanque com seus sinais, limites, tendência, partida e parada.
- **Dez tanques iguais, uma página.** [Construa-a uma vez](https://fgjcarlos.github.io/tessera/guides/identical-machines/) e cada tanque tem a sua, com suas tags, valores e alarmes.
- **Alarmes a partir das suas tags.** Limites, banda morta, atraso e prioridade em [um único nó](https://fgjcarlos.github.io/tessera/guides/alarm-rules/), com uma lista para reconhecê-los e adiá-los, e [os números](https://fgjcarlos.github.io/tessera/guides/alarm-figures/) que mostram quais disparam demais.
- **Histórico em disco.** [Registre tags](https://fgjcarlos.github.io/tessera/guides/tag-history/) e mostre-as em gráficos com linhas de limite, dois eixos e zoom, sem montar um banco de dados.
- **O que aconteceu durante o turno.** [Reproduza-o](https://fgjcarlos.github.io/tessera/guides/shift-replay/) no sinótico e nos gráficos, ou receba-o [em PDF](https://fgjcarlos.github.io/tessera/guides/shift-report/) quando terminar.

O pacote traz três aplicações completas, prontas para importar:

<table>
  <tr>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#water-treatment"><img alt="Tratamento de água" src="../docs/public/img/examples/water-treatment.jpg"></a><br><b>Tratamento de água</b><br>Duas linhas, bombas, filtros e falhas</td>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#aquaculture-ras-farm"><img alt="Fazenda aquícola RAS" src="../docs/public/img/examples/aquaculture-ras-farm.jpg"></a><br><b>Fazenda aquícola RAS</b><br>Tanques, oxigênio e alimentação</td>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#packaging-line"><img alt="Linha de embalagem" src="../docs/public/img/examples/packaging-line.jpg"></a><br><b>Linha de embalagem</b><br>OEE, paradas e seus motivos</td>
  </tr>
</table>

[Ver todos os exemplos →](https://fgjcarlos.github.io/tessera/guides/examples/)

## Traga o seu Dashboard 1 ou 2

O **node-red-dashboard** não tem mais manutenção. Um comando converte o fluxo exportado no mesmo fluxo com nós do Tessera. Sua lógica e seus fios ficam como estavam, e um relatório lista o que não foi possível converter.

```bash
npx --package @fgjcarlos/node-red-tessera tessera-flows-convert flows.json --out tessera-flows.json --report report.md
```

<img alt="O mesmo fluxo de demonstração lado a lado: à esquerda no Dashboard 1 e à direita no Tessera" src="../docs/public/img/home/migration.jpg" width="860">

<sub>A demonstração do Dashboard 1, convertida e depois organizada no construtor. As duas usam a mesma planta simulada.</sub>

[Converter um fluxo](https://fgjcarlos.github.io/tessera/guides/convert-dashboard-flow/) · [Migrar do Dashboard 1](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-1/) · [Migrar do Dashboard 2](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-2/)

## Um fluxo, todas as telas, sem nuvem

A tela da parede, o tablet da manutenção e o seu celular abrem o mesmo endereço na sua rede. Inclui temas claro e escuro, modo quiosque e layouts para celular e tablet. Nada é carregado da internet e a página começa com menos de 50 KB de código.

<img alt="O exemplo de tratamento de água em uma tela de parede, um tablet com o tema claro e um celular" src="../docs/public/img/home/devices.jpg" width="860">

## Componentes

| | |
|---|---|
| **Indicadores** | [Stat](https://fgjcarlos.github.io/tessera/components/stat/) · [Text](https://fgjcarlos.github.io/tessera/components/text/) · [Status](https://fgjcarlos.github.io/tessera/components/status/) · [Progress](https://fgjcarlos.github.io/tessera/components/progress/) · [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) |
| **Gráficos** | [Chart](https://fgjcarlos.github.io/tessera/components/chart/) · [Bar chart](https://fgjcarlos.github.io/tessera/components/bar/) · [Pie chart](https://fgjcarlos.github.io/tessera/components/pie/) · [State timeline](https://fgjcarlos.github.io/tessera/components/state-timeline/) |
| **IHM** | [Synoptic](https://fgjcarlos.github.io/tessera/components/synoptic/) · [Equipment](https://fgjcarlos.github.io/tessera/components/equipment/) · [Symbols](https://fgjcarlos.github.io/tessera/components/symbols/) |
| **Dados** | [Table](https://fgjcarlos.github.io/tessera/components/table/) · [Alarm list](https://fgjcarlos.github.io/tessera/components/alarms/) |
| **Controles** | [Button](https://fgjcarlos.github.io/tessera/components/button/) · [Switch](https://fgjcarlos.github.io/tessera/components/switch/) · [Slider](https://fgjcarlos.github.io/tessera/components/slider/) · [Segmented](https://fgjcarlos.github.io/tessera/components/segmented/) · [Color](https://fgjcarlos.github.io/tessera/components/color/) |
| **Entradas** | [Dropdown](https://fgjcarlos.github.io/tessera/components/dropdown/) · [Input](https://fgjcarlos.github.io/tessera/components/input/) · [Date / time](https://fgjcarlos.github.io/tessera/components/datetime/) · [File upload](https://fgjcarlos.github.io/tessera/components/file-input/) · [Form](https://fgjcarlos.github.io/tessera/components/form/) |
| **Mídia** | [Image](https://fgjcarlos.github.io/tessera/components/image/) · [Camera](https://fgjcarlos.github.io/tessera/components/camera/) · [Embed](https://fgjcarlos.github.io/tessera/components/embed/) |
| **Avisos** | [Notification](https://fgjcarlos.github.io/tessera/components/notification/) · [Audio](https://fgjcarlos.github.io/tessera/components/audio/) |
| **Layout e sob medida** | [Section](https://fgjcarlos.github.io/tessera/components/section/) · [Template](https://fgjcarlos.github.io/tessera/components/template/) |

Todos falam do mesmo jeito: `msg.payload` define o valor e `msg.ui` altera qualquer propriedade. Falta algo? Escreva em um [Template](https://fgjcarlos.github.io/tessera/components/template/) ou publique como [pacote de widgets](https://fgjcarlos.github.io/tessera/guides/widget-package/).

## Seu primeiro widget

1. Arraste um nó **stat** para o fluxo e crie uma **página** nas configurações dele.
2. Conecte qualquer número, por exemplo um inject que se repete a cada segundo.
3. Faça o deploy e abra `http://localhost:1880/tessera`.

[Primeiros passos →](https://fgjcarlos.github.io/tessera/getting-started/)

## Para agentes de IA

O servidor [`@fgjcarlos/tessera-mcp`](https://fgjcarlos.github.io/tessera/guides/ai-agent/) permite que o Claude Code, o Claude Desktop ou qualquer cliente MCP crie páginas no seu Node-RED:

```bash
claude mcp add tessera --env TESSERA_NODE_RED_URL=http://127.0.0.1:1880 -- npx -y @fgjcarlos/tessera-mcp
```

Para qualquer outro agente: [`llms-full.txt`](https://fgjcarlos.github.io/tessera/llms-full.txt) (toda a documentação em texto) e [`catalog.json`](https://fgjcarlos.github.io/tessera/catalog.json) (todos os nós, chaves e valores padrão; o seu dashboard serve o dele em `/tessera/catalog.json`).

## Contribuir

Relatos de bugs, ideias e novos widgets são bem-vindos: comece pelo [CONTRIBUTING.md](../CONTRIBUTING.md) e indique o [AGENTS.md](../AGENTS.md) aos agentes de IA. Issues e PRs em português também são bem-vindos. Se o Tessera for útil para você, uma estrela ajuda outras pessoas a encontrá-lo.

[Reportar um bug](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) · [Sugerir uma melhoria](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

## Licença

[Apache-2.0](../LICENSE). Ícones do [Lucide](https://lucide.dev) (ISC).
