const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { chromium, firefox } = require('playwright')
const base = path.resolve(__dirname, '../dist')
const file = pathToFileURL(path.join(base, 'PhotoGlass.html')).href
const run = async (viewports) => {
  const isFirefox = process.argv.includes('firefox')
  const shell = process.env.PHOTOGLASS_CHROMIUM || undefined
  const browser = await (isFirefox ? firefox : chromium).launch(isFirefox ? {} : { executablePath: shell })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: process.argv.includes('motion') ? 'no-preference' : 'reduce',
      deviceScaleFactor: process.argv.includes('retina') ? 2 : 1,
    })
    page.on('pageerror', (e) => console.error(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text().slice(0, 220))
    })
    await page.goto(file + (process.argv.includes('empty') ? '#empty' : ''))
    if (!process.argv.includes('empty'))
      await page.waitForFunction(
        () => document.querySelector('#summary').getAttribute('aria-busy') === 'false',
        null,
        { timeout: 5000 },
      )
    await page.evaluate(() => document.fonts.ready)
    if (process.env.TEST_PHOTO) {
      await page.setInputFiles('#picker', process.env.TEST_PHOTO)
      await page.waitForFunction(() => document.querySelectorAll('.thumb').length === 1)
    }
    for (const k of process.argv.slice(2)) {
      if (k.startsWith('@')) await page.locator('#' + k.slice(1)).click()
      if (k === 'dark') await page.locator('#theme').click()
      if (k.startsWith('crop=')) await page.selectOption('#crop-ratio', k.slice(5))
      if (k.startsWith('ratio=')) await page.selectOption('#ratio', k.slice(6))
      if (k.startsWith('%')) await page.locator('[data-mode="' + k.slice(1) + '"]').click()
    }
    for (const v of viewports) {
      const [width, height] = v.split('x').map(Number)
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(260)
      const pathOut = path.join(
        base,
        '../tests/results/views',
        (process.env.SHOT || 'view') + '-' + v + '.png',
      )
      console.log(
        v,
        await page.evaluate(() => {
          const f = (s) => {
            const x = document.querySelector(s).getBoundingClientRect()
            return [x.x, x.y, x.width, x.height].map(Math.round).join(',')
          }
          return [
            document.body.scrollWidth,
            document.body.scrollHeight,
            f('.shell'),
            f('.viewer'),
            f('.settings'),
            f('.summary'),
            f('.strip'),
            f('.thumbs'),
            document.querySelector('#thumbs').scrollWidth,
          ]
        }),
      )
      await page.screenshot({ path: pathOut, fullPage: true, animations: 'disabled' })
    }
  } finally {
    await browser.close()
  }
}
const sizes = process.argv.slice(2).filter((n) => /^\d+x\d+$/.test(n))
run(sizes.length ? sizes : ['1440x900']).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
