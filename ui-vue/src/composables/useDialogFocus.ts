import { nextTick, onMounted, onUnmounted, type Ref } from 'vue';

// Modal popups: focus their main control on open and give the focus back on close.
export function useDialogFocus(control: Ref<HTMLElement | null>) {
  let previous: Element | null = null;
  onMounted(() => {
    previous = document.activeElement;
    control.value?.focus();
  });
  onUnmounted(() => {
    const target = previous;
    // Wait until App.vue has lifted `inert` from the background, or focus() is ignored.
    void nextTick(() => {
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
