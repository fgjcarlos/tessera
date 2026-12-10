<div align="center">

# Tessera

**Diseña pantallas de máquina directamente en Node-RED.**

Monta un panel de operador con datos en vivo y conecta sus widgets como nodos normales de Node-RED. El mismo flow puede servir la pantalla de la máquina y la tablet de mantenimiento en la red local.

[Probar el panel en vivo](https://fgjcarlos.github.io/tessera/#try-the-panel) · [Instalar Tessera](https://fgjcarlos.github.io/tessera/getting-started/) · [Ver el constructor visual](https://fgjcarlos.github.io/tessera/builder/)

[English](../README.md) · **Español** · [Português](README.pt.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../.github/assets/screenshot-dark.png">
  <img alt="Un panel de Tessera: indicadores, gauge, gráfica en tiempo real, interruptores, slider y botón" src="../.github/assets/screenshot-light.png" width="860">
</picture>

</div>

## Por qué Tessera

- **Constructor visual.** Arrastra widgets y plantillas de página sobre el panel real, redimensiónalos y configúralos; se convierten en nodos de Node-RED listos para cablear.
- **Layouts para pantallas reales.** Siete layouts de página con regiones redimensionables, ajuste a pantalla para HMI, navegación con barra superior o sidebar y un modo kiosco a pantalla completa para pantallas fijas.
- **Se ve bien desde el primer momento.** Temas claro y oscuro, tipografía limpia y espaciado cuidado. Sin escribir CSS.
- **Un único contrato de mensajes.** `msg.payload` fija el valor y `msg.ui` cambia cualquier propiedad en tiempo de ejecución, igual en todos los widgets.
- **Valores por nombre.** Un nodo `tessera-tags` guarda muchos valores del PLC; los widgets se enlazan a una etiqueta en lugar de a un cable y muestran “No data” cuando una fuente deja de enviar.
- **Alarmas sobre tags.** Un nodo `tessera-alarm-rules` activa y normaliza alarmas a partir del valor de las etiquetas (límite, banda muerta, retardo, prioridad) y avisa a tu flujo de cada cambio, sin cables.
- **Historial de tags.** Un nodo `tessera-history` registra el valor de las etiquetas a lo largo del tiempo (al cambiar o cada cierto intervalo) en un almacén integrado en disco, con retención y tope de tamaño, o en uno que añada un paquete de extensión.
- **Reconexión de pantallas.** Al conectarse al servidor en marcha, el navegador recibe los valores y el histórico de gráficas que conserva en memoria.
- **Descarga inicial pequeña.** El JavaScript y el CSS iniciales tienen un límite de 50 KiB con gzip. El navegador prioriza los tipos de widget visibles y precarga los de otras páginas cuando queda libre. El constructor se carga al editar.
- **Más de 2.400 iconos** de [Lucide](https://lucide.dev/icons), cargados bajo demanda.

> [!NOTE]
> Tessera está en desarrollo temprano (v0.x). Puede haber cambios incompatibles hasta la 1.0.

## Instalación

Desde el directorio de usuario de Node-RED (normalmente `~/.node-red`):

```bash
npm install @fgjcarlos/node-red-tessera
```

O busca `@fgjcarlos/node-red-tessera` en **Manage palette → Install** de Node-RED. Aparecerá la categoría **tessera** en la paleta y un flujo de demo en **Import → Examples**. ¿No necesitas todos los widgets? Desactiva grupos enteros (gráficas, datos, entradas…) en **Manage palette** para tener la paleta más limpia ([cómo](https://fgjcarlos.github.io/tessera/getting-started/#choose-whats-in-your-palette)).

## Primeros pasos

**Para verlo funcionando:** importa **Menú → Import → Examples → @fgjcarlos/node-red-tessera → tessera-demo**, despliega y abre `http://localhost:1880/tessera`. Simula una pequeña planta: valores en vivo, una gráfica, controles, una tabla de lotes, una página de producción con notificaciones y una página de turno con gráficas de barras y tarta, una lista de alarmas y un template, y una página de medios y formularios con un formulario rellenado de antemano, una imagen, una cámara y una página incrustada (todo lo sirve el propio flujo, así que funciona sin conexión).

**Desde cero:**

1. Arrastra un nodo **stat** al flujo y crea una **página** desde su configuración.
2. Conéctale cualquier número, por ejemplo un inject que se repita cada segundo.
3. Despliega y abre `http://localhost:1880/tessera`.

## Constructor visual

En el editor de Node-RED, abre la pestaña **Tessera** de la barra lateral y pulsa **Edit layout**. Tu panel se abre con datos en vivo: arrastra widgets o plantillas de página completas desde la paleta, colócalos, ajusta sus propiedades en el inspector y pulsa **Apply**. Los widgets nuevos aparecen en un flow *Tessera UI*, con un grupo por página, listos para cablear. Todo son ediciones normales de Node-RED, que se pueden deshacer. [Leer la guía →](https://fgjcarlos.github.io/tessera/builder/) (en inglés)

<img alt="El constructor visual de Tessera: arrastrar un widget Stat desde la paleta a la página, renombrarlo en el inspector, cambiar el color de acento en los ajustes del panel y aplicar" src="../.github/assets/builder.gif" width="860">

## HMI

Tessera también dibuja pantallas de proceso: un sinóptico en vivo, tarjetas de equipo con su faceplate, alarmas y tendencias, todo enlazado por tag. La animación es el ejemplo de **planta de tratamiento de agua**: pulsa una línea, abre el faceplate de una bomba, detenla y arráncala. Es una de las tres aplicaciones completas, junto con una captura de cada ejemplo, en la [guía de ejemplos](https://fgjcarlos.github.io/tessera/guides/examples/) (en inglés).

<img alt="El ejemplo de la planta de tratamiento de agua: una vista general de la planta, un clic en la línea 1, el faceplate de una bomba con Stop y Start, y vuelta a la vista general" src="https://raw.githubusercontent.com/fgjcarlos/tessera/main/.github/assets/water-treatment.gif" width="860">

## Componentes

| | |
|---|---|
| [Stat](https://fgjcarlos.github.io/tessera/components/stat/) | Valor con unidad, umbrales y sparkline |
| [Text](https://fgjcarlos.github.io/tessera/components/text/) | Texto o valor con formato, color según estado, Markdown opcional |
| [Status](https://fgjcarlos.github.io/tessera/components/status/) | Estado de un equipo como LED, píldora o tarjeta; parpadeo para alarmas |
| [Progress](https://fgjcarlos.github.io/tessera/components/progress/) | Barra de progreso o nivel de depósito vertical, con límites |
| [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) | Indicador radial con zonas de aviso y alarma |
| [Chart](https://fgjcarlos.github.io/tessera/components/chart/) | Gráfica de líneas en tiempo real con varias series |
| [Bar chart](https://fgjcarlos.github.io/tessera/components/bar/) | Compara valores por categoría: agrupadas o apiladas, verticales u horizontales |
| [Pie chart](https://fgjcarlos.github.io/tessera/components/pie/) | Partes de un total, como dónut con el total o como tarta |
| [State timeline](https://fgjcarlos.github.io/tessera/components/state-timeline/) | Marcha, espera, paro y fallo durante el turno: una fila de bandas de color por máquina, con duraciones y totales |
| [Table](https://fgjcarlos.github.io/tessera/components/table/) | Filas con ordenación, búsqueda, badges y clic en fila; modo añadir |
| [Alarm list](https://fgjcarlos.github.io/tessera/components/alarms/) | Alarmas activas por severidad, reconocer una o todas, histórico |
| [Button](https://fgjcarlos.github.io/tessera/components/button/) | 4 estilos × 5 colores × 4 tamaños, iconos y confirmación |
| [Switch](https://fgjcarlos.github.io/tessera/components/switch/) | Interruptor sincronizado entre navegadores |
| [Slider](https://fgjcarlos.github.io/tessera/components/slider/) | Valor numérico que se envía al soltar |
| [Segmented](https://fgjcarlos.github.io/tessera/components/segmented/) | De 2 a 6 opciones como grupo de botones (Auto / Manual / Off) |
| [Color](https://fgjcarlos.github.io/tessera/components/color/) | Color de una paleta o del selector libre, enviado como `#rrggbb` |
| [Dropdown](https://fgjcarlos.github.io/tessera/components/dropdown/) | Elegir un valor de una lista; búsqueda, teclado, opciones en tiempo de ejecución |
| [Input](https://fgjcarlos.github.io/tessera/components/input/) | Campo de texto, número o contraseña con validación |
| [Form](https://fgjcarlos.github.io/tessera/components/form/) | Varios campos enviados juntos, con validación |
| [Date / time](https://fgjcarlos.github.io/tessera/components/datetime/) | Elige una fecha, una hora, ambas o un rango de fechas |
| [Image](https://fgjcarlos.github.io/tessera/components/image/) | Una imagen desde una URL (que se refresca) o enviada por el flow |
| [Camera](https://fgjcarlos.github.io/tessera/components/camera/) | Streams MJPEG, HLS o de vídeo que se reconectan solos |
| [Embed](https://fgjcarlos.github.io/tessera/components/embed/) | Otra página web, en un marco aislado |
| [Template](https://fgjcarlos.github.io/tessera/components/template/) | Tu propio componente en HTML, CSS y JavaScript, o en Svelte |
| [Notification](https://fgjcarlos.github.io/tessera/components/notification/) | Avisos (toasts) y diálogos de confirmación, para todos o un navegador |

¿Necesitas otra cosa? Escríbela en un [Template](https://fgjcarlos.github.io/tessera/components/template/) o publícala como [paquete de widgets](https://fgjcarlos.github.io/tessera/guides/widget-package/), con su propio nodo y entrada en la paleta. Todas las propiedades y ejemplos están en la [documentación](https://fgjcarlos.github.io/tessera) (en inglés).

## Para agentes de IA

Los agentes pueden crear dashboards de Tessera con cualquier servidor MCP de Node-RED: son nodos normales. Dales [`llms-full.txt`](https://fgjcarlos.github.io/tessera/llms-full.txt) (toda la documentación en texto) y [`catalog.json`](https://fgjcarlos.github.io/tessera/catalog.json) (tipos de nodo, claves de configuración, valores por defecto, layouts y plantillas). Un dashboard en marcha sirve el catálogo de la versión instalada en `/tessera/catalog.json`.

## Contribuir

Toda ayuda es bienvenida, desde reportar un fallo hasta crear un widget nuevo. Empieza por [CONTRIBUTING.md](../CONTRIBUTING.md). Si usas un agente de IA para programar, indícale que lea [AGENTS.md](../AGENTS.md). Puedes escribir issues y PRs en español.

[Reportar un fallo](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) · [Proponer una mejora](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

## Licencia

[Apache-2.0](../LICENSE). Iconos de [Lucide](https://lucide.dev) (ISC).
