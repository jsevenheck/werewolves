import { watch, type Ref } from 'vue';

/**
 * Drops a choice in a player list once that player is no longer on offer (left, died, or a revote
 * narrowed the candidates). The <select> would show it blank while it could still be submitted.
 */
export function useLiveSelection(
  selected: Ref<string>,
  options: Ref<ReadonlyArray<{ id: string }>>,
  { keep = [], onDrop }: { keep?: readonly string[]; onDrop?: () => void } = {}
) {
  watch(options, (players) => {
    const choice = selected.value;
    if (!choice || keep.includes(choice) || players.some((player) => player.id === choice)) return;
    selected.value = '';
    onDrop?.();
  });
}
