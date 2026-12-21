<script lang="ts">
  import { onMount } from 'svelte'
  import logoUrl from '../../../logo.svg?url'
  import WindowControls from './WindowControls.svelte'
  import { isMacTitleBar, watchTitleBarColors } from './titleBar'

  const mac = isMacTitleBar()
  let bar = $state<HTMLElement | null>(null)

  onMount(() => watchTitleBarColors(() => bar))
</script>

<header
  bind:this={bar}
  class="titlebar bg-base-200 text-base-content"
  class:mac
  data-testid="titlebar"
>
  <img class="titlebar-logo" src={logoUrl} alt="p2p.kiwi" />
  <WindowControls />
</header>

<style>
  .titlebar {
    display: flex;
    height: 40px;
    flex: none;
    align-items: center;
    padding-left: max(0.75rem, env(titlebar-area-x, 0px));
    user-select: none;
    -webkit-app-region: drag;
  }
  .titlebar.mac {
    padding-left: 5rem;
    padding-right: 0.75rem;
  }
  .titlebar-logo {
    width: 22px;
    height: 22px;
    display: block;
    pointer-events: none;
  }
</style>
