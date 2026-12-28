'use strict'
const $ = (id) => document.getElementById(id)
const all = (s) => Array.from(document.querySelectorAll(s))
const samples = JSON.parse($('sample-data').textContent)
$('sample-data').remove()
const catalogPreset = (quality = Photo.presets.web.quality) => ({
  ...Photo.presets.web,
  quality,
  catalog: true,
  fit: 'whole',
})
const state = {
  quick: true,
  advanced: null,
  catalogQuality: Photo.presets.web.quality,
  loading: false,
  manual: null,
  items: [],
  index: 0,
  mode: 'web',
  cfg: catalogPreset(),
  show: 'after',
  result: null,
  revision: 0,
}
const current = () => state.items[state.index]
const px = ({ w, h }) => w + ' × ' + h + ' px'
const sides = {
  long: 'По длинной стороне',
  width: 'По ширине',
  height: 'По высоте',
  box: 'По ширине и высоте',
  original: 'Без изменения',
}
const isDemo = () => Boolean(current()?.demo)
let refreshTimer, busyTimer
function releaseResult() {
  if (state.result) URL.revokeObjectURL(state.result.src)
  state.result = null
}
function paintSettings() {
  const c = state.cfg
  for (const button of all('[data-mode]'))
    button.setAttribute('aria-pressed', button.dataset.mode === state.mode)
  $('catalog').setAttribute('aria-checked', state.quick)
  $('catalog').title = state.quick
    ? 'Выключить и открыть расширенные настройки'
    : 'Включить готовые настройки для сайта'
  $('settings').classList.toggle('quick', state.quick)
  $('quick-guide').hidden = !state.quick
  $('advanced-modes').hidden = $('advanced-settings').hidden = state.quick
  $('size-label').textContent = c.catalog ? 'В кадре 3:4' : 'Размер фото'
  const active = current()
  const source = active && Photo.area(active)
  const shape = source && Photo.geometry(source.w, source.h)
  const auto = Photo.ratioOf(c) === 'auto'
  $('size-tip').textContent = c.catalog
    ? 'Белый фон · Без обрезки'
    : auto
      ? 'Авто' + (shape ? ' · ' + shape.ratio : ' · Как в оригинале')
      : 'Границы · ' + Photo.ratioOf(c)
  $('size-now').textContent = c.catalog
    ? c.fit === 'margin'
      ? 'С полями'
      : 'Целиком'
    : c.side === 'original'
      ? 'Исходный'
      : c.side === 'box'
        ? c.maxW + ' × ' + c.maxH
        : c.size + ' px'
  $('size').title = c.catalog
    ? 'Кадр каталога'
    : sides[c.side] + (shape ? ' · ' + shape.orientation + ' · ' + shape.ratio : '')
  $('edit').classList.toggle('has-edit', !!active?.edit)
  $('quality-tip').hidden = !(c.quality > 90 && c.format !== 'png')
  updateWarning()
  $('dpi-now').textContent = c.dpi + ' DPI'
  $('format-now').textContent = Photo.labels[c.format]
  $('format-tip').textContent = { jpg: 'Для фотографий', png: 'Без потерь', webp: 'Для интернета' }[c.format]
  $('quality').value = c.quality
  $('quality').style.setProperty('--q', ((c.quality - 1) / 99) * 100 + '%')
  $('quality-now').textContent = c.format === 'png' ? '100%' : c.quality + '%'
  $('quality').disabled = c.format === 'png'
  $('quality').hidden = c.format === 'png'
  $('lossless').hidden = c.format !== 'png'
  document.querySelector('.scale').hidden = c.format === 'png'
  $('save-title').textContent =
    state.items.length > 1 ? 'Сохранить ' + state.items.length + ' фото' : 'Сохранить фото'
  $('save').disabled = !current() || state.loading
}
function drawSummary() {
  const item = current(),
    res = state.result
  if (!item) return
  $('old-weight').textContent = Photo.bytes(item.bytes)
  $('old-px').textContent = px(item)
  $('new-weight').textContent = res ? Photo.bytes(res.blob.size) : '…'
  $('new-px').textContent = px(res || Photo.dimensions(item, state.cfg))
  const diff = res ? Math.round(100 * (1 - res.blob.size / item.bytes)) : 0
  $('gauge').style.strokeDasharray = Math.min(Math.abs(diff), 100) + ' 100'
  $('saving').classList.toggle('growth', diff < 0)
  $('percent').textContent = res ? (diff > 0 ? '−' : diff < 0 ? '+' : '') + Math.abs(diff) + '%' : '…'
  $('difference').textContent = res ? (diff >= 0 ? 'Экономия' : 'Прирост') : 'Считаем'
}
let lastPreviewItem = null,
  lastPreviewAfter = false
