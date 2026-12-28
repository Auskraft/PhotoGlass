const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const axe = require('axe-core')
const url = pathToFileURL(path.join(__dirname, '../dist/PhotoGlass.html')).href
async function run() {
  const b = await chromium.launch({ executablePath: process.env.PHOTOGLASS_CHROMIUM })
  try {
    const p = await b.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' })
    p.setDefaultTimeout(6000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(url)
    await p.waitForFunction(() => state.result)
    await p.evaluate(() => document.fonts.ready)
    const audit = async (id) => {
      await p.evaluate(axe.source)
      const problems = await p.evaluate(async () => {
        const r = await axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        })
        return r.violations.map((v) => [
          v.id,
          v.nodes.map((n) => n.target.join(' ')),
          v.nodes[0].failureSummary,
        ])
      })
      for (const v of problems) errors.push(id + ': ' + v.join(' '))
    }
    const sizes = [
      [1920, 1080],
      [1440, 900],
      [1366, 768],
      [1280, 720],
      [1024, 640],
      [900, 670],
      [860, 670],
      [700, 840],
      [480, 780],
      [390, 844],
      [320, 568],
    ]
    const check = async (tag, desktop = false) => {
      const result = await p.evaluate(() => {
        const root = document.documentElement
        const r = { width: root.scrollWidth, height: document.body.scrollHeight }
        r.overlap = Array.from(
          document.querySelectorAll(
            '.toolbar button,.option,.modes button,.actions .primary,#catalog,.stat,.saving,dialog[open] .sheet-footer button,dialog[open] .crop-actions button',
          ),
        )
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((e) => e.id || e.className)
        const d = document.querySelector('dialog[open]')
        if (d && d.scrollWidth > d.clientWidth + 2) r.horizontalScroll = d.id
        const confirm = d?.querySelector('#apply,#crop-commit')
        if (confirm && confirm.offsetHeight)
          r.confirmVisible = confirm.getBoundingClientRect().bottom <= innerHeight
        return r
      })
      const { width, height } = p.viewportSize()
      if (
        result.width > width + 1 ||
        result.overlap.length ||
        result.horizontalScroll ||
        result.confirmVisible === false ||
        (desktop && width >= 1000 && result.height > height + 1)
      )
        errors.push([tag, width, height, JSON.stringify(result)].join(' '))
    }
    await audit('quick')
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height })
      await check('catalogue', true)
      assert.equal(await p.locator('#settings button:visible').count(), 2)
    }
    await p.setViewportSize({ width: 1366, height: 768 })
    await p.click('#catalog')
    await p.waitForFunction(() => state.result?.w === 1080)
    await audit('light')
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height })
      await check('main', true)
      await p.click('#size')
      await check('size')
      await p.selectOption('#axis', 'box')
      await p.selectOption('#ratio', 'custom')
      await check('size+custom')
      await p.click('#close')
      await p.click('#prompt')
      await check('prompt')
      await p.click('#close')
      await p.click('#edit')
      await p.waitForSelector('#crop[open]')
      await check('edit')
      await p.click('#crop-close')
      await p.click('[data-mode="custom"]')
      await check('manual')
      await p.click('#close')
    }
    await p.setViewportSize({ width: 1340, height: 860 })
    for (const button of ['size', 'density', 'format', 'prompt', 'edit', 'help', 'save']) {
      await p.click('#' + button)
      await p.waitForSelector('dialog[open]')
      await audit(button)
      await p.keyboard.press('Escape')
    }
    await p.click('#theme')
    await audit('dark')
    await p.click('#files')
    await p.click('#clear-list')
    await p.click('#dismiss')
    await audit('empty')
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    await p.click('#demo')
    await p.waitForFunction(() => state.result)
    await p.click('#catalog')
    await p.click('#next')
    await p.waitForFunction(() => state.result?.w === 1200)
    await p.click('#edit')
    await p.click('#turn-right')
    await p.click('#turn-left')
    await p.click('#crop-commit')
    await p.waitForTimeout(520)
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.click('#catalog')
    const movement = await p.evaluate(
      () =>
        document
          .getAnimations()
          .filter((a) => a.effect.getKeyframes().some((k) => k.transform || k.scale || k.translate)).length,
    )
    assert.equal(movement, 0)
    if (errors.length) {
      console.error(errors.join('\n'))
      process.exitCode = 1
    } else
      console.log(
        '11 sizes, dialogs, keyboard dismissal, both themes, motion preferences and accessibility checks passed',
      )
  } finally {
    await b.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
