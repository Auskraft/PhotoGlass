// Build the Windows UI and a standalone, offline browser edition from the same source.
const fs = require('node:fs')
const path = require('node:path')
const lucide = require('lucide')
const here = __dirname
const root = path.resolve(here, '..')
const dest = path.join(root, 'dist')
const sharp = require('sharp')
const read = (file) => fs.readFileSync(path.join(root, 'src', file), 'utf8').replace(/^\uFEFF/, '')
const data = (mime, b) => 'data:' + mime + ';base64,' + Buffer.from(b).toString('base64')
const svg = (s) => data('image/svg+xml', s)
const samples = [
  ['Вишнёвый торт.png', 'cake.png'],
  ['Макароны.webp', 'orchard.webp'],
  ['Шоколадный десерт.webp', 'noir.webp'],
  ['Крем.webp', 'spectra.webp'],
  ['Подарочная коробка.webp', 'ribbon.webp'],
].map(([name, file]) => ({
  name,
  src: data('image/' + file.split('.').at(-1), fs.readFileSync(path.join(root, 'src/samples', file))),
}))
const logo = read('art/logo.svg')
const assets = { logo: svg(logo) }
for (const name of ['web', 'print', 'custom', 'prompt']) assets[name] = svg(read('art/' + name + '.svg'))
for (const lang of ['ru', 'latin'])
  assets[lang] = data('font/woff2', fs.readFileSync(path.join(root, 'src/fonts/onest-' + lang + '.woff2')))
const icons = new Set()
function icon(_, name) {
  if (!lucide[name]) throw Error('Unknown icon ' + name)
  icons.add(name)
  return (
    '<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><use href="#i-' +
    name +
    '"/></svg>'
  )
}
const getAsset = (_, name) => {
  if (!assets[name]) throw Error('Missing asset ' + name)
  return assets[name]
}
const licenses = [
  read('../licenses/Onest.txt'),
  read('../licenses/WebView2.txt'),
  read('../licenses/WebView2.NOTICE.txt'),
  read('../node_modules/lucide/LICENSE'),
  read('../node_modules/jszip/LICENSE.markdown').split('GPL version 3')[0],
].join('\n\n')
const scripts = ['input', 'engine', 'frame', 'motion', 'app', 'crop']
  .map((n) => read(n + '.js'))
  .join('\n;\n')
let html = read('index.html')
  .replace('/*STYLES*/', () =>
    ['photo', 'editor', 'catalog', 'window'].map((name) => read(name + '.css')).join('\n'),
  )
  .replace('/*APP*/', () => scripts)
  .replace(/@asset\((\w+)\)/g, getAsset)
  .replace(/@icon\((\w+)\)/g, icon)
const sprite = Array.from(icons, (n) => {
  const children = lucide[n]
    .map(
      ([tag, attr]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attr)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
  return '<symbol id="i-' + n + '" viewBox="0 0 24 24">' + children + '</symbol>'
}).join('')
html = html
  .replace('<!--SPRITE-->', () => sprite)
  .replace('/*ZIP*/', () => read('../node_modules/jszip/dist/jszip.min.js'))
  .replace('/*SAMPLES*/', () => JSON.stringify(samples))
  .replace('/*PROMPT*/', () => JSON.stringify(read('PromtGPT.md')).replaceAll('<', '\\u003c'))
  .replace('/*LICENSES*/', () => licenses.replaceAll('*/', '* /'))
fs.mkdirSync(dest, { recursive: true })
fs.writeFileSync(path.join(dest, 'PhotoGlass.html'), html)
fs.writeFileSync(path.join(dest, 'PhotoGlass.svg'), logo)
console.log('Built PhotoGlass', Math.round(Buffer.byteLength(html) / 1024) + ' KB', icons.size + ' icons')

// ICO directory with PNG images for the taskbar, file explorer and desktop shortcuts.
async function buildIcon() {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  const images = []
  for (const [i, n] of sizes.entries()) {
    const png = await sharp(Buffer.from(logo)).resize(n, n).png().toBuffer()
    const pos = 6 + i * 16
    header[pos] = header[pos + 1] = n % 256
    header.writeUInt16LE(1, pos + 4)
    header.writeUInt16LE(32, pos + 6)
    header.writeUInt32LE(png.length, pos + 8)
    header.writeUInt32LE(offset, pos + 12)
    offset += png.length
    images.push(png)
    if (n === 256) fs.writeFileSync(path.join(dest, 'icon.png'), png)
  }
  fs.writeFileSync(path.join(dest, 'PhotoGlass.ico'), Buffer.concat([header, ...images]))
}
buildIcon().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

// The standard Unicode installer expects an uncompressed 24-bit Windows bitmap.
async function makeWizardArt() {
  const width = 328,
    height = 628,
    stride = width * 3
  const background = { create: { width, height, channels: 3, background: '#e5ebf3' } }
  const mark = await sharp(Buffer.from(logo)).resize(196, 196).png().toBuffer()
  const panel = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="328" height="628"><rect x="38" y="170" width="252" height="252" rx="74" fill="#ffffff" fill-opacity=".54" stroke="#ffffff" stroke-width="2"/></svg>',
  )
  const pixels = await sharp(background)
    .composite([{ input: panel }, { input: mark, left: 66, top: 198 }])
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const bmp = Buffer.alloc(54 + height * stride)
  bmp.write('BM')
  for (const [pos, value] of [
    [2, bmp.length],
    [10, 54],
    [14, 40],
    [18, width],
    [22, height],
    [34, height * stride],
  ])
    bmp.writeUInt32LE(value, pos)
  bmp.writeUInt16LE(1, 26)
  bmp.writeUInt16LE(24, 28)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (width * y + x) * pixels.info.channels,
        o = 54 + stride * (height - y - 1) + x * 3
      bmp[o] = pixels.data[i + 2]
      bmp[o + 1] = pixels.data[i + 1]
      bmp[o + 2] = pixels.data[i]
    }
  fs.writeFileSync(path.join(dest, 'welcome.bmp'), bmp)
}
makeWizardArt().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
