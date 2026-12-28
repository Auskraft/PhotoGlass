// Normal and mirrored EXIF orientations, crop geometry and real pixels. No personal photos.
const { chromium, firefox } = require('playwright')
const waitForExport = require('./download.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const sharp = require('sharp')
const JSZip = require('jszip')
const file = pathToFileURL(path.resolve(__dirname, '../dist/PhotoGlass.html')).href
const ff = process.argv.includes('firefox')
const output = path.resolve(__dirname, 'results/geometry-' + (ff ? 'firefox' : 'chromium'))
fs.mkdirSync(output, { recursive: true })
function pattern(w, h) {
  const b = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3
      b[i] = Math.floor(25 + (x / w) * 195)
      b[i + 1] = Math.floor(28 + (y / h) * 183)
      b[i + 2] = x > w / 3 && y < h / 2 ? 31 : 194
    }
  return sharp(b, { raw: { width: w, height: h, channels: 3 } })
}
async function run() {
  const browser = await (ff ? firefox : chromium).launch(
    ff ? {} : { executablePath: process.env.PHOTOGLASS_CHROMIUM },
  )
  const errors = []
  try {
    const p = await browser.newPage({
      viewport: { width: 1320, height: 820 },
      reducedMotion: 'reduce',
      acceptDownloads: true,
    })
    p.setDefaultTimeout(9500)
    p.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push('External request ' + r.url())
    })
    const click = (s) => p.locator(s).click()
    const ready = async (n) =>
      p.waitForFunction(
        (n) =>
          state.items.length === n &&
          !state.loading &&
          state.result &&
          state.result.item === state.items[state.index] &&
          document.querySelector('#summary').getAttribute('aria-busy') === 'false' &&
          document.querySelector('#preview').complete &&
          document.getElementById('preview').naturalWidth === state.result.w,
        n,
      )
    const result = async () =>
      Buffer.from(
        await p.evaluate(async () => {
          const blob = state.result.blob
          const reader = new FileReader()
          return new Promise((resolve) => {
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.readAsDataURL(blob)
          })
        }),
        'base64',
      )
    const expectedSize = async (w, h) => {
      const size = await p.evaluate(() => [state.result.w, state.result.h])
      assert.deepEqual(size, [w, h])
    }
    const pixels = async (b) => sharp(b).removeAlpha().raw().toBuffer()
    const getDownload = async (s) => {
      const data = await waitForExport(p, s)
      return fs.readFileSync(await data.path())
    }
    await p.goto(file + '#empty')
    await p.click('#catalog')
    await click('#format')
    await click('[data-ext="png"]')
    await click('#apply')
    const files = []
    for (let orientation = 1; orientation <= 8; orientation++) {
      files.push({
        name: 'exif-' + orientation + '.jpg',
        mimeType: 'image/jpeg',
        buffer: await pattern(160, 100)
          .withMetadata({ orientation })
          .jpeg({ quality: 97, chromaSubsampling: '4:4:4' })
          .toBuffer(),
      })
    }
    const sizes = [
      [91, 91],
      [503, 111],
      [312, 601],
      [143, 965],
      [1500, 1000],
      [1000, 1500],
      [800, 800],
    ]
    for (const [w, h] of sizes)
      files.push({
        name: 'img-' + w + 'x' + h + '.png',
        mimeType: 'image/png',
        buffer: await pattern(w, h).png().toBuffer(),
      })
    const formats = ['png', 'webp']
    for (const fmt of formats) {
      for (let orientation = 1; orientation <= 8; orientation++) {
        const buffer = await pattern(160, 100)
          .withMetadata({ orientation })
          [fmt]({ lossless: true })
          .toBuffer()
        files.push({ name: fmt + '-' + orientation + '.' + fmt, mimeType: 'image/' + fmt, buffer })
      }
    }
    await p.setInputFiles('#picker', files)
    await ready(files.length)
    const shape = await p.evaluate(() =>
      state.items.map((x) => [x.w, x.h, x.geometry.ratio, x.geometry.standard, x.geometry.orientation]),
    )
    for (let i = 0; i < 8; i++)
      assert.deepEqual(shape[i].slice(0, 3), i < 4 ? [160, 100, '8:5'] : [100, 160, '5:8'])
    assert.equal(shape[8][4], 'Квадратное')
    assert.equal(shape[9][3], false)
    assert.equal(shape[10][4], 'Вертикальное')
    assert.equal(shape[11][3], false)
    assert.equal(shape[12][4], 'Горизонтальное')
    const visible = await result()
    await click('#save')
    const zip = await JSZip.loadAsync(
      await getDownload((await p.locator('#zip').count()) ? '#zip' : '#apply'),
    )
    const read = (name) => zip.file(name + '-madlen.png').async('nodebuffer')
    for (let o = 1; o <= 8; o++) {
      const buf = await read('exif-' + o)
      const expected = await sharp(files[o - 1].buffer)
        .autoOrient()
        .removeAlpha()
        .raw()
        .toBuffer()
      const decoded = await pixels(buf)
      if (o === 1) assert(visible.equals(buf), 'preview must equal the saved bytes')
      assert.equal(decoded.length, expected.length)
      const error = decoded.reduce((sum, v, i) => sum + Math.abs(v - expected[i]), 0) / expected.length
      assert(error < 3, 'Wrong EXIF transform ' + o + ' (mean error ' + error + ')')
    }
    for (const [w, h] of sizes) {
      const buf = await read('img-' + w + 'x' + h)
      const m = await sharp(buf).metadata()
      const scale = Math.min(1080 / Math.max(w, h), 1)
      assert.deepEqual([m.width, m.height], [Math.round(w * scale), Math.round(h * scale)])
      const raw = await sharp(buf).ensureAlpha().raw().toBuffer()
      for (const i of [0, m.width - 1, m.width * (m.height - 1), m.width * m.height - 1]) {
        const [r, g, b, a] = raw.subarray(i * 4, i * 4 + 4)
        assert(
          a === 255 && r > 10 && g > 10 && b > 10 && r < 245 && g < 245 && b < 245,
          'no bars, no empty corners',
        )
      }
    }
    for (const [index, fmt] of formats.entries())
      for (let o = 1; o <= 8; o++) {
        const buf = await read(fmt + '-' + o)
        const source = files[8 + sizes.length + index * 8 + o - 1]
        const expected = await sharp(source.buffer)
          .autoOrient()
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })
        const meta = await sharp(buf).metadata()
        assert.deepEqual([meta.width, meta.height], [expected.info.width, expected.info.height])
        const decoded = await pixels(buf)
        const error =
          decoded.reduce((sum, v, i) => sum + Math.abs(v - expected.data[i]), 0) / expected.data.length
        assert(error < 3, 'Wrong ' + fmt + ' transform ' + o + ' (mean error ' + error + ')')
      }
    console.log(
      'JPG, PNG and WebP EXIF 1–8 including reflections, ' +
        files.length +
        ' images, no padding, no enlargement and exact saved preview OK',
    )
    await click('#files')
    await click('#clear-list')
    const source = await pattern(1000, 600).png().toBuffer()
    await p.setInputFiles('#picker', { name: 'Образец.png', buffer: source, mimeType: 'image/png' })
    await ready(1)
    await click('#size')
    assert.equal(await p.inputValue('#ratio'), 'auto')
    await p.selectOption('#axis', 'box')
    await p.fill('#maxW', '520')
    await p.fill('#maxH', '250')
    await click('#apply')
    await ready(1)
    await expectedSize(417, 250)
    await click('#size')
    await p.selectOption('#axis', 'long')
    await p.fill('#pixels', '800')
    await p.selectOption('#ratio', '3:4')
    await click('#apply')
    await ready(1)
    await expectedSize(600, 360)
    for (const [ratio, w, h] of [
      ['4:3', 800, 480],
      ['1:1', 800, 480],
      ['16:9', 750, 450],
      ['custom', 400, 240],
    ]) {
      await click('#size')
      await p.selectOption('#ratio', ratio)
      if (ratio === 'custom') {
        await p.fill('#ratioX', '1')
        await p.fill('#ratioY', '2')
      }
      await click('#apply')
      await ready(1)
      await expectedSize(w, h)
    }
    await click('#size')
    await p.selectOption('#ratio', 'auto')
    await p.selectOption('#axis', 'original')
    await click('#apply')
    await ready(1)
    await expectedSize(1000, 600)
    await click('#catalog')
    await ready(1)
    await expectedSize(1200, 1600)
    const printable = await result()
    const metadata = await sharp(printable).metadata()
    assert.deepEqual([metadata.format, metadata.density], ['jpeg', 72])
    const jpeg = await sharp(printable).raw().toBuffer()
    // Inspect the white field away from the lossy DCT boundary. Check exact edge pixels in PNG below.
    assert.deepEqual([...jpeg.subarray(3 * (1200 * 500 + 64), 3 * (1200 * 500 + 64) + 3)], [255, 255, 255])
    await p.locator('#quality').press('ArrowLeft')
    await ready(1)
    assert.equal(await p.inputValue('#quality'), '84')
    await click('#catalog')
    await ready(1)
    await expectedSize(1000, 600)
    assert.equal(await p.locator('#format-now').innerText(), 'PNG')
    await click('#size')
    await p.selectOption('#ratio', '3:4')
    await p.selectOption('#frame-fit', 'whole')
    await click('#apply')
    await ready(1)
    await expectedSize(1200, 1600)
    const catalogue = await sharp(await result())
      .ensureAlpha()
      .raw()
      .toBuffer()
    const sample = (x, y) => [...catalogue.subarray(4 * (1200 * y + x), 4 * (1200 * y + x) + 4)]
    assert.deepEqual(sample(0, 0), [255, 255, 255, 255])
    assert.deepEqual(sample(99, 500), [255, 255, 255, 255])
    assert(sample(100, 500)[0] < 50)
    assert.deepEqual(sample(1100, 1099), [255, 255, 255, 255])
    assert(sample(1099, 1099)[0] > 200)
    await click('#size')
    await p.selectOption('#ratio', 'auto')
    await click('#apply')
    await ready(1)
    await click('#catalog')
    await ready(1)
    assert.equal(await p.inputValue('#quality'), '84')
    await expectedSize(1200, 1600)
    await click('#catalog')
    await ready(1)
    await expectedSize(1000, 600)
    assert((await pixels(await result())).equals(await pixels(source)))
    console.log(
      'Auto bounds, preset and custom ratios, 1200×1600 catalogue, no implicit stretching and restoration OK',
    )
    await click('#edit')
    await p.waitForSelector('#crop[open]')
    await click('#turn-right')
    await click('#crop-commit')
    await ready(1)
    await expectedSize(600, 1000)
    const clockwise = await sharp(source).rotate(90).raw().toBuffer()
    assert((await pixels(await result())).equals(clockwise), 'clockwise rotation')
    await click('#undo')
    await ready(1)
    assert((await pixels(await result())).equals(await pixels(source)))
    await click('#edit')
    await click('#turn-left')
    await click('#crop-commit')
    await ready(1)
    assert(
      (await pixels(await result())).equals(await sharp(source).rotate(270).raw().toBuffer()),
      'counterclockwise rotation',
    )
    await click('#edit')
    await click('#crop-reset')
    await p.selectOption('#crop-ratio', '3:4')
    await click('#turn-right')
    await click('#crop-commit')
    await ready(1)
    await expectedSize(600, 450)
    const exp = await sharp(source)
      .extract({ left: 275, top: 0, width: 450, height: 600 })
      .rotate(90)
      .raw()
      .toBuffer()
    assert((await pixels(await result())).equals(exp), 'rotate selected area')
    await click('#edit')
    await click('#crop-reset')
    await p.selectOption('#crop-ratio', '1:1')
    const rect = await p.locator('#crop-box').boundingBox()
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x - 35, y, { steps: 7 })
    await p.mouse.up()
    const after = await p.locator('#crop-box').boundingBox()
    assert(after.x < rect.x - 30)
    const corner = await p.locator('.handle.se').boundingBox()
    await p.mouse.move(corner.x + 16, corner.y + 16)
    await p.mouse.down()
    await p.mouse.move(corner.x - 44, corner.y - 44, { steps: 6 })
    await p.mouse.up()
    const smaller = await p.locator('#crop-box').boundingBox()
    assert(smaller.width < after.width - 51 && Math.abs(smaller.width - smaller.height) < 1)
    await click('#crop-precision')
    await p.fill('#crop-w', '240')
    await p.locator('#crop-w').blur()
    await p.fill('#crop-x', '95')
    await p.locator('#crop-x').blur()
    await p.fill('#crop-y', '62')
    await p.locator('#crop-y').blur()
    await click('#crop-commit')
    await ready(1)
    await expectedSize(240, 240)
    const expected = await sharp(source)
      .extract({ width: 240, height: 240, left: 95, top: 62 })
      .raw()
      .toBuffer()
    assert((await pixels(await result())).equals(expected))
    await click('#edit')
    await click('#crop-reset')
    await p.keyboard.press('Escape')
    await ready(1)
    assert((await pixels(await result())).equals(expected))
    await click('#save')
    const outputFile = await getDownload('#apply')
    assert(outputFile.equals(await result()))
    console.log('Clockwise/counter-clockwise, pan, corner drag, exact coordinates, cancel and commit OK')
    await click('#prompt')
    const prompt = fs.readFileSync(path.resolve(__dirname, '../src/PromtGPT.md'), 'utf8')
    await p.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (s) => {
            window.written = s
          },
        },
      })
    })
    await click('#apply')
    assert.equal(await p.evaluate(() => window.written), prompt)
    assert.equal(await p.locator('#apply').innerText(), 'Скопировано')
    await click('#close')
    assert.deepEqual(errors, [])
    console.log('Complete prompt passed to clipboard API. No external requests.')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
