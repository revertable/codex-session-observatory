import { mount, unmount, flushSync, tick } from 'svelte'
import App from '../../src/App.svelte'
import type { ParseResponseDto } from '../../src/lib/parse-contract'
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message)
}
const settle = async () => {
  flushSync()
  await tick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  flushSync()
}
const target = document.querySelector('#target') as HTMLElement
const blocks = () => Array.from(target.querySelectorAll('.terminal-block'))
let resolveLoad: (response: ParseResponseDto) => void
let rejectLoad: (error: Error) => void
let requests = 0
let selectedPath = 'session.jsonl'
let requestedPath = ''
let referenceFound = false
let imageCalls: Record<string, unknown>[] = []
const navigatorPage = () => ({
  snapshot_id: 'test',
  sessions_root: '.',
  total: 2,
  items: [selectedPath, 'other-' + selectedPath].map((path, i) => ({
    entry_key: String(i),
    thread_id: String(i),
    path,
    title: i ? 'Other fixture' : 'Session fixture',
    title_source: 'database_name',
    created_at_ms: 1,
    created_at_source: 'session_meta',
    storage_date: null,
    classification: 'interactive',
    thread_source: 'user',
  })),
  next_cursor: null,
  has_more: false,
  diagnostics: {
    discovered_files: 2,
    guardian_sessions: 0,
    duplicate_files: 0,
    unreadable_files: 0,
    warnings: [],
  },
})
;(window as any).__TAURI_INTERNALS__ = {
  invoke: async (command: string, args?: { path?: string; sourcePath?: string; fingerprint?: string }) => {
    if (command === 'locate_created_session') return { status: referenceFound ? 'found' : 'not_found', path: referenceFound ? 'target.jsonl' : null, message: referenceFound ? 'Referenced session found.' : 'Referenced session not found locally.' }
    if (command === 'open_message_image') { imageCalls.push(args ?? {}); return 'Image opened (embedded data).' }
    if (command === 'reload_session_navigator') return navigatorPage()
    if (command === 'resolve_jsonl_initial_directory') return '.'
    if (command === 'plugin:dialog|open') return selectedPath
    if (command === 'list_system_fonts')
      return [
        { family: 'Arial', display_name: 'Arial' },
        { family: 'Consolas', display_name: 'Consolas' },
        { family: 'Malgun Gothic', display_name: '맑은 고딕' },
      ]
    if (command === 'plugin:app|version') throw new Error('No update check in test')
    if (command === 'parse_selected_jsonl') {
      requests++
      requestedPath = args?.path ?? ''
      return new Promise<ParseResponseDto>((resolve, reject) => {
        resolveLoad = resolve
        rejectLoad = reject
      })
    }
    throw new Error('Unexpected command: ' + command)
  },
}
const click = async (text: string) => {
  const button = Array.from(target.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === text || button.getAttribute('aria-label') === text,
  )
  assert(button && !button.disabled, 'enabled action: ' + text)
  button!.click()
  await settle()
}
const status = () => target.querySelector('[data-status]')?.getAttribute('data-status')
const response: ParseResponseDto = {
  source: {
    file_name: 'session.jsonl',
    absolute_path: 'session.jsonl',
    session_id: 'test',
    resume_command: null,
  },
  session: {
    classification: 'interactive',
    identity: null,
    capabilities: {
      can_show_transcript: true,
      can_resume: false,
      can_export_worklog: false,
      can_open_parent_session: false,
    },
  },
  parsed_chat_log: {
    entries: [],
    referenced_conversations: [],
    observed_event_counts: [],
    counters: {
      parsed_candidates: 2,
      total_entries: 2,
      visible_entries: 2,
      ignored_lines: 0,
      malformed_lines: 0,
    },
    transcript_blocks: [
      {
        entry_type: 'you',
        label: 'YOU',
        title: 'User',
        timestamp: null,
        content: '**First** message',
      },
      {
        entry_type: 'codex',
        label: 'CODEX',
        title: 'Assistant',
        timestamp: null,
        content: 'Second message',
      },
    ],
  },
}
;(globalThis as any).__refreshCase = async () => {
  const instance = mount(App, { target })
  try {
    await settle()
    assert(status() === 'idle' && blocks().length === 0, 'initial idle')
    await click('Session fixture')
    assert(
      status() === 'loading' && requests === 1 && blocks().length === 0,
      'initial pending: ' + status(),
    )
    rejectLoad(new Error('Test initial failure'))
    await settle()
    assert(status() === 'error' && blocks().length === 0, 'initial failure has no transcript')
    await click('Refresh')
    resolveLoad(structuredClone(response))
    await settle()
    assert(status() === 'loaded' && blocks().length === 2, 'initial successful load')
    const original = blocks()
    const host = original[0].querySelector('.message-content')!
    const bodyNodes = Array.from(host.childNodes)
    const secondToggle = original[1].querySelector('button')!
    secondToggle.click()
    await settle()
    assert(secondToggle.getAttribute('aria-expanded') === 'false', 'collapse seeded')
    const retained = (phase: string) => {
      assert(
        blocks()[0] === original[0] && blocks()[1] === original[1],
        phase + ': wrappers retained',
      )
      assert(original[0].querySelector('.message-content') === host, phase + ': host retained')
      assert(
        bodyNodes.length === host.childNodes.length &&
          bodyNodes.every((node, index) => host.childNodes[index] === node),
        phase + ': subtree retained',
      )
      assert(secondToggle.getAttribute('aria-expanded') === 'false', phase + ': collapse retained')
    }
    await click('Refresh')
    assert(status() === 'loading', 'refresh pending status')
    retained('pending')
    resolveLoad(structuredClone(response))
    await settle()
    assert(status() === 'loaded', 'refresh completed')
    retained('identical result')
    const appended = structuredClone(response)
    appended.parsed_chat_log.transcript_blocks.push({
      entry_type: 'codex',
      label: 'CODEX',
      title: 'Assistant',
      timestamp: null,
      content: 'New message',
    })
    await click('Refresh')
    retained('append pending')
    resolveLoad(appended)
    await settle()
    retained('append completed')
    assert(
      blocks().length === 3 && blocks()[2].textContent?.includes('New message'),
      'only new message appended',
    )
    const added = blocks()[2]
    await click('Refresh')
    retained('failure pending')
    rejectLoad(new Error('Test refresh failure'))
    await settle()
    assert(
      status() === 'error' && target.textContent?.includes('Test refresh failure'),
      'refresh error visible',
    )
    retained('failure completed')
    assert(blocks()[2] === added, 'failure retains appended message')
    await click('Refresh')
    resolveLoad(structuredClone(appended))
    await settle()
    retained('retry completed')
    assert(blocks()[2] === added && status() === 'loaded', 'retry retained')
    await click('Other fixture')
    assert(blocks().length === 0 && status() === 'loading', 'new selection resets transcript')
    rejectLoad(new Error('Test selection failure'))
    await settle()
    assert(blocks().length === 0 && status() === 'error', 'selection failure has no old transcript')
  } finally {
    await unmount(instance)
  }
}
;(globalThis as any).__domReady = true
;(globalThis as any).__refreshButtonsCase = async () => {
  for (const path of ['session.jsonl', 'session.jsonl.zst']) {
    selectedPath = path
    const instance = mount(App, { target })
    const refreshButtons = () =>
      Array.from(target.querySelectorAll('button')).filter(
        (button) =>
          button.getAttribute('aria-label') === 'Refresh' ||
          button.getAttribute('aria-label') === 'Refresh Transcript',
      )
    const panel = () => target.querySelector<HTMLElement>('#collection-panel')!
    const collectionBodies = () =>
      Array.from(panel().querySelectorAll('article pre')).map((node) => node.textContent)
    const resolve = async (physicalPath = path) => {
      const result = structuredClone(response)
      result.source.absolute_path = physicalPath
      result.source.file_name = physicalPath
      resolveLoad(result)
      await settle()
    }
    try {
      await settle()
      assert(
        refreshButtons().length === 2 && refreshButtons().every((button) => button.disabled),
        'both Refresh buttons disabled initially',
      )
      await click('Session fixture')
      assert(
        refreshButtons().every((button) => !button.disabled),
        'both Refresh buttons react to selected path: ' + path,
      )
      await resolve()
      const toggles = target.querySelectorAll<HTMLButtonElement>(
        '.terminal-block .collection-toggle',
      )
      for (const index of [1, 0]) {
        toggles[index].click()
        await settle()
      }
      const expected = collectionBodies()
      assert(
        expected.join('|') ===
          response.parsed_chat_log.transcript_blocks.map((block) => block.content).join('|'),
        'collection uses source order',
      )
      assert(!panel().hidden, 'collection opens on first add')
      for (const index of [0, 1]) {
        for (const fail of [false, true]) {
          const count = requests
          refreshButtons()[index].click()
          await settle()
          assert(
            requests === count + 1 && requestedPath === path && status() === 'loading',
            'same loading command and selected path for both buttons',
          )
          assert(
            JSON.stringify(collectionBodies()) === JSON.stringify(expected),
            'collection retained while pending',
          )
          if (fail) {
            rejectLoad(new Error('Refresh failure'))
            await settle()
          } else await resolve(path.endsWith('.zst') ? 'session.jsonl' : 'session.jsonl.zst')
          assert(
            JSON.stringify(collectionBodies()) === JSON.stringify(expected),
            'collection contents and order retained after refresh',
          )
          assert(panel().hidden === (index === 1), 'panel state retained after refresh')
          assert(
            Array.from(target.querySelectorAll('.terminal-block .collection-toggle')).every(
              (button) => button.getAttribute('aria-pressed') === 'true',
            ),
            'collected indicators retained after physical format change',
          )
        }
        if (index === 0) {
          target.querySelector<HTMLButtonElement>('[aria-label="Hide Collection"]')!.click()
          await settle()
        }
      }
      refreshButtons()[1].click()
      await settle()
      await resolve()
      assert(
        status() === 'loaded' && panel().hidden,
        'Transcript header Refresh retries after failure with closed panel preserved',
      )
    } finally {
      await unmount(instance)
    }
  }
  selectedPath = 'session.jsonl'
}

