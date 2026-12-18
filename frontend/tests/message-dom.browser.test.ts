import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { startClientHarness } from './helpers/client-dom-harness.ts'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

let harness: Awaited<ReturnType<typeof startClientHarness>>
before(
  async () => {
    harness = await startClientHarness()
  },
  { timeout: 60000 },
)
after(async () => {
  await harness?.close()
})

test('reference links keep theme contrast, hover and keyboard access without button chrome', { timeout: 30000 }, async () => {
  await harness.send('Emulation.setDeviceMetricsOverride', {
    width: 1360, height: 900, deviceScaleFactor: 1, mobile: false,
  })
  await harness.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await harness.send('DOM.enable')
  await harness.send('CSS.enable')
  const screenshots = new URL('../node_modules/.cache/reference-ui-2.1.3/', import.meta.url)
  await mkdir(screenshots, { recursive: true })
  for (const [theme, name] of [
    ['Terminal Style', 'terminal'], ['Markdown Style', 'markdown'],
    ['DM Style', 'dm'], ['DM Style (Dark)', 'dm-dark'],
  ]) {
    await harness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1250, y: 740 })
    await harness.evaluate(`globalThis.__referenceStyleStart(${JSON.stringify(theme)})`)
    try {
      const resting = await harness.evaluate('globalThis.__referenceStyleCheck("rest")')
      const screenshot = await harness.send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: resting.clip,
      })
      await writeFile(new URL(name + '.png', screenshots), Buffer.from(screenshot.data, 'base64'))
      const document = await harness.send('DOM.getDocument')
      const reference = await harness.send('DOM.querySelector', {
        nodeId: document.root.nodeId, selector: '.message-reference',
      })
      // Force the CSS state inside the test-owned headless page, independently
      // of the host pointer. Keyboard activation below uses browser input.
      await harness.send('CSS.forcePseudoState', { nodeId: reference.nodeId, forcedPseudoClasses: ['hover'] })
      await harness.evaluate('globalThis.__referenceStyleCheck("hover")')
      await harness.send('CSS.forcePseudoState', { nodeId: reference.nodeId, forcedPseudoClasses: [] })
      for (const [index, key, code] of [[0, 'Enter', 13], [2, ' ', 32]] as const) {
        await harness.evaluate(`globalThis.__referenceStyleFocusBefore(${index})`)
        await harness.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
        await harness.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
        await harness.evaluate(`globalThis.__referenceStyleCheck("focus", ${index})`)
        const event = { key, code: key === 'Enter' ? 'Enter' : 'Space', windowsVirtualKeyCode: code }
        await harness.send('Input.dispatchKeyEvent', {
          type: 'keyDown', ...event, text: key === 'Enter' ? '\r' : ' ',
        })
        await harness.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
      }
      await harness.evaluate('globalThis.__referenceStyleActivated()')
    } finally {
      await harness.evaluate('globalThis.__referenceStyleStop()')
    }
  }
})

test(
  'Session and filtered Transcript search preserve navigation, semantic DOM and Ctrl+F',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/search-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.send('Emulation.setDeviceMetricsOverride', {
        width: 1360,
        height: 760,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      await app.evaluate('globalThis.__searchStart()')
      for (const width of [1100, 1360]) {
        await app.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 760,
          deviceScaleFactor: 1,
          mobile: false,
        })
        await app.evaluate('globalThis.__searchWidthCase()')
      }
      await app.evaluate('globalThis.__sessionSearchCase()')
      await app.evaluate('globalThis.__transcriptSearchCase()')
      await app.evaluate('globalThis.__searchFocusSetup()')
      await app.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'f',
        code: 'KeyF',
        windowsVirtualKeyCode: 70,
        modifiers: 2,
      })
      await app.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'f',
        code: 'KeyF',
        windowsVirtualKeyCode: 70,
        modifiers: 2,
      })
      await app.evaluate('globalThis.__searchFocusCheck()')
      await app.evaluate('globalThis.__searchStop()')
    } finally {
      await app.close()
    }
  },
)

