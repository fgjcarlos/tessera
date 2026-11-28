<div align="center">

# Tessera

**Dashboards bonitos y rápidos para Node-RED.**

[Documentación y componentes en vivo](https://fgjcarlos.github.io/tessera) ·
[Reportar un fallo](https://github.com/fgjcarlos/tessera/issues/new?template=bug_report.yml) ·
[Proponer una mejora](https://github.com/fgjcarlos/tessera/issues/new?template=feature_request.yml)

[English](README.md) · **Español** · [Português](README.pt.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/screenshot-dark.png">
  <img alt="Un panel de Tessera: indicadores, gauge, gráfica en tiempo real, interruptores, slider y botón" src=".github/assets/screenshot-light.png" width="860">
</picture>

</div>

## Por qué Tessera

- **Se ve bien desde el primer momento.** Temas claro y oscuro, tipografía limpia y espaciado cuidado. Sin escribir CSS.
- **Un único contrato de mensajes.** `msg.payload` fija el valor y `msg.ui` cambia cualquier propiedad en tiempo de ejecución, igual en todos los widgets.
- **El estado vive en el servidor.** Un navegador nuevo ve al instante los valores actuales y el histórico de las gráficas.
- **Ligero y rápido.** Unos 50 KB comprimidos (Svelte 5 + uPlot), fluido en tablets de planta.
- **Más de 2.400 iconos** de [Lucide](https://lucide.dev/icons), cargados bajo demanda.

> [!NOTE]
> Tessera está en desarrollo temprano (v0.x) y **aún no está publicado en npm**. Hasta la primera versión, instálalo desde el código fuente (ver [CONTRIBUTING.md](CONTRIBUTING.md#run-it-locally)). Puede haber cambios incompatibles hasta la 1.0.

## Instalación

Desde el directorio de usuario de Node-RED (normalmente `~/.node-red`):

```bash
npm install @fgjcarlos/node-red-tessera
```

Reinicia Node-RED y aparecerá la categoría **tessera** en la paleta.

## Primeros pasos

1. Arrastra un nodo **stat** al flujo y crea una **página** desde su configuración.
2. Conéctale cualquier número, por ejemplo un inject que se repita cada segundo.
3. Despliega y abre `http://localhost:1880/tessera`.

<img alt="Tessera en acción" src=".github/assets/demo.gif" width="860">

## Componentes

| | |
|---|---|
| [Stat](https://fgjcarlos.github.io/tessera/components/stat/) | Valor con unidad, umbrales y sparkline |
| [Gauge](https://fgjcarlos.github.io/tessera/components/gauge/) | Indicador radial con zonas de aviso y alarma |
| [Chart](https://fgjcarlos.github.io/tessera/components/chart/) | Gráfica de líneas en tiempo real con varias series |
| [Button](https://fgjcarlos.github.io/tessera/components/button/) | 4 estilos × 5 colores × 4 tamaños, iconos y confirmación |
| [Switch](https://fgjcarlos.github.io/tessera/components/switch/) | Interruptor sincronizado entre navegadores |
| [Slider](https://fgjcarlos.github.io/tessera/components/slider/) | Valor numérico que se envía al soltar |

Próximamente: tabla, notificaciones, formularios y componentes propios. Todas las propiedades y ejemplos están en la [documentación](https://fgjcarlos.github.io/tessera) (en inglés).

## Contribuir

Toda ayuda es bienvenida, desde reportar un fallo hasta crear un widget nuevo. Empieza por [CONTRIBUTING.md](CONTRIBUTING.md). Si usas un agente de IA para programar, indícale que lea [AGENTS.md](AGENTS.md). Puedes escribir issues y PRs en español.

## Licencia

[Apache-2.0](LICENSE). Iconos de [Lucide](https://lucide.dev) (ISC).
