/**
 * Gaming Wrapped : images à partager, dessinées sur un canvas en pleine
 * définition (1080 × 1080, 1080 × 1920, 1920 × 1080). Les jaquettes passent
 * par le backend (`customizationService.imageBlob`) : le canvas reste
 * exportable, sans restriction d'origine.
 */
import { customizationService } from '../services/customizationService'
import { PLATFORM_LABELS } from '../types/game'
import { bigTime, change, hoursText, playerMood, type Recap, type RankedGame } from './wrapped'

export type CardKind = 'hours' | 'top' | 'top5' | 'summary'
export type CardFormat = 'square' | 'story' | 'landscape'

export const CARD_KINDS: { id: CardKind; label: string }[] = [
  { id: 'hours', label: 'Temps de jeu' },
  { id: 'top', label: 'Jeu n°1' },
  { id: 'top5', label: 'Top 5' },
  { id: 'summary', label: 'Récap complet' },
]
export const CARD_FORMATS: { id: CardFormat; label: string; hint: string }[] = [
  { id: 'square', label: 'Carré', hint: 'Instagram, Discord' },
  { id: 'story', label: 'Vertical 9:16', hint: 'Stories, TikTok' },
  { id: 'landscape', label: 'Paysage', hint: 'X, bureau' },
]
const SIZES: Record<CardFormat, [number, number]> = { square: [1080, 1080], story: [1080, 1920], landscape: [1920, 1080] }

export type CardColors = { accent: string; glow: [string, string] }
export const DEFAULT_COLORS: CardColors = { accent: '#7fb2ff', glow: ['#3474f0', '#b04cff'] }

const FONT = '"Segoe UI Variable Display", "Segoe UI", Inter, system-ui, sans-serif'
const font = (weight: number, size: number) => `${weight} ${Math.round(size)}px ${FONT}`
const INK = '#f4f6fb'
const MUTED = 'rgba(244, 246, 251, 0.66)'

/* ---------- Images ---------- */

const bitmaps = new Map<string, Promise<ImageBitmap | null>>()
function loadImage(source: string | null): Promise<ImageBitmap | null> {
  if (!source) return Promise.resolve(null)
  let pending = bitmaps.get(source)
  if (!pending) {
    pending = customizationService
      .imageBlob(source)
      .then((blob) => createImageBitmap(blob))
      .catch(() => null)
    bitmaps.set(source, pending)
  }
  return pending
}

/* ---------- Outils de dessin ---------- */

type Ctx = CanvasRenderingContext2D

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

/** Image recadrée pour remplir la zone (comme `object-fit: cover`). */
function drawCover(ctx: Ctx, image: ImageBitmap, x: number, y: number, w: number, h: number, r: number) {
  ctx.save()
  roundRect(ctx, x, y, w, h, r)
  ctx.clip()
  const scale = Math.max(w / image.width, h / image.height)
  const iw = image.width * scale
  const ih = image.height * scale
  ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)
  ctx.restore()
}

/** Vignette de secours : initiales sur un dégradé. */
function drawPlaceholder(ctx: Ctx, title: string, x: number, y: number, w: number, h: number, r: number, colors: CardColors) {
  ctx.save()
  roundRect(ctx, x, y, w, h, r)
  const gradient = ctx.createLinearGradient(x, y, x + w, y + h)
  gradient.addColorStop(0, colors.glow[0])
  gradient.addColorStop(1, colors.glow[1])
  ctx.fillStyle = gradient
  ctx.fill()
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.font = font(800, Math.min(w, h) * 0.34)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const initials = title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
  ctx.fillText(initials || '?', x + w / 2, y + h / 2)
  ctx.restore()
}

async function drawArt(ctx: Ctx, game: RankedGame, x: number, y: number, w: number, h: number, r: number, colors: CardColors) {
  const image = await loadImage(game.cover)
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = Math.max(12, w * 0.08)
  ctx.shadowOffsetY = Math.max(6, w * 0.03)
  roundRect(ctx, x, y, w, h, r)
  ctx.fillStyle = '#111827'
  ctx.fill()
  ctx.restore()
  if (image) drawCover(ctx, image, x, y, w, h, r)
  else drawPlaceholder(ctx, game.title, x, y, w, h, r, colors)
  ctx.save()
  roundRect(ctx, x, y, w, h, r)
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()
}

/** Réduit la taille jusqu'à tenir sur la largeur ; tronque en dernier recours. */
function fitText(ctx: Ctx, text: string, maxWidth: number, size: number, weight = 800, min = size * 0.45): number {
  let current = size
  ctx.font = font(weight, current)
  while (ctx.measureText(text).width > maxWidth && current > min) {
    current -= Math.max(1, current * 0.05)
    ctx.font = font(weight, current)
  }
  return current
}