test(
  'allocated Transcript width is shared across themes, content states and panel combinations',
  { timeout: 120000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.evaluate('globalThis.__widthStart()')
      for (const state of ['idle', 'rich', 'specialized']) {
        if (state !== 'idle')
          await app.evaluate(`globalThis.__widthLoad(${state === 'specialized'})`)
        for (const [width, height] of [
          [1100, 720],
          [1360, 760],
          [1920, 1080],
        ]) {
          await app.send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: false,
          })
          for (const [left, right] of [
            [true, true],
            [false, true],
            [true, false],
            [false, false],
          ]) {
            let geometry: string | undefined
            for (const theme of [
              'Terminal Style',
              'Markdown Style',
              'DM Style',
              'DM Style (Dark)',
            ]) {
              const measured = await app.evaluate(
                `globalThis.__widthCheck(${JSON.stringify(theme)},${left},${right})`,
              )
              const actual = JSON.stringify([measured.frame, measured.viewport])
              if (geometry)
                assert.equal(actual, geometry, 'theme must not change frame or viewport')
              geometry = actual
            }
          }
        }
        if (state === 'rich') {
          await app.evaluate('globalThis.__heightCheck("Terminal Style",true,true)')
          for (const side of ['Sessions', 'Collection']) {
            await app.evaluate(
              `document.querySelector('[aria-label="Resize ${side}"]').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))`,
            )
            for (const theme of [
              'Terminal Style',
              'Markdown Style',
              'DM Style',
              'DM Style (Dark)',
            ]) {
              await app.evaluate(`globalThis.__widthCheck(${JSON.stringify(theme)},true,true)`)
            }
          }
        }
      }
      await app.evaluate('globalThis.__widthStop()')
    } finally {
      await app.close()
    }
  },
)

test(
  'compact search header and toast preserve feedback, recovery and workspace height',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.send('Emulation.setDeviceMetricsOverride', {
        width: 1360,
        height: 760,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      await app.evaluate('globalThis.__feedbackCase()')
    } finally {
      await app.close()
    }
  },
)

test(
  'Search Enter and icon share the execution hook; Toast lifetimes preserve reading and lifecycle',
  { timeout: 90000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/search-toast-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      for (const scope of ['Session', 'Transcript']) {
        await app.evaluate(`globalThis.__setSearch(${JSON.stringify(scope)})`)
        await app.send('Input.insertText', { text: 'hello 한글 <>&' })
        await app.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
          text: '\r',
          unmodifiedText: '\r',
        })
        await app.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
        })
        await app.evaluate(`document.querySelector('[aria-label="Search"]').click()`)
        const calls = await app.evaluate('globalThis.__searchCalls()')
        const expected = {
          target: scope,
          query: scope === 'Session' ? 'hello 한글 <>&' : 'hello 한글 <>&hello 한글 <>&',
        }
        assert.deepEqual(calls.slice(-2), [expected, expected])
        assert.equal(calls.length, scope === 'Session' ? 2 : 4)
      }
      for (const stage of ['progress', 'reading', 'terminal', 'lifecycle']) {
        await app.evaluate(`globalThis.__toastCase(${JSON.stringify(stage)})`)
      }
    } finally {
      await app.close()
    }
  },
)

test(
  'Toast palettes, icons and compact layout cover all four themes and five operation states',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.send('Emulation.setDeviceMetricsOverride', {
        width: 1360,
        height: 760,
        deviceScaleFactor: 1,
        mobile: false,
      })
      // Test both motion modes explicitly instead of inheriting the runner's OS preference.
      await app.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
      })
      await app.evaluate('globalThis.__widthStart()')
      await app.evaluate('globalThis.__widthLoad(false)')
      await app.evaluate('globalThis.__widthCheck("Terminal Style",true,true)')
      for (const theme of ['Terminal Style', 'Markdown Style', 'DM Style', 'DM Style (Dark)']) {
        for (const severity of ['success', 'info', 'progress', 'warning', 'error']) {
          await app.evaluate(
            `globalThis.__toastDesignShow(${JSON.stringify(theme)},${JSON.stringify(severity)})`,
          )
          if (severity === 'progress') {
            assert.equal(
              await app.evaluate(
                `getComputedStyle(document.querySelector('.toast-spinner')).animationName`,
              ),
              'toast-spin',
            )
            await app.send('Emulation.setEmulatedMedia', {
              features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
            })
            assert.equal(
              await app.evaluate(
                `getComputedStyle(document.querySelector('.toast-spinner')).animationName`,
              ),
              'none',
            )
            await app.send('Emulation.setEmulatedMedia', {
              features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
            })
          }
        }
      }
      await app.evaluate('globalThis.__widthStop()')
    } finally {
      await app.close()
    }
  },
)

test(
  'theme surfaces preserve common geometry, scroll boundaries and panel control palettes',
  { timeout: 60000 },
  async () => {
    const workspace = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await workspace.evaluate('globalThis.__themeSurfaceCase()')
    } finally {
      await workspace.close()
    }
  },
)

