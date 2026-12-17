// Empreinte du mot de passe du premier Super Admin, calculée sur votre PC
// (le mot de passe ne quitte jamais cette machine) :
//   npm run console:hash-password
// puis, dans Supabase › SQL Editor :
//   select console.bootstrap_super_admin('vous@exemple.fr', 'Votre nom', '<empreinte>');
import { pbkdf2Sync, randomBytes } from 'node:crypto'

/** Saisie masquée (rien ne s'affiche pendant la frappe). */
const stdin = process.stdin
let buffer = ''
let waiting = null
if (stdin.isTTY) stdin.setRawMode(true)
stdin.setEncoding('utf8')
stdin.on('data', (chunk) => {
  buffer += chunk
  waiting?.()
})

function ask(question) {
  process.stdout.write(question)
  return new Promise((resolve) => {
    let value = ''
    const take = () => {
      while (buffer.length) {
        const char = buffer[0]
        buffer = buffer.slice(1)
        if (char === '\r' || char === '\n') {
          if (char === '\r' && buffer[0] === '\n') buffer = buffer.slice(1)
          waiting = null
          process.stdout.write('\n')
          return resolve(value)
        }
        if (char === '\u0003') {
          process.stdout.write('\n')
          process.exit(1)
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else value += char
      }
    }
    waiting = take
    take()
  })
}

const password = await ask('Mot de passe de la console (12 caractères au moins, rien ne s’affiche) : ')
const again = await ask('Confirmer le mot de passe : ')
if (password !== again) {
  console.error('Les deux saisies diffèrent. Relancez la commande.')
  process.exit(1)
}
const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length
if (password.length < 12 || classes < 3) {
  console.error('Trop faible : 12 caractères et 3 types parmi minuscules, majuscules, chiffres, symboles. Relancez la commande.')
  process.exit(1)
}
const iterations = 600000
const salt = randomBytes(16)
const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256')
console.log('\nEmpreinte à copier dans la requête SQL :\n')
console.log(`pbkdf2-sha256$${iterations}$${salt.toString('base64')}$${hash.toString('base64')}`)
process.exit(0)
