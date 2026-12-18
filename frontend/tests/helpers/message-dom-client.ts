import { mount, unmount, flushSync, tick } from 'svelte'
import MessageContent from '../../src/lib/rendering/MessageContent.svelte'
import Terminal from '../../src/lib/rendering/TerminalTranscript.svelte'
import Markdown from '../../src/lib/rendering/MarkdownTranscript.svelte'
import Chat from '../../src/lib/rendering/ChatTranscript.svelte'
import Host from '../fixtures/MessageContentHost.svelte'
import { buildMessageDom, mountMessageDom } from '../../src/lib/rendering/message-dom.ts'
import { parseMessageMarkdown } from '../../src/lib/rendering/message-semantics.ts'
import { serializeTranscript } from '../../src/lib/rendering/transcript-capture.ts'
import UpdateNotice from '../../src/lib/rendering/UpdateNotice.svelte'
import { identifyMessages } from '../../src/lib/collection/collection-state.ts'
import '../../src/app.css'
import '../../src/lib/rendering/transcript.css'
const target = document.querySelector('#target') as HTMLElement
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message)
}
const block = (content: string, entry_type = 'you') => ({
  entry_type,
  content,
  label: '[YOU]',
  title: '[YOU]',
  timestamp: '2026-01-01T01:02:03Z',
})
const settle = async () => {
  flushSync()
  await tick()
  void document.body.offsetHeight
  await document.fonts.ready
  await new Promise((resolve) => setTimeout(resolve, 0))
  flushSync()
}
const code = (text: string) => String.fromCharCode(96) + text + String.fromCharCode(96)
const fence = String.fromCharCode(96).repeat(3)
const opened: string[] = []
let failOpen = false
;(window as any).__TAURI_INTERNALS__ = {
  invoke: async (
    command: string,
    args: {
      url: string
    },
  ) => {
    assert(command === 'plugin:opener|open_url', 'existing opener command')
    opened.push(args.url)
    if (failOpen) throw new Error('mock opener denied')
  },
}
const source =
  '**important** *italic*\n\n' +
  code('CONFIG=9000') +
  ' &#x20;\nApply\n\n- A\n- B\n\n3. third\n4. fourth\n\n' +
  fence +
  '\n  literal &amp;  \n' +
  fence +
  '\n\n[docs](https://example.com/docs)\n<script>alert(1)</script>\n<img src="https://example.com/image" onerror="alert(1)">'
const tableSource =
  '| Left | Center | Right |\n| :--- | :---: | ---: |\n| **strong** | *italic* ' +
  code('code') +
  ' | [docs](https://example.com/docs) |\n| <script>alert(1)</script> | <img src="https://example.com/x" onerror="evil"> | [bad](javascript:evil) |'
const themes = [
  ['Terminal Style', Terminal],
  ['Markdown Style', Markdown],
  ['DM Style', Chat],
  ['DM Style (Dark)', Chat],
] as const
function inert(root: Element) {
  assert(!root.querySelector('script,img,iframe,embed,object'), 'no executable/resource element')
  assert(
    Array.from(root.querySelectorAll('*')).every((element) =>
      Array.from(element.attributes).every((attribute) => !attribute.name.startsWith('on')),
    ),
    'no event attributes',
  )
  assert(
    Array.from(root.querySelectorAll('a')).every((anchor) =>
      ['https:', 'http:'].includes(new URL(anchor.href).protocol),
    ),
    'web protocols only',
  )
}
function semanticAssertions(root: HTMLElement) {
  assert(root.querySelector('.message-content strong')?.textContent === 'important', 'bold')
  assert(root.querySelector('.message-content em')?.textContent === 'italic', 'italic')
  assert(root.querySelector('.message-inline-code')?.textContent === 'CONFIG=9000', 'inline code')
  assert(root.querySelector('.message-content ul'), 'unordered list')
  assert(
    root.querySelector('.message-content ol')?.getAttribute('start') === '3',
    'ordered list start',
  )
  assert(root.querySelector('.message-content br'), 'line break')
  assert(
    root.querySelector('.message-content a')?.getAttribute('href') === 'https://example.com/docs',
    'link',
  )
  assert(
    root.querySelector('.message-code-block code')?.textContent === '  literal &amp;  \n',
    'fenced literal whitespace/entity',
  )
  assert(
    root.querySelector('.message-content')?.textContent?.includes('<script>alert(1)</script>'),
    'raw HTML is literal text',
  )
  assert(
    !root.querySelector('.message-content')?.textContent?.includes('&#x20;'),
    'entity interpreted outside code',
  )
  assert(
    root.querySelector('.technical-message-content')?.textContent === '**technical**',
    'technical stays plain',
  )
  inert(root)
}
function contrast(foreground: string, background: string) {
  const luminance = (color: string) =>
    color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number)
      .map((value) => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
      })
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const a = luminance(foreground),
    b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