;(globalThis as any).__referenceNavigationCase = async () => {
  selectedPath = 'source.jsonl'
  referenceFound = false
  imageCalls = []
  const id = '11111111-2222-4333-8444-555555555555'
  const initial = structuredClone(response)
  initial.source.absolute_path = selectedPath
  initial.parsed_chat_log.transcript_blocks[0] = { ...initial.parsed_chat_log.transcript_blocks[0], content: 'Raw synthetic attachment envelope', access: { source_line: 3, display_content: 'Actual request', created_threads: [], images: [{ name: 'Image #1', local_path: 'C:/synthetic/deleted.png', part_index: 2, fingerprint: 'synthetic-image', embedded: true }] } }
  initial.parsed_chat_log.transcript_blocks[1] = { ...initial.parsed_chat_log.transcript_blocks[1], content: '::created-thread{threadId="' + id + '"}', access: { source_line: 0, display_content: null, images: [], created_threads: [id] } }
  const instance = mount(App, { target })
  try {
    await settle(); await click('Session fixture'); resolveLoad(initial); await settle()
    await click('Add to Collection')
    const reference = () => target.querySelectorAll<HTMLButtonElement>('.message-reference')
    reference()[0].click(); await settle()
    assert(imageCalls.length === 1 && imageCalls[0].sourcePath === 'source.jsonl' && imageCalls[0].fingerprint === 'synthetic-image', 'image open uses verified source identity')
    reference()[1].click(); await settle()
    assert(status() === 'loaded' && target.textContent?.includes('Referenced session not found'), 'missing target preserves loaded session with visible status')
    referenceFound = true
    reference()[1].click(); await settle()
    assert(requestedPath === 'target.jsonl' && status() === 'loading', 'reference uses shared session loading')
    const next = structuredClone(response); next.source.absolute_path = 'target.jsonl'
    resolveLoad(next); await settle()
    assert(status() === 'loaded' && !target.querySelector('.message-reference'), 'target replaces source transcript')
    assert(!target.querySelector('.collection-toggle[aria-pressed="true"]'), 'session navigation clears collection selection')
  } finally { await unmount(instance); selectedPath = 'session.jsonl' }
}
