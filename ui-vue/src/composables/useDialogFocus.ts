import { nextTick, onMounted, onUnmounted, type Ref } from 'vue';

// Modal popups: focus their main control on open and give the focus back on close.
export function useDialogFocus(control: Ref<HTMLElement | null>) {
  let previous: Element | null = null;
  let dialog: HTMLElement | null = null;

  function wrapTab(event: KeyboardEvent) {
    if (event.key !== 'Tab' || event.defaultPrevented || !dialog) return;
    const controls = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:enabled, select:enabled')
    ).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first || !last) return;
    // `inert` excludes the game, but does not stop Tab from reaching browser chrome.
    if (document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  onMounted(() => {
    previous = document.activeElement;
    dialog = control.value?.closest('[role="dialog"]') ?? null;
    dialog?.addEventListener('keydown', wrapTab);
    control.value?.focus();
  });
  onUnmounted(() => {
    dialog?.removeEventListener('keydown', wrapTab);
    const target = previous;
    // Wait until App.vue has lifted `inert` from the background, or focus() is ignored.
    void nextTick(() => {
      if (document.activeElement !== document.body) return;
      if (target instanceof HTMLElement && target.isConnected && !target.closest('[inert]')) {
        target.focus();
      }
      // The old element is often gone or disabled by now (e.g. the Seer's form).
      if (document.activeElement === document.body) {
        // Focus the game itself: Tab goes on with its first control, but no control looks selected.
        document.querySelector<HTMLElement>('.werewolves-root')?.focus({ preventScroll: true });
      }
    });
  });
}
