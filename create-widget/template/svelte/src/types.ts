/** What props() returns in the runtime. */
export interface Props {
  label: string;
  icon: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}

/** What setState() stores in the runtime. */
export interface State {
  value: number;
}

/** What the dashboard gives to the widget. */
export interface Context {
  root: ShadowRoot;
  props: Props;
  state: State | null;
  emit(event: string, value: unknown): void;
  send(payload: unknown): void;
}
