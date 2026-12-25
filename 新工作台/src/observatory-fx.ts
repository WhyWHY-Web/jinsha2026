import { useEffect, type RefObject } from 'react'

const SPOTLIGHT_SELECTOR = [
  '.mt-landing',
  '.mt-landing-samples button',
  '.claim-review',
  '.mt-evidence',
  '.mt-queue',
  '.mt-summary',
  '.mt-patrol',
  '.board-panel',
  '.board-kpis',
  '.board-heading',
  '.yr-scope',
  '.yr-body aside',
  '.yr-trace',
  '.yr-time',
  '.sheet-card',
  '.management-summary article',
  '.ai-eval-kpis > div',
  '.eval-failure-item',
  '.trial-records-card',
  '.handoff-preview',
  '.inspection-detail',
  '.assessment-visual',
  '.analysis-trend',
  '.global-agent',
].join(',')

const PILL_CONTAINERS = '.desk-nav, .overview-subnav, .mt-stages, .research-mode-switch'
const COUNTER_SELECTOR = '.mt-stats dd, .board-kpis strong, .ai-eval-kpis strong, .management-summary strong'
const NUM_PATTERN = /^(\s*)(-?)(\d[\d,]*(?:\.\d+)?)(\s*(?:%|ms)?)(\s*)$/

