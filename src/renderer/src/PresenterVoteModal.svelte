<script lang="ts">
  import { onDestroy } from 'svelte'
  import { L } from './translations'
  import type { Room } from './session/room.svelte'
  import { syncScopedNotifications } from './osNotify'

  let { room }: { room: Room } = $props()

  const vote = $derived(room.activeVote)
  const candidate = $derived(room.peers.find((peer) => peer.id === vote?.candidateId))
  const isKick = $derived(vote?.kind === 'kick')
  const isRecord = $derived(vote?.kind === 'record')
  const isTarget = $derived(Boolean(vote && vote.candidateId === room.localPeerId))
  const showVote = $derived(Boolean(vote && room.localVoteCast === null && !isTarget))
  const showTargetNotice = $derived(Boolean(isKick && isTarget))

  $effect(() => {
    if (!vote || vote.requesterId === room.localPeerId || (!showVote && !showTargetNotice)) {
      syncScopedNotifications('vote:', [])
      return
    }
    const name = candidate?.username ?? ''
    const body = showTargetNotice
      ? L.vote_removing_you()
      : isKick
        ? L.vote_remove({ name })
        : isRecord
          ? L.recording_vote_request({ name })
          : L.vote_in_progress({ name })
    syncScopedNotifications('vote:', [{ tag: `vote:${vote.voteId}`, title: 'p2p.kiwi', body }])
  })

  onDestroy(() => {
    syncScopedNotifications('vote:', [])
  })
</script>

{#if showVote && vote}
  <dialog class="modal modal-open session-dialog">
    <div class="session-card session-dialog-card">
      <h3>
        {isKick
          ? L.vote_remove({ name: candidate?.username ?? '' })
          : isRecord
            ? L.recording_vote_request({ name: candidate?.username ?? '' })
            : L.vote_in_progress({ name: candidate?.username ?? '' })}
      </h3>
      <div class="session-dialog-actions">
        <button type="button" class="session-btn" onclick={() => room.castLocalVote(false)}>{L.deny()}</button>
        <button type="button" class="session-btn session-btn-accent" onclick={() => room.castLocalVote(true)}>{L.approve()}</button>
      </div>
    </div>
  </dialog>
{/if}

{#if showTargetNotice}
  <dialog class="modal modal-open session-dialog">
    <div class="session-card session-dialog-card">
      <h3>{L.vote_removing_you()}</h3>
    </div>
  </dialog>
{/if}
