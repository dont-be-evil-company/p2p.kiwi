<script lang="ts">
  import { onDestroy } from 'svelte'
  import { L } from './translations'
  import { bonjourIncoming } from './bonjourIncoming.svelte'
  import { syncIncomingRing } from './session/incomingCallSound'
  import { syncScopedNotifications } from './osNotify'

  let imageBroken = $state(false)

  $effect(() => {
    // Reading the URL subscribes this effect so a new avatar is shown after a load error.
    imageBroken = bonjourIncoming.callerImage == null ? false : false
  })

  $effect(() => {
    syncIncomingRing(bonjourIncoming.call?.callId ?? null)
  })

  $effect(() => {
    const call = bonjourIncoming.call
    if (!call) {
      syncScopedNotifications('call:', [])
      return
    }
    const title = call.kind === 'join' ? L.bonjour_incoming_join() : L.bonjour_incoming_call()
    syncScopedNotifications('call:', [
      {
        tag: `call:${call.callId}`,
        title,
        body: bonjourIncoming.callerName,
      },
    ])
  })

  onDestroy(() => {
    syncIncomingRing(null)
    syncScopedNotifications('call:', [])
  })
</script>

{#if bonjourIncoming.call}
  <div class="toast z-50">
    <div class="alert alert-soft">
      <div class="hero min-w-0 max-w-full">
        <div class="hero-content flex-col lg:flex-row">
          <div class="avatar avatar-online {bonjourIncoming.callerImage && !imageBroken ? '' : 'avatar-placeholder'}">
            <div class="bg-neutral text-neutral-content w-16 rounded-full">
              {#if bonjourIncoming.callerImage && !imageBroken}
                <img
                  src={bonjourIncoming.callerImage}
                  alt=""
                  onerror={() => {
                    imageBroken = true
                  }}
                />
              {:else}
                <i class="fa-solid fa-phone text-2xl"></i>
              {/if}
            </div>
          </div>
          <div>
            <h1 class="text-xl font-bold">
              {bonjourIncoming.call?.kind === 'join' ? L.bonjour_incoming_join() : L.bonjour_incoming_call()}
            </h1>
            <p class="py-6">
              {bonjourIncoming.callerName}
            </p>
            <button
              class="btn btn-success"
              disabled={bonjourIncoming.busy}
              onclick={() => bonjourIncoming.accept()}
            >
              {L.approve()}
            </button>
            <button
              class="btn btn-error"
              disabled={bonjourIncoming.busy}
              onclick={() => bonjourIncoming.reject()}
            >
              {L.deny()}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}