function clipText(ctx: Ctx, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1)
  return `${out.trimEnd()}…`
}

function text(ctx: Ctx, value: string, x: number, y: number, size: number, options: { weight?: number; color?: string; align?: CanvasTextAlign; maxWidth?: number; spacing?: number } = {}) {
  const { weight = 700, color = INK, align = 'left', maxWidth, spacing = 0 } = options
  ctx.save()
  ctx.font = font(weight, size)
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  if (spacing) ctx.letterSpacing = `${spacing}px`
  ctx.fillText(maxWidth ? clipText(ctx, value, maxWidth) : value, x, y)
  ctx.restore()
}

/** Petit libellé en capitales espacées. */
function eyebrow(ctx: Ctx, value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left') {
  text(ctx, value.toUpperCase(), x, y, size, { weight: 700, color, align, spacing: size * 0.18 })
}

/** Pastille arrondie (comparaison, record). */
function chip(ctx: Ctx, value: string, x: number, y: number, size: number, colors: CardColors, align: CanvasTextAlign = 'left') {
  ctx.save()
  ctx.font = font(700, size)
  const w = ctx.measureText(value).width + size * 1.4
  const h = size * 1.9
  const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x
  roundRect(ctx, left, y - h * 0.68, w, h, h / 2)
  ctx.fillStyle = 'rgba(255,255,255,0.12)'
  ctx.fill()
  ctx.strokeStyle = colors.accent
  ctx.globalAlpha = 0.6
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.globalAlpha = 1
  ctx.fillStyle = INK
  ctx.textAlign = 'left'
  ctx.fillText(value, left + size * 0.7, y)
  ctx.restore()
}

/** Fond : base sombre, deux lueurs aux couleurs du jeu, rayures et grain. */
function background(ctx: Ctx, w: number, h: number, colors: CardColors) {
  ctx.fillStyle = '#080b14'
  ctx.fillRect(0, 0, w, h)
  const glow = (cx: number, cy: number, radius: number, color: string, alpha: number) => {
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
    gradient.addColorStop(0, color)
    gradient.addColorStop(1, 'transparent')
    ctx.globalAlpha = alpha
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
    ctx.globalAlpha = 1
  }
  const size = Math.max(w, h)
  glow(w * 0.1, h * 0.05, size * 0.75, colors.glow[0], 0.75)
  glow(w * 0.95, h * 0.9, size * 0.7, colors.glow[1], 0.6)
  glow(w * 0.75, h * 0.25, size * 0.35, colors.accent, 0.25)
  // Rayures diagonales très discrètes.
  ctx.save()
  ctx.globalAlpha = 0.05
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = size * 0.04
  for (let offset = -h; offset < w; offset += size * 0.16) {
    ctx.beginPath()
    ctx.moveTo(offset, h)
    ctx.lineTo(offset + h, 0)
    ctx.stroke()
  }
  ctx.restore()
  // Grain (pseudo-aléatoire, identique d'une image à l'autre).
  let seed = 7
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  ctx.save()
  ctx.fillStyle = '#ffffff'
  for (let index = 0; index < (w * h) / 900; index++) {
    ctx.globalAlpha = random() * 0.05
    ctx.fillRect(random() * w, random() * h, 2, 2)
  }
  ctx.restore()
  // Assombrit le bas pour la lisibilité de la signature.
  const shade = ctx.createLinearGradient(0, h * 0.7, 0, h)
  shade.addColorStop(0, 'transparent')
  shade.addColorStop(1, 'rgba(0,0,0,0.35)')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, w, h)
}

