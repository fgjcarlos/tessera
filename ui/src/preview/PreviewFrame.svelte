<script>
  // The page inside the device frame, with the device controls floating below it. The widgets are the live
  // ones (events reach the flow); there is no editing UI. `?device=<id>` picks the device (and, like in the
  // builder, it is remembered).
  import DeviceFrame from '../builder/DeviceFrame.svelte';
  import DeviceControls from '../shell/DeviceControls.svelte';
  import { setDevice } from '../builder/preview.svelte.js';

  let { children } = $props();
  const device = new URLSearchParams(location.search).get('device');
  if (device) setDevice(device);
</script>

<DeviceFrame>{@render children()}</DeviceFrame>
<!-- inline styles: a stylesheet of its own is one more request and one more entry in the entry's chunk list -->
<div style="height: 72px" aria-hidden="true"></div>
<div
  style="position: fixed; bottom: 16px; left: 50%; z-index: 30; transform: translateX(-50%); padding: 4px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); box-shadow: var(--shadow)"
>
  <DeviceControls />
</div>