test(
  'workspace heights fill the visible area and preserve independent scrolling',
  { timeout: 60000 },
  async () => {
    const workspace = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await workspace.evaluate('globalThis.__heightStart()')
      await workspace.evaluate('globalThis.__heightCheck("Terminal Style",true,true,true)')
      await workspace.evaluate('globalThis.__heightLoad()')
      for (const [width, height] of [
        [1360, 760],
        [1100, 720],
        [1600, 1000],
      ]) {
        await workspace.send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        })
        for (const theme of ['Terminal Style', 'DM Style', 'DM Style (Dark)', 'Markdown Style']) {
          for (const [left, right] of [
            [true, true],
            [false, true],
            [true, false],
            [false, false],
          ]) {
            await workspace.evaluate(
              `globalThis.__heightCheck(${JSON.stringify(theme)},${left},${right})`,
            )
          }
        }
      }
      await workspace.evaluate('globalThis.__heightCheck("Terminal Style",true,true)')
      await workspace.evaluate('globalThis.__heightLong()')
      await workspace.evaluate('globalThis.__independentScrollActions()')
      await workspace.evaluate('globalThis.__backgroundCollectionLong()')
      await workspace.evaluate('globalThis.__workspaceStop()')
    } finally {
      await workspace.close()
    }
  },
)

test(
  'session context actions preserve the workspace and support pointer and keyboard interaction',
  { timeout: 60000 },
  async () => {
    const context = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await context.evaluate('globalThis.__contextCase()')
    } finally {
      await context.close()
    }
  },
)

test(
  'workspace panels resize independently and retain mounted state at minimum, default and wide sizes',
  { timeout: 60000 },
  async () => {
    const workspace = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    // This emulates WebView DPI; native frame/work-area fit is verified separately in Tauri.
    const size = async (width: number, height: number, scale = 1) => {
      await workspace.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile: false,
        screenWidth: Math.round(1920 / scale),
        screenHeight: Math.round(1080 / scale),
      })
      // ResizeObserver applies the fitted tracks before pointer coordinates are measured.
      await workspace.evaluate(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      )
    }
    const bounds = (name: string) =>
      workspace.evaluate(
        `(() => { const e = document.querySelector('[aria-label="Resize ${name}"]'); e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:Math.max(r.y+20,Math.min(r.bottom-20,innerHeight-40)),value:Number(e.getAttribute('aria-valuenow'))} })()`,
      )
    const drag = async (name: string, delta: number) => {
      const point = await bounds(name)
      await workspace.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: point.x,
        y: point.y,
        button: 'left',
        clickCount: 1,
      })
      await workspace.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: point.x + delta,
        y: point.y,
        button: 'left',
        buttons: 1,
      })
      await workspace.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: point.x + delta,
        y: point.y,
        button: 'left',
        clickCount: 1,
      })
      await workspace.evaluate('new Promise(r => setTimeout(r, 60))')
      return { before: point.value, after: (await bounds(name)).value }
    }
    try {
      await size(1100, 720)
      await workspace.evaluate('globalThis.__workspaceStart()')
      for (const [width, height, scale] of [
        [1100, 720, 1],
        [1360, 760, 1],
        [1360, 760, 1.25],
        [1600, 1000, 1],
      ]) {
        await size(width, height, scale)
        assert.equal(await workspace.evaluate('devicePixelRatio'), scale)
        for (const theme of ['Terminal Style', 'DM Style (Dark)', 'DM Style', 'Markdown Style']) {
          for (const [left, right] of [
            [true, true],
            [false, true],
            [true, false],
            [false, false],
          ]) {
            await workspace.evaluate(
              `globalThis.__workspaceCombination(${left},${right},${JSON.stringify(theme)})`,
            )
          }
        }
      }
      await workspace.evaluate('globalThis.__workspaceCombination(true,true,"Terminal Style")')
      const left = await drag('Sessions', 90)
      assert.ok(left.after > left.before + 80)
      const right = await drag('Collection', -70)
      assert.ok(right.after > right.before + 60)
      await size(1100, 720)
      await workspace.evaluate('new Promise(r=>setTimeout(r,80))')
      assert.ok(
        (await bounds('Sessions')).value >= 220 && (await bounds('Collection')).value >= 260,
      )
      await size(1600, 1000)
      await workspace.evaluate('new Promise(r=>setTimeout(r,80))')
      assert.equal((await bounds('Sessions')).value, left.after)
      assert.equal((await bounds('Collection')).value, right.after)
      for (const [name, key, code] of [
        ['Sessions', 'ArrowLeft', 37],
        ['Collection', 'ArrowRight', 39],
      ] as const) {
        const prior = await bounds(name)
        await workspace.evaluate(`document.querySelector('[aria-label="Resize ${name}"]').focus()`)
        await workspace.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key,
          code: key,
          windowsVirtualKeyCode: code,
        })
        await workspace.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key,
          code: key,
          windowsVirtualKeyCode: code,
        })
        assert.equal((await bounds(name)).value, prior.value - 10)
        const point = await bounds(name)
        await workspace.send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: point.x,
          y: point.y,
          button: 'left',
          clickCount: 1,
        })
        await workspace.evaluate(
          `document.querySelector('[aria-label="Resize ${name}"]').dispatchEvent(new PointerEvent('pointercancel'))`,
        )
        await workspace.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: point.x,
          y: point.y,
          button: 'left',
          clickCount: 1,
        })
        assert.equal(await workspace.evaluate('document.querySelectorAll(".dragging").length'), 0)
      }
      await size(1100, 720)
      const limitedLeft = await drag('Sessions', -2000)
      assert.equal(limitedLeft.after, 220)
      const limitedRight = await drag('Collection', 2000)
      assert.equal(limitedRight.after, 260)
      const capped = await drag('Sessions', 2000)
      assert.ok(capped.after <= 433)
      await workspace.evaluate('globalThis.__workspaceTree()')
      await workspace.evaluate('globalThis.__workspaceStop()')
    } finally {
      await workspace.close()
    }
  },
)