function paintPhoto() {
  const item = current()
  if (!item) return
  const after = state.show === 'after'
  $('viewer').classList.toggle('in-frame', !!(after && state.cfg.catalog && state.result))
  const viewSize = after && state.result ? state.result : item
  $('viewer').classList.toggle('matte', Math.abs(viewSize.w / viewSize.h - 1.5) > 0.01)
  const src = after ? state.result?.src : item.src
  $('viewer').classList.toggle('updating', !src)
  $('preview').style.visibility = src || (lastPreviewItem === item && lastPreviewAfter) ? '' : 'hidden'
  if (src) {
    lastPreviewItem = item
    lastPreviewAfter = after
  }
  $('enlarge').disabled = !src
  $('large-photo').style.visibility = src ? '' : 'hidden'
  if (src && $('preview').src !== src) $('preview').src = src
  if (src && $('zoom').open && $('large-photo').src !== src) $('large-photo').src = src
  $('preview').alt = item.name + (after ? ' после обработки' : ' до обработки')
  $('large-photo').alt = $('preview').alt
  $('zoom-name').textContent = item.name
  document.querySelector('.blur-fill').style.backgroundImage = 'url("' + item.thumb + '")'
  for (const el of all('[data-show]')) el.setAttribute('aria-pressed', el.dataset.show === state.show)
}
// Serialize expensive decodes and discard stale slider/selection requests before starting work.
let renderQueue = Promise.resolve()
let previewDirection = 0
function refresh(delay = 0) {
  const rev = ++state.revision
  clearTimeout(refreshTimer)
  clearTimeout(busyTimer)
  $('pending').hidden = true
  const item = current(),
    cfg = { ...state.cfg }
  paintSettings()
  if (!item) {
    releaseResult()
    $('summary').setAttribute('aria-busy', 'false')
    return
  }
  if (state.result?.item === item && state.result.key === Photo.key(cfg)) {
    paintPhoto()
    drawSummary()
    return
  }
  releaseResult()
  $('save').disabled = true
  paintPhoto()
  drawSummary()
  $('summary').setAttribute('aria-busy', 'true')
  busyTimer = setTimeout(() => {
    $('pending').hidden = false
  }, 250)
  refreshTimer = setTimeout(() => {
    renderQueue = renderQueue.then(async () => {
      if (rev !== state.revision) return
      let url
      try {
        const output = await Photo.render(item, cfg)
        if (rev !== state.revision) return
        url = URL.createObjectURL(output.blob)
        await Photo.image(url)
        if (rev !== state.revision) {
          URL.revokeObjectURL(url)
          return
        }
        state.result = { ...output, item, src: url }
        paintPhoto()
        drawSummary()
        if (previewDirection) Motion.preview(previewDirection)
        previewDirection = 0
      } catch (e) {
        if (url) URL.revokeObjectURL(url)
        if (rev === state.revision) {
          state.show = 'before'
          paintPhoto()
          showNotice(
            'Не удалось подготовить фото. ' +
              (e.name === 'EncodingError' ? 'Добавьте файл заново.' : e.message),
          )
        }
      } finally {
        if (rev === state.revision) {
          clearTimeout(busyTimer)
          $('pending').hidden = true
          $('summary').setAttribute('aria-busy', 'false')
          $('save').disabled = state.loading || !state.result
        }
      }
    })
  }, delay)
}
function selectItem(i, focus = false) {
  const n = state.items.length
  if (!n) return
  if (state.index !== (i + n) % n && state.show === 'after') previewDirection = i > state.index ? 1 : -1
  state.index = (i + n) % n
  const count = state.index + 1 + ' из ' + n
  $('count').textContent = (isDemo() ? 'Пример · ' : '') + count
  $('files').setAttribute('aria-label', 'Все фотографии, ' + count)
  $('live').textContent = count + '. ' + current().name
  $('prev').hidden = $('next').hidden = n === 1
  const thumbs = all('.thumb')
  thumbs.forEach((b, j) => b.setAttribute('aria-pressed', j === state.index))
  const thumb = thumbs[state.index]
  if (thumb) {
    const box = $('thumbs'),
      a = box.getBoundingClientRect(),
      b = thumb.getBoundingClientRect()
    if (b.left < a.left + 5) box.scrollLeft += b.left - a.left - 6
    if (b.right > a.right - 5) box.scrollLeft += b.right - a.right + 6
    if (focus) thumb.focus({ preventScroll: true })
  }
  refresh()
}
function renderItems() {
  const empty = !state.items.length
  $('photos').hidden = empty
  $('empty').hidden = !empty
  $('thumbs').replaceChildren(
    ...state.items.map((item, i) => {
      const b = document.createElement('button')
      b.className = 'thumb'
      b.title = item.name
      b.setAttribute('aria-label', 'Фото ' + (i + 1) + '. ' + item.name)
      const img = document.createElement('img')
      img.src = item.thumb
      img.alt = ''
      b.append(img)
      b.addEventListener('click', () => selectItem(i))
      return b
    }),
  )
  if (!empty) selectItem(state.index)
  else {
    lastPreviewItem = null
    $('preview').removeAttribute('src')
    document.querySelector('.blur-fill').style.backgroundImage = ''
    refresh()
  }
}
async function openSamples() {
  if (state.loading) return
  const items = []
  lockImport(true)
  try {
    for (const entry of samples) items.push(await Photo.read(Photo.sampleFile(entry), true))
    state.items = items
    state.index = 0
    renderItems()
  } catch {
    items.forEach(Photo.release)
    renderItems()
    showNotice('Примеры не открылись. Выберите фото с компьютера.')
  } finally {
    lockImport(false)
  }
}
function start() {
  for (const [i, id] of ['sample-a', 'sample-b', 'sample-c'].entries()) $(id).src = samples[[1, 4, 0][i]].src
  if (location.hash === '#demo' || (!WindowFrame.native && location.hash !== '#empty')) openSamples()
  else renderItems()
}
// Interface controls

let undoAction = null,
  undoCleanup = null
function clearNotice() {
  $('toast').hidden = true
  undoCleanup?.()
  undoCleanup = null
  undoAction = null
}
function showNotice(text, onUndo = null, cleanup = null) {
  clearNotice()
  $('notice').textContent = text
  $('undo').hidden = !onUndo
  $('toast').hidden = false
  undoAction = onUndo
  undoCleanup = cleanup
}
$('dismiss').onclick = clearNotice
$('undo').onclick = () => {
  const callback = undoAction
  undoCleanup = null
  clearNotice()
  callback?.()
}
function lockImport(yes) {
  state.loading = yes
  for (const b of all('[data-open],#demo,#remove,#files,#edit')) b.disabled = yes
  $('save').disabled = yes || !current() || !state.result
}
async function addFiles(list) {
  if (!list.length || state.loading || $('sheet').open || $('zoom').open || $('crop').open) return
  clearNotice()
  lockImport(true)
  const added = [],
    bad = []
  const demo = isDemo()
  const loadingTimer = setTimeout(() => {
    if (state.loading) showNotice('Открываем фото…')
  }, 450)
  try {
    for (const file of list) {
      try {
        added.push(await Photo.read(file))
      } catch (e) {
        bad.push({
          name: file.name,
          reason: e.name === 'EncodingError' ? 'Файл повреждён или не поддерживается' : e.message,
        })
      }
      if (!$('toast').hidden)
        $('notice').textContent = 'Открываем фото ' + (added.length + bad.length) + ' из ' + list.length
    }
    clearTimeout(loadingTimer)
    clearNotice()
    if (added.length) {
      if (demo) {
        state.items.forEach(Photo.release)
        state.items = []
      }
      state.index = state.items.length
      state.items.push(...added)
      state.show = 'after'
      renderItems()
    }
    if (bad.length) {
      const extra = bad.length > 1 ? ' и ещё ' + (bad.length - 1) : ''
      showNotice(
        'Не удалось добавить «' +
          bad[0].name +
          '»' +
          extra +
          '. ' +
          bad[0].reason +
          '. Попробуйте другой файл.',
      )
    }
  } finally {
    clearTimeout(loadingTimer)
    lockImport(false)
  }
}
for (const b of all('[data-open]')) b.onclick = () => $('picker').click()
$('picker').onchange = (e) => {
  const list = Array.from(e.target.files)
  e.target.value = ''
  addFiles(list)
}
$('demo').onclick = () => {
  clearNotice()
  openSamples()
}
let dragDepth = 0
const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
document.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return
  e.preventDefault()
  if ($('sheet').open || $('zoom').open || $('crop').open || state.loading) return
  dragDepth++
  $('drop').hidden = false
})
document.addEventListener('dragover', (e) => {
  if (hasFiles(e)) {
    e.preventDefault()
    e.dataTransfer.dropEffect = $('drop').hidden ? 'none' : 'copy'
  }
})
document.addEventListener('dragleave', () => {
  dragDepth = Math.max(dragDepth - 1, 0)
  if (!dragDepth) $('drop').hidden = true
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  dragDepth = 0
  $('drop').hidden = true
  if (hasFiles(e)) addFiles(Array.from(e.dataTransfer.files))
})
window.addEventListener('blur', () => {
  dragDepth = 0
  $('drop').hidden = true
})
function removeItems(clearAll = false) {
  if (!current() || state.loading) return
  const index = state.index
  const removed = state.items.splice(clearAll ? 0 : index, clearAll ? state.items.length : 1)
  state.index = Math.max(0, Math.min(index, state.items.length - 1))
  renderItems()
  showNotice(
    clearAll ? 'Список очищен' : 'Фото убрано из списка',
    () => {
      state.items.splice(clearAll ? 0 : index, 0, ...removed)
      state.index = index
      renderItems()
      all('.thumb')[index]?.focus()
    },
    () => removed.forEach(Photo.release),
  )
}
$('remove').onclick = () => removeItems()
$('prev').onclick = () => selectItem(state.index - 1)
$('next').onclick = () => selectItem(state.index + 1)
for (const b of all('[data-show]'))
  b.onclick = () => {
    state.show = b.dataset.show
    paintPhoto()
  }
