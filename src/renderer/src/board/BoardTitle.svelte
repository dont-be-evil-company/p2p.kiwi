<script lang="ts">
  import { L } from '../translations'
  import { boardState } from './boardState.svelte'
  import BoardNameField from './BoardNameField.svelte'

  let { compact = false }: { compact?: boolean } = $props()
</script>

<BoardNameField
  {compact}
  value={boardState.board?.title ?? ''}
  label={L.board_rename()}
  onCommit={(next) => boardState.rename(next)}
/>
