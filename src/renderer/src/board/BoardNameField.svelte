<script lang="ts">
  let {
    value,
    label,
    compact = false,
    onCommit,
  }: {
    value: string
    label: string
    compact?: boolean
    onCommit: (next: string) => void
  } = $props()

  let draft = $state('')
  let focused = $state(false)

  $effect(() => {
    if (!focused) draft = value
  })

  const commit = (nextValue = draft): void => {
    focused = false
    const next = nextValue.trim()
    if (!next) {
      draft = value
      return
    }
    onCommit(next)
    draft = next
  }
</script>

<label class="input {compact ? 'input-sm' : ''} w-full">
  <i class="fa-solid fa-pen text-xs opacity-40"></i>
  <input
    class="font-semibold"
    bind:value={draft}
    maxlength="80"
    aria-label={label}
    title={label}
    onfocus={() => (focused = true)}
    onblur={(evt) => commit(evt.currentTarget.value)}
    onkeydown={(evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault()
        evt.currentTarget.blur()
      }
      if (evt.key === 'Escape') {
        draft = value
        evt.currentTarget.value = value
        evt.currentTarget.blur()
      }
    }}
  />
</label>