function zoomActual(yes) {
  $('zoom-base').classList.toggle('one', yes)
  $('actual').setAttribute('aria-pressed', yes)
  $('actual').title = yes ? 'Вписать в окно' : 'Масштаб 100%'
  if (yes) centerZoom()
}
function centerZoom() {
  const el = $('zoom-base')
  el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
  el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
}
$('large-photo').onload = () => {
  if ($('zoom-base').classList.contains('one')) centerZoom()
}
$('enlarge').onclick = () => {
  if (!current()) return
  $('zoom').showModal()
  zoomActual(false)
  paintPhoto()
}
$('preview').onclick = () => $('enlarge').click()
$('actual').onclick = () => zoomActual(!$('zoom-base').classList.contains('one'))
$('large-photo').onclick = () => $('actual').click()
$('zoom-close').onclick = () => $('zoom').close()
$('zoom').onclose = () => $('large-photo').removeAttribute('src')
let gesture
$('viewer').addEventListener(
  'touchstart',
  (e) => {
    gesture = e.touches.length === 1 ? e.touches[0] : null
  },
  { passive: true },
)
$('viewer').addEventListener(
  'touchend',
  (e) => {
    if (!gesture) return
    const dx = gesture.clientX - e.changedTouches[0].clientX,
      dy = gesture.clientY - e.changedTouches[0].clientY
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.75) selectItem(state.index + Math.sign(dx))
    gesture = null
  },
  { passive: true },
)
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || $('sheet').open || $('crop').open) return
  if (e.key === 'Escape' && !$('zoom').open) {
    clearNotice()
    return
  }
  if (e.target.matches('input,textarea,select') || e.altKey || e.metaKey) return
  if (e.ctrlKey) {
    if ($('zoom').open) return
    if (e.code === 'KeyO') {
      e.preventDefault()
      $('add').click()
    }
    if (e.code === 'KeyS' && current()) {
      e.preventDefault()
      $('save').click()
    }
    if (e.code === 'KeyZ' && undoAction) {
      e.preventDefault()
      $('undo').click()
    }
    return
  }
  if (!current()) return
  if (e.key === 'Delete' && !$('zoom').open) {
    removeItems()
    return
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if ($('zoom').open && $('zoom-base').classList.contains('one')) return
    e.preventDefault()
    selectItem(state.index + (e.key === 'ArrowLeft' ? -1 : 1), e.target.matches('.thumb'))
  }
})
$('theme').onclick = () => {
  const root = document.documentElement
  const dark = root.dataset.theme !== 'dark'
  root.classList.add('switching')
  root.dataset.theme = dark ? 'dark' : 'light'
  if (WindowFrame.native)
    WindowFrame.send('theme', { dark }).catch(() => root.classList.remove('system-glass'))
  $('theme').title = dark ? 'Включить светлую тему' : 'Включить тёмную тему'
  $('theme').setAttribute('aria-label', $('theme').title)
  void root.offsetHeight
  root.classList.remove('switching')
}
function chooseMode(mode) {
  if (state.mode === 'custom') state.manual = { ...state.cfg }
  state.mode = mode
  state.cfg = { ...Photo.presets[mode] }
  state.show = 'after'
  refresh()
}
for (const b of all('[data-mode]'))
  b.onclick = () => {
    if (b.dataset.mode === 'custom') editOptions('custom')
    else chooseMode(b.dataset.mode)
  }
$('quality').oninput = () => {
  state.cfg.quality = Number($('quality').value)
  state.show = 'after'
  refresh(125)
}
$('reset').onclick = () => {
  const prev = { ...state.cfg },
    oldMode = state.mode
  const next = oldMode === 'custom' ? 'web' : oldMode
  state.cfg.catalog = false
  state.cfg.fit = 'whole'
  chooseMode(next)
  if (Photo.key(prev) !== Photo.key(state.cfg) || oldMode !== next) {
    const restoreSettings = () => {
      state.mode = oldMode
      state.cfg = prev
      refresh()
    }
    restoreSettings.settings = true
    showNotice('Настройки сброшены', restoreSettings)
  } else showNotice('Уже выбраны исходные настройки режима')
}

