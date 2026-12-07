const percent = value => `${value}%`
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const formatNumber = index => String(index + 1).padStart(2, '0')
const POSTER_ANCHORS = [[216.2, 467.9], [529.1, 427.9], [820.3, 406.1], [1089.2, 425.1], [1410.7, 453.9]]
const sceneUrl = new URL('./scene.bundle.js', import.meta.url)
const styleUrl = new URL('./landscape.css', import.meta.url)
let sceneLibrary

function addStyles(document) {
  if (document.querySelector('link[data-monumental-landscape]')) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = styleUrl.href
  link.dataset.monumentalLandscape = ''
  document.head.append(link)
}

function cssLength(style, name, rootSize, fallback) {
  const value = style.getPropertyValue(name).trim()
  const number = Number.parseFloat(value)
  if (!Number.isFinite(number)) return fallback
  return value.endsWith('rem') ? number * rootSize : number
}

function buildStage(container, worlds) {
  const document = container.ownerDocument
  addStyles(document)
  const stage = document.createElement('div')
  stage.className = 'm-landscape'
  stage.dataset.rendering = 'poster'

  const vista = document.createElement('div')
  vista.className = 'm-landscape__poster'
  vista.setAttribute('aria-hidden', 'true')
  const canvas = document.createElement('canvas')
  canvas.className = 'm-landscape__canvas'
  canvas.setAttribute('aria-hidden', 'true')
  const veil = document.createElement('div')
  veil.className = 'm-landscape__veil'
  veil.setAttribute('aria-hidden', 'true')
  const markers = document.createElement('div')
  markers.className = 'm-landscape__markers'
  const buttons = worlds.map((world, index) => {
    const marker = document.createElement('button')
    marker.className = 'm-landscape__marker'
    marker.type = 'button'
    marker.dataset.world = world.id
    marker.setAttribute('aria-label', `Enter ${world.title}`)
    const number = document.createElement('span')
    number.className = 'm-landscape__dot'
    number.textContent = world.number ?? formatNumber(index)
    const title = document.createElement('span')
    title.className = 'm-landscape__name'
    title.textContent = world.title
    marker.append(number, title)
    if (world.color) marker.style.setProperty('--marker-color', world.color)
    marker.style.setProperty('--marker-x', percent(12 + 76 * index / Math.max(1, worlds.length - 1)))
    marker.style.setProperty('--marker-y', percent(54))
    markers.append(marker)
    return marker
  })
  stage.append(vista, canvas, veil, markers)
  container.append(stage)
  return { stage, canvas, buttons }
}

/**
 * Mounts Monumental's temporary navigation landscape. The owner supplies routing;
 * only an explicit marker activation calls onSelect. Scrubbing calls onFocus.
 */