/** Logo Gaming Hub (anneau, disque, flèche de lecture) et nom, discrets. */
function signature(ctx: Ctx, x: number, y: number, size: number, align: 'left' | 'right' = 'left') {
  ctx.save()
  ctx.font = font(700, size * 0.62)
  const label = 'Gaming Hub'
  const labelWidth = ctx.measureText(label).width
  const total = size + size * 0.45 + labelWidth
  const left = align === 'right' ? x - total : x
  const cx = left + size / 2
  const cy = y - size / 2
  const unit = size / 384
  const gradient = ctx.createLinearGradient(cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2)
  gradient.addColorStop(0, '#9CC3FF')
  gradient.addColorStop(0.5, '#5B9CFF')
  gradient.addColorStop(1, '#3474F0')
  ctx.globalAlpha = 0.92
  ctx.strokeStyle = gradient
  ctx.lineWidth = 30 * unit
  ctx.lineCap = 'round'
  ctx.beginPath()
  const start = (-60 * Math.PI) / 180
  ctx.arc(cx, cy, 150 * unit, start, start + (760 / (2 * Math.PI * 150)) * 2 * Math.PI)
  ctx.stroke()
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.arc(cx, cy, 88 * unit, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#0E1526'
  ctx.beginPath()
  ctx.moveTo(cx - 24 * unit, cy - 44 * unit)
  ctx.lineTo(cx + 46 * unit, cy)
  ctx.lineTo(cx - 24 * unit, cy + 44 * unit)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#9CC3FF'
  ctx.beginPath()
  ctx.arc(cx + 134 * unit, cy - 110 * unit, 22 * unit, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(244,246,251,0.8)'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, left + size * 1.45, cy + size * 0.03)
  ctx.restore()
}

/* ---------- Cartes ---------- */

const periodTitle = (recap: Recap) => (recap.kind === 'year' ? `Mon année ${recap.period}` : `Mon mois de ${recap.label.split(' ')[0]}`)

function compareLine(recap: Recap): string | null {
  const delta = change(recap.totalMinutes, recap.previous?.minutes)
  if (delta === null) return null
  const what = recap.kind === 'year' ? `vs ${recap.previous!.period}` : 'vs le mois dernier'
  return `${delta >= 0 ? '+' : ''}${delta} % ${what}`
}

type Box = { x: number; y: number; w: number; h: number; u: number }

async function drawHours(ctx: Ctx, recap: Recap, box: Box, colors: CardColors, format: CardFormat) {
  const { x, y, w, h, u } = box
  const time = bigTime(recap.totalMinutes)
  const centerX = x + w / 2
  const top = y + h * (format === 'story' ? 0.3 : 0.2)
  eyebrow(ctx, recap.kind === 'year' ? `En ${recap.period}, j’ai joué` : `En ${recap.label.split(' ')[0]}, j’ai joué`, centerX, top, 30 * u, colors.accent, 'center')
  const numberSize = fitText(ctx, String(time.value), w * 0.9, (format === 'landscape' ? 330 : 400) * u, 900)
  ctx.save()
  const gradient = ctx.createLinearGradient(0, top, 0, top + numberSize)
  gradient.addColorStop(0, '#ffffff')
  gradient.addColorStop(1, colors.accent)
  ctx.fillStyle = gradient
  ctx.font = font(900, numberSize)
  ctx.textAlign = 'center'
  ctx.letterSpacing = `${-numberSize * 0.04}px`
  ctx.fillText(String(time.value), centerX, top + numberSize * 0.95)
  ctx.restore()
  let line = top + numberSize * 0.95 + 80 * u
  text(ctx, `${time.unit} de jeu`, centerX, line, 64 * u, { weight: 800, align: 'center' })
  line += 70 * u
  const facts = [`${recap.activeDays} jour${recap.activeDays > 1 ? 's' : ''} actif${recap.activeDays > 1 ? 's' : ''}`, `${recap.games.length} jeu${recap.games.length > 1 ? 'x' : ''}`]
  if (recap.sessions) facts.push(`${recap.sessions} session${recap.sessions > 1 ? 's' : ''}`)
  text(ctx, facts.join('  ·  '), centerX, line, 34 * u, { color: MUTED, align: 'center', weight: 600 })
  const delta = compareLine(recap)
  if (delta) chip(ctx, delta, centerX, line + 95 * u, 30 * u, colors, 'center')
}

async function drawTop(ctx: Ctx, recap: Recap, box: Box, colors: CardColors, format: CardFormat) {
  const { x, y, w, h, u } = box
  const game = recap.top
  if (!game) return drawHours(ctx, recap, box, colors, format)
  if (format === 'landscape') {
    const artH = h * 0.82
    const artW = artH * 0.68
    await drawArt(ctx, game, x, y + (h - artH) / 2, artW, artH, 28 * u, colors)
    const left = x + artW + 90 * u
    const width = w - artW - 90 * u
    eyebrow(ctx, `${periodTitle(recap)} · Jeu n°1`, left, y + h * 0.3, 30 * u, colors.accent)
    const size = fitText(ctx, game.title, width, 110 * u, 900)
    text(ctx, game.title, left, y + h * 0.3 + size * 1.15, size, { weight: 900, maxWidth: width })
    text(ctx, hoursText(game.minutes), left, y + h * 0.3 + size * 1.15 + 120 * u, 96 * u, { weight: 900, color: colors.accent })
    text(ctx, `${Math.round(game.share * 100)} % de mon temps de jeu`, left, y + h * 0.3 + size * 1.15 + 185 * u, 36 * u, { color: MUTED, weight: 600 })
    return
  }
  const artW = w * (format === 'story' ? 0.7 : 0.42)
  const artH = artW * 1.42
  const artY = y + (format === 'story' ? h * 0.12 : 0)
  await drawArt(ctx, game, x + (w - artW) / 2, artY, artW, artH, 30 * u, colors)
  let line = artY + artH + 90 * u
  eyebrow(ctx, `${periodTitle(recap)} · Jeu n°1`, x + w / 2, line, 28 * u, colors.accent, 'center')
  line += 20 * u
  const size = fitText(ctx, game.title, w * 0.92, 96 * u, 900)
  line += size
  text(ctx, game.title, x + w / 2, line, size, { weight: 900, align: 'center', maxWidth: w * 0.92 })
  line += 80 * u
  text(ctx, `${hoursText(game.minutes)}  ·  ${Math.round(game.share * 100)} % de mon temps`, x + w / 2, line, 42 * u, { weight: 700, color: MUTED, align: 'center' })
}

async function drawTop5(ctx: Ctx, recap: Recap, box: Box, colors: CardColors, format: CardFormat) {
  const { x, y, w, h, u } = box
  const list = recap.games.slice(0, 5)
  const headerY = y + (format === 'story' ? h * 0.1 : 30 * u)
  eyebrow(ctx, periodTitle(recap), x, headerY, 28 * u, colors.accent)
  text(ctx, 'Mon Top 5 Gaming', x, headerY + 96 * u, 88 * u, { weight: 900 })
  const top = headerY + 160 * u
  const available = y + h - top - 20 * u
  const row = Math.min(format === 'story' ? 220 * u : 150 * u, available / Math.max(1, list.length))
  const art = row * 0.82
  const max = list[0]?.minutes || 1
  for (const [index, game] of list.entries()) {
    const rowY = top + index * row
    text(ctx, String(index + 1), x, rowY + art * 0.78, art * 0.78, { weight: 900, color: index === 0 ? colors.accent : 'rgba(255,255,255,0.35)' })
    const artX = x + art * 0.75
    await drawArt(ctx, game, artX, rowY, art * 0.72, art, 14 * u, colors)
    const left = artX + art * 0.72 + 30 * u
    const width = x + w - left
    text(ctx, game.title, left, rowY + art * 0.36, Math.min(46 * u, row * 0.26), { weight: 800, maxWidth: width - 180 * u })
    text(ctx, hoursText(game.minutes), x + w, rowY + art * 0.36, Math.min(40 * u, row * 0.24), { weight: 800, color: colors.accent, align: 'right' })
    // Barre de part du temps.
    const barY = rowY + art * 0.6
    roundRect(ctx, left, barY, width, 12 * u, 6 * u)
    ctx.fillStyle = 'rgba(255,255,255,0.1)'
    ctx.fill()
    roundRect(ctx, left, barY, Math.max(14 * u, (width * game.minutes) / max), 12 * u, 6 * u)
    ctx.fillStyle = index === 0 ? colors.accent : 'rgba(255,255,255,0.55)'
    ctx.fill()
    text(ctx, `${Math.round(game.share * 100)} %  ·  ${PLATFORM_LABELS[game.platform]}`, left, barY + 50 * u, Math.min(28 * u, row * 0.17), { color: MUTED, weight: 600 })
  }
}

async function drawSummary(ctx: Ctx, recap: Recap, box: Box, colors: CardColors, format: CardFormat) {
  const { x, y, w, u } = box
  const landscape = format === 'landscape'
  eyebrow(ctx, 'Gaming Wrapped', x, y + 30 * u, 28 * u, colors.accent)
  const title = recap.kind === 'year' ? `Mon année ${recap.period} en chiffres` : `Mon mois de ${recap.label} en chiffres`
  const titleSize = fitText(ctx, title, landscape ? w * 0.6 : w, 74 * u, 900)
  text(ctx, title, x, y + 30 * u + titleSize * 1.2, titleSize, { weight: 900 })

  // Tuiles de chiffres.
  const time = bigTime(recap.totalMinutes)
  const mood = playerMood(recap.topHour, recap.weekendShare)
  const tiles: [string, string][] = [
    [String(time.value), time.unit],
    [String(recap.activeDays), recap.activeDays > 1 ? 'jours actifs' : 'jour actif'],
    [String(recap.games.length), recap.games.length > 1 ? 'jeux' : 'jeu'],
    [recap.sessions ? String(recap.sessions) : '—', 'sessions'],
  ]
  const gridTop = y + 30 * u + titleSize * 1.2 + 60 * u
  const gridW = landscape ? w * 0.52 : w
  const cols = 2
  const gap = 24 * u
  const tileW = (gridW - gap) / cols
  const tileH = (format === 'story' ? 230 : 170) * u
  tiles.forEach(([value, label], index) => {
    const tx = x + (index % cols) * (tileW + gap)
    const ty = gridTop + Math.floor(index / cols) * (tileH + gap)
    roundRect(ctx, tx, ty, tileW, tileH, 26 * u)
    ctx.fillStyle = 'rgba(255,255,255,0.08)'
    ctx.fill()
    const size = fitText(ctx, value, tileW - 60 * u, tileH * 0.5, 900)
    text(ctx, value, tx + 30 * u, ty + tileH * 0.58, size, { weight: 900, color: index === 0 ? colors.accent : INK })
    text(ctx, label, tx + 30 * u, ty + tileH * 0.84, 28 * u, { color: MUTED, weight: 600 })
  })
  const afterGrid = gridTop + 2 * tileH + gap

  // Top 3 et profil.
  const listX = landscape ? x + gridW + 70 * u : x
  const listW = landscape ? w - gridW - 70 * u : w
  let line = landscape ? gridTop : afterGrid + 60 * u
  eyebrow(ctx, 'Mes jeux', listX, line, 26 * u, colors.accent)
  line += 30 * u
  const art = (format === 'story' ? 150 : landscape ? 120 : 96) * u
  for (const [index, game] of recap.games.slice(0, 3).entries()) {
    await drawArt(ctx, game, listX, line, art * 0.72, art, 12 * u, colors)
    text(ctx, `${index + 1}. ${game.title}`, listX + art * 0.72 + 26 * u, line + art * 0.45, 36 * u, { weight: 800, maxWidth: listW - art * 0.72 - 30 * u })
    text(ctx, hoursText(game.minutes), listX + art * 0.72 + 26 * u, line + art * 0.8, 30 * u, { weight: 700, color: colors.accent })
    line += art + 22 * u
  }
  if (format !== 'square' || recap.games.length < 3) {
    line += 40 * u
    eyebrow(ctx, 'Mon profil', listX, line, 26 * u, colors.accent)
    text(ctx, mood.title, listX, line + 64 * u, 54 * u, { weight: 900, maxWidth: listW })
    if (recap.topHour !== null) text(ctx, `Heure favorite : ${recap.topHour} h`, listX, line + 116 * u, 30 * u, { color: MUTED, weight: 600 })
  }
}

/** Dessine une carte ; renvoie le canvas (aperçu, export). */
export async function renderCard(recap: Recap, kind: CardKind, format: CardFormat, colors: CardColors = DEFAULT_COLORS): Promise<HTMLCanvasElement> {
  await document.fonts?.ready
  const [w, h] = SIZES[format]
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  background(ctx, w, h, colors)
  const u = Math.min(w, h) / 1080
  const margin = 84 * u
  const footer = 110 * u
  const box: Box = { x: margin, y: margin, w: w - margin * 2, h: h - margin * 2 - footer, u }
  if (kind === 'hours') await drawHours(ctx, recap, box, colors, format)
  else if (kind === 'top') await drawTop(ctx, recap, box, colors, format)
  else if (kind === 'top5') await drawTop5(ctx, recap, box, colors, format)
  else await drawSummary(ctx, recap, box, colors, format)
  signature(ctx, margin, h - margin + 10 * u, 54 * u)
  text(ctx, recap.label, w - margin, h - margin - 8 * u, 30 * u, { color: MUTED, align: 'right', weight: 600 })
  return canvas
}

export const canvasBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Image impossible à créer.'))), 'image/png'))

/** Phrase d'accompagnement du partage. */
export function shareCaption(recap: Recap, kind: CardKind): string {
  const time = hoursText(recap.totalMinutes)
  if (kind === 'top' && recap.top) return `Mon jeu n°1 ${recap.kind === 'year' ? `de ${recap.period}` : 'ce mois-ci'} : ${recap.top.title} 🎮`
  if (kind === 'top5') return `Mon Top 5 Gaming ${recap.kind === 'year' ? `de ${recap.period}` : `de ${recap.label}`} 🏆`
  if (kind === 'summary') return `${recap.kind === 'year' ? `Mon année ${recap.period}` : `Mon mois de ${recap.label}`} en chiffres : ${time} de jeu 🎮`
  return `J’ai joué ${time} ${recap.kind === 'year' ? `en ${recap.period}` : 'ce mois-ci'} 🎮`
}
