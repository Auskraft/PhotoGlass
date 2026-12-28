/* Local photo processing for Madlen Photo. Source bytes are never modified. */
const Photo = (() => {
  'use strict'
  const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
  const encoder = new TextEncoder()
  const ascii = (s) => encoder.encode(s)
  const stringAt = (a, start, n) => String.fromCharCode(...a.subarray(start, start + n))
  const uint = (length, n, little = false) => {
    const bytes = new Uint8Array(length)
    for (let i = 0; i < length; i++) bytes[little ? i : length - 1 - i] = n >>> (i * 8)
    return bytes
  }
  function densityJpeg(a, dpi) {
    // JFIF APP0, units in dots per inch. Canvas encoders can omit the marker.
    if (a[2] === 255 && a[3] === 224 && stringAt(a, 6, 5) === 'JFIF\0') {
      a[13] = 1
      a.set(uint(2, dpi), 14)
      a.set(uint(2, dpi), 16)
      return [a]
    }
    return [
      a.subarray(0, 2),
      new Uint8Array([255, 224, 0, 16]),
      ascii('JFIF\0'),
      new Uint8Array([1, 2, 1]),
      uint(2, dpi),
      uint(2, dpi),
      uint(2, 0),
      a.subarray(2),
    ]
  }
  function densityPng(a, dpi) {
    // Replace any existing pHYs and put the new chunk immediately after IHDR.
    const ppm = Math.round(dpi / 0.0254)
    const chunk = new Uint8Array(13)
    chunk.set(ascii('pHYs'))
    chunk.set(uint(4, ppm), 4)
    chunk.set(uint(4, ppm), 8)
    chunk[12] = 1
    let crc = -1
    for (const b of chunk) {
      crc ^= b
      for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
    const view = new DataView(a.buffer, a.byteOffset, a.byteLength)
    const out = [a.subarray(0, 33), uint(4, 9), chunk, uint(4, ~crc)]
    for (let p = 33; p + 12 <= a.length; ) {
      const end = p + view.getUint32(p) + 12
      if (stringAt(a, p + 4, 4) !== 'pHYs') out.push(a.subarray(p, end))
      p = end
    }
    return out
  }
  function densityWebp(a, dpi, w, h) {
    // WebP EXIF payload, little-endian TIFF with XResolution, YResolution, ResolutionUnit.
    const le = (n) => uint(4, n, true)
    const exif = new Uint8Array([
      73,
      73,
      42,
      0,
      ...le(8),
      3,
      0,
      26,
      1,
      5,
      0,
      ...le(1),
      ...le(50),
      27,
      1,
      5,
      0,
      ...le(1),
      ...le(58),
      40,
      1,
      3,
      0,
      ...le(1),
      ...le(2),
      ...le(0),
      ...le(dpi),
      ...le(1),
      ...le(dpi),
      ...le(1),
    ])
    const view = new DataView(a.buffer, a.byteOffset, a.byteLength)
    const chunks = []
    let flags = 8
    for (let p = 12; p + 8 <= a.length; ) {
      const name = stringAt(a, p, 4)
      const len = view.getUint32(p + 4, true)
      const end = p + 8 + len + (len % 2)
      if (name === 'VP8X') flags |= a[p + 8]
      else if (name !== 'EXIF') {
        if (name === 'ALPH' || (name === 'VP8L' && a[p + 12] & 16)) flags |= 16
        chunks.push(a.subarray(p, end))
      }
      p = end
    }
    const body = [
      ascii('WEBPVP8X'),
      le(10),
      le(flags),
      uint(3, w - 1, true),
      uint(3, h - 1, true),
      ...chunks,
      ascii('EXIF'),
      le(exif.length),
      exif,
    ]
    return [ascii('RIFF'), le(body.reduce((n, b) => n + b.length, 0)), ...body]
  }
  const presets = {
    web: { side: 'long', size: 1080, dpi: 72, format: 'jpg', quality: 85 },
    print: { side: 'original', size: 1600, dpi: 300, format: 'jpg', quality: 98 },
    custom: { side: 'long', size: 1080, dpi: 72, format: 'jpg', quality: 85 },
  }
  const labels = { jpg: 'JPG', webp: 'WebP', png: 'PNG' }
  const bytes = (n) => {
    if (n < 1024) return n + ' Б'
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' КБ'
    return (n / 1048576).toFixed(2).replace('.', ',') + ' МБ'
  }
  function geometry(w, h) {
    let a = w,
      b = h
    while (b) {
      const remainder = a % b
      a = b
      b = remainder
    }
    const ratio = w / a + ':' + h / a
    const orientation = w === h ? 'Квадратное' : w > h ? 'Горизонтальное' : 'Вертикальное'
    const aspect = Math.max(w / h, h / w)
    const standard = [1, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 16 / 9, 8 / 5, 7 / 5, 2, 21 / 9].some(
      (v) => Math.abs(aspect - v) < 0.002,
    )
    return { orientation, ratio, standard }
  }
  function ratioOf(cfg) {
    if (cfg.ratio === 'custom') return geometry(cfg.ratioX || 5, cfg.ratioY || 7).ratio
    return cfg.ratio || 'auto'
  }
  // Presets describe a bounding box. Only the explicit catalogue switch creates a canvas.
  function bounds(item, cfg) {
    if (cfg.catalog) return { w: 1200, h: 1600 }
    const size = cfg.size
    let w = cfg.side === 'box' ? cfg.maxW : cfg.side === 'long' || cfg.side === 'width' ? size : Infinity
    let h = cfg.side === 'box' ? cfg.maxH : cfg.side === 'long' || cfg.side === 'height' ? size : Infinity
    const ratio = ratioOf(cfg)
    if (ratio !== 'auto') {
      const [a, b] = ratio.split(':').map(Number)
      if (cfg.side === 'original') w = h = Math.max(item.w, item.h)
      const k = Math.min(w / a, h / b)
      w = Math.max(1, Math.round(a * k))
      h = Math.max(1, Math.round(b * k))
    }
    return { w, h }
  }
  function fullRect(item, turn = 0) {
    return { x: 0, y: 0, w: turn % 2 ? item.h : item.w, h: turn % 2 ? item.w : item.h }
  }
  const area = (item) => item.edit?.rect || fullRect(item)
  function turnRect(r, full, clockwise) {
    return clockwise
      ? { x: full.h - r.y - r.h, y: r.x, w: r.h, h: r.w }
      : { x: r.y, y: full.w - r.x - r.w, w: r.h, h: r.w }
  }
  // A rectangle is stored in post-EXIF, post-quarter-turn coordinates. Invert user rotations
  // to read exactly that source rectangle and resample only once, even after multiple edits.
  function draw(ctx, img, item, turn, rect, out) {
    let src = rect
    for (let n = turn; n > 0; n--) src = turnRect(src, fullRect(item, n), false)
    const dw = turn % 2 ? out.h : out.w,
      dh = turn % 2 ? out.w : out.h
    ctx.save()
    ctx.translate(out.x + out.w / 2, out.y + out.h / 2)
    if (turn) ctx.rotate((turn * Math.PI) / 2)
    ctx.drawImage(img, src.x, src.y, src.w, src.h, -dw / 2, -dh / 2, dw, dh)
    ctx.restore()
  }
  function dimensions(item, cfg) {
    const { w, h } = area(item)
    const limit = bounds({ w, h }, cfg)
    const padding = cfg.catalog && cfg.fit === 'margin' ? 0.83 : 1
    const desired = Math.min(limit.w / w, limit.h / h) * padding
    const target = Number.isFinite(desired) ? desired : 1
    // Compute the scale once and round at the final pixel only. No enlargement or cropping.
    const factor = Math.min(1, target)
    const drawW = Math.max(1, Math.round(w * factor)),
      drawH = Math.max(1, Math.round(h * factor))
    const width = cfg.catalog ? 1200 : drawW,
      height = cfg.catalog ? 1600 : drawH
    const requested = { w: Math.max(1, Math.round(w * target)), h: Math.max(1, Math.round(h * target)) }
    return {
      w: width,
      h: height,
      drawW,
      drawH,
      x: Math.floor((width - drawW) / 2),
      y: Math.floor((height - drawH) / 2),
      small: requested.w > w || requested.h > h,
      requested,
    }
  }
  const key = (cfg) =>
    [
      cfg.side,
      cfg.size,
      cfg.maxW,
      cfg.maxH,
      ratioOf(cfg),
      cfg.dpi,
      cfg.format,
      cfg.format === 'png' ? 0 : cfg.quality,
      !!cfg.catalog,
      cfg.fit,
    ].join('-')
  async function image(src) {
    // The browser decodes EXIF orientation (including mirror tags) before reporting natural dimensions.
    // Drawing that same decoded object prevents double rotation.
    const img = new Image()
    img.src = src
    await img.decode()
    if (!img.naturalWidth || !img.naturalHeight) throw Error('Снимок не открывается')
    return img
  }
  async function read(file, demo = false) {
    const { format, transform, blob } = await PhotoInput.inspect(file)
    let src = URL.createObjectURL(blob || file.slice(0, file.size, mime[format]))
    try {
      let img = await image(src)
      PhotoInput.checkSize(img.naturalWidth, img.naturalHeight)
      if (transform) {
        const normalized = await PhotoInput.orientWebp(img, transform)
        URL.revokeObjectURL(src)
        src = URL.createObjectURL(normalized)
        img = await image(src)
      }
      const w = img.naturalWidth,
        h = img.naturalHeight
      let thumb = src
      if (Math.max(w, h) > 384) {
        const c = document.createElement('canvas')
        const k = Math.min(1, 320 / Math.max(w, h))
        c.width = Math.max(1, Math.round(w * k))
        c.height = Math.max(1, Math.round(h * k))
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
        thumb = c.toDataURL('image/webp', 0.89)
        c.width = c.height = 0
      }
      return {
        src,
        name: file.name,
        bytes: file.size,
        w,
        h,
        format,
        thumb,
        originalThumb: thumb,
        demo,
        geometry: geometry(w, h),
      }
    } catch (e) {
      URL.revokeObjectURL(src)
      throw e
    }
  }
  async function render(item, cfg) {
    const { w, h, drawW, drawH, x, y } = dimensions(item, cfg)
    PhotoInput.checkSize(w, h)
    if (cfg.format === 'webp' && Math.max(w, h) > 16383)
      throw Error('Уменьшите длинную сторону WebP до 16 383 пикселей или выберите другой формат.')
    const img = await image(item.src)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    try {
      const opaque = cfg.catalog || cfg.format === 'jpg'
      const ctx = canvas.getContext('2d', { alpha: !opaque, colorSpace: 'srgb' })
      if (opaque) {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, w, h)
      }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      draw(ctx, img, item, item.edit?.turn || 0, area(item), { x, y, w: drawW, h: drawH })
      const type = mime[cfg.format]
      const raw = await new Promise((resolve) => canvas.toBlob(resolve, type, cfg.quality / 100))
      if (!raw || raw.type !== type) throw Error('Попробуйте JPG или PNG либо уменьшите размер.')
      const a = new Uint8Array(await raw.arrayBuffer())
      const parts = { jpg: densityJpeg, png: densityPng, webp: densityWebp }[cfg.format](a, cfg.dpi, w, h)
      return { blob: new Blob(parts, { type }), w, h, key: key(cfg) }
    } finally {
      canvas.width = canvas.height = 0
    }
  }
  function sampleFile(entry) {
    const [header, b64] = entry.src.split(',')
    const a = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    return new File([a], entry.name, { type: header.slice(5, -7) })
  }
  function release(item) {
    URL.revokeObjectURL(item.src)
  }
  return {
    presets,
    labels,
    bytes,
    dimensions,
    geometry,
    ratioOf,
    bounds,
    key,
    read,
    render,
    sampleFile,
    release,
    fullRect,
    area,
    turnRect,
    draw,
    image,
  }
})()
