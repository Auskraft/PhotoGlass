/* End-to-end tests against the single offline HTML file. All writes are to a separate QA directory. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium, firefox } = require('playwright')
const JSZip = require('jszip'),
  sharp = require('sharp')
const root = path.resolve(__dirname, '..')
const output = path.join(root, 'dist')
const file = pathToFileURL(path.join(output, 'PhotoGlass.html')).href
const ff = process.argv.includes('firefox')
const work = path.join(root, 'tests/results', ff ? 'firefox' : 'chromium')
fs.mkdirSync(work, { recursive: true })
const shell = process.env.PHOTOGLASS_CHROMIUM || undefined
const errors = [],
  external = []
const getMeta = async (buffer, w, h, dpi, fmt, alpha) => {
  const meta = await sharp(buffer).metadata()
  console.log(
    'Checked',
    meta.format,
    meta.width + '×' + meta.height,
    (meta.density || 'EXIF') + ' DPI',
    meta.hasAlpha ? 'RGBA' : 'RGB',
    buffer.length + ' bytes',
  )
  assert.deepEqual([meta.width, meta.height], [w, h])
  assert.equal(meta.format, fmt)
  if (alpha !== undefined) assert.equal(meta.hasAlpha, alpha)
  await sharp(buffer).raw().toBuffer()
  if (fmt === 'webp') {
    const i = buffer.indexOf('EXIF')
    assert(i > 12)
    assert.equal(buffer[i + 8], 73)
    assert.equal(buffer.readUInt32LE(i + 8 + 50), dpi)
    assert.equal(buffer.readUInt32LE(i + 8 + 58), dpi)
    assert.equal(buffer.readUInt16LE(i + 8 + 42), 2)
    assert.equal(buffer.readUInt32LE(4) + 8, buffer.length)
    const exif = await require('exifr').parse(meta.exif, { ifd0: true, translateValues: false })
    assert.deepEqual([exif.XResolution, exif.YResolution, exif.ResolutionUnit], [dpi, dpi, 2])
  } else {
    assert.equal(meta.density, dpi)
    if (fmt === 'jpeg') {
      assert.equal(buffer[13], 1)
      assert.equal(buffer.readUInt16BE(14), dpi)
      assert.equal(buffer.readUInt16BE(16), dpi)
    }
  }
}
async function run() {
  const browser = await (ff ? firefox : chromium).launch(ff ? {} : { executablePath: shell })
  try {
    const p = await browser.newPage({
      acceptDownloads: true,
      viewport: { width: 1340, height: 810 },
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(7000)
    p.on('pageerror', (e) => {
      console.error('pageerror', e)
      errors.push(String(e))
    })
    p.on('console', (m) => {
      if (m.type() === 'error') {
        console.error(m.text().slice(0, 160))
        errors.push(m.text().slice(0, 160))
      }
    })
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) external.push(r.url())
    })
    const click = (s) => p.locator(s).click(),
      text = (s) => p.locator(s).innerText()
    const ready = async (n) =>
      p.waitForFunction(
        (n) =>
          document.querySelector('#summary').getAttribute('aria-busy') === 'false' &&
          document.querySelectorAll('.thumb').length === n &&
          !document.querySelector('#save').disabled &&
          document.querySelector('#preview').complete &&
          document.querySelector('#preview').naturalWidth > 0,
        n,
      )
    const download = async (s) => {
      const down = p.waitForEvent('download')
      await click(s)
      const data = await down
      const f = path.join(work, path.basename(data.suggestedFilename()))
      await data.saveAs(f)
      return fs.readFileSync(f)
    }
    const zipDownload = async () => {
      await click('#save')
      const b = await download((await p.locator('#zip').count()) ? '#zip' : '#apply')
      return JSZip.loadAsync(b, { checkCRC32: true })
    }
    const chooseFormat = async (fmt) => {
      await click('#format')
      await click('[data-ext="' + fmt + '"]')
      await click('#apply')
    }
    await p.goto(file)
    await ready(5)
    assert.equal(await p.locator('#catalog').getAttribute('aria-checked'), 'true')
    assert.equal(await p.locator('#catalog').getAttribute('aria-label'), 'Для каталога 1С')
    assert.equal(await p.locator('#settings [role=switch]').count(), 1)
    assert.equal(await p.locator('#settings button:visible').count(), 2)
    for (const id of ['size', 'density', 'format', 'reset', 'advanced-modes', 'advanced-settings'])
      assert(await p.locator('#' + id).isHidden())
    assert.equal(await text('#new-px'), '1200 × 1600 px')
    assert.equal(await p.inputValue('#quality'), '85')
    await click('#save')
    assert(!(await p.locator('#sheet').innerText()).includes('DPI'))
    await click('#close')
    await click('#catalog')
    await ready(5)
    assert(await p.locator('#advanced-settings').isVisible())
    assert.equal(await text('#new-px'), '1080 × 720 px')
    assert.equal(await text('#dpi-now'), '72 DPI')
    await p.locator('.compare:visible [data-show="before"]').click()
    await p.waitForFunction(() => document.querySelector('#preview').naturalWidth === 1536)
    await click('#enlarge')
    assert(await p.locator('#zoom').isVisible())
    await click('#actual')
    assert.equal(await p.locator('#actual').getAttribute('aria-pressed'), 'true')
    await click('#zoom [data-show="after"]')
    await p.waitForFunction(() => document.querySelector('#large-photo').naturalWidth === 1080)
    await p.keyboard.press('Escape')
    await click('#next')
    await ready(5)
    assert((await text('#count')).includes('2 из 5'))
    await p.keyboard.press('ArrowLeft')
    await ready(5)
    assert((await text('#count')).includes('1 из 5'))
    await click('#remove')
    await ready(4)
    await click('#undo')
    await ready(5)
    await click('#theme')
    assert.equal(await p.locator('html').getAttribute('data-theme'), 'dark')
    await click('#theme')
    await click('#help')
    await p.keyboard.press('Escape')
    assert(await p.locator('#help').evaluate((el) => document.activeElement === el))
    const zip = await zipDownload()
    assert.equal(Object.keys(zip.files).length, 5)
    for (const entry of Object.values(zip.files))
      await getMeta(
        await entry.async('nodebuffer'),
        1080,
        entry.name.startsWith('Шоколадный') ? 540 : 720,
        72,
        'jpeg',
      )
    console.log('Demo, zoom, navigation, removal, undo, help, day/night, archive OK')
    await click('#files')
    await click('#clear-list')
    assert(await p.locator('#empty').isVisible())
    assert(await p.locator('#save').isDisabled())
    await click('#undo')
    await ready(5)
    await click('[data-mode="print"]')
    await ready(5)
    assert.equal(await text('#new-px'), '1536 × 1024 px')
    assert.equal(await text('#dpi-now'), '300 DPI')
    await click('#density')
    await p.fill('#dpi-value', '0')
    await click('#apply')
    assert(await p.locator('#dpi-error').isVisible())
    await p.fill('#dpi-value', '2401')
    await click('#apply')
    assert(await p.locator('#dpi-error').isVisible())
    await p.fill('#dpi-value', '144')
    await p.keyboard.press('Enter')
    await ready(5)
    assert.equal(await text('#dpi-now'), '144 DPI')
    await click('#size')
    await p.selectOption('#axis', 'width')
    await p.fill('#pixels', '50.5')
    await click('#apply')
    assert(await p.locator('#pixels-error').isVisible())
    await p.fill('#pixels', '600')
    await click('#apply')
    await ready(5)
    assert.equal(await text('#new-px'), '600 × 400 px')
    await click('#reset')
    await ready(5)
    assert.equal(await text('#dpi-now'), '72 DPI')
    await click('#undo')
    await ready(5)
    assert.equal(await text('#dpi-now'), '144 DPI')
    await click('[data-mode="web"]')
    await ready(5)
    const local = []
    for (const color of ['#bc636f', '#ad2088', '#003344']) {
      const name = path.join(work, 'Пример ' + local.length + '.jpeg')
      await sharp({ create: { width: 720, height: 1280, channels: 3, background: color } })
        .jpeg()
        .toFile(name)
      local.push(name)
    }
    const originals = local.map((f) => fs.readFileSync(f))
    await p.setInputFiles('#picker', local)
    await ready(3)
    assert.equal(await text('#count'), '1 из 3')
    assert.equal(await text('#new-px'), '608 × 1080 px')
    await p.screenshot({ path: path.join(work, 'portrait.png') })
    const archive = await zipDownload()
    assert.equal(Object.keys(archive.files).length, 3)
    for (const entry of Object.values(archive.files))
      await getMeta(await entry.async('nodebuffer'), 608, 1080, 72, 'jpeg')
    local.forEach((f, i) => assert(fs.readFileSync(f).equals(originals[i])))
    await click('#files')
    await click('#clear-list')
    console.log('Custom settings, invalid values, reset, three local photos and original bytes OK')
    const photo = await sharp({ create: { width: 420, height: 240, channels: 3, background: '#3cbeb9' } })
      .withMetadata({ orientation: 6, density: 210 })
      .jpeg()
      .toBuffer()
    const fileOne = { buffer: photo, name: 'Тест.jpg', mimeType: 'image/jpeg' }
    await p.setInputFiles('#picker', fileOne)
    await ready(1)
    assert.equal(await text('#new-px'), '240 × 420 px')
    await click('[data-mode="print"]')
    await ready(1)
    await click('#save')
    const single = await download('#apply')
    await getMeta(single, 240, 420, 300, 'jpeg')
    await click('[data-mode="custom"]')
    await p.selectOption('#axis', 'height')
    await p.fill('#pixels', '210')
    await p.fill('#dpi-value', '144')
    await p.selectOption('#ext', 'png')
    await click('#apply')
    await ready(1)
    assert.equal(await text('#new-px'), '120 × 210 px')
    assert(await p.locator('#quality').isHidden())
    await click('#save')
    const png = await download('#apply')
    await getMeta(png, 120, 210, 144, 'png')
    await chooseFormat('webp')
    await ready(1)
    await click('#save')
    const webp = await download('#apply')
    await getMeta(webp, 120, 210, 144, 'webp')
    await click('#remove')
    const alpha = await sharp({
      create: { width: 128, height: 90, channels: 4, background: { r: 33, g: 99, b: 145, alpha: 0.6 } },
    })
      .png()
      .toBuffer()
    const transparent = { buffer: alpha, name: 'тест.png', mimeType: 'image/png' }
    await p.setInputFiles('#picker', [transparent, fileOne])
    await ready(2)
    const same = await zipDownload()
    assert.deepEqual(Object.keys(same.files), ['тест-madlen.webp', 'Тест-madlen-2.webp'])
    await getMeta(await same.file('тест-madlen.webp').async('nodebuffer'), 128, 90, 144, 'webp', true)
    await chooseFormat('png')
    await ready(2)
    const transparentPng = await zipDownload()
    await getMeta(await transparentPng.file('тест-madlen.png').async('nodebuffer'), 128, 90, 144, 'png', true)
    await p.setInputFiles('#picker', {
      buffer: Buffer.from('broken'),
      name: 'bad.jpg',
      mimeType: 'image/jpeg',
    })
    await p.waitForFunction(() => document.querySelector('#notice').textContent.includes('bad.jpg'))
    await ready(2)
    await click('#dismiss')
    await click('[data-mode="web"]')
    await p.locator('#quality').focus()
    await p.keyboard.press('ArrowLeft')
    await ready(2)
    assert.equal(await text('#quality-now'), '84%')
    await p.locator('#quality').blur()
    // Simulate a drop from Explorer in a separate step.
    await p.evaluate(() => {
      const dt = new DataTransfer()
      const data = document.createElement('canvas')
      data.width = data.height = 12
      const a = Uint8Array.from(atob(data.toDataURL().split(',')[1]), (s) => s.charCodeAt(0))
      dt.items.add(new File([a], 'drag.png', { type: 'image/png' }))
      for (const name of ['dragenter', 'dragover', 'drop'])
        document.dispatchEvent(new DragEvent(name, { dataTransfer: dt, bubbles: true, cancelable: true }))
    })
    await ready(3)
    assert.equal(await text('#new-px'), '12 × 12 px')
    console.log(
      'Single file, rotation, no enlargement, custom sizing, transparent images, duplicate names, drag/drop and quality OK',
    )
    await click('#files')
    await click('#clear-list')
    await click('#demo')
    await ready(5)
    const folderTest = await p.evaluate(async () => {
      const result = { files: [] }
      const sub = {
        name: 'Мои копии',
        getFileHandle: async (name, opt) => {
          if (!opt?.create) throw new DOMException('Not found', 'NotFoundError')
          return {
            createWritable: async () => ({
              write: async (data) => result.files.push([name, data.type, data.size]),
              close: async () => {},
            }),
          }
        },
      }
      let existed = true
      window.showDirectoryPicker = async () => ({
        getDirectoryHandle: async (name, opt) => {
          if (existed) {
            existed = false
            return {}
          }
          if (!opt?.create) throw new DOMException('Not found', 'NotFoundError')
          result.folder = name
          return sub
        },
      })
      document.getElementById('save').click()
      document.getElementById('apply').click()
      const end = Date.now() + 15000
      while (!document.getElementById('sheet-title').textContent.includes('сохранены') && Date.now() < end)
        await new Promise((resolve) => setTimeout(resolve, 60))
      return result
    })
    assert.equal(folderTest.files.length, 5)
    assert(folderTest.folder.endsWith('(2)'))
    await click('#apply')
    console.log('Simulated directory handle with existing folder OK')
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
    console.log(ff ? 'Firefox' : 'Chromium', 'all checks passed. No external requests.')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
