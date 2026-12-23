<script>
  // Builder only (#100): edits a text prop of a widget in place (its title, a text, a button caption). It sits over
  // the widget's own element for that prop (the one marked `data-inline="<prop>"`, hidden meanwhile) and copies its
  // font, so the text doesn't jump; with no such element (an empty title) it sits at the top left of the tile.
  // contenteditable, plain text only. Enter or blur saves through setField (one undo step), Esc cancels.
  import { onMount, onDestroy } from 'svelte';
  import { commitInline, stopInline, fieldValue } from '../lib/layout.svelte.js';
  import { cleanText } from '../lib/inline.js';
  import { t } from '../lib/i18n.js';

  let { w, prop } = $props();
  let el;
  let target = null; // the widget's own element for the prop, hidden while editing
  let done = false;

  const save = () => {
    if (done) return;
    done = true;
    commitInline(w, prop, el.textContent);
  };
  const cancel = () => {
    done = true;
    stopInline();
  };

  onMount(() => {
    const cell = el.parentElement;
    target = cell.querySelector(`[data-inline="${prop}"]`);
    let left = 14;
    if (target) {
      const c = cell.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      const cs = getComputedStyle(target);
      left = r.left - c.left;
      Object.assign(el.style, {
        top: `${r.top - c.top}px`,
        minWidth: `${r.width}px`,
        fontFamily: cs.fontFamily,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        letterSpacing: cs.letterSpacing,
        lineHeight: cs.lineHeight,
        textAlign: cs.textAlign,
        color: cs.color,
      });
      target.style.visibility = 'hidden';
    }
    el.style.left = `${left}px`;
    el.style.maxWidth = `calc(100% - ${left + 6}px)`;
    el.textContent = String(fieldValue(w, prop) ?? '');
    el.focus();
    getSelection().selectAllChildren(el);
  });

  onDestroy(() => {
    if (target) target.style.visibility = '';
    if (!done) stopInline(); // the widget went away mid-edit
  });

  function onkeydown(e) {
    e.stopPropagation(); // the toolbar's shortcuts (Delete, arrows, Ctrl+C/V, Esc…) are not for the caret
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  }

  // Plain text only: no formatting, no rich paste or drop, no line breaks (a soft keyboard's Enter arrives here).
  function onbeforeinput(e) {
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      e.preventDefault();
      save();
    } else if (e.inputType.startsWith('format')) e.preventDefault();
  }
  function onpaste(e) {
    e.preventDefault();
    document.execCommand('insertText', false, cleanText(e.clipboardData?.getData('text/plain') ?? ''));
  }
</script>

<!-- the pointer is captured before the move layer of another widget sees it (it prevents the blur) -->
<svelte:window onpointerdowncapture={(e) => !el?.contains(e.target) && save()} />

<div
  bind:this={el}
  class="v-inline"
  contenteditable="true"
  role="textbox"
  tabindex="0"
  aria-label={t('Edit the text')}
  aria-multiline="false"
  spellcheck="false"
  data-placeholder={prop}
  {onkeydown}
  {onbeforeinput}
  {onpaste}
  ondrop={(e) => e.preventDefault()}
  onblur={save}
></div>

<style>
  .v-inline {
    position: absolute;
    top: 10px;
    z-index: 6;
    box-sizing: border-box;
    width: max-content;
    max-height: calc(100% - 12px);
    padding: 1px 4px;
    margin: -1px -4px;
    overflow: auto;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    color: var(--fg);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    cursor: text;
    /* a ring in the tile's color keeps the accent outline visible over an accent-colored button */
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    box-shadow: 0 0 0 2px var(--surface);
  }
  .v-inline:empty::before {
    content: attr(data-placeholder);
    color: var(--faint);
  }
</style>
