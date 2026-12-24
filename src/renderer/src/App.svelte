<script lang="ts">
  import Navigation from './Navigation.svelte'
  import Join from './Join.svelte'
  import Host from './Host.svelte'
  import Boards from './Boards.svelte'
  import Settings from './Settings.svelte'
  import About from './About.svelte'
  import Debug from './Debug.svelte'
  import Bonjour from './Bonjour.svelte'
  import ScreenPicker from './ScreenPicker.svelte'
  import Toast from './Toast.svelte'
  import ConfirmModal from './ConfirmModal.svelte'
  import SessionStage from './SessionStage.svelte'
  import IncomingCallNotice from './IncomingCallNotice.svelte'
  import UpdateBanner from './UpdateBanner.svelte'
  import TitleBar from './TitleBar.svelte'
  import { appState } from './appState.svelte'
  import { debugLog } from './debugLog.svelte'
  import { getDataFromKiwiUrl } from './Utils'
  import { sessionRoom as room } from './session/sessionStore.svelte'
  import { runKiwiCommand } from './board/commands'
  import { L } from './translations'
  import { onMount } from 'svelte'
  import type { TrayCursors, TrayMicrophone } from '../../shared/tray'

  let screenPicker: ScreenPicker | undefined = $state()
  let closedDrawerForCall = false

  const presenting = $derived(Boolean(room.isLive || room.sessionEndedReason))
  const showInvite = $derived(room.isCoordinator)
  const stageTitle = $derived(appState.isHosting ? L.hosting_a_session() : L.joined_a_session())

  $effect(() => {
    const liveBonjour = appState.sessionSource === 'bonjour' && room.isLive
    if (liveBonjour && !closedDrawerForCall) {
      closedDrawerForCall = true
      appState.bonjourVisible = false
    }
    if (!room.isLive || appState.sessionSource !== 'bonjour') closedDrawerForCall = false
  })

  onMount(() =>
    window.KiwiApi.onTrayAction((action) => {
      if (action === 'leave') {
        void room
          .leave()
          .catch((error: unknown) => {
            console.error(error)
          })
          .finally(() => {
            appState.resetSession()
          })
        return
      }
      if (action === 'toggle-microphone') {
        room.ToggleMicrophone()
        return
      }
      room.ToggleRemoteCursors(!room.cursorsEnabled)
    }),
  )

  $effect(() => {
    const inCall = appState.isHosting || appState.isWatching || room.isLive
    const microphone: TrayMicrophone =
      !inCall || !room.hasAudioInput ? 'unavailable' : room.microphoneActive ? 'live' : 'muted'
    const cursors: TrayCursors =
      !inCall || !room.isPresenter || !room.displayStreamActive || room.windowShare
        ? 'unavailable'
        : room.cursorsEnabled
          ? 'on'
          : 'off'
    window.KiwiApi.setTrayStatus({
      inCall,
      microphone,
      cursors,
      labels: {
        inCall: L.tray_in_call(),
        idle: L.tray_idle(),
        show: L.tray_show(),
        quit: L.tray_quit(),
        leave: L.tray_leave_call(),
        mute: L.tray_mute(),
        unmute: L.tray_unmute(),
        cursorsOn: L.tray_cursors_on(),
        cursorsOff: L.tray_cursors_off(),
      },
    })
  })

  onMount(async () => {
    window.KiwiApi.onSelectScreenShareSource((sources) =>
      screenPicker ? screenPicker.pick(sources) : Promise.resolve(null),
    )
    window.KiwiApi.onKiwiCommand?.((command) => {
      void runKiwiCommand(command.op, command.args)
        .then((value) => window.KiwiApi.kiwiCommandResult?.({ id: command.id, ok: true, value }))
        .catch((error: unknown) =>
          window.KiwiApi.kiwiCommandResult?.({
            id: command.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
    })
    const settings = await window.KiwiApi.getSettings()
    appState.debugLogsEnabled = settings.debugLogsEnabled
    appState.bonjourEnabled = settings.bonjourEnabled === true
    debugLog.setEnabled(settings.debugLogsEnabled)
    if (settings.debugLogsEnabled) debugLog.info('app', 'debug logs enabled')
  })

  window.onmessage = async (evt: MessageEvent): Promise<void> => {
    const { data } = evt
    if (data.type !== 'openKiwiURL') return
    const urlData = await getDataFromKiwiUrl(data.url)
    switch (urlData.type) {
      case 'host':
        appState.activeView = 'join'
        appState.participantUrl = data.url
        break
      case 'participant':
        if (!appState.isCoordinator) return
        appState.hostUrl = data.url
        break
    }
  }
</script>

<div class="app-shell">
  {#if !presenting}
    <TitleBar />
  {/if}
  <div class="drawer drawer-end">
    <input id="bonjour-drawer" type="checkbox" onchange={(evt)=>{
      appState.bonjourVisible = (evt.target as HTMLInputElement).checked
      }} class="drawer-toggle" checked={appState.bonjourVisible ? true : false} />
    <div class="drawer-content" class:is-session={presenting}>
      <UpdateBanner />
      {#if !presenting}
        <Navigation />
      {/if}
      <Toast />
      <div class={presenting ? 'hidden' : 'app-view'}>
        {#if appState.activeView === 'join'}
          <Join />
        {:else if appState.activeView === 'host'}
          <Host />
        {:else if appState.activeView === 'boards'}
          <Boards />
        {:else if appState.activeView === 'settings'}
          <Settings />
        {:else if appState.activeView === 'about'}
          <About />
        {:else if appState.activeView === 'debug'}
          <Debug />
        {/if}
      </div>
      {#if presenting}
        <SessionStage {room} {showInvite} title={stageTitle} onReset={() => appState.resetSession()}>
          {#snippet barEnd()}
            {#if appState.bonjourEnabled}
              <button
                type="button"
                class="dock-btn {appState.bonjourVisible ? 'is-on' : ''}"
                aria-label={L.bonjour()}
                title={L.bonjour()}
                onclick={() => (appState.bonjourVisible = !appState.bonjourVisible)}
              >
                <i class="fa-solid fa-address-book"></i>
              </button>
            {/if}
          {/snippet}
        </SessionStage>
      {/if}
    </div>
    <div class="drawer-side">
      <label for="bonjour-drawer" aria-label="close sidebar" class="drawer-overlay"></label>
      <div class="menu bg-base-200 min-h-full w-120 p-4">
        {#if appState.bonjourEnabled}
          <Bonjour />
        {/if}
      </div>
    </div>
  </div>
</div>

<IncomingCallNotice />
<ScreenPicker bind:this={screenPicker} />
<ConfirmModal />
