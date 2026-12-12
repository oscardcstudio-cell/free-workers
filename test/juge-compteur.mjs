// Juge de démonstration : vérifie un EFFET sur disque, jamais une déclaration.
// exit 0 = objectif atteint. Toute autre sortie = pas encore.
import { readFileSync } from 'node:fs'

const attendu = Array.from({ length: 20 }, (_, i) => String(i + 1))

let lignes
try {
  lignes = readFileSync('compteur.txt', 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
} catch {
  console.log('compteur.txt absent')
  process.exit(1)
}

const manquant = attendu.findIndex((n, i) => lignes[i] !== n)
if (lignes.length !== 20 || manquant !== -1) {
  console.log(`${lignes.length}/20 lignes, première divergence à l'index ${manquant}`)
  process.exit(1)
}

console.log('20/20 lignes correctes')
process.exit(0)
