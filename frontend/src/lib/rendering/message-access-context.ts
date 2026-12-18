import { getContext, setContext } from 'svelte'
import type { TranscriptBlockDto } from '../parse-contract'
export interface MessageActions {
  openSession(block: TranscriptBlockDto, threadId: string): Promise<void>
  openImage(block: TranscriptBlockDto, partIndex: number): Promise<void>
}
const key = Symbol('message-access')
export const provideMessageActions = (actions: MessageActions) => setContext(key, actions)
export const useMessageActions = () => getContext<MessageActions | undefined>(key)
