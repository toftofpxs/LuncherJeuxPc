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
      label.textContent = ok ? 'Lien copié : ouvrez-le sur votre PC' : 'Copie impossible'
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

  /* ---------- En-tête : verre dépoli au défilement ---------- */

  const topbar = $('[data-topbar]')
  const onScrollHeader = () => topbar && topbar.classList.toggle('is-solid', window.scrollY > 24)
  onScrollHeader()
  window.addEventListener('scroll', onScrollHeader, { passive: true })

  /* ---------- Mur de jaquettes fictives ---------- */

  const COVERS = [
    'neon-drift', 'iron-hollow', 'skyforge', 'meadowline', 'terra-loom', 'star-courier', 'deep-tide', 'apex-circuit',
    'ember-rift', 'polar-signal', 'pixel-pilgrims', 'velvet-heist', 'cloudline-tycoon', 'dust-runners', 'lantern-woods', 'grid-strikers',
  ]
  const wall = $('[data-wall]')
  if (wall) {
    const plane = document.createElement('div')
    plane.className = 'wall__plane'
    const columns = window.innerWidth < 640 ? 7 : 10
    const perColumn = 6
    for (let c = 0; c < columns; c++) {
      const column = document.createElement('div')
      column.className = 'wall__column'
      column.style.setProperty('--c', String(c))
      const list = []
      for (let r = 0; r < perColumn; r++) list.push(COVERS[(c * 5 + r * 3) % COVERS.length])
      // Liste doublée : la colonne boucle sans couture (translation de -50 %).
      for (const id of [...list, ...list]) {
        const img = document.createElement('img')
        img.src = `assets/covers/${id}.svg`
        img.alt = ''
        img.width = 300
        img.height = 400
        img.decoding = 'async'
        column.appendChild(img)
      }
      plane.appendChild(column)
    }
    wall.appendChild(plane)

    // Légère parallaxe tant que le hero est visible.
    let ticking = false
    const hero = wall.closest('.hero')
    const parallax = () => {
      ticking = false
      if (reduceMotion.matches || !hero) {
        wall.style.transform = ''
        return
      }
      const y = window.scrollY
      if (y > hero.offsetHeight) return
      wall.style.transform = `translate3d(0, ${(y * 0.22).toFixed(1)}px, 0)`
    }
    window.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          ticking = true
          window.requestAnimationFrame(parallax)
        }
      },
      { passive: true },
    )
  }

  /* ---------- Apparitions au défilement ---------- */

  const revealTargets = $$('.reveal, [data-converge]')
  if (!('IntersectionObserver' in window) || reduceMotion.matches) {
    revealTargets.forEach((el) => el.classList.add('is-in'))
  } else {
    const revealer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          entry.target.classList.add('is-in')
          revealer.unobserve(entry.target)
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    )
    revealTargets.forEach((el) => revealer.observe(el))
  }

  /* ---------- Teinte de l'ambiance selon la section ---------- */

  const ambient = $('.ambient')
  const navLinks = $$('.topnav a')
  if (ambient && 'IntersectionObserver' in window) {
    const hued = $$('[data-hue]')
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          ambient.style.setProperty('--hue', entry.target.dataset.hue)
          // Lien de navigation de la section en cours.
          const section = entry.target.closest('#fonctionnalites') ? 'fonctionnalites' : entry.target.id
          navLinks.forEach((link) =>
            link.getAttribute('href') === `#${section}` ? link.setAttribute('aria-current', 'true') : link.removeAttribute('aria-current'),
          )
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    hued.forEach((el) => watcher.observe(el))
  }

  /* ---------- Démonstration : accueil ---------- */

  const home = $('[data-home]')
  if (home) {
    const bg = $('[data-home-bg]', home)
    const title = $('[data-home-title]', home)
    const genre = $('[data-home-genre]', home)
    const tiles = $$('button[data-game]', home)
    tiles.forEach((tile) =>
      tile.addEventListener('click', () => {
        tiles.forEach((other) => {
          const active = other === tile
          other.classList.toggle('is-active', active)
          other.setAttribute('aria-pressed', String(active))
        })
        if (bg) bg.style.backgroundImage = `url('assets/covers/${tile.dataset.cover}.svg')`
        home.style.setProperty('--home-h', tile.dataset.h)
        if (title) title.textContent = tile.dataset.game
        if (genre) genre.textContent = tile.dataset.genre
      }),
    )
  }

  /* ---------- Démonstration : thèmes (groupe radio au clavier) ---------- */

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
})()