const cases: Record<string, () => Promise<void>> = {
  async 'message references activate once and survive Refresh across all themes'() {
    const id = '11111111-2222-4333-8444-555555555555'
    const calls: string[] = []
    for (const [theme, component] of themes) {
      const user = { ...block('Raw synthetic envelope'), access: { source_line: 3, display_content: 'Actual synthetic request', created_threads: [], images: [
        { name: 'Image #1', part_index: 2, local_path: 'C:/synthetic/deleted.png', embedded: true, fingerprint: 'first' },
        { name: 'Image #2', part_index: 5, local_path: 'C:/synthetic/deleted2.png', embedded: true, fingerprint: 'second' },
      ] } }
      const codex = { ...block('::created-thread{threadId="' + id + '"}', 'codex'), access: { source_line: 0, display_content: null, images: [], created_threads: [id] } }
      const blocks = [user, codex]
      const props = { theme, isLoaded: true, publicReleaseStatus: null, showIdentityNote: false, observedEventCounts: [], blocks, references: [], collapsedBlocks: {}, onToggleBlock() {}, messageIds: identifyMessages('synthetic.jsonl', blocks) }
      let fail = false
      const actions = {
        async openSession(_block: unknown, threadId: string) { calls.push('session:' + threadId) },
        async openImage(current: typeof user, partIndex: number) { calls.push('image:' + partIndex + ':' + current.access.images[0].fingerprint); if (fail) throw new Error('Image unavailable: synthetic missing file') },
      }
      const instance = mount(Host, { target, props: { component: component as any, props, actions } })
      try {
        target.dataset.theme = theme
        await settle()
        let buttons = target.querySelectorAll<HTMLButtonElement>('.message-reference')
        assert(buttons.length === 3, theme + ': concise reference count')
        assert(!target.querySelector('img,canvas,video'), 'no preview or image resource')
        assert(!target.textContent?.includes('Raw synthetic envelope'), 'metadata separated from request')
        const original = buttons[0]
        const before = calls.length
        buttons[0].click(); buttons[2].click(); await settle()
        assert(calls.length === before + 2 && calls.at(-1) === 'session:' + id, 'actions fire once')
        const refreshed = structuredClone(blocks)
        instance.replace({ ...props, blocks: refreshed, messageIds: identifyMessages('synthetic.jsonl', refreshed) })
        await settle()
        assert(target.querySelector('.message-reference') === original, 'unchanged refresh retains reference DOM')
        refreshed[0].access.images[0].fingerprint = 'changed'
        const changed = structuredClone(refreshed)
        instance.replace({ ...props, blocks: changed, messageIds: identifyMessages('synthetic.jsonl', changed) })
        await settle()
        buttons = target.querySelectorAll<HTMLButtonElement>('.message-reference')
        assert(buttons[0] !== original, 'different image invalidates reused DOM')
        fail = true
        buttons[0].click(); await settle()
        assert(calls.at(-1) === 'image:2:changed', 'current attachment identity reaches action')
        assert(target.querySelector('.message-reference-status')?.textContent?.includes('Image unavailable'), 'failure visible beside message')
        assert(getComputedStyle(buttons[0]).cursor === 'pointer', 'reference uses theme styling')
      } finally { await unmount(instance) }
    }
  },
  async 'browser completion uses existing text elements in every theme'() {
    const title = 'Synthetic **title** <img src=x> &amp;'
    const directive = `::browser-complete{title=${JSON.stringify(title)}}`
    const userExample = '::browser-complete{title="Synthetic example"}'
    for (const [theme, component] of themes) {
      target.dataset.theme = theme
      target.style.width = '1100px'
      const blocks = [block(directive, 'codex'), block(userExample), block(code(directive), 'codex')]
      const toggled: number[] = []
      const props = {
        theme, isLoaded: true, publicReleaseStatus: null, showIdentityNote: false,
        observedEventCounts: [], blocks, references: [], collapsedBlocks: {},
        onToggleBlock: (index: number) => toggled.push(index), messageIds: identifyMessages('synthetic.jsonl', blocks),
        onToggleCollection: () => {},
      }
      const instance = mount(Host, { target, props: { component: component as any, props } })
      try {
        await settle()
        const messages = target.querySelectorAll<HTMLElement>('.message-content')
        assert(messages.length === 3, `${theme}: message count`)
        const completion = messages[0]
        assert(completion.querySelector('strong')?.textContent === '🌐 Browser Complete', 'label')
        assert(completion.querySelector('br'), 'title starts on a new line')
        assert(completion.textContent === '🌐 Browser Complete' + title, 'title stays literal')
        assert(messages[1].textContent === userExample, 'user example keeps existing rendering')
        assert(messages[2].querySelector('code')?.textContent === directive, 'code stays literal')
        assert(!completion.querySelector('button,details,a'), 'no additional controls')
        if (theme === 'Terminal Style') {
          for (const width of [720, 1100]) {
            target.style.width = width + 'px'
            await settle()
            const buttons = target.querySelectorAll<HTMLButtonElement>('.terminal-block-toggle')
            for (const [index, button] of [...buttons].entries()) {
              const rect = button.getBoundingClientRect()
              const lineHeight = parseFloat(getComputedStyle(button).lineHeight)
              assert(rect.height <= lineHeight + 1, `${width}: role header occupies one line`)
              assert(!button.innerText.includes('\n'), `${width}: no formatting newline in header`)
              assert(button.innerText.startsWith('[v] ['), `${width}: marker precedes role`)
              const timestamp = button.querySelector('time')!.getBoundingClientRect()
              assert(timestamp.top >= rect.top - 1 && timestamp.bottom <= rect.bottom + 1, 'timestamp stays inside header row')
              const range = document.createRange()
              range.selectNodeContents(button)
              for (const textRect of range.getClientRects())
                assert(textRect.top >= rect.top - 1 && textRect.bottom <= rect.top + lineHeight + 1, 'marker, role and time share the same line')
              const collection = button.parentElement!.querySelector('.collection-toggle')
              if (collection) {
                const collectionRect = collection.getBoundingClientRect()
                assert(collectionRect.left >= rect.right, 'collection control does not overlap collapse target')
              }
              button.click()
              assert(toggled.at(-1) === index, 'header click toggles its own message')
            }
          }
        }
        inert(target)
        const captured = serializeTranscript({ theme, blocks, references: [], observedEventCounts: [], collapsedBlocks: {} })
        assert(captured.includes('🌐 Browser Complete\n' + title), 'capture follows displayed text')
      } finally {
        await unmount(instance)
      }
    }
  },
  async 'literal text keeps whitespace, geometry, selection and fonts without token wrappers'() {
    const content =
      '한글 English  spaced **bold  text** *emphasis* [link  text](https://example.com/docs)\nnext line  \nhard break\n\n- first  item\n- **second** item\n\n3. third\n4. fourth\n\n' +
      code('code  space') +
      '\n\n' +
      fence +
      '\n  code & <literal>\n' +
      fence +
      '\n\n| Left | Right |\n|:---|---:|\n| 한글  English | **bold** ' +
      code('x  y') +
      ' |\n\n' +
      'long한글URL/path?key=value&another=123 '.repeat(12)
    for (const [theme, component] of themes)
      for (const width of [220, 720]) {
        target.dataset.theme = theme
        target.style.width = width + 'px'
        const blocks = [block(content), block(content, 'codex')]
        const props = {
          theme,
          isLoaded: true,
          publicReleaseStatus: null,
          showIdentityNote: false,
          observedEventCounts: [],
          blocks,
          references: [],
          collapsedBlocks: {},
          onToggleBlock: () => {},
          messageIds: identifyMessages('fixture.jsonl', blocks),
        }
        const instance = mount(Host, { target, props: { component: component as any, props } })
        try {
          await settle()
          for (const host of target.querySelectorAll<HTMLElement>('.message-content')) {
            const textNodes = () => {
              const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
              const nodes: Text[] = []
              while (walker.nextNode())
                if (!walker.currentNode.parentElement?.closest('code'))
                  nodes.push(walker.currentNode as Text)
              return nodes
            }
            const snapshot = () => {
              const origin = host.getBoundingClientRect()
              const range = document.createRange()
              range.selectNodeContents(host)
              getSelection()!.removeAllRanges()
              getSelection()!.addRange(range)
              return {
                text: host.textContent,
                visible: host.innerText,
                selected: getSelection()!.toString(),
                height: origin.height,
                leaves: textNodes().map((node) => {
                  const r = document.createRange()
                  r.selectNodeContents(node)
                  const style = getComputedStyle(node.parentElement!)
                  return {
                    font: style.font,
                    color: style.color,
                    rects: [...r.getClientRects()].map((rect) => [
                      rect.x - origin.x,
                      rect.y - origin.y,
                      rect.width,
                      rect.height,
                    ]),
                  }
                }),
              }
            }
            const actual = snapshot()
            const count = host.querySelectorAll('*').length
            // Reconstruct the previous renderer in place for a differential
            // layout check, rather than asserting a newly chosen layout.
            for (const node of textNodes()) {
              const wrapper = document.createElement('span')
              wrapper.style.whiteSpace = 'pre-wrap'
              node.replaceWith(wrapper)
              wrapper.append(node)
            }
            host.style.whiteSpace = 'normal'
            for (const cell of host.querySelectorAll<HTMLElement>('th,td'))
              cell.style.whiteSpace = 'normal'
            const previous = snapshot()
            assert(
              JSON.stringify(actual) === JSON.stringify(previous),
              `${theme}/${width}: original text, selection, line boxes, fonts and height`,
            )
            assert(count < host.querySelectorAll('*').length, 'fewer elements with complete text')
            inert(host)
          }
        } finally {
          getSelection()!.removeAllRanges()
          await unmount(instance)
          target.replaceChildren()
          target.style.removeProperty('width')
        }
      }
  },
  async 'DM inline code is readable in both speaker bubbles without changing other themes or fenced code'() {
    const content =
      'English 한글 **bold** ' +
      code('CONFIG=9000 이런 표현') +
      '\n\n' +
      fence +
      '\nconst value = 123;\n' +
      fence
    for (const [theme, component] of themes) {
      target.dataset.theme = theme
      const props = {
        theme,
        isLoaded: true,
        publicReleaseStatus: null,
        showIdentityNote: false,
        observedEventCounts: [],
        blocks: [
          block(content),
          block(content, 'codex'),
          block('Tool call 한글', 'tool_call'),
          block('Tool result 한글', 'tool_result'),
          block('System 한글', 'system'),
        ],
        references: [],
        collapsedBlocks: {},
        onToggleBlock: () => {},
      }
      const capture = serializeTranscript({ ...props, theme: theme as any })
      const instance = mount(Host, {
        target,
        props: {
          component: component as any,
          props: { ...props, messageIds: identifyMessages('fixture.jsonl', props.blocks as any) },
        },
      })
      try {
        await settle()
        await document.fonts.ready
        if (theme.startsWith('DM Style'))
          for (const bubble of target.querySelectorAll('.chat-block')) {
            const background = getComputedStyle(bubble).backgroundColor
            for (const text of bubble.querySelectorAll(
              '.chat-block-toggle strong, .transcript-block-timestamp, .message-content p, .technical-message-content',
            )) {
              const style = getComputedStyle(text)
              assert(
                style.opacity === '1' && contrast(style.color, background) >= 4.5,
                theme + ': every speaker body, label and timestamp meets AA',
              )
            }
          }
        const inline = [...target.querySelectorAll<HTMLElement>('.message-inline-code')]
        assert(inline.length === 2, theme + ': both speaker bubbles rendered')
        for (const element of inline) {
          const style = getComputedStyle(element)
          if (theme.startsWith('DM Style')) {
            assert(
              contrast(style.color, style.backgroundColor) >= 4.5,
              theme + ': inline text meets AA in each bubble',
            )
            assert(
              style.fontSize === '14px' && parseFloat(style.borderTopWidth) > 0,
              'readable inline size and boundary',
            )
            assert(
              !style.backgroundColor.startsWith('rgba'),
              'opaque inline surface independent of bubble color',
            )
          } else
            assert(
              style.fontSize === '12px' && style.borderTopWidth === '0px',
              theme + ': existing inline typography retained',
            )
        }
        for (const element of target.querySelectorAll('.message-code-block > code')) {
          assert(
            getComputedStyle(element).fontSize === '12px',
            theme + ': fenced font size retained',
          )
          assert(element.textContent === 'const value = 123;\n', 'fenced content retained')
        }
        assert(
          serializeTranscript({ ...props, theme: theme as any }) === capture,
          'Capture unchanged by visual styling',
        )
      } finally {
        await unmount(instance)
        target.replaceChildren()
      }
    }
  },
  async 'empty theme guidance preserves text and gives every role and release state readable contrast'() {
    for (const [status, latestVersion, expected] of [
      ['current', '2.1.0', '[OK] Latest public version: v2.1.0'],
      ['current', '2.0.1', '[OK] Latest public version: v2.0.1'],
      [
        'development',
        '2.0.1',
        '[DEV] Unpublished development version: v2.1.0 (latest public: v2.0.1).',
      ],
      [
        'update-available',
        '2.1.1',
        '[UPDATE]New version available: v2.1.1. [View GitHub Releases]',
      ],
    ] as const) {
      const instance = mount(UpdateNotice, {
        target,
        props: {
          presentation: 'terminal',
          releaseStatus: {
            status,
            currentVersion: status === 'current' ? latestVersion : '2.1.0',
            latestVersion,
          },
        },
      })
      try {
        await settle()
        const actual = target
          .querySelector('.update-notice')!
          .textContent!.trim()
          .replace(/\s+/g, ' ')
        assert(
          actual === expected,
          'terminal release wording and punctuation: ' +
            JSON.stringify({ status, actual, expected }),
        )
      } finally {
        await unmount(instance)
        target.replaceChildren()
      }
    }
    for (const [theme, component] of themes.slice(1)) {
      target.dataset.theme = theme
      for (const status of ['current', 'development', 'update-available']) {
        const props = {
          theme,
          isLoaded: false,
          publicReleaseStatus: { status, currentVersion: '1.3.0', latestVersion: '1.4.0' },
          showIdentityNote: true,
          observedEventCounts: [],
          blocks: [],
          messageIds: new Map(),
          references: [],
          collapsedBlocks: {},
          collectedBlocks: [],
          onToggleBlock: () => {},
          onToggleCollection: () => {},
        }
        const instance = mount(Host, { target, props: { component: component as any, props } })
        try {
          await settle()
          const surface = target.querySelector<HTMLElement>('.transcript-presentation')!
          const empty = surface.querySelector('.transcript-empty-state')!
          assert(
            empty.querySelector('.empty-intro')?.textContent ===
              'Codex Session Observatory is built from the Cosmic Horizon approach to observable AI-assisted work.',
            'intro text preserved',
          )
          assert(
            empty.querySelector('.empty-selection')?.textContent ===
              'Select a session from Sessions to begin.' && !empty.querySelector('.empty-ready'),
            'selection and Ready text preserved',
          )
          assert(
            empty.querySelector('.empty-metadata')?.textContent === 'Current theme: ' + theme,
            'theme text preserved',
          )
          const intro = getComputedStyle(empty.querySelector('.empty-intro')!),
            metadata = getComputedStyle(empty.querySelector('.empty-metadata')!)
          assert(
            intro.color !== metadata.color &&
              Number(intro.fontWeight) > Number(metadata.fontWeight),
            'intro and metadata have distinct hierarchy',
          )
          for (const text of empty.querySelectorAll('p, a, .update-notice')) {
            assert(
              contrast(getComputedStyle(text).color, getComputedStyle(surface).backgroundColor) >=
                4.5,
              theme + ' ' + status + ': readable text and links',
            )
          }
          assert(
            empty.querySelector('.update-notice')?.getAttribute('data-status') === status,
            'existing release state preserved',
          )
        } finally {
          await unmount(instance)
          target.replaceChildren()
        }
      }
    }
  },
  async 'constructor keeps breaks, entities, empty leaves and inert destinations'() {
    for (const [input, expected] of [
      ['first\nsecond', 'first\nsecond'],
      ['first  \nsecond', 'first\nsecond'],
      [code('CONFIG=9000') + ' &#x20;\nApply', 'CONFIG=9000  \nApply'],
      ['<tag> > & &amp; &#x20; &madeup;', '<tag> > & &   &madeup;'],
      [code('&amp; &#x20; <tag>'), '&amp; &#x20; <tag>'],
      ['\\&amp;', '&amp;'],
    ]) {
      const host = document.createElement('div')
      const semantic = parseMessageMarkdown(input)
      const before = JSON.stringify(semantic)
      host.append(buildMessageDom(document, semantic.nodes).fragment)
      function text(node: Node): string {
        return node.nodeType === 3
          ? node.nodeValue!
          : (node as Element).tagName === 'BR'
            ? '\n'
            : Array.from(node.childNodes).map(text).join('')
      }
      assert(text(host) === expected, 'exact rendered inline text: ' + input)
      assert(JSON.stringify(semantic) === before, 'AST unchanged')
      inert(host)
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_COMMENT)
      assert(!walker.nextNode(), 'no structural anchors')
    }
    const host = document.createElement('div')
    host.append(buildMessageDom(document, [{ type: 'text', text: '' }]).fragment)
    const emptyText = document.createTreeWalker(host, NodeFilter.SHOW_TEXT).nextNode()
    assert(emptyText !== null && emptyText.nodeValue === '', 'empty semantic leaf retained')
    for (const href of [
      'javascript:evil',
      'data:text/html,x',
      'file:///private',
      'javascript&#58;evil',
      'https%3A%2F%2Fexample.com',
    ]) {
      host.replaceChildren(
        buildMessageDom(document, [
          { type: 'link', href, children: [{ type: 'text', text: 'label' }] },
        ]).fragment,
      )
      assert(!host.querySelector('a') && host.textContent === 'label', 'unsafe direct AST rejected')
    }
  },
  async 'all four themes preserve original semantic and table assertions and collapse'() {
    for (const [theme, component] of themes) {
      target.dataset.theme = theme
      target.replaceChildren()
      const blocks = [block(source), block('**technical**', 'tool_result'), block(tableSource)]
      let collapsedBlocks: Record<number, boolean> = {}
      const props = {
        theme,
        isLoaded: true,
        publicReleaseStatus: null,
        showIdentityNote: false,
        observedEventCounts: [],
        blocks,
        messageIds: identifyMessages('fixture.jsonl', blocks as any),
        references: [],
        collapsedBlocks,
        onToggleBlock: (index: number) => {
          collapsedBlocks = { ...collapsedBlocks, [index]: !collapsedBlocks[index] }
          instance.replace({ ...props, collapsedBlocks })
        },
      }
      const before = JSON.stringify(blocks)
      const captured = serializeTranscript({ ...props, theme: theme as any })
      const instance = mount(Host, { target, props: { component: component as any, props } })
      try {
        await settle()
        semanticAssertions(target)
        const table = target.querySelector('table')!
        assert(table, 'table present')
        assert(
          table.querySelectorAll('thead').length === 1 &&
            table.querySelectorAll('tbody').length === 1,
          'table sections',
        )
        assert(table.querySelectorAll('tr').length === 3, 'row count')
        assert(
          table.querySelector('th[scope="col"][data-align="center"]'),
          'header alignment/scope',
        )
        assert(table.querySelector('td[data-align="right"]'), 'cell alignment')
        const region = table.parentElement!
        assert(
          region.tabIndex === 0 &&
            region.getAttribute('role') === 'region' &&
            region.getAttribute('aria-label') === 'Message table',
          'accessible scroll region',
        )
        assert(table.querySelector('code')?.textContent === 'code', 'table inline code')
        inert(table)
        assert(JSON.stringify(blocks) === before, 'DTO unchanged')
        assert(
          serializeTranscript({ ...props, theme: theme as any }) === captured,
          'Capture unchanged by mount',
        )
        const buttons = target.querySelectorAll<HTMLButtonElement>('[aria-expanded]')
        buttons[2].click()
        await settle()
        assert(!target.querySelector('table'), 'collapsed table absent')
        assert(buttons[2].getAttribute('aria-expanded') === 'false', 'collapsed state')
        buttons[2].click()
        await settle()
        assert(target.querySelector('table'), 'expanded table restored')
        instance.replace({ ...props, collapsedBlocks: { 0: true, 1: true, 2: true } })
        await settle()
        assert(
          !target.querySelector('.message-content,.technical-message-content'),
          'all collapsed bodies absent',
        )
      } finally {
        await unmount(instance)
        await settle()
        target.replaceChildren()
      }
    }
  },
  async 'attachment preserves subtree identity and cleans replacement and unmount listeners'() {
    const prototype = HTMLElement.prototype
    const originalAdd = prototype.addEventListener
    const originalRemove = prototype.removeEventListener
    const owned = new Map<HTMLElement, Set<EventListenerOrEventListenerObject>>()
    prototype.addEventListener = function (type: any, listener: any, options: any) {
      if (type === 'click' && this.classList.contains('message-content')) {
        if (!owned.has(this)) owned.set(this, new Set())
        owned.get(this)!.add(listener)
      }
      return originalAdd.call(this, type, listener, options)
    }
    prototype.removeEventListener = function (type: any, listener: any, options: any) {
      if (type === 'click') owned.get(this)?.delete(listener)
      return originalRemove.call(this, type, listener, options)
    }
    const first = block('**one** [docs](https://example.com/docs)')
    const instance = mount(Host, {
      target,
      props: { component: MessageContent as any, props: { block: first } },
    })
    let disposed = false
    try {
      await settle()
      const host = target.querySelector<HTMLElement>('.message-content')!
      const leaf = host.querySelector('strong')!
      const anchor = host.querySelector('a')!
      const observer = new MutationObserver(() => {})
      observer.observe(host, { childList: true, subtree: true, characterData: true })
      instance.replace({ block: { ...first } })
      await settle()
      assert(
        host.querySelector('strong') === leaf && observer.takeRecords().length === 0,
        'equal-content new DTO does not rebuild',
      )
      opened.length = 0
      anchor.click()
      await settle()
      assert(opened[0] === 'https://example.com/docs', 'existing Tauri opener')
      failOpen = true
      anchor.click()
      await settle()
      failOpen = false
      assert(
        target.querySelector('.toast-message')?.textContent === 'Could not open this link.',
        'error displayed',
      )
      assert(host.querySelector('strong') === leaf, 'link error does not rebuild')
      anchor.click()
      await settle()
      assert(
        !target.querySelector('.toast-message')?.textContent?.includes('Could not open this link.'),
        'success clears error',
      )
      assert(host.querySelector('strong') === leaf, 'link success does not rebuild')
      observer.disconnect()
      instance.replace({ block: block('*two*\n\n' + tableSource) })
      await settle()
      assert(
        !leaf.isConnected && host.querySelector('em')?.textContent === 'two',
        'replacement cleans old subtree',
      )
      assert(owned.get(host)?.size === 1, 'exactly one current listener')
      for (const type of ['tool_call', 'tool_result', 'system', 'context', 'task']) {
        instance.replace({ block: block('**raw** <script>literal</script>', type) })
        await settle()
        assert(
          target.querySelector('.technical-message-content')?.textContent ===
            '**raw** <script>literal</script>',
          'technical plain',
        )
        assert(
          !target.querySelector('.message-content,script'),
          'technical has no semantic subtree',
        )
      }
      instance.replace({ block: first })
      await settle()
      assert(target.querySelector('strong'), 'semantic restored')
      await unmount(instance)
      disposed = true
      await settle()
      assert(
        Array.from(owned.values()).every((listeners) => listeners.size === 0),
        'all owned listeners removed',
      )
      assert(host.childNodes.length === 0, 'old host emptied')
    } finally {
      failOpen = false
      if (!disposed) await unmount(instance)
      prototype.addEventListener = originalAdd
      prototype.removeEventListener = originalRemove
      target.replaceChildren()
    }
  },
  async 'pending and superseded link completions cannot update disposed or newer content'() {
    const host = document.createElement('div')
    target.append(host)
    const statuses: string[] = []
    const requests: {
      resolve: () => void
      reject: () => void
    }[] = []
    const cleanup = mountMessageDom(
      host,
      parseMessageMarkdown('[**nested**](https://example.com)').nodes,
      (error) => statuses.push(error),
      () =>
        new Promise<void>((resolve, reject) =>
          requests.push({ resolve, reject: () => reject(Error('denied')) }),
        ),
    )
    const anchor = host.querySelector('a')!
    host.querySelector<HTMLElement>('strong')!.click()
    anchor.click()
    await settle()
    requests[1].resolve()
    await settle()
    const afterLatest = statuses.length
    requests[0].reject()
    await settle()
    assert(statuses.length === afterLatest, 'superseded failure ignored')
    anchor.click()
    await settle()
    cleanup()
    requests[2].reject()
    await settle()
    assert(statuses.length === afterLatest, 'disposed failure ignored')
    host.append(anchor)
    anchor.removeAttribute('href')
    const count = requests.length
    anchor.click()
    await settle()
    assert(requests.length === count, 'detached owned listener removed')
    target.replaceChildren()
  },
}

