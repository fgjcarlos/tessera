<div align="center">

# Tessera

**Dashboards bonitos e rápidos para Node-RED.**

[Documentação e componentes ao vivo](https://fgjcarlos.github.io/tessera) ·
[Reportar um bug](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) ·
[Sugerir uma melhoria](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

[English](README.md) · [Español](README.es.md) · **Português**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/screenshot-dark.png">
  <img alt="Um painel Tessera: indicadores, gauge, gráfico em tempo real, interruptores, slider e botão" src=".github/assets/screenshot-light.png" width="860">
</picture>

</div>

## Por que Tessera

- **Bonito desde o início.** Temas claro e escuro, tipografia limpa e espaçamento cuidadoso. Sem precisar de CSS.
- **Um único contrato de mensagens.** `msg.payload` define o valor e `msg.ui` altera qualquer propriedade em tempo de execução, da mesma forma em todos os widgets.
- **O estado fica no servidor.** Um navegador novo vê na hora os valores atuais e o histórico dos gráficos.
- **Leve e rápido.** Cerca de 50 KB compactados (Svelte 5 + uPlot), fluido em tablets no chão de fábrica.
- **Mais de 2.400 ícones** do [Lucide](https://lucide.dev/icons), carregados sob demanda.

> [!NOTE]
> Tessera está em desenvolvimento inicial (v0.x) e **ainda não foi publicado no npm**. Até a primeira versão, instale a partir do código-fonte (veja [CONTRIBUTING.md](CONTRIBUTING.md#run-it-locally)). Podem ocorrer mudanças incompatíveis até a versão 1.0.

## Instalação

No diretório de usuário do Node-RED (normalmente `~/.node-red`):

```bash
npm install @fgjcarlos/node-red-tessera
```

Reinicie o Node-RED e a categoria **tessera** aparecerá na paleta.

## Primeiros passos

1. Arraste um nó **stat** para o fluxo e crie uma **página** nas configurações dele.
2. Conecte qualquer número, por exemplo um inject que se repete a cada segundo.
3. Faça o deploy e abra `http://localhost:1880/tessera`.

<img alt="Tessera em ação" src=".github/assets/demo.gif" width="860">

## Componentes

| | |
|---|---|
| [Stat](https://fgjcarlos.github.io/tessera/components/stat/) | Valor com unidade, limites e sparkline |
| [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) | Indicador radial com zonas de aviso e alarme |
| [Chart](https://fgjcarlos.github.io/tessera/components/chart/) | Gráfico de linhas em tempo real com várias séries |
| [Button](https://fgjcarlos.github.io/tessera/components/button/) | 4 estilos × 5 cores × 4 tamanhos, ícones e confirmação |
| [Switch](https://fgjcarlos.github.io/tessera/components/switch/) | Interruptor sincronizado entre navegadores |
| [Slider](https://fgjcarlos.github.io/tessera/components/slider/) | Valor numérico enviado ao soltar |

Em breve: tabela, notificações, formulários e componentes personalizados. Todas as propriedades e exemplos estão na [documentação](https://fgjcarlos.github.io/tessera) (em inglês).

## Contribuir

Contribuições são bem-vindas, de relatos de bugs a novos widgets. Comece pelo [CONTRIBUTING.md](CONTRIBUTING.md). Se você usa um agente de IA para programar, indique o [AGENTS.md](AGENTS.md). Issues e PRs em português também são bem-vindos.

## Licença

[Apache-2.0](LICENSE). Ícones do [Lucide](https://lucide.dev) (ISC).
