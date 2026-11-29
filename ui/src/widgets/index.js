import Button from './Button.svelte';
import Switch from './Switch.svelte';
import Slider from './Slider.svelte';
import Stat from './Stat.svelte';
import Gauge from './Gauge.svelte';
import Chart from './Chart.svelte';
import Text from './Text.svelte';
import Status from './Status.svelte';
import Progress from './Progress.svelte';
import Dropdown from './Dropdown.svelte';
import Input from './Input.svelte';
import Table from './Table.svelte';

export const registry = {
  button: Button,
  switch: Switch,
  slider: Slider,
  stat: Stat,
  gauge: Gauge,
  chart: Chart,
  text: Text,
  status: Status,
  progress: Progress,
  dropdown: Dropdown,
  input: Input,
  table: Table,
};