// Static dialog templates never interpolate filenames. User-provided names use textContent.
const sheet = $('sheet')
function openSheet(title, body, { done, cancel = 'Отмена', confirm = 'Применить', type = '' } = {}) {
  $('sheet-title').textContent = title
  $('sheet-body').innerHTML = body
  sheet.dataset.type = type
  $('sheet-footer').hidden = !done
  $('apply').textContent = confirm
  $('apply').disabled = false
  $('apply').onclick = done || null
  $('cancel').textContent = cancel
  $('cancel').hidden = !cancel
  $('close').hidden = false
  $('close').onclick = $('cancel').onclick = () => sheet.close()
  sheet.oncancel = null
  sheet.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.matches('input[type="number"]')) {
      e.preventDefault()
      $('apply').click()
    }
  }
  sheet.showModal()
  $('sheet-body').scrollTop = 0
}
sheet.addEventListener('click', (e) => {
  if (e.target !== sheet || $('close').hidden) return
  const r = sheet.getBoundingClientRect()
  if (e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom) sheet.close()
})
function showList() {
  const intro = isDemo()
    ? 'Это примеры Madlen. Когда вы добавите свои фото, они заменят примеры.'
    : 'Нажмите на фотографию, чтобы открыть её. Настройки действуют на весь список.'
  openSheet(
    'Все фото · ' + state.items.length,
    '<p class="hint">' +
      intro +
      '</p><div class="file-list" id="all-files"></div><button id="clear-list" class="plain danger">@icon(Trash2)Убрать все из списка</button>',
  )
  state.items.forEach((item, i) => {
    const row = document.createElement('button')
    row.className = 'file-line'
    row.innerHTML = '<img alt=""><span><strong></strong><small></small></span>@icon(Check)'
    row.querySelector('img').src = item.thumb
    row.querySelector('strong').textContent = item.name
    row.querySelector('small').textContent = px(item) + '  ·  ' + Photo.bytes(item.bytes)
    row.setAttribute('aria-pressed', i === state.index)
    row.onclick = () => {
      sheet.close()
      selectItem(i)
    }
    $('all-files').append(row)
  })
  $('clear-list').onclick = () => {
    sheet.close()
    removeItems(true)
  }
}
$('files').onclick = showList
$('help').onclick = () => {
  openSheet(
    'Как подготовить фото',
    `
    <ol class="how">
      <li><i class="blue">@icon(Images)</i><div><h3>1. Добавьте фото</h3><p>Выберите один или несколько файлов либо перетащите их в окно. Ваши фото заменят примеры.</p></div></li>
      <li><i class="lilac">@icon(SlidersHorizontal)</i><div><h3>2. Для каталога 1С</h3><p>Всё уже настроено для сайта. Фото целиком поместится в белый кадр 1200 × 1600. Если нужны свои размеры, печать или другой формат, выключите «Для каталога 1С».</p></div></li>
      <li><i class="orange">@icon(ScanLine)</i><div><h3>3. Сравните результат</h3><p>Нажмите «До» и «После». Для просмотра деталей нажмите на фото и выберите «1:1». В «Правке» можно обрезать и повернуть одно фото.</p></div></li>
      <li><i class="green">@icon(Download)</i><div><h3>4. Сохраните копии</h3><p>Настройки применятся ко всем фото в списке. Оригиналы останутся на месте. Обработка идёт на этом компьютере.</p></div></li>
    </ol>`,
    { done: () => sheet.close(), cancel: '', confirm: 'Понятно', type: 'help' },
  )
}
const formatInfo = {
  jpg: ['JPG', 'Подходит для фото. Прозрачные области станут белыми.', 'orange'],
  png: ['PNG', 'Сохраняет прозрачность и детали. Файл может стать больше.', 'lilac'],
  webp: ['WebP', 'Для сайта. Поддерживает прозрачность и сжатие.', 'blue'],
}
const decimal = (n) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2, minimumFractionDigits: 1 })
const cm = (item, dpi) => decimal((item.w * 2.54) / dpi) + ' × ' + decimal((item.h * 2.54) / dpi) + ' см'
const chip = (text, value) => '<button class="chip" data-n="' + value + '">' + text + '</button>'
function editOptions(which) {
  const custom = which === 'custom'
  if (state.quick) return
  const size = custom || which === 'size',
    dpi = custom || which === 'density',
    format = custom || which === 'format'
  const c = {
    ...(custom && state.mode !== 'custom' && state.manual ? state.manual : state.cfg),
  }
  const title = {
    size: 'Размер фото',
    density: 'Плотность печати',
    format: 'Формат файла',
    custom: 'Свои настройки',
  }[which]
  let body = ''
  if (size)
    body += `
    <div class="editor">
      <label for="ratio">Пропорции</label>
      <div class="select"><select id="ratio" name="ratio">
        <option value="auto">Авто · Исходные (рекомендуем)</option>
        <option value="3:4">3:4 · Вертикальные</option>
        <option value="4:3">4:3 · Горизонтальные</option>
        <option value="1:1">1:1 · Квадрат</option>
        <option value="16:9">16:9 · Широкие</option>
        <option value="custom">Пользовательские</option>
      </select>@icon(ChevronDown)</div>
      <div class="dual" id="ratio-pair" hidden>
        <label>По ширине<input id="ratioX" type="number" min="1" max="9999" step="1" inputmode="numeric" aria-describedby="ratioX-error"></label><b>:</b>
        <label>По высоте<input id="ratioY" type="number" min="1" max="9999" step="1" inputmode="numeric" aria-describedby="ratioY-error"></label>
      </div>
      <div class="error" id="ratioX-error" role="alert"></div><div class="error" id="ratioY-error" role="alert"></div>
      <div id="manual-frame" hidden>
        <label for="frame-fit">Как вписать</label>
        <div class="select"><select id="frame-fit">
          <option value="none">Без полей</option>
          <option value="whole">Белый кадр 1200 × 1600</option>
          <option value="margin">Белый кадр 1200 × 1600 с отступами</option>
        </select>@icon(ChevronDown)</div>
      </div>
      <div id="resize-limits">
      <label for="axis">Как ограничить размер</label>
      <div class="select"><select id="axis" name="axis">
        <option value="long">По длинной стороне</option><option value="width">По ширине</option>
        <option value="height">По высоте</option><option value="box">Максимальная ширина и высота</option><option value="original">Оставить исходный размер</option>
      </select>@icon(ChevronDown)</div>
      <div id="bound">
        <div class="number-field"><label id="bound-label" for="pixels">Длинная сторона</label><div class="unit"><input name="pixels" type="number" id="pixels" inputmode="numeric" min="1" max="32767" step="1" aria-describedby="pixels-error"><span>px</span></div></div>
        <div class="error" id="pixels-error" role="alert"></div>
        <div class="choices" id="sizes">${[640, 1080, 1600].map((n) => chip(n + ' px', n)).join('')}</div>
      </div>
      <div class="dual" id="max-pair" hidden>
        <label>Ширина, px<input id="maxW" type="number" min="1" max="32767" step="1" inputmode="numeric" aria-describedby="maxW-error"></label><b>×</b>
        <label>Высота, px<input id="maxH" type="number" min="1" max="32767" step="1" inputmode="numeric" aria-describedby="maxH-error"></label>
      </div>
      <div class="error" id="maxW-error" role="alert"></div><div class="error" id="maxH-error" role="alert"></div>
      </div>
      <p class="hint protection">@icon(Link2)<span id="ratio-help">Каждое фото сохранит свои пропорции. Без полей, обрезки и увеличения.</span></p>
      <p id="size-alert" class="alert-text" hidden></p>
    </div>`
  if (dpi)
    body += `
    <div class="editor">
      <div class="number-field"><label for="dpi-value">Пикселей на дюйм</label><div class="unit"><input type="number" name="dpi" id="dpi-value" min="1" max="2400" step="1" inputmode="numeric" aria-describedby="dpi-error"><span>DPI</span></div></div>
      <div class="error" id="dpi-error" role="alert"></div>
      <div id="density-choices" class="choices">${chip('72 · Сайт', 72)}${chip('150', 150)}${chip('300 · Печать', 300)}</div>
      <p class="hint">Повышение DPI не добавляет деталей. Меняется только размер при печати. Для сайта важнее пиксели и вес файла.</p>
    </div>`
  if (format && custom)
    body += `
    <div class="editor"><label for="ext">Формат файла</label>
      <div class="select"><select id="ext" name="format"><option value="jpg">JPG</option><option value="png">PNG</option><option value="webp">WebP</option></select>@icon(ChevronDown)</div>
      <p class="hint" id="type-note"></p>
    </div>`
  if (format && !custom)
    body +=
      '<div class="format-choices">' +
      Object.entries(formatInfo)
        .map(
          ([id, [name, note, tone]]) =>
            '<button data-ext="' +
            id +
            '"><i class="' +
            tone +
            '">@icon(FileImage)</i><span><strong>' +
            name +
            '</strong><small>' +
            note +
            '</small></span>@icon(Check)</button>',
        )
        .join('') +
      '</div>'
  if ((size || dpi) && current())
    body +=
      '<div class="mini-result"><img id="example" alt=""><div><span id="example-label"></span><strong id="example-number"></strong><small id="example-print"></small></div></div>'
  if (state.items.length > 1)
    body += '<p class="for-all">@icon(Layers)Изменения коснутся всех фото в списке</p>'
  const check = (id, error, max) => {
    const field = $(id)
    const n = field.valueAsNumber
    const valid = Number.isInteger(n) && n >= 1 && n <= max
    field.setAttribute('aria-invalid', String(!valid))
    $(error).textContent = valid ? '' : 'Введите целое число от 1 до ' + max + '.'
    return valid
  }
  const commit = () => {
    let valid = true
    if (
      size &&
      !c.catalog &&
      c.side !== 'original' &&
      c.side !== 'box' &&
      !check('pixels', 'pixels-error', 32767)
    )
      valid = false
    if (size && !c.catalog && c.side === 'box')
      for (const k of ['maxW', 'maxH']) if (!check(k, k + '-error', 32767)) valid = false
    if (size && c.ratio === 'custom')
      for (const k of ['ratioX', 'ratioY']) if (!check(k, k + '-error', 9999)) valid = false
    if (dpi && !check('dpi-value', 'dpi-error', 2400)) valid = false
    if (!valid) {
      sheet.querySelector('[aria-invalid="true"]').focus()
      return
    }
    const changedDensity = c.dpi !== state.cfg.dpi
    state.cfg = c
    if (custom || changedDensity) {
      state.mode = 'custom'
      state.manual = { ...c }
    }
    state.show = 'after'
    sheet.close()
    refresh()
  }
  openSheet(title, body, {
    done: commit,
    type: which,
    confirm: custom && state.items.length > 1 ? 'Применить ко всем' : 'Применить',
  })
  function update() {
    if (size) {
      c.side = $('axis').value
      c.ratio = $('ratio').value
      $('manual-frame').hidden = c.ratio !== '3:4'
      c.catalog = c.ratio === '3:4' && $('frame-fit').value !== 'none'
      c.fit = c.catalog ? $('frame-fit').value : 'whole'
      $('resize-limits').hidden = c.catalog
      $('bound').hidden = c.side === 'original' || c.side === 'box'
      $('max-pair').hidden = c.side !== 'box'
      $('ratio-pair').hidden = c.ratio !== 'custom'
      for (const k of ['maxW', 'maxH', 'ratioX', 'ratioY']) {
        if ($(k).value && $(k).validity.valid) c[k] = $(k).valueAsNumber
        if ($(k).closest('[hidden]')) {
          $(k + '-error').textContent = ''
          $(k).removeAttribute('aria-invalid')
        }
      }
      $('bound-label').textContent =
        { long: 'Длинная сторона', width: 'Ширина', height: 'Высота' }[c.side] || 'Размер'
      if ($('pixels').validity.valid && $('pixels').value) c.size = $('pixels').valueAsNumber
      const bounds = Photo.bounds(current() ? Photo.area(current()) : { w: c.size, h: c.size }, c)
      $('ratio-help').textContent = c.catalog
        ? c.fit === 'margin'
          ? 'Снимок займёт до 83% ширины или высоты белого кадра.'
          : 'Впишем фото целиком в белый кадр 1200 × 1600.'
        : c.ratio === 'auto'
          ? 'Каждое фото сохранит свои пропорции. Без полей, обрезки и увеличения.'
          : 'Границы ' +
            px(bounds) +
            '. Впишем фото целиком, без полей. Для обрезки по пропорциям выберите «Правка».'
      const warning = warningFor(c)
      $('size-alert').hidden = !warning
      $('size-alert').textContent = warning?.long || ''
      for (const b of all('#sizes button'))
        b.setAttribute('aria-pressed', Number(b.dataset.n) === Number($('pixels').value))
    }
    if (dpi) {
      if ($('dpi-value').validity.valid && $('dpi-value').value) c.dpi = $('dpi-value').valueAsNumber
      for (const b of all('#density-choices button'))
        b.setAttribute('aria-pressed', Number(b.dataset.n) === Number($('dpi-value').value))
    }
    if (custom) {
      c.format = $('ext').value
      $('type-note').textContent = formatInfo[c.format][1]
    }
    for (const b of all('[data-ext]')) b.setAttribute('aria-pressed', b.dataset.ext === c.format)
    if ($('example')) {
      const item = current(),
        dest = Photo.dimensions(item, c)
      const source = Photo.area(item)
      const g = Photo.geometry(source.w, source.h)
      $('example-label').textContent =
        dpi && !size
          ? 'Размер отпечатка'
          : g.orientation + ' · ' + g.ratio + (g.standard ? '' : ' · Нестандартное')
      $('example-number').textContent = dpi && !size ? cm(dest, c.dpi) : px(dest)
      $('example-print').textContent =
        dpi && !size
          ? px(dest) + '  ·  ' + c.dpi + ' DPI'
          : custom
            ? 'При печати ' + cm(dest, c.dpi)
            : 'Исходный размер ' + px(item)
    }
  }
  function wireNumber(id, error, group, value) {
    const input = $(id)
    input.value = value
    input.oninput = () => {
      $(error).textContent = ''
      input.removeAttribute('aria-invalid')
      update()
    }
    input.onfocus = () => input.select()
    for (const b of all('#' + group + ' button'))
      b.onclick = () => {
        input.value = b.dataset.n
        input.oninput()
      }
  }
  if (size) {
    $('frame-fit').value = c.catalog ? c.fit || 'whole' : 'none'
    $('frame-fit').onchange = update
    $('ratio').value = c.catalog ? '3:4' : c.ratio || 'auto'
    $('ratio').onchange = update
    for (const [k, v] of Object.entries({
      maxW: c.maxW || 1600,
      maxH: c.maxH || 1200,
      ratioX: c.ratioX || 5,
      ratioY: c.ratioY || 7,
    })) {
      $(k).value = v
      $(k).oninput = () => {
        $(k + '-error').textContent = ''
        $(k).removeAttribute('aria-invalid')
        update()
      }
    }
    $('axis').value = c.side
    $('axis').onchange = () => {
      $('pixels-error').textContent = ''
      $('pixels').removeAttribute('aria-invalid')
      update()
    }
    wireNumber('pixels', 'pixels-error', 'sizes', c.size)
  }
  if (dpi) wireNumber('dpi-value', 'dpi-error', 'density-choices', c.dpi)
  if (custom) {
    $('ext').value = c.format
    $('ext').onchange = update
  }
  for (const b of all('[data-ext]'))
    b.onclick = () => {
      c.format = b.dataset.ext
      update()
    }
  if ($('example')) $('example').src = current().thumb
  update()
}
for (const id of ['size', 'density', 'format']) $(id).onclick = () => editOptions(id)

