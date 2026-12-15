import { onBeforeUnmount, onMounted, type Ref } from 'vue';

// Modal popups: focus their main button on open and give the focus back on close.
export function useDialogFocus(button: Ref<HTMLElement | null>) {
  let previous: Element | null = null;
  onMounted(() => {
    previous = document.activeElement;
    button.value?.focus();
  });
  onBeforeUnmount(() => {
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
  });
}
