/* The crop editor keeps a draft in source pixels. Only "Готово" updates the current item. */
;(() => {
  const dialog = $('crop'),
    stage = $('crop-stage'),
    layer = $('crop-layer'),
    box = $('crop-box'),
    canvas = $('crop-image')
  const ratio = $('crop-ratio')
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
  const integer = (n, min, max) => clamp(Math.round(n), min, max)
  const keys = ['x', 'y', 'w', 'h']
  const directions = {
    nw: 'Верхний левый угол',
    n: 'Верхняя граница',
    ne: 'Верхний правый угол',
    e: 'Правая граница',
    se: 'Нижний правый угол',
    s: 'Нижняя граница',
    sw: 'Нижний левый угол',
    w: 'Левая граница',
  }
  let item, source, rect, full, turn, drag
  let generation = 0
  for (const [dir, name] of Object.entries(directions)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.dataset.direction = dir
    b.className = 'handle ' + dir
    b.setAttribute('aria-label', name + '. Для изменения используйте стрелки.')
    box.append(b)
  }
  function desiredRatio() {
    if (ratio.value === 'free') return 0
    if (ratio.value === 'original') return full.w / full.h
    if (ratio.value === 'custom') {
      const x = integer($('crop-rx').valueAsNumber || 1, 1, 999)
      const y = integer($('crop-ry').valueAsNumber || 1, 1, 999)
      return x / y
    }
    const [x, y] = ratio.value.split(':').map(Number)
    return x / y
  }
  function normalized(r) {
    const w = integer(r.w, 1, full.w),
      h = integer(r.h, 1, full.h)
    return { x: integer(r.x, 0, full.w - w), y: integer(r.y, 0, full.h - h), w, h }
  }
  function drawBox() {
    rect = normalized(rect)
    for (const elem of [box, $('box-shade')]) {
      elem.style.left = (100 * rect.x) / full.w + '%'
      elem.style.top = (100 * rect.y) / full.h + '%'
      elem.style.width = (100 * rect.w) / full.w + '%'
      elem.style.height = (100 * rect.h) / full.h + '%'
    }
    $('crop-dimensions').textContent = px(rect)
    const dims = layer.getBoundingClientRect()
    box.classList.toggle('tiny', (dims.width * rect.w) / full.w < 75 || (dims.height * rect.h) / full.h < 75)
    for (const key of keys) {
      const input = $('crop-' + key)
      input.value = rect[key]
      input.max = { x: full.w - rect.w, y: full.h - rect.h, w: full.w, h: full.h }[key]
    }
  }
  function resize() {
    if (!dialog.open || !source) return
    const margin = window.innerWidth < 610 ? 16 : 23
    const scale = Math.max(
      0.0001,
      Math.min((stage.clientWidth - margin * 2) / full.w, (stage.clientHeight - margin * 2) / full.h),
    )
    layer.style.width = Math.max(1, full.w * scale) + 'px'
    layer.style.height = Math.max(1, full.h * scale) + 'px'
    drawBox()
  }
  new ResizeObserver(resize).observe(stage)
  function drawImage() {
    const scale = Math.min(1, 2560 / Math.max(full.w, full.h))
    canvas.width = Math.max(1, Math.round(full.w * scale))
    canvas.height = Math.max(1, Math.round(full.h * scale))
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    Photo.draw(ctx, source, item, turn, full, { x: 0, y: 0, w: canvas.width, h: canvas.height })
    resize()
  }
  function setRatio() {
    const selected = desiredRatio()
    $('crop-custom').hidden = ratio.value !== 'custom'
    if (!selected) return
    const w = Math.min(full.w, full.h * selected),
      h = w / selected
    rect = { x: rect.x + rect.w / 2 - w / 2, y: rect.y + rect.h / 2 - h / 2, w, h }
    drawBox()
  }
  function rotate(steps) {
    if (!source) return
    rect = Photo.turnRect(rect, full, steps === 1)
    turn = (turn + steps + 4) % 4
    full = Photo.fullRect(item, turn)
    if (!['free', 'original', '1:1'].includes(ratio.value)) {
      const [a, b] =
        ratio.value === 'custom' ? [$('crop-rx').value, $('crop-ry').value] : ratio.value.split(':')
      const swapped = b + ':' + a
      if (['3:4', '4:3', '16:9'].includes(swapped)) ratio.value = swapped
      else {
        ratio.value = 'custom'
        $('crop-rx').value = b
        $('crop-ry').value = a
      }
      $('crop-custom').hidden = ratio.value !== 'custom'
    }
    drawImage()
    $('crop-live').textContent = 'Поворот на ' + turn * 90 + '°. ' + px(rect)
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      for (const a of layer.getAnimations()) a.cancel()
      layer.animate(
        [
          { transform: 'rotate(' + -90 * steps + 'deg) scale(.72)', opacity: 0.47 },
          { transform: 'rotate(0deg) scale(1)', opacity: 1 },
        ],
        { duration: 245, easing: 'cubic-bezier(.2,0,0,1)' },
      )
    }
  }
  function reset() {
    turn = 0
    full = Photo.fullRect(item)
    rect = { ...full }
    ratio.value = 'free'
    $('crop-custom').hidden = true
    drawImage()
  }
  function change(r, dir, dx, dy) {
    if (dir === 'move') return normalized({ ...r, x: r.x + dx, y: r.y + dy })
    const l = dir.includes('w'),
      t = dir.includes('n'),
      u = l ? -1 : dir.includes('e') ? 1 : 0,
      v = t ? -1 : dir.includes('s') ? 1 : 0
    const ax = l ? r.x + r.w : u ? r.x : r.x + r.w / 2,
      ay = t ? r.y + r.h : v ? r.y : r.y + r.h / 2
    const maxW = u < 0 ? ax : u > 0 ? full.w - ax : Math.min(ax, full.w - ax) * 2
    const maxH = v < 0 ? ay : v > 0 ? full.h - ay : Math.min(ay, full.h - ay) * 2
    let w = r.w + u * dx,
      h = r.h + v * dy
    const ar = desiredRatio()
    if (ar) {
      if (!u || (v && Math.abs(dy * ar) > Math.abs(dx))) w = h * ar
      w = clamp(w, Math.min(1, ar), Math.min(maxW, maxH * ar))
      h = w / ar
    } else {
      w = clamp(w, 1, maxW)
      h = clamp(h, 1, maxH)
    }
    return normalized({
      x: u < 0 ? ax - w : u > 0 ? ax : ax - w / 2,
      y: v < 0 ? ay - h : v > 0 ? ay : ay - h / 2,
      w,
      h,
    })
  }
  layer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag || !source) return
    const b = layer.getBoundingClientRect()
    const dir = e.target.dataset.direction || (box.contains(e.target) ? 'move' : 'new')
    drag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      start: { ...rect },
      sx: full.w / b.width,
      sy: full.h / b.height,
      dir,
      originX: ((e.clientX - b.left) * full.w) / b.width,
      originY: ((e.clientY - b.top) * full.h) / b.height,
    }
    layer.setPointerCapture(e.pointerId)
    box.classList.add('moving')
    e.preventDefault()
  })
  layer.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = (e.clientX - drag.startX) * drag.sx,
      dy = (e.clientY - drag.startY) * drag.sy
    if (drag.dir === 'new') {
      const ax = integer(drag.originX, 0, full.w - 1),
        ay = integer(drag.originY, 0, full.h - 1)
      const dir = (dy < 0 ? 'n' : 's') + (dx < 0 ? 'w' : 'e')
      rect = change({ x: ax, y: ay, w: 0, h: 0 }, dir, dx, dy)
    } else rect = change(drag.start, drag.dir, dx, dy)
    drawBox()
  })
  function endMove(e) {
    if (!drag || drag.id !== e.pointerId) return
    drag = null
    box.classList.remove('moving')
    if (layer.hasPointerCapture(e.pointerId)) layer.releasePointerCapture(e.pointerId)
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    layer.addEventListener(event, endMove)
  box.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 1
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
      e.key
    ]
    if (!delta) return
    rect = change(rect, e.target.dataset.direction || 'move', ...delta)
    drawBox()
    e.preventDefault()
    $('crop-live').textContent = px(rect) + ', слева ' + rect.x + ', сверху ' + rect.y
  })
  ratio.onchange = setRatio
  for (const k of ['crop-rx', 'crop-ry'])
    $(k).onchange = () => {
      $(k).value = integer($(k).valueAsNumber || 1, 1, 999)
      setRatio()
    }
  for (const k of keys)
    $('crop-' + k).onchange = () => {
      const n = $('crop-' + k).valueAsNumber
      if (Number.isFinite(n)) {
        rect[k] = n
        const ar = desiredRatio()
        if ((k === 'w' || k === 'h') && ar) {
          rect.w = clamp(k === 'w' ? n : n * ar, Math.min(1, ar), Math.min(full.w, full.h * ar))
          rect.h = rect.w / ar
        }
      }
      drawBox()
    }
  $('crop-precision').onclick = () => {
    const pane = $('crop-details')
    pane.hidden = !pane.hidden
    $('crop-precision').setAttribute('aria-expanded', !pane.hidden)
  }
  $('turn-left').onclick = () => rotate(-1)
  $('turn-right').onclick = () => rotate(1)
  $('crop-reset').onclick = reset
  $('crop-close').onclick = $('crop-cancel').onclick = () => dialog.close()
  dialog.onclose = () => {
    generation++
    source = null
    drag = null
    box.classList.remove('moving')
    canvas.width = canvas.height = 1
  }
  function apply(edit, thumb) {
    item.edit = edit
    item.thumb = thumb
    state.show = 'after'
    releaseResult()
    renderItems()
  }
  $('crop-commit').onclick = () => {
    if (!source) return
    const origin = item.edit,
      oldThumb = item.thumb
    const edit =
      turn || rect.w !== item.w || rect.h !== item.h
        ? { turn, rect: { ...rect }, ratio: ratio.value, rx: $('crop-rx').value, ry: $('crop-ry').value }
        : null
    const isSame = (origin?.turn || 0) === turn && keys.every((key) => Photo.area(item)[key] === rect[key])
    if (isSame) {
      dialog.close()
      return
    }
    let thumb = item.originalThumb
    if (edit) {
      const mini = document.createElement('canvas'),
        k = Math.min(1, 320 / Math.max(rect.w, rect.h))
      mini.width = Math.max(1, Math.round(rect.w * k))
      mini.height = Math.max(1, Math.round(rect.h * k))
      Photo.draw(mini.getContext('2d'), source, item, turn, rect, {
        x: 0,
        y: 0,
        w: mini.width,
        h: mini.height,
      })
      thumb = mini.toDataURL('image/webp', 0.88)
      mini.width = mini.height = 1
    }
    dialog.close()
    apply(edit, thumb)
    const modified = item
    showNotice(edit ? 'Правка применена к этому фото' : 'Исходный кадр восстановлен', () => {
      const index = state.items.indexOf(modified)
      if (index < 0) return
      item = modified
      state.index = index
      apply(origin, oldThumb)
    })
  }
  $('edit').onclick = async () => {
    if (!current() || state.loading) return
    clearNotice()
    const rev = ++generation
    item = current()
    try {
      const img = await Photo.image(item.src)
      if (rev !== generation || item !== current() || document.querySelector('dialog[open]')) return
      source = img
      turn = item.edit?.turn || 0
      full = Photo.fullRect(item, turn)
      rect = { ...Photo.area(item) }
      ratio.value = item.edit?.ratio || 'free'
      $('crop-rx').value = item.edit?.rx || 5
      $('crop-ry').value = item.edit?.ry || 7
      $('crop-custom').hidden = ratio.value !== 'custom'
      $('crop-details').hidden = true
      $('crop-precision').setAttribute('aria-expanded', 'false')
      $('crop-name').textContent = item.name
      $('crop-name').title = item.name
      dialog.showModal()
      drawImage()
    } catch {
      if (dialog.open) dialog.close()
      showNotice('Не удалось открыть фото для правки. Добавьте его ещё раз.')
    }
  }
})()
