/**
 * Emojis du sélecteur des discussions, par catégorie, avec des mots-clés
 * français pour la recherche. Un emoji est du texte : il part dans le corps
 * du message, rien de particulier côté serveur.
 */

export type EmojiCategory = { id: string; label: string; icon: string; items: { char: string; words: string }[] }

/** « emoji mots clés » par ligne. */
const parse = (block: string) =>
  block
    .trim()
    .split('\n')
    .map((line) => {
      const [char, ...words] = line.trim().split(' ')
      return { char, words: words.join(' ') }
    })

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    items: parse(`
😀 sourire content heureux
😃 sourire grand joie
😄 rire sourire yeux
😁 sourire dents
😆 rire mdr
😅 rire gene sueur ouf
🤣 mort de rire mdr ptdr
😂 larmes de rire mdr lol
🙂 sourire leger
🙃 a l envers ironie
😉 clin d oeil
😊 sourire timide rougir
😇 ange innocent
🥰 amour coeurs
😍 amoureux yeux coeur
🤩 etoiles wow ebloui
😘 bisou
😋 miam delicieux langue
😛 langue
😜 langue clin d oeil fou
🤪 fou dingue
😎 lunettes cool classe
🤓 intello lunettes geek
🧐 monocle examiner
🤔 reflechir hmm
🤨 sourcil mefiant
😐 neutre
😑 blase
😶 sans voix
🙄 yeux au ciel lassé
😏 malin narquois
😬 grimace oups
🤥 menteur pinocchio
😌 soulage serein
😔 pensif decu
😪 fatigue sommeil
🤤 bave envie
😴 dort dodo zzz
😷 masque malade
🤒 malade fievre
🤕 blesse bandage
🤢 nausee beurk
🤮 vomir degoute
🥵 chaud transpire
🥶 froid gele
🥴 sonne etourdi
😵 ko assomme
🤯 explose cerveau choque
🤠 cowboy
🥳 fete anniversaire
😕 confus
😟 inquiet
🙁 triste leger
😮 surpris oh
😯 etonne
😲 stupefait choc
😳 gene rougir
🥺 supplier yeux mignon
😦 bouche ouverte
😨 peur
😰 anxieux sueur
😥 decu soulage
😢 pleure larme triste
😭 pleure fort sanglot
😱 cri peur horreur
😖 frustre
😣 perseverer
😞 decu
😓 sueur froide
😩 epuise las
😫 fatigue
🥱 baille ennui
😤 fier souffle rage
😡 colere rouge
😠 fache
🤬 insulte jure
😈 diable malin
👿 demon fache
💀 mort crane dead
☠️ tete de mort danger
💩 caca
🤡 clown
👻 fantome
👽 alien extraterrestre
🤖 robot bot
😺 chat sourire
😹 chat rire
😻 chat amoureux
🙈 singe ne voit pas
🙉 singe n entend pas
🙊 singe ne dit rien
`),
  },
  {
    id: 'gestes',
    label: 'Gestes',
    icon: '👍',
    items: parse(`
👍 pouce ok bien oui
👎 pouce bas non nul
👌 ok parfait
🤌 italien quoi
✌️ victoire paix deux
🤞 doigts croises chance
🤟 je t aime rock
🤘 rock metal cornes
🤙 appelle moi shaka
👈 gauche
👉 droite
👆 haut
👇 bas
☝️ index attention
👋 salut coucou bye
🤚 main levee
✋ stop main
🖐️ main ouverte cinq
🖖 vulcain spock
👏 applaudir bravo clap
🙌 hourra bravo
🫶 coeur mains
👐 mains ouvertes
🤲 paumes
🤝 poignee de main accord gg
🙏 merci priere svp pitie
✊ poing leve
👊 poing check
🤛 poing gauche
🤜 poing droite
💪 muscle force biceps
🫡 salut militaire respect
🫠 fondre
🤷 bof je sais pas
🤦 facepalm consterne
🙋 levé la main moi
🙅 non stop refus
🙆 ok d accord
💁 info voila
🙇 courbette excuses
👀 yeux regarde
🧠 cerveau intelligent
`),
  },
  {
    id: 'coeurs',
    label: 'Cœurs',
    icon: '❤️',
    items: parse(`
❤️ coeur rouge amour
🧡 coeur orange
💛 coeur jaune
💚 coeur vert
💙 coeur bleu
💜 coeur violet
🖤 coeur noir
🤍 coeur blanc
🤎 coeur marron
💔 coeur brise
❤️‍🔥 coeur en feu
💕 deux coeurs
💞 coeurs tournants
💓 coeur battant
💗 coeur grandissant
💖 coeur etincelant
💘 coeur fleche
💝 coeur cadeau
💯 cent parfait
💢 colere
💥 boum explosion
💫 etourdi etoile
💦 gouttes sueur
💨 vite fuir
💬 bulle message
💭 pensee
💤 dodo zzz afk
`),
  },
  {
    id: 'jeux',
    label: 'Jeux',
    icon: '🎮',
    items: parse(`
🎮 manette jeu video console
🕹️ joystick arcade
👾 alien pixel retro
🎲 de hasard
♟️ echecs pion
🧩 puzzle
🃏 joker carte
🎯 cible precision
🏆 trophee victoire champion
🥇 medaille or premier
🥈 medaille argent deuxieme
🥉 medaille bronze troisieme
🏅 medaille
🎖️ decoration
👑 couronne roi
⚔️ epees combat
🗡️ dague
🛡️ bouclier defense tank
🏹 arc fleche
🔫 pistolet eau
💣 bombe
🧨 dynamite
🪓 hache
🔨 marteau
⛏️ pioche minage
🧱 brique construire
🪄 baguette magie sort
🔮 boule de cristal
🧪 potion fiole
💊 pilule soin
❤️‍🩹 soin coeur
💎 diamant gemme
💰 sac argent loot
🪙 piece monnaie
🗝️ cle
🔑 cle
🎁 cadeau loot box
📦 colis caisse
🗺️ carte map
🧭 boussole
🚩 drapeau
🏁 drapeau damier course arrivee
⏱️ chrono speedrun
⏳ sablier attente
🔥 feu en feu hype
⚡ eclair rapide
✨ etincelles
⭐ etoile
🌟 etoile brillante
🎉 fete confettis
🎊 confettis
🚀 fusee go
💻 ordinateur pc
🖥️ ecran pc
⌨️ clavier
🖱️ souris
🎧 casque audio
🎤 micro
📶 reseau signal
🔋 batterie
🔌 prise
📺 tele stream
📹 camera
📸 capture photo
`),
  },
  {
    id: 'nature',
    label: 'Nature',
    icon: '🐱',
    items: parse(`
🐶 chien
🐱 chat
🐭 souris
🐹 hamster
🐰 lapin
🦊 renard
🐻 ours
🐼 panda
🐨 koala
🐯 tigre
🦁 lion
🐮 vache
🐷 cochon
🐸 grenouille
🐵 singe
🐔 poule
🐧 pingouin
🐦 oiseau
🦅 aigle
🦉 hibou
🐺 loup
🐗 sanglier
🐴 cheval
🦄 licorne
🐝 abeille
🐛 bug insecte
🦋 papillon
🐌 escargot lent
🐞 coccinelle
🐢 tortue lent
🐍 serpent
🦖 dinosaure t rex
🐙 pieuvre
🦈 requin
🐬 dauphin
🐳 baleine
🐊 crocodile
🐉 dragon
🌵 cactus
🌲 sapin arbre
🌴 palmier
🍀 trefle chance
🍁 feuille erable
🌸 fleur cerisier
🌹 rose
🌻 tournesol
🌈 arc en ciel
☀️ soleil
🌙 lune nuit
⛈️ orage
❄️ neige flocon
🌊 vague
🌍 terre monde
`),
  },
  {
    id: 'nourriture',
    label: 'Nourriture',
    icon: '🍕',
    items: parse(`
🍕 pizza
🍔 burger
🍟 frites
🌭 hot dog
🥪 sandwich
🌮 tacos
🌯 burrito
🍣 sushi
🍜 ramen nouilles
🍝 pates
🍗 poulet cuisse
🥩 steak viande
🥓 bacon
🍳 oeuf poele
🥐 croissant
🥖 baguette pain
🧀 fromage
🥗 salade
🍿 pop corn film
🍩 donut
🍪 cookie
🎂 gateau anniversaire
🍰 part de gateau
🍫 chocolat
🍬 bonbon
🍭 sucette
🍦 glace
🍎 pomme
🍌 banane
🍉 pastèque
🍓 fraise
🍇 raisin
🥑 avocat
🌶️ piment epice
☕ cafe
🍵 the
🥤 soda boisson
🧃 jus
🍺 biere
🍻 tchin
🥂 champagne
🍷 vin
🧋 bubble tea
`),
  },
  {
    id: 'activites',
    label: 'Activités',
    icon: '⚽',
    items: parse(`
⚽ foot ballon
🏀 basket
🏈 football americain
⚾ baseball
🎾 tennis
🏐 volley
🏉 rugby
🎱 billard
🏓 ping pong
🏸 badminton
🥊 boxe
🥋 judo karate
⛳ golf
⛸️ patin
🎿 ski
🏂 snowboard
🏋️ musculation
🚴 velo
🏎️ voiture course f1
🏍️ moto
🚗 voiture
🚓 police
✈️ avion
🚁 helicoptere
⛵ bateau
🎬 cinema film
🎨 peinture art
🎵 musique note
🎶 musique
🎸 guitare
🥁 batterie
🎹 piano
🎺 trompette
📚 livres
📝 note ecrire
📌 epingle
📎 trombone
🔔 cloche notification
🔕 silence muet
📣 annonce
⏰ reveil
📅 calendrier
`),
  },
  {
    id: 'symboles',
    label: 'Symboles',
    icon: '✅',
    items: parse(`
✅ valide ok coche
☑️ case cochee
✔️ coche
❌ croix non faux
❎ croix
❗ exclamation
❓ question
‼️ double exclamation
⁉️ quoi interrogation
⚠️ attention danger
⛔ interdit
🚫 interdit non
🔞 moins de 18
♻️ recycler
🆗 ok
🆕 nouveau new
🆙 up niveau
🆒 cool
🆘 sos aide
🔴 rond rouge live
🟠 rond orange
🟡 rond jaune
🟢 rond vert en ligne
🔵 rond bleu
🟣 rond violet
⚫ rond noir
⚪ rond blanc
🔺 triangle
➕ plus
➖ moins
➗ diviser
✖️ fois
♾️ infini
💲 dollar
©️ copyright
™️ marque
🔝 top
🔙 retour
🔜 bientot
🔇 muet
🔊 son fort
`),
  },
]

const ALL = EMOJI_CATEGORIES.flatMap((category) => category.items)

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

/** Recherche : tous les mots tapés doivent commencer un mot-clé. */
export function searchEmojis(query: string, max = 64): string[] {
  const terms = fold(query).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const out: string[] = []
  for (const item of ALL) {
    const words = fold(item.words).split(' ')
    if (terms.every((term) => words.some((word) => word.startsWith(term))) && !out.includes(item.char)) out.push(item.char)
    if (out.length >= max) break
  }
  return out
}

/**
 * Message fait seulement de 1 à 3 emojis (espaces permis) : affiché en grand.
 */
export function isJumboEmoji(text: string | null | undefined): boolean {
  if (!text) return false
  const compact = text.replace(/\s+/g, '')
  if (!compact || compact.length > 40) return false
  const segments = [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(compact)].map((part) => part.segment)
  return segments.length <= 3 && segments.every((part) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(part))
}
