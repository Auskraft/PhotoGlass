// Stress real image decoding, fast preview changes, stopping export and retrying in the same session.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const sharp = require('sharp')
const JSZip = require('jszip')
const file = pathToFileURL(path.resolve(__dirname, '../dist/PhotoGlass.html')).href
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PHOTOGLASS_CHROMIUM })
  try {
    const p = await browser.newPage({
      viewport: { width: 1280, height: 760 },
      acceptDownloads: true,
      reducedMotion: 'no-preference',
    })
    const errors = [],
      downloads = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url())
    })
    p.on('download', (d) => downloads.push(d))
    p.setDefaultTimeout(30000)
    const ready = (n) =>
      p.waitForFunction(
        (n) =>
          state.items.length === n &&
          !state.loading &&
          state.result?.item === state.items[state.index] &&
          state.result?.key === Photo.key(state.cfg) &&
          !document.querySelector('#save').disabled &&
          document.querySelector('#preview').complete,
        n,
      )
    await p.goto(file + '#empty')
    await p.click('#catalog')
    const png = async (width, height) =>
      sharp({ create: { width, height, channels: 4, background: '#d86b68' } })
        .png()
        .toBuffer()
    const header = (await png(1, 1)).subarray(0, 33)
    header.writeUInt32BE(32767, 16)
    header.writeUInt32BE(9000, 20)
    await p.setInputFiles('#picker', { name: 'oversize.png', mimeType: 'image/png', buffer: header })
    await p.waitForFunction(
      () => !state.loading && document.querySelector('#notice').textContent.includes('80 мегапикселей'),
    )
    await p.click('#dismiss')
    const big = await sharp({ create: { width: 6000, height: 4000, channels: 3, background: '#31ae82' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer()
    const files = [{ name: 'Камера.jpg', mimeType: 'image/jpeg', buffer: big }]
    const dims = [[4000, 6000]]
    for (let i = 1; i < 100; i++) {
      const w = 75 + 19 * (i % 11),
        h = 87 + 25 * (i % 13)
      const name =
        i === 1 ? 'con.camera.png' : i === 2 ? 'NUL.png' : i < 8 ? 'Фото.png' : 'фото-' + i + '.png'
      files.push({ name, mimeType: 'image/png', buffer: await png(w, h) })
      dims.push([w, h])
    }
    files.push({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') })
    await p.setInputFiles('#picker', files)
    await ready(100)
    assert((await p.innerText('#notice')).includes('broken.png'))
    assert.equal(await p.innerText('#old-px'), '4000 × 6000 px')
    assert.equal(await p.innerText('#new-px'), '720 × 1080 px')
    assert((await p.innerText('#warning-text')).includes('99 из 100'))
    await p.click('#dismiss')
    await p.evaluate(async () => {
      // Hold the first render open to exercise a stale completion during a new selection.
      const original = Photo.render
      let inFlight = 0
      window.peak = 0
      Photo.render = async (...args) => {
        window.peak = Math.max(window.peak, ++inFlight)
        try {
          await new Promise((resolve) => setTimeout(resolve, 24))
          return await original(...args)
        } finally {
          inFlight--
        }
      }
      document.querySelector('#next').click()
      await new Promise((resolve) => setTimeout(resolve, 14))
      for (let i = 0; i < 120; i++) {
        const q = document.querySelector('#quality')
        q.value = (i % 90) + 5
        q.dispatchEvent(new Event('input'))
        document.querySelector('#next').click()
        if (i % 12 === 0) await new Promise((resolve) => setTimeout(resolve, 4))
      }
      document.querySelectorAll('.thumb')[71].click()
      const slider = document.querySelector('#quality')
      slider.value = 81
      slider.dispatchEvent(new Event('input'))
      window.restoreEncoder = () => (Photo.render = original)
    })
    await ready(100)
    const last = await p.evaluate(() => {
      window.restoreEncoder()
      return [
        state.index,
        state.cfg.quality,
        window.peak,
        document.getElementById('preview').naturalWidth,
        document.getElementById('preview').naturalHeight,
      ]
    })
    assert.deepEqual(last, [71, 81, 1, ...dims[71]])
    console.log('24 MP EXIF image, 99 small files, damaged input, size guard and 120 rapid changes OK')
    const beginZip = async () => {
      await p.click('#save')
      await p.click((await p.locator('#zip').count()) ? '#zip' : '#apply')
    }
    await p.evaluate(() => {
      const watcher = new MutationObserver(() => {
        const progress = document.querySelector('#progress')
        if (progress && progress.value >= 3) {
          watcher.disconnect()
          document.querySelector('#stop').click()
        }
      })
      watcher.observe(document.getElementById('sheet'), { subtree: true, attributes: true, childList: true })
    })
    await beginZip()
    await p.waitForFunction(() => !document.getElementById('sheet').open)
    assert.equal(downloads.length, 0, 'a cancelled archive must never download')
    await ready(100)
    const done = p.waitForEvent('download')
    await beginZip()
    const archive = await JSZip.loadAsync(fs.readFileSync(await (await done).path()))
    const entries = Object.values(archive.files)
    assert.equal(entries.length, 100)
    assert.equal(new Set(entries.map((f) => f.name.toLowerCase())).size, 100)
    assert(entries.every((f) => !f.dir && !/^(con|nul)[.]/i.test(f.name)))
    for (const [i, entry] of entries.entries()) {
      const bytes = await entry.async('nodebuffer')
      const { width, height, density } = await sharp(bytes).metadata()
      assert.deepEqual([width, height, density], [...(i === 0 ? [720, 1080] : dims[i]), 72])
    }
    assert.deepEqual(errors, [])
    console.log(
      'Cancelled a partial ZIP and successfully retried. Verified 100 unique outputs, dimensions and DPI.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
