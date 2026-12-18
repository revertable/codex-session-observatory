<script lang="ts">
  import type { TranscriptBlockDto } from '../parse-contract'
  import { messageSemantics } from './message-semantics.ts'
  import { useStatus } from '../control-room/status-context'
  import type { StatusToken } from '../control-room/status-line'
  import { openExternalLink } from './external-links'
  import { useMessageActions } from './message-access-context'
  import { createMessageAttachment } from './message-dom.ts'

  let { block }: { block: TranscriptBlockDto } = $props()
  const semantic = $derived(messageSemantics(block))
  const feedback = useStatus()
  const actions = useMessageActions()
  let referenceError = $state('')
  let token: StatusToken | undefined
  const attachment = createMessageAttachment(
    (error) => {
      feedback?.finish(token, error ? 'error' : 'info', error)
      token = undefined
    },
    async (href) => {
      if (href.startsWith('reference:')) {
        referenceError = ''
        try {
          if (!actions) throw new Error('Message actions are unavailable.')
          if (href.startsWith('reference:session:'))
            await actions.openSession(block, href.slice(18))
          else if (href.startsWith('reference:image:'))
            await actions.openImage(block, Number(href.slice(16)))
        } catch (error) {
          referenceError = error instanceof Error ? error.message : String(error)
        }
        return
      }
      token = feedback?.begin('link', '', true)
      return openExternalLink(href)
    },
  )
</script>

{#if semantic === null}
  <pre class="technical-message-content">{block.content}</pre>
{:else}
  <div
    class="message-content"
    {@attach attachment(block.content, semantic, JSON.stringify(block.access ?? null))}
  ></div>
  {#if referenceError}
    <p class="message-reference-status" role="status">{referenceError}</p>
  {/if}
{/if}