test(
  'default and minimum layouts remain usable under Full HD and 4K DPI emulation',
  { timeout: 120000 },
  async () => {
    const workspace = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await workspace.evaluate('globalThis.__workspaceStart()')
      // Emulated screen dimensions do not enforce native window constraints or model taskbars.
      for (const [screenWidth, screenHeight, scale] of [
        [1920, 1080, 1],
        [1920, 1080, 1.25],
        [3840, 2160, 1.5],
        [3840, 2160, 2],
        [3840, 2160, 2.5],
        [3840, 2160, 3],
      ]) {
        for (const [width, height] of [
          [1360, 760],
          [1100, 720],
        ]) {
          await workspace.send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: scale,
            mobile: false,
            screenWidth: Math.round(screenWidth / scale),
            screenHeight: Math.round(screenHeight / scale),
          })
          const actual = await workspace.evaluate(
            '({width:innerWidth,height:innerHeight,scale:devicePixelRatio,screenWidth:screen.width,screenHeight:screen.height})',
          )
          assert.deepEqual(actual, {
            width,
            height,
            scale,
            screenWidth: Math.round(screenWidth / scale),
            screenHeight: Math.round(screenHeight / scale),
          })
          for (const theme of ['Terminal Style', 'DM Style (Dark)', 'DM Style', 'Markdown Style']) {
            await workspace.evaluate(
              `globalThis.__workspaceCombination(true,true,${JSON.stringify(theme)})`,
            )
          }
          for (const [left, right] of [
            [false, true],
            [true, false],
            [false, false],
            [true, true],
          ]) {
            await workspace.evaluate(
              `globalThis.__workspaceCombination(${left},${right},"Terminal Style")`,
            )
          }
        }
      }
      await workspace.evaluate('globalThis.__workspaceStop()')
    } finally {
      await workspace.close()
    }
  },
)

test(
  'Session Navigator view choice persists across app mounts and tolerates storage failure',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.evaluate('globalThis.__navigatorModePreferenceCase()')
    } finally {
      await app.close()
    }
  },
)

