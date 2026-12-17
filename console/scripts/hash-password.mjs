// Empreinte du mot de passe du premier Super Admin, calculée sur votre PC
// (le mot de passe ne quitte jamais cette machine) :
//   node console/scripts/hash-password.mjs
// puis, dans Supabase › SQL Editor :
//   select console.bootstrap_super_admin('vous@exemple.fr', 'Votre nom', '<empreinte>');
import { pbkdf2Sync, randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
const ask = (q) => new Promise((resolve) => {
  process.stdout.write(q)
  const onData = () => {}
  process.stdin.on('data', onData)
  rl.question('', (a) => { process.stdin.off('data', onData); resolve(a) })
  rl._writeToOutput = () => {}
})
const password = await ask('Mot de passe (12 caractères au moins, invisible) : ')
process.stdout.write('\n')
const again = await ask('Confirmer : ')
process.stdout.write('\n')
rl.close()
if (password !== again) { console.error('Les deux saisies diffèrent.'); process.exit(1) }
const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length
if (password.length < 12 || classes < 3) { console.error('Trop faible : 12 caractères et 3 types (minuscules, majuscules, chiffres, symboles).'); process.exit(1) }
const iterations = 600000
const salt = randomBytes(16)
const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256')
console.log(`pbkdf2-sha256$${iterations}$${salt.toString('base64')}$${hash.toString('base64')}`)
