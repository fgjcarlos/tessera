// #479: the controls that can wait for the value. The state of any other widget (an extension's) may have its own `order`.
export const WAITERS = ['switch', 'slider', 'segmented', 'dropdown', 'input'];

/** What became of the last order of a control: { value, state: 'waiting' | 'unconfirmed' }, or undefined. */
export const orderOf = (w) => (WAITERS.includes(w.type) ? w.state?.order : undefined);
