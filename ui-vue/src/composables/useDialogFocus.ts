import { nextTick, onMounted, onUnmounted, type Ref } from 'vue';

// Modal popups: focus their main button on open and give the focus back on close.
export function useDialogFocus(button: Ref<HTMLElement | null>) {
  let previous: Element | null = null;
  onMounted(() => {
    previous = document.activeElement;
    button.value?.focus();
  });
  onUnmounted(() => {
    const target = previous;
    // Wait until App.vue has lifted `inert` from the background, or focus() is ignored.
    void nextTick(() => {
      if (target instanceof HTMLElement && target.isConnected && !target.closest('[inert]')) {
        target.focus();
      }
    });
  });
}