function formatNumber(value: number, decimals: number, useGrouping: boolean): string {
  if (useGrouping) {
    return new Intl.NumberFormat('zh-CN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value)
  }
  return value.toFixed(decimals)
}

export function useObservatoryFx(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reducedMotion = motionQuery.matches
    const onMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches
    }
    motionQuery.addEventListener?.('change', onMotionChange)

    let hoveredCard: HTMLElement | null = null
    let pointerFrame = 0
    let lastX = 0
    let lastY = 0
    let lastTarget: EventTarget | null = null

    const clearHover = () => {
      if (hoveredCard) {
        hoveredCard.removeAttribute('data-obs-hover')
        hoveredCard = null
      }
    }

    const updatePointer = () => {
      pointerFrame = 0
      if (reducedMotion) return
      const target = lastTarget instanceof Element ? lastTarget : null
      const card = target?.closest<HTMLElement>(SPOTLIGHT_SELECTOR) ?? null
      if (hoveredCard && hoveredCard !== card) {
        hoveredCard.removeAttribute('data-obs-hover')
      }
      if (card) {
        const rect = card.getBoundingClientRect()
        card.style.setProperty('--mx', `${(lastX - rect.left).toFixed(1)}px`)
        card.style.setProperty('--my', `${(lastY - rect.top).toFixed(1)}px`)
        card.setAttribute('data-obs-hover', '1')
        hoveredCard = card
      } else {
        hoveredCard = null
      }

      const topo = root.querySelector<HTMLElement>('.observatory-topo')
      if (topo) {
        const w = Math.max(1, window.innerWidth)
        const h = Math.max(1, window.innerHeight)
        const px = ((lastX / w) - 0.5) * -14
        const py = ((lastY / h) - 0.5) * -10
        topo.style.setProperty('--px', `${px.toFixed(1)}px`)
        topo.style.setProperty('--py', `${py.toFixed(1)}px`)
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (reducedMotion || event.pointerType !== 'mouse') return
      lastX = event.clientX
      lastY = event.clientY
      lastTarget = event.target
      if (!pointerFrame) {
        pointerFrame = window.requestAnimationFrame(updatePointer)
      }
    }

    const onPointerLeave = () => {
      clearHover()
      const topo = root.querySelector<HTMLElement>('.observatory-topo')
      if (topo) {
        topo.style.setProperty('--px', '0px')
        topo.style.setProperty('--py', '0px')
      }
    }

    root.addEventListener('pointermove', onPointerMove, { passive: true })
    root.addEventListener('pointerleave', onPointerLeave, { passive: true })

    const activeCounterFrames = new WeakMap<Element, number>()
    const writtenByUs = new WeakMap<Text, string>()

    const syncCounters = () => {
      if (reducedMotion) return
      const elements = root.querySelectorAll<HTMLElement>(COUNTER_SELECTOR)
      for (const el of elements) {
        const first = el.firstChild
        if (!first || first.nodeType !== Node.TEXT_NODE) continue
        const textNode = first as Text
        const raw = textNode.nodeValue ?? ''
        if (writtenByUs.get(textNode) === raw) continue
        if (el.dataset.obsTarget === raw) continue
        const match = raw.match(NUM_PATTERN)
        if (!match) {
          el.dataset.obsTarget = raw
          continue
        }
        const [, lead, sign, digits, unit, trail] = match
        const cleanDigits = digits.replace(/,/g, '')
        const targetVal = Number(sign + cleanDigits)
        if (!Number.isFinite(targetVal)) continue

        const dotIdx = cleanDigits.indexOf('.')
        const decimals = dotIdx >= 0 ? cleanDigits.length - dotIdx - 1 : 0
        const useGrouping = digits.includes(',')
        const prevTarget = el.dataset.obsPrevNum ? Number(el.dataset.obsPrevNum) : 0
        const fromVal = el.dataset.obsTarget && Number.isFinite(prevTarget) ? prevTarget : 0
        el.dataset.obsTarget = raw
        el.dataset.obsPrevNum = String(targetVal)

        const prevRaf = activeCounterFrames.get(el)
        if (prevRaf) window.cancelAnimationFrame(prevRaf)

        if (fromVal === targetVal) continue

        const duration = 260
        let start: number | null = null
        const step = (now: number) => {
          if (start === null) start = now
          const progress = Math.min(1, (now - start) / duration)
          const eased = 1 - Math.pow(1 - progress, 3)
          if (progress >= 1) {
            textNode.nodeValue = raw
            writtenByUs.delete(textNode)
            activeCounterFrames.delete(el)
            return
          }
          const current = fromVal + (targetVal - fromVal) * eased
          const absCurrent = Math.abs(current)
          const curSign = current < 0 ? '-' : ''
          const nextText = `${lead}${curSign}${formatNumber(absCurrent, decimals, useGrouping)}${unit}${trail}`
          writtenByUs.set(textNode, nextText)
          textNode.nodeValue = nextText
          activeCounterFrames.set(el, window.requestAnimationFrame(step))
        }
        activeCounterFrames.set(el, window.requestAnimationFrame(step))
      }
    }

    const syncPills = () => {
      const containers = root.querySelectorAll<HTMLElement>(PILL_CONTAINERS)
      for (const container of containers) {
        let pill = Array.from(container.children).find(
          (child): child is HTMLElement => child.classList.contains('obs-pill')
        )
        const activeBtn = container.querySelector<HTMLElement>(
          'button[aria-current="page"], button[aria-pressed="true"]'
        )
        const activeRect = activeBtn?.getBoundingClientRect()
        const containerRect = container.getBoundingClientRect()

        if (!activeBtn || !activeRect || activeRect.width < 4 || activeRect.height < 4) {
          if (pill) pill.style.opacity = '0'
          container.removeAttribute('data-obs-pill-ready')
          continue
        }

        if (!pill) {
          pill = document.createElement('span')
          pill.className = 'obs-pill'
          pill.setAttribute('aria-hidden', 'true')
          container.prepend(pill)
        }

        const left = activeRect.left - containerRect.left + container.scrollLeft
        const top = activeRect.top - containerRect.top + container.scrollTop
        pill.style.width = `${activeRect.width.toFixed(1)}px`
        pill.style.height = `${activeRect.height.toFixed(1)}px`
        pill.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`
        pill.style.opacity = '1'
        container.setAttribute('data-obs-pill-ready', '1')
      }
    }

    let syncFrame = 0
    const scheduleSync = () => {
      if (syncFrame) return
      syncFrame = window.requestAnimationFrame(() => {
        syncFrame = 0
        syncPills()
        syncCounters()
      })
    }

    scheduleSync()

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.target instanceof Element && mutation.target.classList.contains('obs-pill')) continue
        if (mutation.type === 'childList') {
          const addedOnlyPill = Array.from(mutation.addedNodes).every(
            (n) => n instanceof Element && n.classList.contains('obs-pill')
          )
          if (addedOnlyPill && mutation.removedNodes.length === 0) continue
        }
        scheduleSync()
        return
      }
    })
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-current', 'aria-pressed', 'hidden', 'data-landing'],
    })

    const resizeObserver = new ResizeObserver(() => scheduleSync())
    resizeObserver.observe(root)
    window.addEventListener('resize', scheduleSync, { passive: true })

    return () => {
      motionQuery.removeEventListener?.('change', onMotionChange)
      root.removeEventListener('pointermove', onPointerMove)
      root.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('resize', scheduleSync)
      observer.disconnect()
      resizeObserver.disconnect()
      if (pointerFrame) window.cancelAnimationFrame(pointerFrame)
      if (syncFrame) window.cancelAnimationFrame(syncFrame)
      clearHover()
    }
  }, [rootRef])
}
