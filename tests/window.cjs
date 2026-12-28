// Compare the real editor layout with the standalone reference, then exercise the Windows frame.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const offline = path.resolve(__dirname, '../dist/PhotoGlass.html')
const windows = 'https://photoglass.invalid/'
const selectors = [
  '.toolbar',
  '.identity',
  '.actions',
  '#prompt',
  '#add',
  '.window-buttons',
  '.viewer',
  '.summary',
  '.strip',
  '#settings',
  '#catalog',
  '#mode-label',
  '#size',
  '#quality',
  '#save',
]
async function bounds(page) {
  return page.evaluate((selectors) => {
    const shell = document.querySelector('.shell').getBoundingClientRect()
    return Object.fromEntries(
      selectors.map((selector) => {
        const r = document.querySelector(selector).getBoundingClientRect()
        return [selector, [r.x - shell.x, r.y - shell.y, r.width, r.height]]
      }),
    )
  }, selectors)
}
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PHOTOGLASS_CHROMIUM })
  try {
    const page = await browser.newPage({ viewport: { width: 932, height: 780 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const ready = async () => {
      await page.waitForFunction(() => state.result && !state.loading)
      await page.evaluate(() => document.fonts.ready)
    }
    await page.goto(pathToFileURL(offline).href)
    await ready()
    await page.click('#catalog')
    await ready()
    const prototype = await bounds(page)
    // Route the embedded page locally. No connection or native window is required in CI.
    const html = fs.readFileSync(offline, 'utf8')
    // Pause the first navigation before the heavyweight samples and app bundle.
    // The first paint must already have the same outline as the running editor.
    const beforeScripts = html.indexOf('<script type="application/json" id="prompt-data">')
    assert(beforeScripts > 0)
    let startup = true
    await page.route(windows, (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: startup ? html.slice(0, beforeScripts) : html,
      }),
    )
    await page.addInitScript(() => {
      window.edges = []
      if (!window.chrome) window.chrome = {}
      window.toggleGlass = (glass) => receive({ data: { type: 'window', maximized: expanded, glass } })
      let receive,
        expanded = false
      window.chrome.webview = {
        addEventListener: (_, handler) => {
          receive = handler
        },
        postMessage: ({ action, edge, id }) => {
          if (action === 'resize') window.edges.push(edge)
          if (action === 'maximize') {
            expanded = !expanded
            receive({ data: { type: 'window', maximized: expanded, glass: false } })
          }
          receive({ data: { id } })
        },
      }
    })
    await page.setViewportSize({ width: 904, height: 674 })
    await page.goto(windows)
    assert.equal(await page.locator('.shell').evaluate((el) => getComputedStyle(el).borderRadius), '0px')
    assert(await page.locator('#photos').isHidden())
    assert(await page.locator('#empty').isVisible())
    assert(await page.locator('#save').isDisabled())
    startup = false
    await page.reload()
    assert(await page.locator('#empty').isVisible(), 'Windows starts with an empty photo list')
    await page.click('#demo')
    await ready()
    assert.equal(await page.getAttribute('#catalog', 'aria-checked'), 'true')
    await page.click('#catalog')
    await ready()
    const native = await bounds(page)
    for (const selector of selectors) {
      native[selector].forEach((value, i) => {
        assert(
          Math.abs(value - prototype[selector][i]) <= 1,
          selector + ' geometry differs from the prototype',
        )
      })
    }
    for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
      await page.click('.frame-grip[data-edge="' + edge + '"]')
    }
    assert.deepEqual(await page.evaluate(() => window.edges), ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'])
    await page.click('#maximize')
    assert.equal(await page.locator('.frame-grip:visible').count(), 0)
    assert.equal(await page.locator('.shell').evaluate((el) => getComputedStyle(el).borderRadius), '0px')
    await page.click('#maximize')
    assert.equal(await page.locator('.shell').evaluate((el) => getComputedStyle(el).borderRadius), '0px')
    // The material may change, but the compositor must stay the only owner of the outline.
    for (const enabled of [true, false]) {
      const layer = await page.evaluate((enabled) => {
        window.toggleGlass(enabled)
        const css = getComputedStyle(document.getElementById('studio'))
        return [css.borderRadius, css.boxShadow, css.backdropFilter, css.backgroundColor]
      }, enabled)
      assert.deepEqual(layer.slice(0, 3), ['0px', 'none', 'none'])
      assert.equal(layer[3].startsWith('rgba('), enabled)
      assert.deepEqual(await bounds(page), native)
    }
    await page.click('#prompt')
    const icons = await page.evaluate(async () => {
      const icons = Array.from(document.querySelectorAll('img.prompt-glyph'))
      await Promise.all(icons.map((img) => img.decode()))
      return [
        icons.length,
        new Set(icons.map((img) => img.src)).size,
        icons.every((img) => img.naturalWidth > 0),
      ]
    })
    assert.deepEqual(icons, [2, 1, true])
    await page.keyboard.press('Escape')
    const sizes = [
      // Short work areas from laptop displays with large Windows scale factors.
      [894, 448],
      [904, 476],
      [904, 512],
      [904, 550],
      [904, 591],
      [904, 628],
      [904, 656],
      [890, 640],
      [904, 674],
      [960, 674],
      [1024, 674],
      [1100, 730],
      [1150, 780],
      [1280, 720],
      [1280, 800],
      [1366, 768],
      [1390, 906],
      [1536, 865],
      [1920, 640],
      [1920, 1080],
      [2560, 1440],
    ]
    const modes = ['web', 'print', 'catalog', 'catalog-high']
    for (const mode of modes) {
      if (mode === 'catalog') await page.click('#catalog')
      else if (mode === 'catalog-high') {
        await page.locator('#quality').press('End')
        assert(await page.locator('#quality-tip').isVisible())
      } else await page.click('[data-mode="' + mode + '"]')
      await ready()
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        const fits = await page.evaluate(() => {
          const shell = document.getElementById('studio'),
            panel = document.getElementById('settings')
          const save = document.getElementById('save').getBoundingClientRect()
          return (
            shell.clientWidth >= innerWidth - 2 &&
            shell.offsetHeight === innerHeight &&
            panel.scrollHeight <= panel.clientHeight + 1 &&
            panel.scrollWidth <= panel.clientWidth + 1 &&
            save.y > 0 &&
            save.bottom <= panel.getBoundingClientRect().bottom &&
            save.bottom < innerHeight &&
            document.body.scrollWidth === innerWidth
          )
        })
        assert(fits, mode + ' at ' + width + 'x' + height)
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'Windows layout matched the prototype within 1 px. Checked all 8 edges, prompt icons and ' +
        modes.length * sizes.length +
        ' window states.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
