/*
 * Gaming Hub · site de présentation.
 * JS vanilla, sans dépendance. Tout ce qui est décoratif est facultatif :
 * sans JS, la page reste lisible et le bouton de téléchargement fonctionne.
 */
;(() => {
  'use strict'

  const REPO = 'toftofpxs/LuncherJeuxPc'
  const API = `https://api.github.com/repos/${REPO}/releases/latest`
  const ASSET = 'GamingHub-Setup.exe'
  const DOWNLOAD = `https://github.com/${REPO}/releases/latest/download/${ASSET}`
  const CACHE_KEY = 'gh-release-v1'
  const CACHE_MS = 30 * 60 * 1000

  const root = document.documentElement
  const $ = (selector, scope = document) => scope.querySelector(selector)
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector))
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)')
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
  const hasIO = 'IntersectionObserver' in window

  /* ---------- Système : Windows, mobile ---------- */

  const ua = navigator.userAgent || ''
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  const isWindows = /Windows/i.test(ua) && !isMobile

  if (isMobile) {
    root.classList.add('is-mobile')
    $$('[data-mobile-only]').forEach((el) => (el.hidden = false))
    // L'en-tête mène à la section de téléchargement plutôt qu'au fichier.
    const header = $('[data-header-cta]')
    if (header) header.setAttribute('href', '#telecharger')
  } else if (!isWindows) {
    $$('[data-os-note]').forEach((el) => (el.hidden = false))
  }

  /* ---------- PC modestes : mode « lite » ---------- */
  // Les animations restent ; seuls les effets coûteux (flous, grain plein
  // écran) sont retirés. Activé d'emblée sur une machine modeste, ou après
  // une courte mesure si l'affichage n'arrive pas à suivre.

  const setLite = () => root.classList.add('is-lite')
  const cores = navigator.hardwareConcurrency || 8
  const memory = navigator.deviceMemory || 8
  if (cores <= 4 || memory <= 4) setLite()

  const probeFrames = () => {
    if (root.classList.contains('is-lite') || reduceMotion.matches || document.hidden) return
    const gaps = []
    let last = 0
    const tick = (now) => {
      if (last) gaps.push(now - last)
      last = now
      if (gaps.length < 90) return window.requestAnimationFrame(tick)
      gaps.sort((a, b) => a - b)
      // Médiane au-delà de ~22 ms : moins de 45 images par seconde.
      if (gaps[gaps.length >> 1] > 22) setLite()
    }
    window.requestAnimationFrame(tick)
  }
  if (document.readyState === 'complete') window.setTimeout(probeFrames, 600)
  else window.addEventListener('load', () => window.setTimeout(probeFrames, 600), { once: true })

  /* ---------- Sections hors écran : animations en pause ---------- */

  if ('IntersectionObserver' in window) {
    const idler = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) entry.target.classList.toggle('is-idle', !entry.isIntersecting)
      },
      { rootMargin: '200px 0px' },
    )
    $$('main section, body > section, .hero, .footer').forEach((el) => idler.observe(el))
  }

  /* ---------- Copier le lien (mobile) ---------- */

  $$('[data-copy-link]').forEach((button) => {
    const label = $('[data-copy-label]', button)
    const initial = label ? label.textContent : ''
    button.addEventListener('click', async () => {
      let ok = false
      try {
        await navigator.clipboard.writeText(DOWNLOAD)
        ok = true
      } catch {
        // Repli : sélection d'un champ temporaire.
        const field = document.createElement('textarea')
        field.value = DOWNLOAD
        field.setAttribute('readonly', '')
        field.style.position = 'fixed'
        field.style.opacity = '0'
        document.body.appendChild(field)
        field.select()
        try {
          ok = document.execCommand('copy')
        } catch {
          ok = false
        }
        field.remove()
      }
      if (!label) return
      label.textContent = ok ? 'Lien copié : ouvrez-le sur votre PC' : 'Copie impossible'
      window.setTimeout(() => (label.textContent = initial), 3200)
    })
  })

  /* ---------- Version, date et taille de la dernière release ---------- */

  const formatDate = (iso) => {
    try {
      return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))
    } catch {
      return ''
    }
  }
  const formatSize = (bytes) => `${(bytes / 1048576).toFixed(1).replace('.', ',')} Mo`

  const showRelease = (release) => {
    if (!release || !release.tag) return
    const parts = [release.tag]
    if (release.date) parts.push(`sortie le ${formatDate(release.date)}`)
    if (release.size) parts.push(formatSize(release.size))
    $$('[data-release]').forEach((el) => (el.textContent = parts.join(' · ')))
    $$('[data-release-version]').forEach((el) => (el.textContent = release.tag))
  }

  const readCache = () => {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY)
      if (!raw) return null
      const cached = JSON.parse(raw)
      return Date.now() - cached.at < CACHE_MS ? cached.release : null
    } catch {
      return null
    }
  }

  const loadRelease = async () => {
    const cached = readCache()
    if (cached) return showRelease(cached)
    if (!('fetch' in window)) return
    const controller = 'AbortController' in window ? new AbortController() : null
    const timer = controller ? window.setTimeout(() => controller.abort(), 6000) : 0
    try {
      const response = await fetch(API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller ? controller.signal : undefined,
      })
      // Quota dépassé, pas de release, réseau coupé : le texte reste
      // « Dernière version » et le bouton fonctionne quand même.
      if (!response.ok) return
      const data = await response.json()
      const asset = (data.assets || []).find((item) => item.name === ASSET)
      const release = {
        tag: typeof data.tag_name === 'string' ? data.tag_name : '',
        date: data.published_at || '',
        size: asset && asset.size ? asset.size : 0,
      }
      if (!release.tag) return
      try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), release }))
      } catch {
        /* stockage indisponible : sans importance */
      }
      showRelease(release)
    } catch {
      /* repli silencieux */
    } finally {
      if (timer) window.clearTimeout(timer)
    }
  }
  loadRelease()

  /* ---------- Apparitions au défilement (avec décalage entre voisins) ---------- */

  $$('.reveal').forEach((el) => {
    const siblings = el.parentElement ? Array.from(el.parentElement.children).filter((c) => c.classList.contains('reveal')) : []
    const index = siblings.indexOf(el)
    if (index > 0) el.style.setProperty('--stagger', String(Math.min(index, 6)))
  })

  const inviewTargets = $$('.reveal, .tele, .room, .steps__track')
  const onEnter = new Map()
  const whenInView = (el, fn) => onEnter.set(el, fn)

  if (!hasIO) {
    inviewTargets.forEach((el) => el.classList.add('is-in'))
  } else {
    const revealer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          entry.target.classList.add('is-in')
          const fn = onEnter.get(entry.target)
          if (fn) fn()
          revealer.unobserve(entry.target)
        }
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.15 },
    )
    inviewTargets.forEach((el) => revealer.observe(el))
  }

  /* ---------- En-tête, progression, chapitre, couleur de section ---------- */

  const topbar = $('[data-topbar]')
  const progress = $('[data-progress]')
  const progressBar = progress ? progress.parentElement : null
  const chapter = $('.chapter')
  const chapterNum = $('[data-chapter-num]')
  const chapterName = $('[data-chapter-name]')
  const navLinks = $$('.topnav a')
  const TONES = { blue: '#4f8dff', violet: '#8b6bff', teal: '#2de2c8', magenta: '#ff4fa3' }

  if (hasIO) {
    const chapters = $$('[data-chapter]')
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const el = entry.target
          const tone = TONES[el.dataset.tone] || TONES.blue
          if (progressBar) progressBar.style.setProperty('--tone-c', tone)
          if (chapter) {
            chapter.style.setProperty('--tone-c', tone)
            chapter.classList.toggle('is-on', el.dataset.chapter !== '00')
          }
          if (chapterNum) chapterNum.textContent = el.dataset.chapter
          if (chapterName) chapterName.textContent = el.dataset.name
          if (topbar) topbar.style.setProperty('--tone-c', tone)
          // Lien de navigation de la section en cours.
          const section = el.closest('#fonctionnalites') ? 'fonctionnalites' : el.id
          navLinks.forEach((link) =>
            link.getAttribute('href') === `#${section}` ? link.setAttribute('aria-current', 'true') : link.removeAttribute('aria-current'),
          )
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    chapters.forEach((el) => watcher.observe(el))
  }

  /* ---------- Défilement : une seule boucle rAF ---------- */

  const scatter = $('.scatter')
  const scatterSticky = $('[data-scatter]')
  const scatterField = $('.scatter__field')
  const homeArt = $('.homecine')
  const stickyMode = window.matchMedia('(min-width: 901px)')

  // Le hero (plus bas) s'y branche : une seule boucle pour toute la page.
  let heroRead = null
  let heroWrite = null
  let lastScatterP = ''
  let lastSy = ''

  let scrollTicking = false
  const onScroll = () => {
    scrollTicking = false
    // 1. Toutes les lectures d'abord (positions)…
    const y = window.scrollY
    const vh = window.innerHeight
    const max = document.documentElement.scrollHeight - vh

    let scatterP = null
    if (scatter && scatterSticky && !reduceMotion.matches) {
      if (stickyMode.matches) {
        const rect = scatter.getBoundingClientRect()
        // Un peu de marge à la fin : l'état réuni reste affiché.
        scatterP = clamp(clamp(-rect.top / Math.max(1, rect.height - vh), 0, 1) * 1.25, 0, 1)
      } else {
        const rect = (scatterField || scatter).getBoundingClientRect()
        scatterP = clamp((vh * 0.7 - rect.top) / (vh * 0.7), 0, 1)
      }
    }

    let sy = null
    if (homeArt && !reduceMotion.matches) {
      const rect = homeArt.getBoundingClientRect()
      if (rect.bottom > 0 && rect.top < vh) sy = (rect.top * -0.12).toFixed(1)
    }

    const heroState = heroRead ? heroRead() : null

    // 2. …puis toutes les écritures : le navigateur ne recalcule la mise en
    // page qu'une fois par image, et seulement si une valeur a changé.
    if (topbar) topbar.classList.toggle('is-solid', y > 24)
    if (progress) progress.style.setProperty('--p', max > 0 ? (y / max).toFixed(4) : '0')

    if (scatterP !== null) {
      const p = scatterP.toFixed(3)
      if (p !== lastScatterP) {
        lastScatterP = p
        scatter.style.setProperty('--p', p)
        scatter.classList.toggle('is-joined', scatterP > 0.85)
      }
    }

    if (sy !== null && sy !== lastSy) {
      lastSy = sy
      homeArt.style.setProperty('--sy', sy)
    }

    if (heroState && heroWrite) heroWrite(heroState)
  }
  const requestScroll = () => {
    if (scrollTicking) return
    scrollTicking = true
    window.requestAnimationFrame(onScroll)
  }
  window.addEventListener('scroll', requestScroll, { passive: true })
  window.addEventListener('resize', requestScroll, { passive: true })
  onScroll()
  if (scatter && reduceMotion.matches) {
    scatter.style.setProperty('--p', '1')
    scatter.classList.add('is-joined')
  }

  /* ---------- Parallaxe à la souris (hero, finale) ---------- */

  // `target` : l'élément qui reçoit --mx / --my (par défaut `el`). Pour le
  // hero, seule la scène affichée : les trois autres ne sont pas recalculées.
  const pointerParallax = (el, target = () => el) => {
    if (!el || !finePointer.matches) return
    let frame = 0
    let nx = 0
    let ny = 0
    let rect = null
    el.addEventListener('pointerenter', () => (rect = null))
    el.addEventListener('pointermove', (event) => {
      if (reduceMotion.matches) return
      nx = event.clientX
      ny = event.clientY
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        if (!rect) rect = el.getBoundingClientRect()
        const t = target()
        t.style.setProperty('--mx', (((nx - rect.left) / rect.width) * 2 - 1).toFixed(2))
        t.style.setProperty('--my', (((ny - rect.top) / rect.height) * 2 - 1).toFixed(2))
      })
    })
    // Rectangle mis en cache, oublié quand la page bouge.
    window.addEventListener('scroll', () => (rect = null), { passive: true })
    window.addEventListener('resize', () => (rect = null), { passive: true })
    el.addEventListener('pointerleave', () => {
      const t = target()
      t.style.setProperty('--mx', '0')
      t.style.setProperty('--my', '0')
    })
  }

  /* ---------- Boutons aimantés ---------- */

  if (finePointer.matches) {
    $$('[data-magnet]').forEach((button) => {
      button.addEventListener('pointermove', (event) => {
        if (reduceMotion.matches) return
        const rect = button.getBoundingClientRect()
        const dx = (event.clientX - rect.left - rect.width / 2) / rect.width
        const dy = (event.clientY - rect.top - rect.height / 2) / rect.height
        button.style.translate = `${(dx * 10).toFixed(1)}px ${(dy * 8).toFixed(1)}px`
      })
      button.addEventListener('pointerleave', () => (button.style.translate = ''))
    })
  }

  /* ================================================================== */
  /* HERO : carrousel de scènes                                          */
  /* ================================================================== */

  const hero = $('.hero')
  const stage = $('[data-hero]')
  const scenes = $$('[data-scene]')
  const captions = $$('.caption')
  const dots = $$('[data-goto]')
  const toggle = $('[data-toggle]')
  const SLIDE_MS = 7000

  // État de l'orbite (scène 1), déclaré ici : goTo() y touche.
  const orbit = $('[data-orbit]')
  const orbitItems = orbit ? $$('[data-orbit-item]', orbit) : []
  let orbitActive = true
  let orbitRunning = false
  let orbitT = 0
  let orbitSpeed = 1
  let orbitTarget = 1
  let lastTime = 0

  let current = 0
  let stopped = reduceMotion.matches // pause volontaire (bouton ou préférence système)
  let heroVisible = true

  if (hero && stage && scenes.length) {
    hero.style.setProperty('--dur', `${SLIDE_MS}ms`)
    scenes.forEach((scene) => (scene.hidden = false))
    captions.forEach((caption) => (caption.hidden = false))

    const setToggle = () => {
      if (!toggle) return
      toggle.setAttribute('aria-label', stopped ? 'Reprendre le défilement' : 'Mettre en pause le défilement')
      const use = $('use', toggle)
      if (use) use.setAttribute('href', stopped ? '#i-play' : '#i-pause')
      hero.classList.toggle('is-stopped', stopped)
    }

    const goTo = (next) => {
      next = (next + scenes.length) % scenes.length
      if (next === current) return
      const previous = scenes[current]
      previous.classList.remove('is-active')
      previous.classList.add('is-leaving')
      previous.setAttribute('aria-hidden', 'true')
      window.setTimeout(() => previous.classList.remove('is-leaving'), 1300)

      scenes[next].classList.add('is-active')
      scenes[next].removeAttribute('aria-hidden')
      captions.forEach((caption, i) => caption.classList.toggle('is-active', i === next))
      dots.forEach((dot, i) => {
        dot.classList.toggle('is-active', i === next)
        dot.classList.toggle('is-done', i < next)
        if (i === next) dot.setAttribute('aria-current', 'true')
        else dot.removeAttribute('aria-current')
        // Relance l'animation de la barre.
        const bar = $('.dot-btn__bar i', dot)
        if (bar && i === next) {
          bar.style.animation = 'none'
          void bar.offsetWidth
          bar.style.animation = ''
        }
      })
      current = next
      orbitActive = current === 0
      if (orbitActive) startOrbit()
    }

    scenes.forEach((scene, i) => {
      if (i !== 0) scene.setAttribute('aria-hidden', 'true')
    })

    /* --- Mode « défilement » (grand écran) : le scroll fait avancer les scènes --- */

    const track = $('[data-hero-track]')
    const wideQuery = window.matchMedia('(min-width: 901px)')
    const isScrolly = () => Boolean(track) && wideQuery.matches && !reduceMotion.matches
    let scrolly = false

    const trackRange = () => {
      const rect = track.getBoundingClientRect()
      return { top: rect.top + window.scrollY, range: Math.max(1, rect.height - window.innerHeight), rect }
    }

    // Lecture (dans la boucle de défilement commune, avant toute écriture).
    heroRead = () => {
      if (!scrolly) return null
      const rect = track.getBoundingClientRect()
      return { t: clamp(-rect.top / Math.max(1, rect.height - window.innerHeight), 0, 1) }
    }

    let lastLocal = ''
    heroWrite = ({ t }) => {
      const f = t * scenes.length
      const index = Math.min(scenes.length - 1, Math.floor(f))
      goTo(index)
      const local = clamp(f - index, 0, 1).toFixed(3)
      const key = `${index}:${local}`
      if (key !== lastLocal) {
        lastLocal = key
        dots.forEach((dot, i) => dot.style.setProperty('--local', i === index ? local : '0'))
      }
      hero.classList.toggle('is-scrolled', t > 0.02)
    }

    const syncFromScroll = () => {
      const state = heroRead()
      if (state) heroWrite(state)
    }

    const applyMode = () => {
      scrolly = isScrolly()
      root.classList.toggle('is-scrolly', scrolly)
      if (scrolly) syncFromScroll()
    }

    window.addEventListener('resize', applyMode, { passive: true })
    if (wideQuery.addEventListener) wideQuery.addEventListener('change', applyMode)
    applyMode()

    // Navigation manuelle : en mode défilement, on fait défiler jusqu'à la scène.
    const navigate = (index, instant) => {
      if (!scrolly) return goTo(index)
      index = clamp(index, 0, scenes.length - 1)
      const { top, range } = trackRange()
      window.scrollTo({ top: top + ((index + 0.12) / scenes.length) * range, behavior: instant ? 'auto' : 'smooth' })
    }

    // Fin de la barre de progression : scène suivante (lecture automatique hors mode défilement).
    dots.forEach((dot) => {
      const bar = $('.dot-btn__bar i', dot)
      if (bar) bar.addEventListener('animationend', () => !scrolly && dot.classList.contains('is-active') && !stopped && goTo(current + 1))
      dot.addEventListener('click', () => navigate(Number(dot.dataset.goto)))
    })

    const prev = $('[data-prev]')
    const next = $('[data-next]')
    if (prev) prev.addEventListener('click', () => navigate(current - 1))
    if (next) next.addEventListener('click', () => navigate(current + 1))
    if (toggle)
      toggle.addEventListener('click', () => {
        stopped = !stopped
        setToggle()
      })
    setToggle()

    // Pause au survol de la scène et quand le focus est dans le hero.
    const pause = () => hero.classList.add('is-paused')
    const resume = () => {
      if (!hero.contains(document.activeElement) || document.activeElement === document.body) hero.classList.remove('is-paused')
    }
    stage.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && pause())
    stage.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && resume())
    const controls = $('[data-hero-controls]')
    if (controls) {
      controls.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && pause())
      controls.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && resume())
    }
    hero.addEventListener('focusin', pause)
    hero.addEventListener('focusout', (event) => {
      if (!hero.contains(event.relatedTarget)) hero.classList.remove('is-paused')
    })

    // Flèches du clavier quand le focus est sur les contrôles.
    hero.addEventListener('keydown', (event) => {
      if (!event.target.closest('[data-hero-controls]')) return
      if (event.key === 'ArrowRight') navigate(current + 1)
      else if (event.key === 'ArrowLeft') navigate(current - 1)
      else return
      event.preventDefault()
    })

    // Balayage tactile sur la scène.
    let startX = 0
    let startY = 0
    stage.addEventListener(
      'touchstart',
      (event) => {
        startX = event.touches[0].clientX
        startY = event.touches[0].clientY
      },
      { passive: true },
    )
    stage.addEventListener(
      'touchend',
      (event) => {
        const dx = event.changedTouches[0].clientX - startX
        const dy = event.changedTouches[0].clientY - startY
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) navigate(current + (dx < 0 ? 1 : -1))
      },
      { passive: true },
    )

    // Hors écran ou onglet caché : tout s'arrête.
    if (hasIO) {
      new IntersectionObserver(
        ([entry]) => {
          heroVisible = entry.isIntersecting
          hero.classList.toggle('is-offscreen', !heroVisible)
          if (!heroVisible) hero.classList.add('is-paused')
          else if (!hero.matches(':hover')) hero.classList.remove('is-paused')
          if (heroVisible) startOrbit()
        },
        { threshold: 0.05 },
      ).observe(hero)
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hero.classList.add('is-paused')
      else if (heroVisible) {
        hero.classList.remove('is-paused')
        startOrbit()
      }
    })

    pointerParallax(hero, () => scenes[current])

    // Lien direct vers une scène : ?scene=2
    const asked = Number(new URLSearchParams(location.search).get("scene"))
    if (asked > 0 && asked <= scenes.length) navigate(asked - 1, true)
  }

  /* ---------- Scène 1 : orbite des jaquettes ---------- */

  const placeOrbit = () => {
    if (!orbit) return
    const w = orbit.clientWidth
    const h = orbit.clientHeight
    const s = Math.min(w, h)
    for (const item of orbitItems) {
      const r = Number(item.dataset.r) || 1
      const dir = r < 1 ? -1.35 : 1
      const a = Number(item.dataset.a) + orbitT * dir
      const sin = Math.sin(a)
      const x = Math.cos(a) * s * 0.455 * r
      const y = sin * s * 0.168 * r
      const depth = (sin + 1) / 2 // 0 derrière, 1 devant
      const scale = r < 1 ? 0.85 + depth * 0.25 : 0.7 + depth * 0.45
      item.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
      // N'écrit z-index et opacité que s'ils changent : un z-index modifié
      // réordonne les calques, inutile de le faire 60 fois par seconde.
      const z = sin > 0 ? 60 + Math.round(depth * 30) : 10 + Math.round(depth * 30)
      const o = (0.35 + depth * 0.65).toFixed(2)
      if (item._z !== z) item.style.zIndex = String((item._z = z))
      if (item._o !== o) item.style.opacity = item._o = o
    }
  }

  const orbitFrame = (time) => {
    if (!orbitActive || !heroVisible || document.hidden || reduceMotion.matches) {
      orbitRunning = false
      return
    }
    const dt = lastTime ? Math.min(64, time - lastTime) : 16
    lastTime = time
    orbitSpeed += (orbitTarget - orbitSpeed) * 0.05
    orbitT += dt * 0.00011 * orbitSpeed
    placeOrbit()
    window.requestAnimationFrame(orbitFrame)
  }

  function startOrbit() {
    if (orbitRunning || !orbit || reduceMotion.matches) return
    orbitRunning = true
    lastTime = 0
    window.requestAnimationFrame(orbitFrame)
  }

  if (orbit) {
    placeOrbit()
    startOrbit()
    window.addEventListener('resize', placeOrbit, { passive: true })
    if (stage) {
      // Léger ralenti au survol : le hero occupe tout l'écran, un ralenti
      // plus fort donnait l'impression que l'orbite était figée.
      stage.addEventListener('pointerenter', () => (orbitTarget = 0.6))
      stage.addEventListener('pointerleave', () => (orbitTarget = 1))
    }
  }

  pointerParallax($('[data-finale]'))

  /* ================================================================== */
  /* Bibliothèque : filtres (animation FLIP)                             */
  /* ================================================================== */

  const library = $('[data-library]')
  if (library) {
    const buttons = $$('[data-filter]', library)
    const items = $$('.libdemo__grid li', library)
    const count = $('[data-lib-count]', library)
    const label = $('[data-lib-label]', library)
    buttons.forEach((button) =>
      button.addEventListener('click', () => {
        const filter = button.dataset.filter
        buttons.forEach((other) => other.setAttribute('aria-pressed', String(other === button)))
        const first = new Map(items.map((item) => [item, item.getBoundingClientRect()]))
        let visible = 0
        items.forEach((item) => {
          const show = filter === 'all' || item.dataset.p === filter
          item.hidden = !show
          if (show) visible++
        })
        if (count) count.textContent = String(visible)
        if (label) label.textContent = filter === 'all' ? 'jeux dans la bibliothèque' : `jeu${visible > 1 ? 'x' : ''} · ${button.textContent.trim()}`
        if (reduceMotion.matches || !items[0].animate) return
        items.forEach((item) => {
          if (item.hidden) return
          const before = first.get(item)
          const after = item.getBoundingClientRect()
          if (!before || before.width === 0) {
            item.animate([{ opacity: 0, transform: 'scale(.85)' }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.16,1,.3,1)' })
            return
          }
          const dx = before.left - after.left
          const dy = before.top - after.top
          if (!dx && !dy) return
          item.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.16,1,.3,1)' })
        })
      }),
    )
  }

  /* ================================================================== */
  /* Accueil : l'ambiance suit le jeu sélectionné                        */
  /* ================================================================== */

  const home = $('[data-home]')
  if (home) {
    const bgWrap = $('.homecine__bg', home)
    const title = $('[data-home-title]', home)
    const genre = $('[data-home-genre]', home)
    const tiles = $$('button[data-game]', home)
    tiles.forEach((tile) =>
      tile.addEventListener('click', () => {
        if (tile.classList.contains('is-active')) return
        tiles.forEach((other) => {
          const active = other === tile
          other.classList.toggle('is-active', active)
          other.setAttribute('aria-pressed', String(active))
        })
        home.style.setProperty('--home-h', tile.dataset.h)
        // Fondu enchaîné entre l'ancien et le nouveau fond.
        const old = $('[data-home-bg]', home)
        if (bgWrap && old) {
          const fresh = old.cloneNode(false)
          fresh.style.backgroundImage = `url('assets/games/${tile.dataset.cover}-hero.jpg')`
          fresh.classList.add('is-out')
          bgWrap.insertBefore(fresh, old.nextSibling)
          void fresh.offsetWidth
          fresh.classList.remove('is-out')
          old.removeAttribute('data-home-bg')
          old.classList.add('is-out')
          window.setTimeout(() => old.remove(), 950)
        }
        if (title) {
          title.textContent = tile.dataset.game
          title.classList.remove('is-swap')
          void title.offsetWidth
          title.classList.add('is-swap')
        }
        if (genre) genre.textContent = tile.dataset.genre
      }),
    )
  }

  /* ================================================================== */
  /* Télémétrie : compteurs                                              */
  /* ================================================================== */

  const tele = $('[data-tele]')
  if (tele) {
    const counters = $$('[data-count]', tele)
    const run = () => {
      if (reduceMotion.matches) return
      counters.forEach((el) => {
        const target = Number(el.dataset.count)
        const start = performance.now()
        const duration = 1600
        const step = (now) => {
          const t = clamp((now - start) / duration, 0, 1)
          const eased = 1 - Math.pow(1 - t, 3)
          el.textContent = String(Math.round(target * eased))
          if (t < 1) window.requestAnimationFrame(step)
        }
        el.textContent = '0'
        window.requestAnimationFrame(step)
      })
    }
    whenInView(tele, run)
  }

  /* ================================================================== */
  /* Quick Menu : onglets (clavier + défilement auto tant qu'on n'y touche pas) */
  /* ================================================================== */

  const qm = $('[data-qm]')
  if (qm) {
    const tabs = $$('[data-qm-tab]', qm)
    const title = $('[data-qm-title]', qm)
    const desc = $('[data-qm-desc]', qm)
    let qmIndex = 0
    let auto = 0
    let touched = false

    const select = (index, focus) => {
      qmIndex = (index + tabs.length) % tabs.length
      tabs.forEach((tab, i) => {
        const on = i === qmIndex
        tab.setAttribute('aria-selected', String(on))
        tab.tabIndex = on ? 0 : -1
      })
      const tab = tabs[qmIndex]
      if (title) title.textContent = tab.dataset.qmTab
      if (desc) {
        desc.textContent = tab.dataset.desc
        desc.classList.remove('is-swap')
        void desc.offsetWidth
        desc.classList.add('is-swap')
      }
      if (focus) tab.focus()
    }

    const stopAuto = () => {
      touched = true
      window.clearInterval(auto)
    }

    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => {
        stopAuto()
        select(i, false)
      })
      tab.addEventListener('keydown', (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
        if (event.key === 'Home') select(0, true)
        else if (event.key === 'End') select(tabs.length - 1, true)
        else if (step) select(qmIndex + step, true)
        else return
        stopAuto()
        event.preventDefault()
      })
    })

    if (hasIO && !reduceMotion.matches) {
      new IntersectionObserver(
        ([entry]) => {
          window.clearInterval(auto)
          if (entry.isIntersecting && !touched) auto = window.setInterval(() => select(qmIndex + 1, false), 3200)
        },
        { threshold: 0.5 },
      ).observe(qm)
    }
  }

  /* ================================================================== */
  /* Personnalisation : thèmes (groupe radio au clavier)                 */
  /* ================================================================== */

  const themeDemo = $('[data-theme-demo]')
  if (themeDemo) {
    const radios = $$('[data-set-theme]', themeDemo)
    const select = (radio, focus) => {
      radios.forEach((other) => {
        const active = other === radio
        other.setAttribute('aria-checked', String(active))
        other.tabIndex = active ? 0 : -1
      })
      themeDemo.dataset.theme = radio.dataset.setTheme
      if (focus) radio.focus()
    }
    radios.forEach((radio, index) => {
      radio.addEventListener('click', () => select(radio, false))
      radio.addEventListener('keydown', (event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
        if (!step) return
        event.preventDefault()
        select(radios[(index + step + radios.length) % radios.length], true)
      })
    })
  }

  /* ================================================================== */
  /* FAQ : accordéon animé                                               */
  /* ================================================================== */

  const faq = $('[data-faq]')
  if (faq) {
    const items = $$('details', faq)
    const animate = (details, open) => {
      const body = $('.faq__a', details)
      if (!body || reduceMotion.matches || !body.animate) {
        details.open = open
        return
      }
      if (open) {
        details.open = true
        const height = body.scrollHeight
        body.animate([{ height: '0px', opacity: 0 }, { height: `${height}px`, opacity: 1 }], { duration: 450, easing: 'cubic-bezier(.16,1,.3,1)' })
      } else {
        const height = body.scrollHeight
        const anim = body.animate([{ height: `${height}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 300, easing: 'cubic-bezier(.65,0,.35,1)' })
        anim.onfinish = () => (details.open = false)
      }
    }
    items.forEach((details) => {
      const summary = $('summary', details)
      if (!summary) return
      summary.addEventListener('click', (event) => {
        event.preventDefault()
        const opening = !details.open
        if (opening) items.forEach((other) => other !== details && other.open && animate(other, false))
        animate(details, opening)
      })
    })
    // Lien direct vers une question (ex. #smartscreen).
    const openFromHash = () => {
      const target = location.hash ? document.getElementById(location.hash.slice(1)) : null
      if (target && target.tagName === 'DETAILS' && faq.contains(target) && !target.open) animate(target, true)
    }
    window.addEventListener('hashchange', openFromHash)
    openFromHash()
  }
})()