export function mountHero(container, {
  worlds = [],
  onSelect = () => {},
  onFocus = () => {},
  createScene,
  reducedMotion = false,
} = {}) {
  const { stage, canvas, buttons } = buildStage(container, worlds)
  const { ownerDocument: document } = stage
  const view = document.defaultView
  const listeners = new AbortController()
  const { signal } = listeners
  const maximum = Math.max(0, worlds.length - 1)
  let scene
  let selected = 0
  let target = 0
  let cursor = 0
  let panoramaTarget = 1
  let panorama = 1
  let active = true
  let destroyed = false
  let lost = false
  let frame = 0
  let lastTime = 0
  let pointer
  let pointerX = 0
  let pointerY = 0
  let aimX = 0
  let aimY = 0
  let lastWheelAt = -1000
  let lastWheelStep = -1000
  let wheelTravel = 0
  let stageWidth = 0
  let stageHeight = 0
  let stageInsets = { left: 0, top: 80, bottom: 115 }

  function cancelFrame() {
    if (frame) view.cancelAnimationFrame(frame)
    frame = 0
    lastTime = 0
  }

  function schedule() {
    if (frame || destroyed || !active || document.hidden) return
    frame = view.requestAnimationFrame(draw)
  }

  function select(index, notify) {
    if (index === selected) return
    selected = index
    buttons.forEach((button, buttonIndex) => {
      if (buttonIndex === selected) button.setAttribute('aria-current', 'location')
      else button.removeAttribute('aria-current')
    })
    if (notify && worlds[selected]) onFocus(worlds[selected].id)
  }

  function seek(index, notify) {
    target = clamp(index, 0, maximum)
    panoramaTarget = 0
    select(Math.round(target), notify)
    if (reducedMotion) {
      cursor = target
      panorama = panoramaTarget
    }
    schedule()
  }

  function projectMarkers(positions, width, height) {
    const portrait = width / height < 1.06
    const shellInset = portrait ? 0 : stageInsets.left
    const minX = Math.min(width * 0.45, Math.max(24, shellInset))
    const maxX = width - 26
    const minY = Math.min(height * 0.38, stageInsets.top)
    const maxY = height - Math.min(height * 0.27, stageInsets.bottom)
    const posterScale = Math.max(width / 1600, height / 1000)
    for (const [index, button] of buttons.entries()) {
      const projected = positions?.[index]
      const isCurrent = index === selected
      const hasFocus = button === document.activeElement
      const fallbackDistance = index - selected
      const anchor = width / height >= 4 / 3 ? POSTER_ANCHORS[index] : undefined
      let baseX = portrait ? width * (0.5 + fallbackDistance * 0.26) : width * (0.17 + 0.69 * index / Math.max(1, maximum))
      let baseY = height * (portrait ? 0.57 : 0.52)
      if (anchor) {
        baseX = (anchor[0] - 800) * posterScale + width / 2
        baseY = (anchor[1] - 500) * posterScale + height / 2
      }
      const x = projected?.x ?? baseX
      const y = projected?.y ?? baseY
      const inView = (!projected || projected.visible) && x >= minX && x <= maxX && y >= minY && y <= maxY
      button.hidden = !isCurrent && !hasFocus && !inView
      if (!button.hidden) {
        button.style.setProperty('--marker-x', `${clamp(x, minX, maxX).toFixed(1)}px`)
        button.style.setProperty('--marker-y', `${clamp(y, minY, maxY).toFixed(1)}px`)
        button.dataset.labelSide = x > width - 150 ? 'left' : 'right'
      }
    }
  }

  function draw(time) {
    frame = 0
    if (!active || destroyed || document.hidden || !stageWidth || !stageHeight) {
      lastTime = 0
      return
    }
    const delta = lastTime ? clamp((time - lastTime) / 1000, 0.005, 0.05) : 1 / 60
    lastTime = time
    const ease = reducedMotion ? 1 : 1 - Math.exp(-7.4 * delta)
    const glide = (value, next, tolerance) => Math.abs(next - value) < tolerance
      ? next
      : value + (next - value) * ease
    cursor = glide(cursor, target, 0.001)
    panorama = glide(panorama, panoramaTarget, 0.002)
    aimX = glide(aimX, pointerX, 0.004)
    aimY = glide(aimY, pointerY, 0.004)
    let projections
    if (scene && !lost) {
      try {
        projections = scene.render({
          width: stageWidth,
          height: stageHeight,
          progress: cursor,
          panorama,
          xParallax: aimX,
          yParallax: aimY,
        })
        const rendering = createScene ? 'custom' : 'webgl'
        if (stage.dataset.rendering !== rendering) stage.dataset.rendering = rendering
      } catch {
        releaseScene()
      }
    }
    projectMarkers(projections, stageWidth, stageHeight)
    if (cursor !== target || panorama !== panoramaTarget || aimX !== pointerX || aimY !== pointerY) schedule()
    else lastTime = 0
  }

  function releaseScene({ contextLost = false } = {}) {
    const oldScene = scene
    scene = null
    stage.dataset.rendering = 'poster'
    oldScene?.destroy?.({ contextLost })
  }

  function updateSceneVisibility() {
    scene?.setActive?.(active && !document.hidden)
  }

  function updateSize() {
    stageWidth = stage.clientWidth
    stageHeight = stage.clientHeight
    const rootSize = Number.parseFloat(view.getComputedStyle(document.documentElement).fontSize)
    const stageStyle = view.getComputedStyle(stage)
    stageInsets = {
      left: cssLength(stageStyle, '--monumental-hero-left', rootSize, 0),
      top: cssLength(stageStyle, '--monumental-hero-top', rootSize, 80),
      bottom: cssLength(stageStyle, '--monumental-hero-bottom', rootSize, 115),
    }
    schedule()
  }

  function step(direction) {
    seek(clamp(selected + direction, 0, maximum), true)
  }

  function handleWheel(event) {
    if (!active || event.ctrlKey || event.metaKey || maximum === 0) return
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stageHeight : 1
    const movement = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * unit
    if (!movement) return
    const time = view.performance.now()
    if (time - lastWheelAt > 180 || Math.sign(movement) !== Math.sign(wheelTravel)) wheelTravel = 0
    lastWheelAt = time
    wheelTravel += movement
    if ((selected === 0 && movement < 0) || (selected === maximum && movement > 0)) return
    event.preventDefault()
    if (Math.abs(wheelTravel) < 32 || time - lastWheelStep < 275) return
    step(Math.sign(wheelTravel))
    wheelTravel = 0
    lastWheelStep = time
  }

  function handlePointerDown(event) {
    if (!active || event.button !== 0 || !event.isPrimary || event.target.closest('button')) return
    pointer = {
      id: event.pointerId,
      x: event.clientX,
      target,
      moved: false,
      sensitivity: event.pointerType === 'touch' ? 95 : clamp(stageWidth * 0.17, 125, 250),
    }
  }

  function handlePointerMove(event) {
    if (!active) return
    if (pointer?.id === event.pointerId) {
      const change = pointer.x - event.clientX
      if (Math.abs(change) > 9 && !pointer.moved) {
        pointer.moved = true
        stage.setPointerCapture(event.pointerId)
        stage.classList.add('m-landscape--dragging')
      }
      if (pointer.moved) seek(pointer.target + change / pointer.sensitivity, true)
      return
    }
    if (reducedMotion || event.pointerType !== 'mouse' || event.target.closest('button')) return
    const bounds = stage.getBoundingClientRect()
    pointerX = clamp((event.clientX - bounds.left) / bounds.width * 2 - 1, -1, 1)
    pointerY = clamp(1 - (event.clientY - bounds.top) / bounds.height * 2, -1, 1)
    schedule()
  }

  function finishPointer(event) {
    if (pointer?.id !== event.pointerId) return
    if (pointer.moved) seek(Math.round(target), true)
    pointer = null
    stage.classList.remove('m-landscape--dragging')
  }

  function clearPointer() {
    if (pointer?.moved && stage.hasPointerCapture(pointer.id)) return
    pointer = null
    pointerX = 0
    pointerY = 0
    schedule()
  }

  buttons.forEach((button, index) => {
    button.addEventListener('click', () => {
      if (!active) return
      seek(index, true)
      onSelect(worlds[index].id)
    }, { signal })
  })
  buttons[0]?.setAttribute('aria-current', 'location')
  stage.dataset.motion = reducedMotion ? 'reduced' : 'full'
  stage.addEventListener('wheel', handleWheel, { passive: false, signal })
  stage.addEventListener('pointerdown', handlePointerDown, { signal })
  stage.addEventListener('pointermove', handlePointerMove, { signal })
  stage.addEventListener('pointerup', finishPointer, { signal })
  stage.addEventListener('pointercancel', finishPointer, { signal })
  stage.addEventListener('lostpointercapture', finishPointer, { signal })
  stage.addEventListener('pointerleave', clearPointer, { signal })
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    lost = true
    releaseScene({ contextLost: true })
    schedule()
  }, { signal })
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false
    loadScene().catch(() => schedule())
  }, { signal })
  document.addEventListener('visibilitychange', () => {
    updateSceneVisibility()
    if (document.hidden) cancelFrame()
    else schedule()
  }, { signal })

  const resize = new view.ResizeObserver(updateSize)
  resize.observe(stage)
  updateSize()

  async function loadScene() {
    if (destroyed || !worlds.length) return
    let next
    if (createScene) {
      next = await createScene({ canvas, worlds })
    } else {
      sceneLibrary ??= import(sceneUrl.href)
      const { createLandscape } = await sceneLibrary
      if (!destroyed) next = createLandscape(canvas, worlds)
    }
    if (destroyed) {
      next?.destroy?.()
      return
    }
    scene = next
    updateSceneVisibility()
    scene?.setReducedMotion?.(reducedMotion)
    schedule()
  }
  loadScene().catch(() => schedule())

  return {
    focus(id) {
      const index = worlds.findIndex(world => world.id === id)
      if (index >= 0) seek(index, false)
    },
    setActive(value) {
      active = Boolean(value)
      stage.inert = !active
      stage.dataset.active = String(active)
      updateSceneVisibility()
      if (active) updateSize()
      else {
        const captured = pointer?.id
        pointer = null
        if (captured !== undefined && stage.hasPointerCapture(captured)) stage.releasePointerCapture(captured)
        stage.classList.remove('m-landscape--dragging')
        clearPointer()
        cancelFrame()
      }
    },
    setReducedMotion(value) {
      reducedMotion = Boolean(value)
      stage.dataset.motion = reducedMotion ? 'reduced' : 'full'
      scene?.setReducedMotion?.(reducedMotion)
      if (reducedMotion) {
        cursor = target
        panorama = panoramaTarget
        aimX = 0
        aimY = 0
        pointerX = 0
        pointerY = 0
      }
      schedule()
    },
    destroy() {
      destroyed = true
      listeners.abort()
      cancelFrame()
      resize.disconnect()
      releaseScene()
      stage.remove()
    },
  }
}
