// What the dashboard loads: it mounts the component and passes it every change. `npm run build` bundles it, with Svelte,
// in client/__name__.js.
import { mount as mountComponent, unmount } from 'svelte';
import Widget from './Widget.svelte';
import type { Context, Props, State } from './types';

export default function mount(el: HTMLElement, ctx: Context) {
  const view = $state({ props: ctx.props, state: ctx.state });
  const component = mountComponent(Widget, { target: el, props: { view, emit: ctx.emit } });
  return {
    message: (state: State | null) => void (view.state = state),
    props: (props: Props) => void (view.props = props),
    destroy: () => void unmount(component),
  };
}
