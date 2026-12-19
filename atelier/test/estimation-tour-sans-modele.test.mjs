import test from 'node:test'
import assert from 'node:assert/strict'
import { lireJournal } from '../estimation.mjs'

test('lireJournal handles empty run without crashing', () => {
  const texte = '{"iteration":1,"workerMs":1000}\n'
  const res = lireJournal(texte)
  assert.equal(res.length, 1)
  assert.equal(res[0].fin, null)
})