// Save each source at most once. Distinguish collisions even on case-insensitive Windows filesystems.
function outputNames(items, cfg) {
  const names = new Set()
  return items.map((item) => {
    let base = item.name
      .replace(/\.[^.]+$/, '')
      .replace(/[\\/:*?"<>|\x00-\x1F\u202A-\u202E\u2066-\u2069]/g, '_')
      .trim()
      .replace(/^[. ]+|[. ]+$/g, '')
    base = Array.from(base || 'Фото')
      .slice(0, 80)
      .join('')
    if (/^(con|aux|prn|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(base)) base = '_' + base
    let n = 1,
      name
    do {
      name = base + '-madlen' + (n === 1 ? '' : '-' + n) + '.' + cfg.format
      n++
    } while (names.has(name.normalize().toLowerCase()))
    names.add(name.normalize().toLowerCase())
    return name
  })
}
function download(blob, name) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
async function createFolder(parent) {
  const base = 'Madlen Photo ' + new Date().toLocaleDateString('ru-RU')
  for (let i = 1; i < 500; i++) {
    const name = base + (i === 1 ? '' : ' (' + i + ')')
    try {
      await parent.getDirectoryHandle(name)
    } catch (e) {
      if (e.name === 'NotFoundError') return await parent.getDirectoryHandle(name, { create: true })
      if (e.name !== 'TypeMismatchError') throw e
    }
  }
  throw Error('Выберите другую папку.')
}
async function writeCopy(dir, name, blob) {
  try {
    await dir.getFileHandle(name)
    throw Error('В папке уже есть файл с таким именем.')
  } catch (e) {
    if (e.name !== 'NotFoundError') throw e
  }
  const handle = await dir.getFileHandle(name, { create: true })
  const writer = await handle.createWritable()
  try {
    await writer.write(blob)
    await writer.close()
  } catch (e) {
    try {
      await writer.abort()
    } catch {}
    throw e
  }
}
function dialogStatus(title, note, success = true) {
  openSheet(
    title,
    '<div class="status"><i class="' +
      (success ? 'green' : 'orange') +
      '">' +
      (success ? '@icon(Check)' : '@icon(Info)') +
      '</i><p></p></div>',
    { done: () => sheet.close(), confirm: 'Понятно', cancel: '' },
  )
  sheet.querySelector('.status p').textContent = note
  if (success) Motion.success()
}
async function exportPhotos(kind) {
  const items = state.items.slice()
  const c = { ...state.cfg }
  const names = outputNames(items, c)
  let cancelled = false,
    folder = null,
    count = 0,
    parent = null
  if (kind === 'folder') {
    try {
      $('apply').disabled = true
      parent = await window.showDirectoryPicker({ mode: 'readwrite', id: 'madlen-photos' })
      if (!sheet.open) return
    } catch (e) {
      $('apply').disabled = false
      if (e.name !== 'AbortError') {
        const label = $('save-error')
        if (label) label.textContent = 'Нет доступа к папке. Выберите другую или скачайте архив ZIP.'
      }
      return
    }
  }
  const zip = kind === 'zip' ? new JSZip() : null
  openSheet(
    'Готовим копии',
    '<div class="progress"><p id="working" role="status"></p><progress id="progress" value="0"></progress><button id="stop" class="glass-btn">Остановить</button></div>',
  )
  $('progress').max = items.length
  $('close').hidden = true
  $('stop').onclick = () => {
    cancelled = true
    $('stop').disabled = true
    $('stop').textContent = 'Остановка…'
  }
  sheet.oncancel = (e) => {
    e.preventDefault()
    $('stop').click()
  }
  function stopped() {
    if (!cancelled) return false
    if (folder && count)
      dialogStatus(
        'Обработка остановлена',
        'Уже сохранено фото — ' + count + '. Папка «' + folder.name + '».',
      )
    else sheet.close()
    return true
  }
  try {
    for (const [i, item] of items.entries()) {
      if (stopped()) return
      $('working').textContent = 'Фото ' + (i + 1) + ' из ' + items.length + ' · ' + item.name
      const output =
        state.result?.item === item && state.result.key === Photo.key(c)
          ? state.result
          : await Photo.render(item, c)
      if (stopped()) return
      if (kind === 'folder') {
        if (!folder) folder = await createFolder(parent)
        if (stopped()) return
        await writeCopy(folder, names[i], output.blob)
      } else if (zip) zip.file(names[i], output.blob)
      else download(output.blob, names[i])
      $('progress').value = ++count
    }
    if (stopped()) return
    if (zip) {
      $('working').textContent = 'Собираем архив ZIP…'
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
      if (stopped()) return
      download(blob, 'Madlen Photo — ' + items.length + ' фото.zip')
    }
    if (folder)
      dialogStatus(
        'Фото сохранены',
        'В папке «' + folder.name + '» ' + count + ' фото. Оригиналы остались на месте.',
      )
    else {
      sheet.close()
      showNotice(zip ? 'Архив ZIP передан на скачивание' : 'Копия «' + names[0] + '» передана на скачивание')
    }
  } catch (e) {
    const partial =
      count && folder ? 'Сохранено ' + count + ' из ' + items.length + ' в «' + folder.name + '». ' : ''
    dialogStatus(
      'Не удалось сохранить',
      partial +
        (kind === 'folder'
          ? 'Проверьте доступ к папке или выберите архив ZIP.'
          : 'Проверьте выбранный формат и размер. Попробуйте сохранить меньше снимков за раз.'),
      false,
    )
  }
}
function confirmExport() {
  if (!current()) return
  clearNotice()
  const c = state.cfg,
    n = state.items.length,
    multi = n > 1
  const native = WindowFrame.native
  const folder = !native && multi && typeof window.showDirectoryPicker === 'function'
  const type = Photo.labels[c.format]
  const size = c.catalog
    ? '1200 × 1600 px · 3:4 · Белый фон'
    : !multi
      ? px(Photo.dimensions(current(), c))
      : Photo.ratioOf(c) !== 'auto'
        ? 'В границах ' + Photo.ratioOf(c) + ' · Без полей'
        : c.side === 'box'
          ? 'До ' + c.maxW + ' × ' + c.maxH + ' px'
          : c.side === 'original'
            ? 'Исходный размер'
            : sides[c.side] + ' до ' + c.size + ' px'
  const format = state.quick
    ? 'Для каталога 1С · Качество ' + c.quality + '%'
    : type + ' · ' + c.dpi + ' DPI' + (c.format === 'png' ? '' : ' · Качество ' + c.quality + '%')
  const lines =
    '<div class="save-preview"><div id="miniatures"></div><div><strong></strong><span></span></div></div>'
  const info =
    folder || (native && multi)
      ? 'Выберите, где создать папку с готовыми фото. Оригиналы останутся на месте.'
      : native
        ? 'Выберите имя и место для копии. Оригинал останется на месте.'
        : multi
          ? 'Все копии будут в одном архиве ZIP. В Проводнике Windows нажмите «Извлечь всё».'
          : 'Скачайте копию. К имени файла добавится «-madlen».'
  const example = isDemo()
    ? '<p class="sample-note">@icon(Info)' +
      (multi ? 'Сейчас выбраны примеры Madlen.' : 'Сейчас выбран пример Madlen.') +
      '</p>'
    : ''
  const warning = warningFor(c)
  const warningHtml = warning ? '<p class="alert-text">' + warning.long + '</p>' : ''
  openSheet(
    multi ? 'Сохранить ' + n + ' фото' : 'Сохранить фото',
    lines +
      warningHtml +
      example +
      '<p class="hint">' +
      info +
      '</p><div class="error" id="save-error" role="alert"></div>' +
      (folder ? '<button class="plain zip" id="zip">@icon(FileArchive)Скачать архив ZIP</button>' : ''),
    {
      done: () => (native ? exportWindows() : exportPhotos(folder ? 'folder' : multi ? 'zip' : 'one')),
      confirm:
        folder || (native && multi)
          ? 'Выбрать папку'
          : native
            ? 'Сохранить как…'
            : multi
              ? 'Скачать ZIP'
              : 'Скачать ' + type,
      type: 'save',
    },
  )
  for (const item of state.items.slice(0, 3).reverse()) {
    const img = document.createElement('img')
    img.alt = ''
    img.src = item.thumb
    $('miniatures').prepend(img)
  }
  sheet.querySelector('.save-preview strong').textContent = format
  sheet.querySelector('.save-preview span').textContent = size
  if (folder) $('zip').onclick = () => exportPhotos('zip')
}
$('save').onclick = confirmExport

// The 1C preset owns its quality slider. Advanced choices are kept for this session.
$('catalog').onclick = () => {
  if (state.quick) {
    state.catalogQuality = state.cfg.quality
    state.mode = state.advanced?.mode || 'web'
    state.cfg = state.advanced
      ? { ...state.advanced.cfg }
      : { ...Photo.presets.web, quality: state.catalogQuality }
  } else {
    if (state.mode === 'custom') state.manual = { ...state.cfg }
    state.advanced = { mode: state.mode, cfg: { ...state.cfg } }
    state.mode = 'web'
    state.cfg = catalogPreset(state.catalogQuality)
  }
  state.quick = !state.quick
  state.show = 'after'
  if (undoAction?.settings) clearNotice()
  $('live').textContent = state.quick
    ? 'Для каталога 1С. Размер 1200 на 1600.'
    : 'Открыты расширенные настройки.'
  refresh()
}
function warningFor(c) {
  const small = state.items.filter((i) => Photo.dimensions(i, c).small)
  if (!small.length) return null
  const one = small.includes(current()) ? current() : small[0]
  const total = state.items.length
  const short =
    total === 1
      ? 'Исходное фото меньше заданного размера'
      : small.length + ' из ' + total + ' фото меньше заданного размера'
  const target = c.catalog ? '1200 × 1600 px' : px(Photo.dimensions(one, c).requested)
  const decision = c.catalog
    ? 'Сохраним исходную чёткость и добавим белые поля.'
    : 'Сохраним такие фото в исходном размере.'
  const long =
    short +
    '. ' +
    (total === 1 ? '' : 'Например, ') +
    px(Photo.area(one)) +
    ' → ' +
    target +
    '. Увеличение не вернёт детали. ' +
    decision
  return { short, long, one }
}
function updateWarning() {
  const w = warningFor(state.cfg)
  $('resolution-note').hidden = !w
  if (w) $('warning-text').textContent = w.short + '. Без увеличения.'
}
$('resolution-note').onclick = () => {
  const warning = warningFor(state.cfg)
  if (!warning) return
  const c = state.cfg
  const dest = c.catalog ? { w: 1200, h: 1600 } : Photo.dimensions(warning.one, c).requested
  const input = Photo.area(warning.one)
  openSheet(
    'Размер больше исходного',
    `<div class="mini-result"><img alt="" id="warning-image"><div><span>Исходник → нужный размер</span><strong>${input.w} × ${input.h} → ${dest.w} × ${dest.h}</strong><small>В пикселях</small></div></div>
    <p class="alert-text">@icon(TriangleAlert) Увеличение не вернёт мелкие детали. Фото может стать размытым.</p>
    <p class="hint">${c.catalog ? 'Без увеличения сохраним точный кадр 1200 × 1600 и добавим белые поля.' : 'Без увеличения сохраним маленькие фото в исходном размере.'}</p>
    <p class="hint choice-hint">${warning.short}.</p>`,
    {
      confirm: 'Понятно',
      cancel: state.quick ? '' : 'Изменить размер',
      done: () => sheet.close(),
      type: 'warning',
    },
  )
  $('warning-image').src = warning.one.thumb
  $('cancel').onclick = () => {
    sheet.close()
    if (!state.quick) editOptions('size')
  }
}
const promptText = JSON.parse($('prompt-data').textContent)
$('prompt').onclick = () => {
  openSheet(
    'PromtGPT',
    `<div class="prompt-heading"><span class="magic"><img class="icon prompt-glyph" src="@asset(prompt)" alt=""></span><div><strong>Фото товара для каталога</strong><small>Белый фон · 1200 × 1600 px · 3:4</small></div></div>
    <p class="hint">Скопируйте текст, прикрепите фото товара в ChatGPT и вставьте промт в сообщение.</p>
    <div id="prompt-copy" tabindex="0" role="region" aria-label="Текст промта"></div>
    <p class="hint prompt-privacy" id="copied" role="status">@icon(ShieldCheck)Фото и текст не отправляются автоматически.</p>`,
    { cancel: 'Закрыть', confirm: 'Скопировать промт', done: copyPrompt, type: 'prompt' },
  )
  for (const line of promptText.split(/\r?\n/)) {
    if (!line.trim()) continue
    const tag = line.startsWith('#') ? 'h3' : 'p'
    const paragraph = document.createElement(tag)
    paragraph.textContent = line
      .replace(/^#+\s+/, '')
      .replace(/\*\*|`/g, '')
      .replace(/^- /, '• ')
    $('prompt-copy').append(paragraph)
  }
  $('apply').insertAdjacentHTML('afterbegin', '@icon(Copy)')
}
async function copyPrompt() {
  const status = $('copied')
  try {
    if (WindowFrame.native) await WindowFrame.send('copyPrompt')
    else {
      try {
        await navigator.clipboard.writeText(promptText)
      } catch {
        const area = document.createElement('textarea')
        area.className = 'sr'
        area.value = promptText
        sheet.append(area)
        area.focus()
        area.select()
        try {
          if (!document.execCommand('copy')) throw Error('Нет доступа к буферу')
        } finally {
          area.remove()
        }
      }
    }
    if (!status.isConnected) return
    $('apply').innerHTML = '@icon(Check)Скопировано'
    status.textContent = 'Готово. Вставьте весь текст сочетанием Ctrl + V.'
    status.classList.add('success')
  } catch {
    if (!status.isConnected) return
    const area = document.createElement('textarea')
    area.id = 'prompt-copy'
    area.setAttribute('aria-label', 'Полный текст промта')
    area.readOnly = true
    area.value = promptText
    $('prompt-copy').replaceWith(area)
    area.focus()
    area.select()
    status.textContent = 'Текст выделен. Нажмите Ctrl + C для копирования.'
  }
}
start()

// Windows writes one encoded image at a time. Acknowledged chunks bound memory use for large batches.
function encodedChunk(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    reader.onerror = () => reject(new Error('Не удалось прочитать подготовленную копию.'))
    reader.readAsDataURL(blob)
  })
}
async function exportWindows() {
  const items = state.items.slice()
  const c = { ...state.cfg }
  const names = outputNames(items, c)
  let active = false,
    cancelled = false,
    saved = 0
  const send = WindowFrame.send
  $('apply').disabled = true
  $('cancel').disabled = true
  $('close').hidden = true
  sheet.oncancel = (e) => e.preventDefault()
  try {
    const choice = await send('choose', { count: items.length, name: names[0], format: c.format })
    $('cancel').disabled = false
    if (choice.cancelled) {
      sheet.close()
      return
    }
    active = true
    openSheet(
      'Сохраняем фото',
      '<div class="progress"><p id="working" role="status"></p><progress id="progress" value="0"></progress><button id="stop" class="glass-btn">Остановить</button></div>',
    )
    $('progress').max = items.length
    $('close').hidden = true
    $('stop').onclick = () => {
      cancelled = true
      $('stop').disabled = true
      $('stop').textContent = 'Остановка…'
    }
    sheet.oncancel = (e) => {
      e.preventDefault()
      $('stop').click()
    }
    for (const [i, item] of items.entries()) {
      if (cancelled) break
      $('working').textContent = 'Фото ' + (i + 1) + ' из ' + items.length + ' · ' + item.name
      const output =
        state.result?.item === item && state.result.key === Photo.key(c)
          ? state.result
          : await Photo.render(item, c)
      if (cancelled) break
      const blob = output.blob
      await send('startFile', { name: names[i], size: blob.size })
      const limit = 384 * 1024
      for (let offset = 0; offset < blob.size; offset += limit) {
        if (cancelled) break
        const data = await encodedChunk(blob.slice(offset, offset + limit))
        await send('chunk', { data })
        $('progress').value = i + Math.min(1, (offset + limit) / blob.size)
      }
      if (cancelled) break
      await send('commitFile')
      saved++
    }
    const result = await send(cancelled ? 'abort' : 'finish')
    active = false
    if (!result.saved) {
      sheet.close()
      return
    }
    const title = cancelled
      ? 'Сохранение остановлено'
      : items.length === 1
        ? 'Фото сохранено'
        : 'Фото сохранены'
    openSheet(
      title,
      '<div class="status"><i class="green">@icon(Check)</i><div><strong id="result-stat"></strong><p id="destination"></p></div></div>',
      { done: () => sheet.close(), cancel: 'Открыть папку', confirm: 'Готово', type: 'completed' },
    )
    $('result-stat').textContent =
      (items.length === 1 ? result.name : 'Сохранено ' + result.saved + ' из ' + items.length) +
      ' · ' +
      Photo.bytes(result.bytes)
    $('destination').textContent = result.directory
    if (!cancelled) Motion.success()
    $('cancel').onclick = async () => {
      try {
        await send('reveal')
        sheet.close()
      } catch {
        $('destination').textContent = 'Откройте папку через Проводник. ' + result.directory
      }
    }
  } catch (e) {
    if (active)
      try {
        await send('abort')
      } catch {}
    const partial = saved
      ? 'Готово ' + saved + ' из ' + items.length + '. Сохранённые копии остались на месте. '
      : ''
    $('cancel').disabled = false
    dialogStatus(
      'Не удалось сохранить',
      partial + (e.message || 'Проверьте доступ к папке и повторите попытку.'),
      false,
    )
  } finally {
    $('cancel').disabled = false
  }
}
