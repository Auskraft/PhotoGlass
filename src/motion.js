/* No autoplay. Feedback follows the user's action and the OS motion preference. */
const Motion = (() => {
  const preference = matchMedia('(prefers-reduced-motion: reduce)')
  const effects = new WeakMap()
  const pressed =
    '.glass-btn,.primary,.modes button,.option,#catalog,.chip,.on-image:not(.compare),.thumb,.add-tile'
  function play(node, frames, time = 240) {
    if (!node || preference.matches || typeof node.animate !== 'function') return
    effects.get(node)?.cancel()
    const animation = node.animate(frames, { duration: time, easing: 'cubic-bezier(.2,.7,.25,1)' })
    effects.set(node, animation)
    animation.onfinish = () => {
      if (effects.get(node) === animation) effects.delete(node)
    }
  }
  function reflect(e) {
    if (preference.matches || e.pointerType === 'touch') return
    const button = e.target.closest(pressed)
    if (!button || button.disabled) return
    const rect = button.getBoundingClientRect()
    button.style.setProperty('--reflect-x', Math.round(e.clientX - rect.left) + 'px')
    button.style.setProperty('--reflect-y', Math.round(e.clientY - rect.top) + 'px')
  }
  document.addEventListener('pointermove', reflect, { passive: true })
  document.addEventListener('click', (e) => {
    if (preference.matches) return
    const button = e.target.closest('button')
    if (!button || button.disabled) return
    if (button.matches('[data-mode]')) {
      play(
        button.querySelector('img'),
        [
          { transform: 'scale(.84) translateY(2px)' },
          { transform: 'scale(1.065) translateY(-2px)', offset: 0.57 },
          { transform: 'none' },
        ],
        340,
      )
      play(button.querySelector('i'), [
        { transform: 'scale(.52)', opacity: 0.3 },
        { transform: 'none', opacity: 1 },
      ])
    } else if (button.id === 'catalog') {
      play(
        button.querySelector('.catalog-icon'),
        [{ transform: 'scale(.89) rotate(-6deg)' }, { transform: 'none' }],
        280,
      )
    } else if (button.matches('.thumb')) {
      play(
        button,
        [
          { transform: 'translateY(2px)' },
          { transform: 'translateY(-2px)', offset: 0.55 },
          { transform: 'none' },
        ],
        290,
      )
    } else if (button.matches('.primary,.glass-btn,.on-image,.add-tile')) {
      play(
        button.querySelector('.icon'),
        [{ transform: 'scale(.78)' }, { transform: 'scale(1.07)', offset: 0.62 }, { transform: 'none' }],
        260,
      )
    }
  })
  function preview(direction = 0) {
    play(
      document.getElementById('preview'),
      [
        { opacity: 0.67, transform: 'translateX(' + direction * 7 + 'px) scale(1.012)' },
        { opacity: 1, transform: 'none' },
      ],
      215,
    )
  }
  function success() {
    play(
      document.querySelector('#sheet .status .green'),
      [{ transform: 'scale(.72)' }, { transform: 'scale(1.08)', offset: 0.54 }, { transform: 'scale(1)' }],
      380,
    )
  }
  return { preview, success }
})()
