<script lang="ts">
  import { createStatusController } from '../../src/lib/control-room/status-line'
  import { provideStatus } from '../../src/lib/control-room/status-context'
  import StatusLine from '../../src/lib/control-room/StatusLine.svelte'
  const feedback = createStatusController()
  provideStatus(feedback)
  import { provideMessageActions, type MessageActions } from '../../src/lib/rendering/message-access-context'
  import type { Component as SvelteComponent } from 'svelte'
  let {
    component: Component,
    props,
    actions = { async openSession() {}, async openImage() {} },
  }: { component: SvelteComponent<any>; props: Record<string, unknown>; actions?: MessageActions } = $props()
  provideMessageActions(actions)
  let current = $state.raw(props)
  export function replace(next: Record<string, unknown>) {
    current = next
  }
</script>

<Component {...current} />

<StatusLine {feedback} />
