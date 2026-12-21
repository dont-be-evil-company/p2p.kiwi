<script lang="ts">
  import { onMount } from 'svelte'
  import { L } from './translations'

  const customControls =
    typeof window !== 'undefined' && window.KiwiApi?.platform !== 'darwin'

  let maximized = $state(false)
  let closable = $state(true)

  onMount(() => {
    if (!customControls) return () => undefined
    void window.KiwiApi.getWindowState?.().then((state) => {
      if (!state) return
      maximized = state.maximized
      closable = state.closable
    })
    return (
      window.KiwiApi.onWindowState?.((state) => {
        maximized = state.maximized
        closable = state.closable
      }) ?? (() => undefined)
    )
  })

  const maximizeLabel = $derived(maximized ? L.restore_window() : L.maximize_window())
</script>

{#if customControls}
  <div class="window-controls">
    <button
      type="button"
      class="window-control"
      aria-label={maximizeLabel}
      title={maximizeLabel}
      onclick={() => void window.KiwiApi.toggleMaximizeWindow?.()}
    >
      {#if maximized}
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <rect x="3.5" y="1.5" width="7" height="7" fill="none" stroke="currentColor" />
          <rect x="1.5" y="3.5" width="7" height="7" fill="none" stroke="currentColor" />
        </svg>
      {:else}
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <rect x="1.5" y="1.5" width="9" height="9" fill="none" stroke="currentColor" />
        </svg>
      {/if}
    </button>
    <button
      type="button"
      class="window-control window-control-close"
      aria-label={L.close_window()}
      title={L.close_window()}
      disabled={!closable}
      onclick={() => void window.KiwiApi.closeWindow?.()}
    >
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2 2l8 8M10 2L2 10" fill="none" stroke="currentColor" stroke-width="1.2" />
      </svg>
    </button>
  </div>
{/if}

<style>
  .window-controls {
    display: flex;
    align-items: stretch;
    height: 40px;
    margin-left: auto;
    -webkit-app-region: no-drag;
  }
  .window-control {
    width: 46px;
    border: 0;
    background: transparent;
    color: inherit;
    display: grid;
    place-items: center;
    cursor: default;
  }
  .window-control svg {
    width: 12px;
    height: 12px;
  }
  .window-control:hover:not(:disabled) {
    background: rgba(127, 127, 127, 0.18);
  }
  .window-control-close:hover:not(:disabled) {
    background: #c42b1c;
    color: #fff;
  }
  .window-control:disabled {
    opacity: 0.35;
  }
</style>
