// Inspect dimensions before allocating a decoded image. All offsets are checked against the file.
const PhotoInput = (() => {
  'use strict'
  const invalid = () => new Error('Файл повреждён или не поддерживается')
  const animated = () => new Error('Выберите неподвижное фото. Анимация не поддерживается')
  const tag = (b, i) => String.fromCharCode(...b.subarray(i, i + 4))
  function checkSize(w, h) {
    if (!w || !h) throw invalid()
    if (w * h > 80000000 || Math.max(w, h) > 32767)
      throw Error('Выберите фото до 80 мегапикселей и 32 767 пикселей по стороне')
  }
  // WebP uses a TIFF header, sometimes prefixed with "Exif\0\0". Ignore unknown tags.
  function orientation(bytes) {
    const base = tag(bytes, 0) === 'Exif' && bytes[4] === 0 && bytes[5] === 0 ? 6 : 0
    if (bytes.length < base + 10) return
    const view = new DataView(bytes.buffer, bytes.byteOffset + base, bytes.byteLength - base)
    const le = view.getUint16(0) === 0x4949
    if ((!le && view.getUint16(0) !== 0x4d4d) || view.getUint16(2, le) !== 42) return
    const start = view.getUint32(4, le)
    if (start < 8 || start + 2 > view.byteLength) return
    const count = view.getUint16(start, le)
    for (let i = 0; i < count; i++) {
      const at = start + 2 + 12 * i
      if (at + 12 > view.byteLength) return
      if (
        view.getUint16(at, le) !== 274 ||
        view.getUint16(at + 2, le) !== 3 ||
        view.getUint32(at + 4, le) !== 1
      )
        continue
      const value = view.getUint16(at + 8, le)
      if (value >= 2 && value <= 8) return { value, at: base + at + 8, le }
    }
  }
  async function inspect(file) {
    const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer())
    const bytes = async (at, size) => {
      if (at < 0 || size < 0 || size > file.size - at) throw invalid()
      return at + size <= head.length
        ? head.subarray(at, at + size)
        : new Uint8Array(await file.slice(at, at + size).arrayBuffer())
    }
    const view = new DataView(head.buffer)
    if (head[0] === 255 && head[1] === 216 && head[2] === 255) {
      let pos = 2
      for (let count = 0; count < 1024; count++) {
        const block = await bytes(pos, 4)
        if (block[0] !== 255) throw invalid()
        const marker = block[1]
        if (marker === 255) {
          pos++
          continue
        }
        if (marker === 217 || marker === 218) break
        const size = block[2] * 256 + block[3]
        if (size < 2) throw invalid()
        if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) {
          const sof = await bytes(pos + 4, 5)
          checkSize(sof[3] * 256 + sof[4], sof[1] * 256 + sof[2])
          return { format: 'jpg' }
        }
        pos += size + 2
      }
      throw invalid()
    }
    if (tag(head, 0) === '\x89PNG') {
      if (head.length < 33 || view.getUint32(4) !== 0x0d0a1a0a || tag(head, 12) !== 'IHDR') throw invalid()
      checkSize(view.getUint32(16), view.getUint32(20))
      let pos = 33
      for (let count = 0; count < 1024; count++) {
        const block = await bytes(pos, 8)
        const type = tag(block, 4)
        if (type === 'acTL') throw animated()
        if (type === 'IDAT') return { format: 'png' }
        pos += 12 + new DataView(block.buffer, block.byteOffset, 8).getUint32(0)
      }
      throw invalid()
    }
    if (tag(head, 0) === 'RIFF' && tag(head, 8) === 'WEBP') {
      const kind = tag(head, 12)
      if (head.length < 25) throw invalid()
      if (kind === 'VP8X') {
        if (head.length < 30) throw invalid()
        if (head[20] & 2) throw animated()
        const side = (i) => 1 + head[i] + head[i + 1] * 256 + head[i + 2] * 65536
        checkSize(side(24), side(27))
        if (head[20] & 8) {
          // Seek over compressed pixel data without loading it into JS memory.
          let pos = 12
          for (let count = 0; count < 1024 && pos + 8 <= file.size; count++) {
            const block = await bytes(pos, 8)
            const len = new DataView(block.buffer, block.byteOffset, 8).getUint32(4, true)
            if (tag(block, 0) === 'EXIF') {
              const transform = orientation(await bytes(pos + 8, Math.min(len, 1048576)))
              if (transform) {
                const offset = pos + 8 + transform.at
                // Neutralize the tag in a temporary Blob so future native decoders cannot rotate twice.
                const neutral = new Uint8Array(transform.le ? [1, 0] : [0, 1])
                return {
                  format: 'webp',
                  transform: transform.value,
                  blob: new Blob([file.slice(0, offset), neutral, file.slice(offset + 2)], {
                    type: 'image/webp',
                  }),
                }
              }
              break
            }
            pos += 8 + len + (len % 2)
          }
        }
      } else if (kind === 'VP8L') {
        const packed = view.getUint32(21, true)
        checkSize(1 + (packed & 16383), 1 + ((packed >>> 14) & 16383))
      } else if (kind === 'VP8 ' && head.length >= 30) {
        checkSize(view.getUint16(26, true) & 16383, view.getUint16(28, true) & 16383)
      } else throw invalid()
      return { format: 'webp' }
    }
    throw Error('Выберите JPG, PNG или WebP')
  }
  // Preserve every decoded pixel, including alpha. Only oriented WebP inputs need this temporary copy.
  async function orientWebp(img, code) {
    const w = img.naturalWidth,
      h = img.naturalHeight
    const matrix = {
      2: [-1, 0, 0, 1, w, 0],
      3: [-1, 0, 0, -1, w, h],
      4: [1, 0, 0, -1, 0, h],
      5: [0, 1, 1, 0, 0, 0],
      6: [0, 1, -1, 0, h, 0],
      7: [0, -1, -1, 0, h, w],
      8: [0, -1, 1, 0, 0, w],
    }[code]
    const canvas = document.createElement('canvas')
    canvas.width = code >= 5 ? h : w
    canvas.height = code >= 5 ? w : h
    try {
      const ctx = canvas.getContext('2d')
      ctx.setTransform(...matrix)
      ctx.drawImage(img, 0, 0)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw invalid()
      return blob
    } finally {
      canvas.width = canvas.height = 0
    }
  }
  return { inspect, checkSize, orientWebp }
})()