let referenceStyleHost: ReturnType<typeof mount<typeof Host>> | undefined
let referenceStyleCalls: string[] = []
let referenceStyleTheme = ''
let keyboardStart: HTMLButtonElement | undefined
;(globalThis as any).__referenceStyleStart = async (theme: string) => {
  const component = themes.find(([name]) => name === theme)?.[1]
  assert(component, 'known reference theme')
  referenceStyleTheme = theme
  referenceStyleCalls = []
  target.dataset.theme = theme
  target.style.width = '1100px'
  const id = '11111111-2222-4333-8444-555555555555'
  const user = { ...block('Synthetic attachment envelope'), access: {
    source_line: 1, display_content: 'Synthetic request with two attached images.', created_threads: [],
    images: [2, 5].map((part, index) => ({ name: 'Image #' + (index + 1), part_index: part,
      local_path: 'C:/synthetic/image.png', embedded: true, fingerprint: 'synthetic-' + index })),
  } }
  const codex = { ...block('Created a session.\n\n::created-thread{threadId="' + id + '"}', 'codex'), label: '[CODEX]', title: '[CODEX]', access: {
    source_line: 0, display_content: null, images: [], created_threads: [id],
  } }
  const blocks = [user, codex]
  referenceStyleHost = mount(Host, { target, props: { component: component as any,
    props: { theme, isLoaded: true, publicReleaseStatus: null, showIdentityNote: false,
      observedEventCounts: [], blocks, references: [], collapsedBlocks: {}, onToggleBlock() {},
      messageIds: identifyMessages('synthetic.jsonl', blocks) },
    actions: {
      async openImage(_block: unknown, part: number) { referenceStyleCalls.push('image:' + part) },
      async openSession(_block: unknown, thread: string) { referenceStyleCalls.push('session:' + thread) },
    },
  } })
  await settle()
}
;(globalThis as any).__referenceStyleCheck = async (stage: string, index = 0) => {
  await settle()
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const refs = [...target.querySelectorAll<HTMLButtonElement>('.message-reference')]
  assert(refs.length === 3, referenceStyleTheme + ': reference count')
  for (const [position, reference] of refs.entries()) {
    const style = getComputedStyle(reference)
    assert(reference.tagName === 'BUTTON' && reference.type === 'button' && reference.tabIndex === 0, 'native keyboard semantics')
    assert(['Top', 'Right', 'Bottom', 'Left'].every((side) => style.getPropertyValue('border-' + side.toLowerCase() + '-width') === '0px'), 'no rectangle border')
    assert(style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none', 'no button background')
    assert(style.padding === '0px' && style.boxShadow === 'none' && style.display === 'inline', 'inline text geometry')
    assert(style.fontFamily === getComputedStyle(reference.parentElement!).fontFamily, 'body typography')
    assert(style.cursor === 'pointer', 'pointer cursor')
    const expected = referenceStyleTheme === 'Terminal Style' ? 'rgb(120, 200, 255)'
      : referenceStyleTheme === 'Markdown Style' ? 'rgb(39, 107, 115)'
      : referenceStyleTheme === 'DM Style' ? position < 2 ? 'rgb(255, 255, 255)' : 'rgb(37, 99, 169)'
      : position < 2 ? 'rgb(242, 234, 255)' : 'rgb(196, 181, 253)'
    assert(style.color === expected, 'reference theme and speaker color: ' + style.color)
    let parent = reference.parentElement
    while (parent && getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)') parent = parent.parentElement
    assert(parent && contrast(style.color, getComputedStyle(parent).backgroundColor) >= 4.5, 'reference contrast')
    if (stage === 'rest') assert(style.textDecorationLine === 'none', 'resting reference has no underline')
  }
  const reference = refs[index]
  if (stage === 'hover') {
    assert(getComputedStyle(reference).textDecorationLine.includes('underline'), 'hover underline')
  }
  if (stage === 'focus') {
    assert(document.activeElement === reference && reference.matches(':focus-visible'), 'keyboard focus-visible')
    const style = getComputedStyle(reference)
    assert(style.outlineWidth === '2px' && style.outlineStyle === 'solid' && style.outlineColor === style.color, 'visible themed focus ring')
    keyboardStart?.remove()
  }
  const rect = reference.getBoundingClientRect()
  const bounds = target.getBoundingClientRect()
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
    clip: { x: bounds.x + scrollX, y: bounds.y + scrollY, width: bounds.width, height: bounds.height, scale: 1 } }
}
;(globalThis as any).__referenceStyleFocusBefore = (index: number) => {
  const reference = target.querySelectorAll('.message-reference')[index]
  keyboardStart = document.createElement('button')
  keyboardStart.textContent = 'Synthetic keyboard start'
  keyboardStart.style.cssText = 'position:fixed;opacity:0;left:0;top:0'
  reference.before(keyboardStart)
  keyboardStart.focus()
}
;(globalThis as any).__referenceStyleActivated = async () => {
  await settle()
  assert(referenceStyleCalls.join('|') === 'image:2|session:11111111-2222-4333-8444-555555555555', 'Enter and Space activate the original actions once: ' + JSON.stringify(referenceStyleCalls))
}
;(globalThis as any).__referenceStyleStop = async () => {
  keyboardStart?.remove()
  if (referenceStyleHost) await unmount(referenceStyleHost)
  referenceStyleHost = undefined
}

;(globalThis as any).__domCases = cases
;(globalThis as any).__domReady = true