test(
  'Session Navigator pages, hierarchy, badges, selection and Reload preserve the existing workspace',
  { timeout: 60000 },
  async () => {
    const navigatorHarness = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await navigatorHarness.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      await navigatorHarness.evaluate('globalThis.__navigatorCase()')
      const point = await navigatorHarness.evaluate('globalThis.__startInfoInputCase()')
      for (const [index, key, code, keyCode] of [
        [1, 'Enter', 'Enter', 13],
        [2, ' ', 'Space', 32],
      ] as const) {
        const text = key === 'Enter' ? '\r' : ' '
        await navigatorHarness.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          text,
          unmodifiedText: text,
        })
        await navigatorHarness.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key,
          code,
          windowsVirtualKeyCode: keyCode,
        })
        await navigatorHarness.evaluate(`globalThis.__assertInfoInputCase(${index})`)
      }
      await navigatorHarness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
      await navigatorHarness.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'left',
        clickCount: 1,
        ...point,
      })
      await navigatorHarness.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'left',
        clickCount: 1,
        ...point,
      })
      await navigatorHarness.evaluate('globalThis.__assertInfoInputCase(3)')
      const accessibility = await navigatorHarness.send('Accessibility.getFullAXTree')
      if (
        !accessibility.nodes.some(
          (node: any) =>
            node.role?.value === 'button' &&
            node.name?.value === 'Title information' &&
            node.description?.value === '01a16795 · Title not found on this device.',
        )
      ) {
        throw new Error('Info must expose its exact tooltip text as an accessible description')
      }
      const rowPoint = await navigatorHarness.evaluate('globalThis.__duplicateRowInputPoint()')
      await navigatorHarness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rowPoint })
      await navigatorHarness.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
      await navigatorHarness.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
      await navigatorHarness.evaluate('globalThis.__assertInfoInputCase(3)')
      await navigatorHarness.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'left',
        clickCount: 1,
        ...rowPoint,
      })
      await navigatorHarness.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'left',
        clickCount: 1,
        ...rowPoint,
      })
      await navigatorHarness.evaluate('globalThis.__assertDuplicateRowInput()')
      await navigatorHarness.evaluate('globalThis.__stopInfoInputCase()')
    } finally {
      await navigatorHarness.close()
    }
  },
)

for (const name of [
  'message references activate once and survive Refresh across all themes',
  'browser completion uses existing text elements in every theme',
  'literal text keeps whitespace, geometry, selection and fonts without token wrappers',
  'DM inline code is readable in both speaker bubbles without changing other themes or fenced code',
  'empty theme guidance preserves text and gives every role and release state readable contrast',
  'constructor keeps breaks, entities, empty leaves and inert destinations',
  'all four themes preserve original semantic and table assertions and collapse',
  'attachment preserves subtree identity and cleans replacement and unmount listeners',
  'pending and superseded link completions cannot update disposed or newer content',
]) {
  test(name, { timeout: 30000 }, async () => {
    await harness.evaluate(`globalThis.__domCases[${JSON.stringify(name)}]()`)
  })
}

test(
  'filtered messages retain DOM, current handlers, duplicate identity and Refresh across four themes',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/filter-reuse-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.evaluate('globalThis.__filterReuseCase()')
    } finally {
      await app.close()
    }
  },
)

test(
  'App retains transcript through refresh, append and failure while preserving initial load',
  { timeout: 60000 },
  async () => {
    const refreshHarness = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/refresh-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await refreshHarness.evaluate('globalThis.__refreshCase()')
    } finally {
      await refreshHarness.close()
    }
  },
)

test(
  'Both Refresh buttons load plain and compressed sessions and preserve Collection across format changes',
  { timeout: 60000 },
  async () => {
    const refreshHarness = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/refresh-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await refreshHarness.evaluate('globalThis.__refreshButtonsCase()')
    } finally {
      await refreshHarness.close()
    }
  },
)

test(
  'Collection toolbar, notice layout, headers and panel navigation preserve their contracts',
  { timeout: 60000 },
  async () => {
    const collectionHarness = await startClientHarness({
      entry: fileURLToPath(
        new URL('./helpers/collection-ui-client.ts', import.meta.url),
      ).replaceAll('\\', '/'),
    })
    try {
      await collectionHarness.evaluate('globalThis.__collectionUiCase()')
    } finally {
      await collectionHarness.close()
    }
  },
)

test(
  'system font choices apply independently, restore defaults and persist without changing session data',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      await app.evaluate('globalThis.__fontCase()')
    } finally {
      await app.close()
    }
  },
)

test(
  'header halves, appearance selectors and inset arrows contain long values at default and minimum widths',
  { timeout: 60000 },
  async () => {
    const app = await startClientHarness({
      entry: fileURLToPath(new URL('./helpers/navigator-client.ts', import.meta.url)).replaceAll(
        '\\',
        '/',
      ),
    })
    try {
      for (const [width, height] of [
        [1360, 760],
        [1100, 720],
      ]) {
        await app.send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        })
        await app.evaluate('globalThis.__headerLayoutCase()')
      }
    } finally {
      await app.close()
    }
  },
)

test('App opens attachment references and navigates created sessions through the load workflow', { timeout: 60000 }, async () => {
  const app = await startClientHarness({ entry: fileURLToPath(new URL('./helpers/refresh-client.ts', import.meta.url)).replaceAll('\\', '/') })
  try { await app.evaluate('globalThis.__referenceNavigationCase()') } finally { await app.close() }
})
