// #479: the controls that can wait for the value. The state of any other widget (an extension's) may have its own `order`.
export const WAITERS = ['switch', 'slider', 'segmented', 'dropdown', 'input'];

/** What became of the last order of a control, or of the Start or Stop of an equipment card: { value, state: 'waiting' | 'unconfirmed' }, or undefined. */
export const orderOf = (w) =>
  w.type === 'equipment' ? w.state?.orders?.command : WAITERS.includes(w.type) ? w.state?.order : undefined;
