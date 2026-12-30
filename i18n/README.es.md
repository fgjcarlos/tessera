<div align="center">

# Tessera

**Dashboards de Node-RED que parecen un HMI de verdad.**

Arrastra, suelta y despliega. Cada widget es un nodo de Node-RED.

[**Pruébalo en el navegador**](https://fgjcarlos.github.io/tessera/#try-the-panel) · [Instalar](https://fgjcarlos.github.io/tessera/getting-started/) · [Componentes](#componentes) · [Ejemplos](https://fgjcarlos.github.io/tessera/guides/examples/) · [Documentación](https://fgjcarlos.github.io/tessera/) (en inglés)

[English](../README.md) · **Español** · [Português](README.pt.md)

<img alt="Una planta de tratamiento de agua en Tessera: el operador abre la línea 1, la bomba de alimentación falla y se pone en rojo con una alarma, el operador la reconoce y vuelve a la vista general" src="../.github/assets/water-treatment.gif" width="860">

</div>

```bash
cd ~/.node-red && npm install @fgjcarlos/node-red-tessera
```

Reinicia Node-RED e importa **Examples → tessera-demo**. También puedes instalarlo desde **Manage palette**, sin terminal.

> [!NOTE]
> Tessera está en desarrollo temprano (v0.x). Puede haber cambios incompatibles hasta la 1.0. Es un dashboard, no un SCADA completo ni un sistema validado: [qué no es Tessera](https://fgjcarlos.github.io/tessera/what-tessera-is-not/).

## Constrúyelo arrastrando, con datos en vivo

Abre la pestaña **Tessera** en la barra lateral de Node-RED y pulsa **Edit layout**. Arrastra un widget, o un tag del PLC directamente desde la lista, sobre tu página real. Cámbiale el nombre, elige el color de acento y pulsa **Apply & deploy**: ya está en marcha, y es un nodo normal de tu flow que puedes cablear, agrupar y deshacer. [Ver el constructor visual →](https://fgjcarlos.github.io/tessera/builder/)

<img alt="El constructor visual de Tessera: arrastrar el tag Tank/Level a la página, renombrar el widget nuevo, cambiar el color de acento, desplegar, y el widget muestra su valor en vivo" src="../.github/assets/builder.gif" width="860">

## Dibuja tu planta, no solo tarjetas

- **Sinópticos en vivo.** Los depósitos se llenan, las bombas giran y el agua circula. Usa la biblioteca de símbolos o [importa tu propio SVG](https://fgjcarlos.github.io/tessera/guides/svg-import/).
- **Tarjetas de equipo con faceplate.** Una bomba, válvula o depósito con sus señales, límites, tendencia, marcha y paro.
- **Diez tanques iguales, una página.** [Constrúyela una vez](https://fgjcarlos.github.io/tessera/guides/identical-machines/) y cada tanque tiene la suya, con sus tags, valores y alarmas.
- **Alarmas a partir de tus tags.** Límites, banda muerta, retardo y prioridad en [un solo nodo](https://fgjcarlos.github.io/tessera/guides/alarm-rules/), con una lista para reconocerlas y aplazarlas, y [las cifras](https://fgjcarlos.github.io/tessera/guides/alarm-figures/) que dicen cuáles saltan demasiado.
- **Histórico en disco.** [Registra tags](https://fgjcarlos.github.io/tessera/guides/tag-history/) y represéntalos en gráficas con líneas de límite, dos ejes y zoom, sin montar una base de datos.
- **Qué pasó durante el turno.** [Repítelo](https://fgjcarlos.github.io/tessera/guides/shift-replay/) en el sinóptico y las gráficas, o recíbelo [en PDF](https://fgjcarlos.github.io/tessera/guides/shift-report/) cuando termine.

El paquete trae tres aplicaciones completas, listas para importar:

<table>
  <tr>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#water-treatment"><img alt="Tratamiento de agua" src="../docs/public/img/examples/water-treatment.jpg"></a><br><b>Tratamiento de agua</b><br>Dos líneas, bombas, filtros y averías</td>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#aquaculture-ras-farm"><img alt="Granja acuícola RAS" src="../docs/public/img/examples/aquaculture-ras-farm.jpg"></a><br><b>Granja acuícola RAS</b><br>Tanques, oxígeno y alimentación</td>
    <td width="33%" valign="top"><a href="https://fgjcarlos.github.io/tessera/guides/examples/#packaging-line"><img alt="Línea de envasado" src="../docs/public/img/examples/packaging-line.jpg"></a><br><b>Línea de envasado</b><br>OEE, paros y sus motivos</td>
  </tr>
</table>

[Ver todos los ejemplos →](https://fgjcarlos.github.io/tessera/guides/examples/)

## Tráete tu Dashboard 1 o 2

**node-red-dashboard** ya no tiene mantenimiento. Un comando convierte tu flow exportado en el mismo flow con nodos de Tessera. Tu lógica y tus cables se quedan como estaban, y un informe indica lo que no ha podido convertir.

```bash
npx --package @fgjcarlos/node-red-tessera tessera-flows-convert flows.json --out tessera-flows.json --report report.md
```

<img alt="El mismo flow de demo, en paralelo: a la izquierda en Dashboard 1 y a la derecha en Tessera" src="../docs/public/img/home/migration.jpg" width="860">

<sub>La demo de Dashboard 1, convertida y después ordenada en el constructor. Las dos usan la misma planta simulada.</sub>

[Convertir un flow](https://fgjcarlos.github.io/tessera/guides/convert-dashboard-flow/) · [Migrar desde Dashboard 1](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-1/) · [Migrar desde Dashboard 2](https://fgjcarlos.github.io/tessera/guides/migrate-from-dashboard-2/)

## Un flow, todas las pantallas, sin nube

La pantalla de la pared, la tablet de mantenimiento y tu móvil abren la misma dirección en tu red. Incluye temas claro y oscuro, modo kiosco y diseños para móvil y tablet. No se carga nada de internet y la página arranca con menos de 50 KB de código.

<img alt="El ejemplo de tratamiento de agua en una pantalla de pared, una tablet con el tema claro y un móvil" src="../docs/public/img/home/devices.jpg" width="860">

## Componentes

| | |
|---|---|
| **Indicadores** | [Stat](https://fgjcarlos.github.io/tessera/components/stat/) · [Text](https://fgjcarlos.github.io/tessera/components/text/) · [Status](https://fgjcarlos.github.io/tessera/components/status/) · [Progress](https://fgjcarlos.github.io/tessera/components/progress/) · [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) |
| **Gráficas** | [Chart](https://fgjcarlos.github.io/tessera/components/chart/) · [Bar chart](https://fgjcarlos.github.io/tessera/components/bar/) · [Pie chart](https://fgjcarlos.github.io/tessera/components/pie/) · [State timeline](https://fgjcarlos.github.io/tessera/components/state-timeline/) |
| **HMI** | [Synoptic](https://fgjcarlos.github.io/tessera/components/synoptic/) · [Equipment](https://fgjcarlos.github.io/tessera/components/equipment/) · [Symbols](https://fgjcarlos.github.io/tessera/components/symbols/) |
| **Datos** | [Table](https://fgjcarlos.github.io/tessera/components/table/) · [Alarm list](https://fgjcarlos.github.io/tessera/components/alarms/) |
| **Controles** | [Button](https://fgjcarlos.github.io/tessera/components/button/) · [Switch](https://fgjcarlos.github.io/tessera/components/switch/) · [Slider](https://fgjcarlos.github.io/tessera/components/slider/) · [Segmented](https://fgjcarlos.github.io/tessera/components/segmented/) · [Color](https://fgjcarlos.github.io/tessera/components/color/) |
| **Entradas** | [Dropdown](https://fgjcarlos.github.io/tessera/components/dropdown/) · [Input](https://fgjcarlos.github.io/tessera/components/input/) · [Date / time](https://fgjcarlos.github.io/tessera/components/datetime/) · [File upload](https://fgjcarlos.github.io/tessera/components/file-input/) · [Form](https://fgjcarlos.github.io/tessera/components/form/) |
| **Medios** | [Image](https://fgjcarlos.github.io/tessera/components/image/) · [Camera](https://fgjcarlos.github.io/tessera/components/camera/) · [Embed](https://fgjcarlos.github.io/tessera/components/embed/) |
| **Avisos** | [Notification](https://fgjcarlos.github.io/tessera/components/notification/) · [Audio](https://fgjcarlos.github.io/tessera/components/audio/) |
| **Diseño y a medida** | [Section](https://fgjcarlos.github.io/tessera/components/section/) · [Template](https://fgjcarlos.github.io/tessera/components/template/) |

Todos hablan igual: `msg.payload` fija el valor y `msg.ui` cambia cualquier propiedad. ¿Falta algo? Escríbelo en un [Template](https://fgjcarlos.github.io/tessera/components/template/) o publícalo como [paquete de widgets](https://fgjcarlos.github.io/tessera/guides/widget-package/).

## Tu primer widget

1. Arrastra un nodo **stat** al flow y crea una **página** desde su configuración.
2. Conéctale cualquier número, por ejemplo un inject que se repita cada segundo.
3. Despliega y abre `http://localhost:1880/tessera`.

[Primeros pasos →](https://fgjcarlos.github.io/tessera/getting-started/)

## Para agentes de IA

El servidor [`@fgjcarlos/tessera-mcp`](https://fgjcarlos.github.io/tessera/guides/ai-agent/) permite que Claude Code, Claude Desktop o cualquier cliente MCP cree páginas en tu Node-RED:

```bash
claude mcp add tessera --env TESSERA_NODE_RED_URL=http://127.0.0.1:1880 -- npx -y @fgjcarlos/tessera-mcp
```

Para cualquier otro agente: [`llms-full.txt`](https://fgjcarlos.github.io/tessera/llms-full.txt) (toda la documentación en texto) y [`catalog.json`](https://fgjcarlos.github.io/tessera/catalog.json) (todos los nodos, claves y valores por defecto; tu dashboard sirve el suyo en `/tessera/catalog.json`).

## Contribuir

Los avisos de fallos, las ideas y los widgets nuevos son bienvenidos: empieza por [CONTRIBUTING.md](../CONTRIBUTING.md) e indica a los agentes de IA que lean [AGENTS.md](../AGENTS.md). Puedes escribir issues y PRs en español. Si Tessera te resulta útil, una estrella ayuda a que otros lo encuentren.

[Reportar un fallo](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) · [Proponer una mejora](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

## Licencia

[Apache-2.0](../LICENSE). Iconos de [Lucide](https://lucide.dev) (ISC).
