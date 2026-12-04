<script>
  // The editor's centre pane (#114). U1: a read-only render of the draft with the real synoptic widget, so what you see
  // is what the dashboard draws. U2 replaces this file with the editing canvas (select, move, resize, pan/zoom); the
  // contract to keep is the props: `diagram` (the draft's, reactive) and `id` (the widget's).
  import Widget from '../../widgets/Widget.svelte';

  let { diagram, id } = $props();
  // another id than the page's widget: its SVG ids (hatch patterns) must not clash while both are in the document
  const w = $derived({ id: `${id}-edit`, type: 'synoptic', props: { diagram, label: '' }, state: { tags: {} } });
</script>

<!-- inert: nothing here is clickable yet (commands stay read-only while editing, S8) -->
<div class="stage" inert>
  <Widget {w} />
</div>

<style>
  .stage {
    position: relative;
    height: 100%;
    padding: 16px;
  }
</style>
