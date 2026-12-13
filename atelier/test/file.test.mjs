// Décisions de la file d'attente : fenêtre de nuit, ordre, attente sur quotas, relance.
import assert from 'node:assert/strict'
import { choisir, apresFin, dansFenetre, choisirVoie, ESSAIS_MAX } from '../file.mjs'

const nuit = { mode: 'nuit', debut: '23:00', fin: '08:00', pause: false, parallele: 1 }
const a = (h, m = 0) => new Date(2026, 11, 12, h, m).getTime()

assert.equal(dansFenetre(nuit, new Date(a(23, 30))), true, '23:30 dans la nuit')
assert.equal(dansFenetre(nuit, new Date(a(3))), true, '3 h dans la nuit (fenêtre qui passe minuit)')
assert.equal(dansFenetre(nuit, new Date(a(14))), false, '14 h hors de la nuit')
assert.equal(dansFenetre({ ...nuit, mode: 'tout_de_suite' }, new Date(a(14))), true)

const items = [{ id: 'x', etat: 'finie' }, { id: 'a', etat: 'attente' }, { id: 'b', etat: 'attente' }]
assert.equal(choisir(items, { reglages: nuit, maintenant: a(14) }).action, 'attendre', 'le jour, on attend')
assert.match(choisir(items, { reglages: nuit, maintenant: a(14) }).raison, /23:00/)
assert.equal(choisir(items, { reglages: nuit, maintenant: a(23, 5) }).item.id, 'a', 'la nuit, la première en file part')
assert.equal(choisir(items, { reglages: nuit, maintenant: a(23, 5), externes: 1 }).action, 'attendre', 'une autre campagne tourne')
assert.equal(choisir(items, { reglages: { ...nuit, pause: true }, maintenant: a(23, 5) }).action, 'attendre', 'pause')
assert.equal(choisir([{ etat: 'en_cours' }, { etat: 'attente' }], { reglages: nuit, maintenant: a(23, 5) }).action, 'attendre', 'une à la fois')

// Quotas épuisés (code 6) : remise en file 30 min plus tard, puis abandon après ESSAIS_MAX.
let it = { id: 'a', etat: 'en_cours', essais: 0 }
it = apresFin(it, { code: 6, maintenant: a(23, 10) })
assert.equal(it.etat, 'attente')
assert.equal(it.pasAvant, a(23, 40))
assert.match(choisir([it], { reglages: nuit, maintenant: a(23, 20) }).raison, /23:40/)
assert.equal(choisir([it], { reglages: nuit, maintenant: a(23, 41) }).action, 'lancer')
for (let k = 0; k < ESSAIS_MAX; k++) it = apresFin({ ...it, etat: 'en_cours' }, { code: 6, maintenant: a(23, 50) })
assert.equal(it.etat, 'echouee', 'abandon après trop d\'essais')
// Arrêt sur refus de quota (code 2 + dernier tour limité) → relance ; échec ordinaire → échouée ; succès → finie.
assert.equal(apresFin({ essais: 0 }, { code: 2, bloqueeParQuota: true }).etat, 'attente')
assert.equal(apresFin({ essais: 0 }, { code: 1 }).etat, 'echouee')
assert.equal(apresFin({ essais: 0 }, { code: 0 }).etat, 'finie')
// Parallèle : 3 places, 1 déjà prise hors file → 2 lancées d'un coup.
const quatre = ['a', 'b', 'c', 'd'].map((id) => ({ id, etat: 'attente' }))
assert.deepEqual(choisir(quatre, { reglages: { ...nuit, parallele: 3 }, maintenant: a(23, 5), externes: 1 }).items.map((i) => i.id), ['a', 'b'])
assert.equal(choisir([{ etat: 'en_cours' }, { etat: 'en_cours' }, { etat: 'attente' }], { reglages: { ...nuit, parallele: 2 }, maintenant: a(23, 5) }).action, 'attendre')
// « Lancer en parallèle » depuis le chat : part le jour, sans attendre la nuit.
assert.equal(choisir([{ id: 'j', etat: 'attente', immediat: true }], { reglages: nuit, maintenant: a(14) }).action, 'lancer')
// Répartition : jamais deux campagnes sur le même fournisseur tant qu'un autre est libre.
const voies = ['nvidia_nim/light', 'nvidia_nim/ultra', 'kilo/light', 'gemini/flash']
assert.equal(choisirVoie(voies, [])[0], 'nvidia_nim/light')
assert.equal(choisirVoie(voies, ['nvidia_nim/light'])[0], 'kilo/light')
assert.equal(choisirVoie(voies, ['nvidia_nim/light', 'kilo/light'])[0], 'gemini/flash')
assert.equal(choisirVoie(voies, ['nvidia_nim/light', 'kilo/light', 'gemini/flash'])[0], 'nvidia_nim/ultra')
const echelle = choisirVoie(voies, ['nvidia_nim/light'], 'ollama/gemma')
assert.equal(echelle[1].split('/')[0] !== 'kilo', true, 'le repli change de fournisseur')
assert.equal(echelle.at(-1), 'ollama/gemma', 'le Mac en dernier')
console.log('OK — parallèle, départ immédiat, répartition entre fournisseurs')
console.log('OK — fenêtre de nuit, ordre, une campagne à la fois, attente et relance sur quotas')
