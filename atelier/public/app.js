// Atelier FreeWorker — interface.
const $ = (s, r = document) => r.querySelector(s)
const el = (tag, attrs = {}, ...enfants) => {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v)
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v)
  }
  for (const e of enfants.flat()) if (e != null && e !== false) n.append(e.nodeType ? e : String(e))
  return n
}
const api = async (chemin, corps) => {
  const r = await fetch(chemin, corps === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.erreur ?? `Erreur ${r.status}`)
  return j
}
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace('.0', '') + ' k' : String(n))

// ─────────────── Markdown minimal (le texte est échappé avant tout) ───────────────
function echapper(t) { return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]) }
function enLigne(t) {
  return t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
}
function markdown(src) {
  const blocs = String(src).split(/```/)
  let html = ''
  blocs.forEach((b, i) => {
    if (i % 2 === 1) {
      const code = b.replace(/^[\w-]*\n/, '')
      html += `<pre><code>${echapper(code.replace(/\n$/, ''))}</code></pre>`
      return
    }
    const lignes = echapper(b).split('\n')
    let liste = null
    let para = []
    const finPara = () => { if (para.length) { html += `<p>${enLigne(para.join('<br>'))}</p>`; para = [] } }
    const finListe = () => { if (liste) { html += `</${liste}>`; liste = null } }
    for (const l of lignes) {
      const puce = l.match(/^\s*[-*•]\s+(.*)/)
      const num = l.match(/^\s*\d+[.)]\s+(.*)/)
      const titre = l.match(/^#{1,6}\s+(.*)/)
      if (puce || num) {
        finPara()
        const type = puce ? 'ul' : 'ol'
        if (liste !== type) { finListe(); html += `<${type}>`; liste = type }
        html += `<li>${enLigne((puce ?? num)[1])}</li>`
      } else if (titre) { finPara(); finListe(); html += `<h4>${enLigne(titre[1])}</h4>` }
      else if (!l.trim()) { finPara(); finListe() }
      else { finListe(); para.push(l) }
    }
    finPara(); finListe()
  })
  return html
}

// ─────────────── Conversations (gardées dans le navigateur) ───────────────
const CLE = 'atelier.discussions.v1'
let discussions = JSON.parse(localStorage.getItem(CLE) ?? '[]')
let courante = discussions[0]?.id ?? null
let occupe = false
// Copie sur le serveur (~/.atelier-freeworker/discussions.json) : les discussions suivent d'une fenêtre à l'autre (app, navigateur).
const CLE_MAJ = 'atelier.discussions.maj'
let envoiPrevu = null
const garder = (maj) => { localStorage.setItem(CLE, JSON.stringify(discussions.slice(0, 100))); localStorage.setItem(CLE_MAJ, maj) }
const confier = () => api('/api/discussions', { maj: Number(localStorage.getItem(CLE_MAJ)), liste: discussions.slice(0, 100) }).catch(() => {})
const sauver = () => { garder(Date.now()); clearTimeout(envoiPrevu); envoiPrevu = setTimeout(confier, 400) }
async function synchroniser() {
  if (occupe) return
  let s
  try { s = await api('/api/discussions') } catch { return }
  if (occupe) return
  const maj = Number(localStorage.getItem(CLE_MAJ) ?? 0)
  if (!maj && discussions.length) { // première fois dans cette fenêtre : on réunit les deux listes
    const connus = new Set(s.liste.map((d) => d.id))
    discussions = [...s.liste, ...discussions.filter((d) => !connus.has(d.id))].sort((x, y) => (x.id < y.id ? 1 : -1))
    garder(Date.now()); confier()
  } else if (s.maj > maj) { discussions = s.liste; garder(s.maj) } else if (s.maj < maj) { confier(); return } else return
  if (!conv()) courante = discussions[0]?.id ?? null
  rendreListe(); rendreFil()
}
const conv = () => discussions.find((d) => d.id === courante)

function nouvelle() {
  const d = { id: Date.now().toString(36), titre: 'Nouvelle discussion', messages: [], campagnes: {} }
  discussions.unshift(d)
  courante = d.id
  sauver()
  rendreListe()
  rendreFil()
  $('#message').focus()
}

function rendreListe() {
  const nav = $('#discussions')
  nav.replaceChildren(...discussions.map((d) => el('div', { class: 'discussion' + (d.id === courante ? ' active' : ''), onclick: () => { courante = d.id; montrer('chat'); rendreListe(); rendreFil() } },
    el('span', {}, d.titre),
    el('button', { class: 'suppr', title: 'Supprimer', onclick: (e) => { e.stopPropagation(); if (!confirm(`Supprimer « ${d.titre} » ?`)) return; discussions = discussions.filter((x) => x.id !== d.id); if (courante === d.id) courante = discussions[0]?.id ?? null; sauver(); rendreListe(); rendreFil() } }, '×'))))
}

// ─────────────── Rendu du fil ───────────────
function rendreFil() {
  const fil = $('#fil')
  const d = conv()
  if (!d || !d.messages.length) {
    fil.replaceChildren(el('div', { class: 'vide' },
      el('h2', {}, 'Salut 👋'),
      el('p', {}, 'Je tourne sur des modèles gratuits. Discute avec moi, ou demande-moi de fabriquer quelque chose : je préparerai une tâche FreeWorker que tu pourras lancer d\'un clic.'),
      el('div', { class: 'suggestions' }, ...[
        'Explique-moi simplement ce que fait FreeWorker',
        'Crée un fichier courses.txt avec une liste de 10 ingrédients pour des crêpes',
        'Regarde ce qu\'il y a dans mon dossier Documents',
      ].map((s) => el('button', { onclick: () => { $('#message').value = s; envoyer() } }, s)))))
    return
  }
  fil.replaceChildren()
  const resultats = {}
  for (const m of d.messages) if (m.role === 'user' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_result') resultats[b.tool_use_id] = b
  for (const m of d.messages) {
    if (m.role === 'user') {
      if (typeof m.content === 'string') fil.append(el('div', { class: 'msg utilisateur' }, el('div', { class: 'bulle' }, m.content)))
      continue
    }
    fil.append(rendreAssistant(m.content, resultats))
  }
  fil.scrollTop = fil.scrollHeight
}

function rendreAssistant(blocs, resultats = {}) {
  const box = el('div', { class: 'msg assistant' }, el('div', { class: 'qui' }, 'Atelier'))
  for (const b of blocs) box.append(rendreBloc(b, resultats))
  return box
}

function rendreBloc(b, resultats = {}) {
  if (b.type === 'thinking') {
    return el('details', { class: 'reflexion' }, el('summary', {}, 'Réflexion du modèle'), el('div', {}, b.thinking ?? ''))
  }
  if (b.type === 'text') {
    const n = el('div')
    n.innerHTML = markdown(b.text ?? '')
    return n
  }
  if (b.type === 'tool_use') {
    if (b.name === 'lancer_freeworker') return carteCampagne(b, resultats[b.id])
    if (b.name === 'proposer_chantier') return carteChantier(b, resultats[b.id])
    const quoi = b.name === 'lire_fichier' ? 'Lecture de' : 'Coup d\'œil dans'
    return el('div', { class: 'outil-lecture' }, `↳ ${quoi} ${b.input?.chemin ?? ''}`)
  }
  if (b.type === 'erreur') return el('div', { class: 'erreur-msg' }, b.texte)
  return el('span')
}

// ─────────────── Carte FreeWorker ───────────────
function carteCampagne(bloc, resultat) {
  const t = $('#modele-campagne').content.firstElementChild.cloneNode(true)
  const e = bloc.input ?? {}
  $('.campagne-titre', t).textContent = e.titre ?? 'Tâche'
  $('.campagne-dossier', t).textContent = e.dossier ? `📁 ${e.dossier}` : '📁 nouveau dossier dans Documents/FreeWorker'
  $('.campagne-consigne', t).textContent = e.consigne ?? ''
  $('.campagne-juge pre', t).textContent = e.juge ?? ''
  const est = el('div', { class: 'estimation' })
  $('.campagne-actions', t).before(est)
  if (!resultat) api('/api/estimation', { ...e, parallele: 1 }).then((r) => { est.textContent = '⏱ ' + texteEstimation(r) }).catch(() => {})
  const memo = conv()?.campagnes?.[bloc.id]
  if (memo) {
    for (const tour of memo.tours ?? []) ajouterTour(t, tour)
    if (memo.fin) afficherFin(t, memo.fin)
  }
  if (!resultat && !memo?.fin) {
    // En attente de décision (ou rechargement de page en pleine attente).
    t.dataset.attente = bloc.id
  } else if (resultat && !memo) {
    $('.campagne-fin', t).textContent = String(resultat.content ?? '').slice(0, 300)
  }
  return t
}

function ajouterTour(carte, tour) {
  const li = el('li', { class: tour.reussi ? 'reussi' : '' },
    `Tour ${tour.tour} — ${tour.reussi ? 'validé par le juge ✓' : 'pas encore'} · ${tour.secondes}s${tour.quota ? ' · quota atteint, bascule' : ''}`,
    !tour.reussi && tour.juge && tour.juge !== '(le juge n\'a rien dit)' ? el('div', { class: 'detail' }, `Le juge : ${tour.juge.slice(0, 300)}`) : null)
  $('.campagne-tours', carte).append(li)
}

function afficherFin(carte, fin) {
  $('.campagne-actions', carte).replaceChildren()
  $('.campagne-fin', carte).replaceChildren(
    el('div', {}, (fin.code === 0 ? '✓ ' : '■ ') + fin.texte + (fin.secondes ? ` (${Math.round(fin.secondes / 6) / 10} min)` : '')),
    fin.dossier ? el('div', { class: 'fichiers' }, `📁 ${fin.dossier}`, fin.fichiers?.length ? el('br') : null, fin.fichiers?.length ? `Fichiers : ${fin.fichiers.join(', ')}` : null) : null)
}

// Attend la décision de l'utilisateur, puis lance et suit la campagne. Rend le texte du tool_result.
function deciderCampagne(carte, bloc) {
  return new Promise((fini) => {
    const d = conv()
    const actions = $('.campagne-actions', carte)
    const lancer = el('button', { class: 'bouton plein', onclick: async () => {
      actions.replaceChildren(el('span', { class: 'retour' }, 'Lancement…'))
      let id
      try { id = (await api('/api/campagne', bloc.input)).id } catch (e) { actions.replaceChildren(); fini({ texte: `La campagne n'a pas pu démarrer : ${e.message}`, erreur: true }); return }
      const stop = el('button', { class: 'bouton petit', onclick: () => api(`/api/campagne/${id}/stop`, {}) }, 'Arrêter')
      actions.replaceChildren(el('span', { class: 'retour' }, 'En cours… '), stop)
      const memo = (d.campagnes[bloc.id] = { tours: [] })
      const flux = new EventSource(`/api/campagne/${id}/flux`)
      flux.onmessage = (m) => {
        const ev = JSON.parse(m.data)
        if (ev.type === 'tour') { memo.tours.push(ev); ajouterTour(carte, ev); sauver() }
        if (ev.type === 'info') actions.firstChild.textContent = ev.texte.slice(0, 120) + ' '
        if (ev.type === 'fin') {
          flux.close()
          memo.fin = ev
          sauver()
          afficherFin(carte, ev)
          const derniers = memo.tours.slice(-2).map((t) => `tour ${t.tour} : ${t.reussi ? 'validé' : 'refusé'}${t.juge ? ' — juge : ' + t.juge.slice(0, 200) : ''}`).join('\n')
          fini({ texte: `Résultat FreeWorker : ${ev.texte}\nDossier : ${ev.dossier}\nFichiers : ${(ev.fichiers ?? []).join(', ') || 'aucun'}\nTours : ${memo.tours.length}\n${derniers}`, erreur: ev.code !== 0 })
        }
      }
      flux.onerror = () => { if (memo.fin) return; flux.close(); fini({ texte: 'Connexion au suivi perdue.', erreur: true }) }
    } }, 'Lancer')
    const refuser = el('button', { class: 'bouton', onclick: () => {
      actions.replaceChildren(el('span', { class: 'retour' }, 'Refusé.'))
      d.campagnes[bloc.id] = { tours: [], fin: { code: -1, texte: 'Refusé par toi.' } }
      sauver()
      fini({ texte: "L'utilisateur a refusé de lancer cette campagne. Demande-lui ce qu'il veut changer.", erreur: true })
    } }, 'Refuser')
    const enFile = el('button', { class: 'bouton', onclick: async () => {
      try {
        await api('/api/file', bloc.input)
        const f = await api('/api/file')
        const pos = f.items.filter((i) => i.etat === 'attente').length
        actions.replaceChildren(el('span', { class: 'retour' }, `Ajoutée à la file d'attente (position ${pos}) — `), el('a', { href: '#', onclick: (e) => { e.preventDefault(); montrer('file') } }, 'voir la file'))
        d.campagnes[bloc.id] = { tours: [], fin: { code: -2, texte: 'Mise en file d\'attente.' } }
        sauver()
        fini({ texte: `Campagne ajoutée à la file d'attente (position ${pos}). ${f.raison || ''} L'utilisateur suivra le résultat dans l'écran « File d'attente » ; inutile d'attendre ici.` })
      } catch (e) { actions.prepend(el('span', { class: 'retour mauvais' }, e.message + ' ')) }
    } }, 'Mettre en file (nuit)')
    actions.replaceChildren(lancer, enFile, refuser)
  })
}

// ─────────────── Envoi d'un message et boucle d'outils ───────────────
function pourApi(messages) {
  const propres = messages.map((m) => (typeof m.content === 'string' ? m : { role: m.role, content: m.content.filter((b) => b.type !== 'thinking' && b.type !== 'erreur') })).filter((m) => typeof m.content === 'string' || m.content.length)
  // Un appel d'outil resté sans réponse (page rechargée pendant l'attente) bloquerait l'API :
  // on lui donne une réponse « abandonné » juste après.
  const sortie = []
  for (let i = 0; i < propres.length; i++) {
    const m = propres[i]
    sortie.push(m)
    if (m.role !== 'assistant' || typeof m.content === 'string') continue
    const appels = m.content.filter((b) => b.type === 'tool_use')
    if (!appels.length) continue
    const suivant = propres[i + 1]
    const repondus = new Set(Array.isArray(suivant?.content) ? suivant.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id) : [])
    const manquants = appels.filter((b) => !repondus.has(b.id))
    if (!manquants.length) continue
    const res = manquants.map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'Abandonné (pas de réponse de l\'utilisateur).', is_error: true }))
    if (repondus.size) propres[i + 1] = { role: 'user', content: [...suivant.content, ...res] }
    else if (suivant?.role === 'user') propres[i + 1] = { role: 'user', content: [...res, ...(typeof suivant.content === 'string' ? [{ type: 'text', text: suivant.content }] : suivant.content)] }
    else sortie.push({ role: 'user', content: res })
  }
  return econome(sortie)
}

// Chaque message renvoie toute la conversation au fournisseur : un vieux fichier lu il y a dix
// échanges coûte ses milliers de tokens à CHAQUE nouveau message. On abrège donc les anciens
// résultats d'outils (les 4 derniers messages restent intacts, le modèle en a besoin).
function econome(messages) {
  const garde = 4
  return messages.map((m, i) => {
    if (i >= messages.length - garde || typeof m.content === 'string') return m
    return { ...m, content: m.content.map((b) => {
      if (b.type !== 'tool_result' || typeof b.content !== 'string' || b.content.length <= 1200) return b
      return { ...b, content: b.content.slice(0, 800) + `\n[… ancien résultat abrégé pour économiser des tokens (${b.content.length} caractères au départ) — relis le fichier si besoin]` }
    }) }
  })
}

async function envoyer() {
  const zone = $('#message')
  const texte = zone.value.trim()
  if (!texte || occupe) return
  if (!conv()) nouvelle()
  const d = conv()
  zone.value = ''
  ajusterSaisie()
  d.messages.push({ role: 'user', content: texte })
  if (d.titre === 'Nouvelle discussion') d.titre = texte.slice(0, 48)
  sauver(); rendreListe(); rendreFil()
  occupe = true
  $('#envoyer').disabled = true
  try {
    for (let tours = 0; tours < 12; tours++) {
      const reponse = await tourDeParole(d)
      if (!reponse) break
      const outils = reponse.filter((b) => b.type === 'tool_use')
      if (!outils.length) break
      const resultats = []
      for (const b of outils) {
        if (b.name === 'lancer_freeworker' || b.name === 'proposer_chantier') {
          const carte = [...document.querySelectorAll('.campagne')].find((c) => c.dataset.attente === b.id)
          const r = await (b.name === 'proposer_chantier' ? deciderChantier : deciderCampagne)(carte, b)
          resultats.push({ type: 'tool_result', tool_use_id: b.id, content: r.texte, is_error: r.erreur || undefined })
        } else {
          let r
          try { r = await api('/api/outil', { nom: b.name, entree: b.input }) } catch (e) { r = { erreur: e.message } }
          resultats.push({ type: 'tool_result', tool_use_id: b.id, content: r.erreur ? `Erreur : ${r.erreur}` : r.resultat, is_error: r.erreur ? true : undefined })
        }
      }
      d.messages.push({ role: 'user', content: resultats })
      sauver()
    }
  } finally {
    occupe = false
    $('#envoyer').disabled = false
    rafraichirEtat()
  }
}

// Un appel au modèle, affiché en direct. Rend les blocs de la réponse (ou null en cas d'erreur).
async function tourDeParole(d) {
  const fil = $('#fil')
  const box = el('div', { class: 'msg assistant' }, el('div', { class: 'qui' }, 'Atelier'))
  const attente = el('div', { class: 'curseur' })
  box.append(attente)
  fil.append(box)
  fil.scrollTop = fil.scrollHeight
  let r
  try {
    r = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modele: $('#modele').value, messages: pourApi(d.messages) }) })
  } catch (e) { r = { ok: false, json: async () => ({ erreur: e.message }) } }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}))
    attente.remove()
    const msg = { type: 'erreur', texte: `Le modèle n'a pas répondu : ${j.erreur ?? 'erreur inconnue'}. Essaie un autre cerveau en haut, ou ajoute un compte gratuit.` }
    box.append(rendreBloc(msg))
    return null
  }
  const blocs = []
  const noeuds = []
  const lecteur = r.body.getReader()
  const dec = new TextDecoder()
  let reste = ''
  let erreurFlux = null
  const majBloc = (i) => {
    const n = rendreBloc(blocs[i])
    if (blocs[i].type === 'text') n.classList.add('curseur')
    if (noeuds[i]) noeuds[i].replaceWith(n); else box.insertBefore(n, attente)
    noeuds[i] = n
    const bas = fil.scrollHeight - fil.scrollTop - fil.clientHeight < 120
    if (bas) fil.scrollTop = fil.scrollHeight
  }
  let dernierRendu = 0
  for (;;) {
    const { value, done } = await lecteur.read()
    if (done) break
    const lignes = (reste + dec.decode(value, { stream: true })).split('\n')
    reste = lignes.pop()
    for (const l of lignes) {
      if (!l.startsWith('data:')) continue
      let ev
      try { ev = JSON.parse(l.slice(5)) } catch { continue }
      if (ev.type === 'content_block_start') {
        const b = { ...ev.content_block }
        if (b.type === 'tool_use') { b._json = ''; b.input = {} }
        if (b.type === 'text') b.text = b.text ?? ''
        if (b.type === 'thinking') b.thinking = b.thinking ?? ''
        blocs[ev.index] = b
        majBloc(ev.index)
      } else if (ev.type === 'content_block_delta') {
        const b = blocs[ev.index]
        if (!b) continue
        if (ev.delta.type === 'text_delta') b.text += ev.delta.text
        else if (ev.delta.type === 'thinking_delta') b.thinking += ev.delta.thinking
        else if (ev.delta.type === 'input_json_delta') b._json += ev.delta.partial_json
        if (Date.now() - dernierRendu > 60) { dernierRendu = Date.now(); majBloc(ev.index) }
      } else if (ev.type === 'content_block_stop') {
        const b = blocs[ev.index]
        if (b?.type === 'tool_use') { try { b.input = JSON.parse(b._json || '{}') } catch { b.input = {} } delete b._json }
        if (b) majBloc(ev.index)
      } else if (ev.type === 'error') {
        erreurFlux = ev.error?.message ?? 'erreur du fournisseur'
      }
    }
  }
  attente.remove()
  const propres = blocs.filter(Boolean).map((b) => { const c = { ...b }; delete c._json; return c })
  for (const n of noeuds) n?.classList.remove('curseur')
  if (erreurFlux) {
    box.append(rendreBloc({ type: 'erreur', texte: `Interruption : ${erreurFlux}` }))
  }
  if (!propres.some((b) => b.type === 'text' || b.type === 'tool_use')) {
    if (!erreurFlux) box.append(rendreBloc({ type: 'erreur', texte: 'Le modèle n\'a rien répondu. Réessaie, ou choisis un autre cerveau en haut.' }))
    if (!propres.length) return null
  }
  d.messages.push({ role: 'assistant', content: propres })
  sauver()
  // Les cartes FreeWorker de ce tour attendent une décision : on les marque.
  for (const b of propres) if (b.type === 'tool_use' && (b.name === 'lancer_freeworker' || b.name === 'proposer_chantier')) {
    const i = blocs.indexOf(blocs.find((x) => x?.id === b.id))
    if (noeuds[i]) noeuds[i].dataset.attente = b.id
  }
  return propres
}

// ─────────────── Saisie ───────────────
function ajusterSaisie() {
  const z = $('#message')
  z.style.height = 'auto'
  z.style.height = Math.min(z.scrollHeight, 220) + 'px'
}
$('#message').addEventListener('input', ajusterSaisie)
$('#message').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); envoyer() } })
$('#saisie').addEventListener('submit', (e) => { e.preventDefault(); envoyer() })
$('#nouvelle').addEventListener('click', () => { montrer('chat'); nouvelle() })
$('#vers-comptes').addEventListener('click', () => montrer('comptes'))
$('#vers-file').addEventListener('click', () => montrer('file'))
$('#retour-chat-2').addEventListener('click', () => montrer('chat'))
$('#retour-chat').addEventListener('click', () => montrer('chat'))

function montrer(v) {
  $('#vue-chat').classList.toggle('cache', v !== 'chat')
  $('#vue-comptes').classList.toggle('cache', v !== 'comptes')
  $('#vue-file').classList.toggle('cache', v !== 'file')
  if (v === 'comptes') rafraichirEtat(true)
  if (v === 'file') rafraichirFile(true)
}

// ─────────────── État : comptes, jauges, chaîne ───────────────
let etat = null
const NON_CHAT = /embed|safety|guard|pii|translate|calibration|decider|rerank|reward|ocr|parse|tts|asr|whisper|riva|content-safety|topic-control|vl-|omni|bolt/i
// OpenRouter : seuls les modèles « :free » sont gratuits (les autres échouent avec une clé à 0 $).
// OpenCode Go est un abonnement payant.
const modelesChat = () => (etat?.modeles ?? []).filter((m) => !NON_CHAT.test(m) && !/^ollama\/mistral/.test(m)
  && !(m.startsWith('open_router/') && !m.endsWith(':free')) && !m.startsWith('opencode_go/'))

function remplirModeles() {
  const sel = $('#modele')
  const avant = sel.value || localStorage.getItem('atelier.modele') || 'claude-opus-5'
  const groupes = {}
  for (const m of modelesChat()) (groupes[m.split('/')[0]] ??= []).push(m)
  sel.replaceChildren(
    el('option', { value: 'claude-opus-5' }, 'Automatique — chaîne gratuite (conseillé)'),
    ...Object.entries(groupes).map(([g, ms]) => el('optgroup', { label: nomFournisseur(g) }, ...ms.map((m) => el('option', { value: m }, m.split('/').slice(1).join('/'))))))
  sel.value = [...sel.options].some((o) => o.value === avant) ? avant : 'claude-opus-5'
}
$('#modele').addEventListener('change', (e) => localStorage.setItem('atelier.modele', e.target.value))

function nomFournisseur(id) {
  if (id === 'ollama') return 'Ton Mac (Ollama)'
  return etat?.fournisseurs.find((f) => f.id === id)?.nom ?? id
}

const LIBELLE_SANTE = { ok: 'Répond', calme: 'Prêt', sature: 'Saturé', erreur: 'Erreur' }
// Messages de retour (test, ajout de clé) gardés à travers les rafraîchissements de la page.
const retours = {}
function dire(id, texte, mauvais = false) {
  retours[id] = { texte, mauvais }
  const n = document.querySelector(`.compte[data-id="${id}"] .retour`)
  if (n) { n.textContent = texte; n.className = 'retour' + (mauvais ? ' mauvais' : '') }
}

function jauge(f) {
  const total = (f.tokens?.entree ?? 0) + (f.tokens?.sortie ?? 0)
  if (f.openrouter?.limite) {
    const reste = f.openrouter.reste ?? 0
    const pc = Math.max(0, Math.min(100, (reste / f.openrouter.limite) * 100))
    return { pc, texte: `Crédit restant : ${reste.toFixed(2)} / ${f.openrouter.limite} $`, avecLimite: true }
  }
  const auto = plafondAuto(f.id)
  if (!f.limite && auto) {
    if (auto.bloque) return { pc: 0, texte: `Plafond atteint sur ${nomCourt(auto.modele)} — repart ${auto.bloque}`, avecLimite: true }
    const pc = Math.max(0, 100 - (auto.consomme / auto.plafond) * 100)
    return { pc, texte: `Reste ≈ ${fmt(Math.max(0, auto.plafond - auto.consomme))} sur ${fmt(auto.plafond)} par jour (${nomCourt(auto.modele)}, plafond détecté)`, avecLimite: true }
  }
  if (f.limite) {
    const pc = Math.max(0, 100 - (total / f.limite) * 100)
    return { pc, texte: `Reste ≈ ${fmt(Math.max(0, f.limite - total))} tokens sur ${fmt(f.limite)} aujourd'hui`, avecLimite: true }
  }
  return { pc: total ? 100 : 0, texte: total ? `${fmt(total)} tokens aujourd'hui · pas de limite connue` : 'Pas encore utilisé aujourd\'hui', avecLimite: false }
}

function carteCompte(f, local = false) {
  const etatTxt = !f.configure ? (local ? 'Ollama est fermé' : 'Pas connecté') : (LIBELLE_SANTE[f.sante] ?? 'Prêt')
  const point = !f.configure ? '' : f.sante
  const j = jauge(f)
  const total = (f.tokens?.entree ?? 0) + (f.tokens?.sortie ?? 0)
  const carte = el('div', { class: 'compte' + (f.configure ? ' actif' : '') + (f.payant ? ' payant' : ''), 'data-id': f.id },
    el('div', { class: 'compte-tete' },
      f.logo ? el('img', { src: f.logo, alt: '' }) : null,
      el('b', {}, local ? 'Ton Mac — Ollama' : f.nom), f.payant ? el('span', { class: 'pastille' }, 'demande une carte') : null,
      el('span', { class: 'etiquette' }, el('i', { class: 'point ' + point }), etatTxt + (f.nbCles > 1 ? ` · ${f.nbCles} clés` : ''))),
    el('div', { class: 'aide' }, f.aide, f.configure && f.raison && f.sante !== 'ok' ? el('div', { class: 'souci' }, f.raison) : null))
  if (f.configure || local) {
    carte.append(
      el('div', { class: 'jauge' + (j.avecLimite ? '' : ' sans-limite') }, el('i', { style: `width:${j.pc}%` })),
      el('div', { class: 'chiffres' }, el('span', {}, j.texte)),
      el('div', { class: 'chiffres' },
        el('span', {}, 'Requêtes aujourd\'hui : ', el('b', {}, String(f.requetesJour))),
        el('span', {}, 'Tokens comptés : ', el('b', {}, fmt(total)))))
  }
  if (local) return carte
  const retour = el('div', { class: 'retour' + (retours[f.id]?.mauvais ? ' mauvais' : '') }, retours[f.id]?.texte ?? '')
  if (!f.configure) {
    const champ = el('input', { type: 'password', placeholder: 'Colle ta clé ici', autocomplete: 'off', spellcheck: 'false' })
    const bouton = el('button', { class: 'bouton plein', onclick: () => ajouter(f, champ, bouton) }, 'Ajouter')
    carte.append(
      el('ol', { class: 'etapes' },
        el('li', {}, el('a', { href: f.lien, target: '_blank', rel: 'noopener' }, 'Ouvre la page du fournisseur ↗'), ' et crée un compte gratuit'),
        el('li', {}, 'Crée une clé API et copie-la'),
        el('li', {}, 'Colle-la ici')),
      el('div', { class: 'ligne' }, champ, bouton), retour)
  } else {
    const limite = el('input', { type: 'number', min: '0', step: '10000', placeholder: 'ex. 500000', value: f.limite ?? '' })
    limite.addEventListener('change', async () => { await api('/api/limite', { fournisseur: f.id, limite: Number(limite.value) || null }); rafraichirEtat(true) })
    const tester = el('button', { class: 'bouton petit', onclick: async () => {
      tester.disabled = true; dire(f.id, 'Test en cours…')
      try { afficherTest(f.id, await api(`/api/tester/${f.id}`, {})) } catch (e) { dire(f.id, e.message, true) }
      tester.disabled = false
    } }, 'Tester')
    const plus = el('button', { class: 'bouton petit', onclick: () => {
      const champ = el('input', { type: 'password', placeholder: 'Autre clé (autre compte)', autocomplete: 'off' })
      const ok = el('button', { class: 'bouton petit plein', onclick: () => ajouter(f, champ, ok) }, 'Ajouter')
      plus.replaceWith(el('div', { class: 'ligne' }, champ, ok))
    } }, '+ Autre clé')
    carte.append(
      el('div', { class: 'ligne' }, el('span', { class: 'etiquette', style: 'white-space:nowrap' }, 'Ma limite par jour (tokens)'), limite),
      el('div', { class: 'ligne' }, tester, plus, f.action ? el('a', { href: f.action.lien, target: '_blank', rel: 'noopener' }, f.action.texte) : null), retour)
  }
  return carte
}

function afficherTest(id, r) {
  const ok = r?.ok ?? r?.success ?? r?.status === 'ok'
  const detail = r?.message ?? r?.detail ?? (r?.models ? `${r.models.length} modèles disponibles` : '')
  dire(id, ok === false ? `Échec du test : ${detail || 'clé refusée ?'}` : `✓ Ça marche${detail ? ' — ' + detail : ''}`, ok === false)
}

async function ajouter(f, champ, bouton) {
  const cle = champ.value.trim()
  if (!cle) return
  bouton.disabled = true
  dire(f.id, 'Enregistrement et test de la clé…')
  try {
    const r = await api('/api/cle', { fournisseur: f.id, cle })
    champ.value = ''
    afficherTest(f.id, r.test)
    await rafraichirEtat(true)
  } catch (e) {
    dire(f.id, e.message, true)
  }
  bouton.disabled = false
}

function editeurChaine() {
  const c = etat.chaine
  const boite = el('div', { class: 'chaine' })
  const secours = [...c.secours]
  let principal = c.principal
  let secondaire = c.secondaire
  const choix = (valeur, onchange) => {
    const s = el('select', { onchange: (e) => onchange(e.target.value) }, ...modelesChat().filter((m) => !m.startsWith('ollama/')).map((m) => el('option', { value: m, selected: m === valeur }, m)))
    if (valeur && ![...s.options].some((o) => o.value === valeur)) s.prepend(el('option', { value: valeur, selected: true }, valeur))
    return s
  }
  const enregistrer = el('button', { class: 'bouton plein', onclick: async () => {
    enregistrer.disabled = true
    try { await api('/api/chaine', { principal, secondaire, secours }); info.textContent = 'Enregistré ✓' ; await rafraichirEtat() } catch (e) { info.textContent = e.message }
    enregistrer.disabled = false
  } }, 'Enregistrer l\'ordre')
  const info = el('span', { class: 'retour' })
  const dessiner = () => {
    let n = 0
    const lignes = [
      el('div', { class: 'maillon' }, el('span', { class: 'num' }, ++n), el('span', { class: 'role' }, 'Principal'), choix(principal, (v) => { principal = v }), el('span')),
      ...secours.map((m, i) => el('div', { class: 'maillon' }, el('span', { class: 'num' }, ++n), el('span', { class: 'role' }, 'Secours'), el('span', { class: 'modele-nom', title: m }, m),
        el('span', { class: 'actions' },
          el('button', { class: 'bouton petit', disabled: i === 0, onclick: () => { [secours[i - 1], secours[i]] = [secours[i], secours[i - 1]]; dessiner() } }, '↑'),
          el('button', { class: 'bouton petit', disabled: i === secours.length - 1, onclick: () => { [secours[i + 1], secours[i]] = [secours[i], secours[i + 1]]; dessiner() } }, '↓'),
          el('button', { class: 'bouton petit', onclick: () => { secours.splice(i, 1); dessiner() } }, 'Retirer')))),
      el('div', { class: 'maillon' }, el('span', { class: 'num' }, '·'), el('span', { class: 'role' }, 'Gros modèle (FreeWorker)'), choix(secondaire, (v) => { secondaire = v }), el('span')),
      el('div', { class: 'maillon' }, el('span', { class: 'num' }, '·'), el('span', { class: 'role' }, 'Dernier recours'), el('span', { class: 'modele-nom' }, `${c.local ?? '—'} (ton Mac)`), el('span')),
    ]
    const ajout = el('select', {}, el('option', { value: '' }, 'Ajouter un modèle de secours…'),
      ...modelesChat().filter((m) => !m.startsWith('ollama/') && m !== principal && !secours.includes(m)).map((m) => el('option', { value: m }, m)))
    ajout.addEventListener('change', () => { if (ajout.value) { secours.push(ajout.value); dessiner() } })
    boite.replaceChildren(
      el('p', { class: 'intro' }, 'Le chat et FreeWorker utilisent d\'abord le principal. S\'il sature ou plante, le proxy essaie les secours dans l\'ordre. Astuce : mets un modèle de chaque compte différent, pour ne pas dépendre d\'un seul quota.'),
      ...lignes, el('div', { class: 'ajout-maillon' }, ajout), el('div', { class: 'ligne' }, enregistrer, info))
  }
  dessiner()
  return boite
}

const nomCourt = (m) => String(m).split('/').pop().replace(/:latest$/, '')
const quandRepart = (t) => {
  const d = new Date(t)
  const auj = new Date().toDateString() === d.toDateString()
  return (auj ? 'à ' : 'demain à ') + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

// Plafond par jour détecté pour un modèle (ou, pour une carte de fournisseur, celui de ses
// modèles le plus près d'être épuisé).
function infoPlafond(p) {
  if (!p) return null
  if (p.bloqueJusqua && p.bloqueJusqua > Date.now()) return { modele: p.modele, bloque: quandRepart(p.bloqueJusqua) }
  const j = p.parJour
  if (!j || j.desLePremierCoup || !j.tokens) return null
  return { modele: p.modele, plafond: j.tokens, consomme: j.consommeDepuisRemise ?? 0 }
}
function plafondAuto(fournisseur) {
  const infos = Object.values(etat?.plafonds ?? {}).filter((p) => p.fournisseur === fournisseur).map(infoPlafond).filter(Boolean)
  return infos.find((i) => i.bloque) ?? infos.sort((a, b) => (a.plafond - a.consomme) - (b.plafond - b.consomme))[0] ?? null
}
function textePlafond(p) {
  if (!p) return '—'
  const morceaux = []
  if (p.parJour) morceaux.push(p.parJour.desLePremierCoup ? 'saturé dès la 1re requête' : `≈ ${fmt(p.parJour.tokens)}/jour${p.parJour.sur === 'estimation' ? ' (estim.)' : ''}`)
  if (p.parMinute) morceaux.push(p.parMinute.tokens ? `≈ ${fmt(p.parMinute.tokens)}/min` : `${p.parMinute.requetes} req./min`)
  if (p.parRequete) morceaux.push(`refuse les grosses requêtes${p.parRequete.refuseAuDela ? ` (> ${fmt(p.parRequete.refuseAuDela)})` : ''}`)
  return morceaux.join(' · ') || 'saturé (type inconnu)'
}

function tableConsommation() {
  const lignes = [...(etat.consommation ?? [])]
  // Un modèle qui a saturé sans rien consommer via l'Atelier apparaît quand même.
  for (const p of Object.values(etat.plafonds ?? {}))
    if (!lignes.some((l) => l.fournisseur === p.fournisseur && l.modele === p.modele)) lignes.push({ fournisseur: p.fournisseur, modele: p.modele, aujourdhui: 0, semaine: 0, total: 0, requetes: 0 })
  if (!lignes.length) return el('p', { class: 'retour' }, 'Rien de compté pour l\'instant. Ça se remplit dès qu\'une discussion ou une campagne passe par l\'Atelier.')
  const max = Math.max(...lignes.map((l) => l.semaine), 1)
  return el('div', { class: 'conso' },
    el('div', { class: 'conso-ligne tete' }, el('span', {}, 'Modèle'), el('span', {}, '7 derniers jours'), el('span', {}, 'Aujourd\'hui'), el('span', {}, 'Depuis le début'), el('span', {}, 'Plafond détecté'), el('span', {}, 'Reste')),
    ...lignes.map((l) => {
      const p = etat.plafonds?.[`${l.fournisseur}/${l.modele}`]
      const i = infoPlafond(p)
      const reste = !i ? el('span', {}, '—')
        : i.bloque ? el('span', { class: 'epuise' }, `épuisé, repart ${i.bloque}`)
        : el('span', { class: 'conso-reste' }, el('span', { class: 'jauge' }, el('i', { style: `width:${Math.max(0, 100 - (i.consomme / i.plafond) * 100)}%` })), fmt(Math.max(0, i.plafond - i.consomme)))
      return el('div', { class: 'conso-ligne' },
        el('span', { class: 'conso-nom', title: `${l.fournisseur}/${l.modele}` }, el('b', {}, nomCourt(l.modele)), el('small', {}, nomFournisseur(l.fournisseur))),
        el('span', { class: 'conso-barre' }, el('i', { style: `width:${(l.semaine / max) * 100}%` }), el('em', {}, fmt(l.semaine))),
        el('span', {}, fmt(l.aujourdhui)),
        el('span', {}, `${fmt(l.total)} · ${l.requetes} req.`),
        el('span', { title: p ? `Vu saturer ${p.observations?.length ?? 0} fois · ${(p.observations ?? []).at(-1)?.raison ?? ''}` : 'Pas encore saturé : plafond pas encore mesuré' }, textePlafond(p)),
        reste)
    }))
}

const ISSUES = { 0: '✓ réussie', 1: 'tours épuisés', 2: 'escaladée', 3: 'juge modifié', 4: 'tournait en rond', 5: 'hors périmètre', 6: 'aucun modèle dispo', 7: 'juge muet', 8: 'hors périmètre' }
function listeBilans() {
  const cs = etat.campagnes ?? []
  if (!cs.length) return el('p', { class: 'retour' }, 'Aucune campagne comptée pour l\'instant.')
  return el('div', { class: 'bilans' }, ...cs.map((c) => {
    const mods = Object.entries(c.modeles ?? {}).sort((a, b) => (b[1].entree + b[1].sortie) - (a[1].entree + a[1].sortie))
    const total = mods.reduce((n, [, t]) => n + t.entree + t.sortie, 0)
    const nbReq = mods.reduce((n, [, t]) => n + t.requetes, 0)
    const parReq = nbReq ? total / nbReq : 0
    const duree = c.secondes ?? Math.round((c.dernier - c.debut) / 1000)
    const quand = new Date(c.debut).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    return el('div', { class: 'bilan' },
      el('div', { class: 'bilan-tete' },
        el('b', { title: c.tag }, c.titre),
        el('span', { class: 'pastille' }, c.source === 'atelier' ? 'lancée ici' : 'lancée par Claude'),
        el('span', { class: 'retour' }, `${quand} · ${duree >= 60 ? Math.round(duree / 60) + ' min' : duree + ' s'}${c.code != null ? ' · ' + (ISSUES[c.code] ?? 'code ' + c.code) : ''}`),
        el('span', { class: 'bilan-total' }, `${fmt(total)} tokens`, nbReq ? el('small', {}, ` · ≈ ${fmt(parReq)} par requête`) : null)),
      parReq > 40_000 ? el('div', { class: 'souci' }, `Chaque requête renvoie ≈ ${fmt(parReq)} tokens de contexte : le travailleur traîne de longues sorties (compilation, logs, gros fichiers). Les nouvelles campagnes sont en mode économe (contexte résumé vers 60 k, sorties filtrées) ; découper la tâche en étapes plus courtes aide aussi.`) : null,
      el('div', { class: 'bilan-modeles' }, ...mods.map(([m, t]) =>
        el('span', { class: 'puce', title: m }, nomCourt(m), ' ', el('b', {}, fmt(t.entree + t.sortie)), ` · ${t.requetes} req.`))))
  }))
}

function rendreComptes() {
  $('#carte-locale').replaceChildren(carteCompte(etat.local, true))
  $('#consommation').replaceChildren(tableConsommation())
  $('#bilans').replaceChildren(listeBilans())
  // Les vrais gratuits d'abord (connectés en tête), les « carte ou payant » tout à la fin.
  const tries = [...etat.fournisseurs].sort((a, b) => (a.payant - b.payant) || (b.configure - a.configure))
  $('#cartes').replaceChildren(...tries.map((f) => carteCompte(f)))
  $('#editeur-chaine').replaceChildren(editeurChaine())
}

function rendreMiniJauges() {
  const actifs = [...etat.fournisseurs.filter((f) => f.configure), ...(etat.local.configure ? [{ ...etat.local, nom: 'Ton Mac' }] : [])]
  $('#mini-jauges').replaceChildren(...actifs.map((f) => {
    const j = jauge(f)
    return el('div', { class: 'mini', title: j.texte },
      el('i', { class: 'point ' + f.sante }), el('span', {}, f.nom), el('span', {}, fmt((f.tokens?.entree ?? 0) + (f.tokens?.sortie ?? 0))),
      el('div', { class: 'barre-mini' }, el('i', { style: `width:${j.avecLimite ? j.pc : (j.pc ? 100 : 0)}%;${j.avecLimite ? '' : 'opacity:.35'}` })))
  }))
  const nb = etat.fournisseurs.filter((f) => f.configure).length
  $('#pied-etat').textContent = etat.fcc ? `${nb} compte${nb > 1 ? 's' : ''} gratuit${nb > 1 ? 's' : ''} · tokens du jour` : ''
  $('#alerte-haut').textContent = !etat.fcc ? '⚠ Le proxy « Free Claude Code » est fermé : ouvre l\'app.' : ''
}

async function rafraichirEtat(redessiner = false) {
  try {
    etat = await api('/api/etat')
  } catch (e) {
    $('#alerte-haut').textContent = '⚠ Atelier injoignable'
    return
  }
  remplirModeles()
  rendreMiniJauges()
  // La page Comptes ne se redessine que sur une action (sinon on effacerait une saisie ou un
  // ordre de passage pas encore enregistré) ; les mini-jauges, elles, suivent en continu.
  const surComptes = !$('#vue-comptes').classList.contains('cache')
  if (surComptes && (redessiner || !$('#cartes').children.length)) { rendreComptes(); rendreClassement() }
  else if (surComptes) { // pas de saisie dans ces deux blocs : ils suivent en continu
    $('#consommation').replaceChildren(tableConsommation())
    $('#bilans').replaceChildren(listeBilans())
  }
}

// ─────────────── Démarrage ───────────────
rendreListe()
rendreFil()
synchroniser()
window.addEventListener('focus', synchroniser)
rafraichirEtat()
setInterval(rafraichirEtat, 15_000)

// Une seule fenêtre : la dernière ouverte demande aux autres de se fermer.
const fenetres = new BroadcastChannel('atelier-fenetres')
fenetres.onmessage = () => {
  window.close()
  setTimeout(() => location.replace('about:blank'), 500) // Chrome refuse parfois de fermer un onglet ouvert à la main : il se vide
}
fenetres.postMessage('ouverte')
$('#message').focus()

// ─────────────── File d'attente ───────────────
let file = null
const ETATS_FILE = { attente: 'En attente', en_cours: 'En cours', finie: '✓ Réussie', echouee: 'Échouée', annulee: 'Retirée' }
const quand = (t) => t ? new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

function reglagesFile() {
  const r = file.reglages
  const envoyerR = async (modif) => { file = await api('/api/file/reglages', modif); rendreFile() }
  const debut = el('input', { type: 'time', value: r.debut, onchange: (e) => envoyerR({ debut: e.target.value }) })
  const fin = el('input', { type: 'time', value: r.fin, onchange: (e) => envoyerR({ fin: e.target.value }) })
  return el('div', { class: 'file-reglages' },
    el('div', { class: 'ligne' },
      el('label', { class: 'choix' }, el('input', { type: 'radio', name: 'mode', checked: r.mode === 'nuit', onchange: () => envoyerR({ mode: 'nuit' }) }), ' La nuit seulement, de ', debut, ' à ', fin),
      el('label', { class: 'choix' }, el('input', { type: 'radio', name: 'mode', checked: r.mode === 'tout_de_suite', onchange: () => envoyerR({ mode: 'tout_de_suite' }) }), ' Tout de suite')),
    el('div', { class: 'ligne' },
      el('label', { class: 'choix' }, 'En même temps : ',
        el('select', { onchange: (e) => envoyerR({ parallele: Number(e.target.value) }) }, ...[1, 2, 3, 4, 5, 6].map((n) => el('option', { value: n, selected: n === (r.parallele ?? 1) }, String(n)))),
        ' campagnes, chacune sur un fournisseur gratuit différent')),
    file.estimation ? el('div', { class: 'estimation' }, `⏱ Reste à faire : ${texteEstimation(file.estimation)}`) : null,
    el('div', { class: 'ligne' },
      el('button', { class: 'bouton' + (r.pause ? ' plein' : ''), onclick: () => envoyerR({ pause: !r.pause }) }, r.pause ? '▶ Reprendre la file' : '⏸ Mettre en pause'),
      el('span', { class: 'retour' }, file.raison || ''),
      file.eveille ? el('span', { class: 'pastille' }, 'Mac maintenu éveillé') : null))
}

function ligneFile(i) {
  const act = async (quoi) => { file = await api(`/api/file/${i.id}/${quoi}`, {}); rendreFile() }
  const b = i.bilan
  const tokens = b ? Object.values(b.modeles ?? {}).reduce((n, t) => n + t.entree + t.sortie, 0) : 0
  const details = [
    i.existant ? 'projet existant' : 'nouvelle campagne',
    i.etat === 'en_cours' && i.debut ? `lancée à ${quand(i.debut)}` : '',
    i.fin ? `finie le ${quand(i.fin)}` : '',
    i.secondes ? (i.secondes >= 60 ? `${Math.round(i.secondes / 60)} min` : `${i.secondes} s`) : '',
    tokens ? `${fmt(tokens)} tokens` : '',
    i.essais > 1 ? `${i.essais} essais` : '',
    i.voie ? `sur ${nomVoie(i.voie)}` : '',
    i.immediat && i.etat === 'attente' ? 'part dès qu\'une place se libère' : '',
  ].filter(Boolean).join(' · ')
  return el('div', { class: 'item-file etat-' + i.etat },
    el('div', { class: 'bilan-tete' },
      i.chantierTitre ? el('span', { class: 'pastille' }, i.chantierTitre) : null,
      el('b', { title: i.dossier ?? '' }, i.titre || '(sans titre)'),
      el('span', { class: 'pastille' }, ETATS_FILE[i.etat] ?? i.etat),
      el('span', { class: 'retour' }, details),
      el('span', { class: 'actions' },
        i.etat === 'attente' ? el('button', { class: 'bouton petit', onclick: () => act('monter') }, '↑') : null,
        i.etat === 'echouee' || i.etat === 'annulee' ? el('button', { class: 'bouton petit', onclick: () => act('relancer') }, 'Remettre en file') : null,
        el('button', { class: 'bouton petit', onclick: () => act('retirer') }, i.etat === 'en_cours' ? 'Arrêter' : 'Retirer'))),
    i.dossier ? el('div', { class: 'campagne-dossier' }, i.dossier) : null,
    i.consigne ? el('div', { class: 'aide' }, i.consigne) : null,
    i.note || i.message ? el('div', { class: 'retour' }, [i.message, i.note].filter(Boolean).join(' ')) : null)
}

function ajoutFile() {
  const chemin = el('textarea', { rows: 3, placeholder: 'ex. ~/Desktop/Strata\nPlusieurs dossiers (un par ligne) = un chantier en parallèle, ex. les modules de ~/Desktop/Strata-lab', spellcheck: 'false' })
  const maintenant = el('input', { type: 'checkbox' })
  const info = el('span', { class: 'retour' })
  const bouton = el('button', { class: 'bouton plein', onclick: async () => {
    if (!chemin.value.trim()) return
    bouton.disabled = true
    const dossiers = chemin.value.split('\n').map((x) => x.trim()).filter(Boolean)
    try { await api('/api/file', { dossiers, immediat: maintenant.checked }); chemin.value = ''; info.textContent = `Ajouté ✓ (${dossiers.length})`; info.className = 'retour'; await rafraichirFile(true) }
    catch (e) { info.textContent = e.message; info.className = 'retour mauvais' }
    bouton.disabled = false
  } }, 'Mettre en file')
  return el('div', {}, el('p', { class: 'intro' }, 'Pour un chantier préparé ailleurs (par Claude par exemple) : colle le chemin du dossier. Les nouvelles campagnes du chat ont, elles, un bouton « Mettre en file (nuit) ».'), el('div', { class: 'ligne' }, chemin), el('div', { class: 'ligne' }, el('label', { class: 'choix' }, maintenant, ' Lancer sans attendre la nuit'), bouton), info)
}

function rendreFile() {
  if (!file) return
  const attente = file.items.filter((i) => i.etat === 'attente' || i.etat === 'en_cours').length
  $('#compte-file').textContent = attente ? `(${attente})` : ''
  if ($('#vue-file').classList.contains('cache')) return
  $('#file-reglages').replaceChildren(reglagesFile())
  $('#file-liste').replaceChildren(...(file.items.length ? file.items.map(ligneFile) : [el('p', { class: 'retour' }, 'Rien en file pour l\'instant.')]))
  if (!$('#file-ajout').children.length) $('#file-ajout').replaceChildren(ajoutFile())
}

async function rafraichirFile() {
  try { file = await api('/api/file') } catch { return }
  rendreFile()
}
rafraichirFile()
setInterval(rafraichirFile, 10_000)

// ─────────────── Estimation de durée ───────────────
function duree(sec) {
  if (sec == null) return '?'
  if (sec < 90) return `${Math.max(1, Math.round(sec / 10) * 10)} s`
  const m = Math.round(sec / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = Math.round((m % 60) / 5) * 5
  return r ? `${h} h ${String(r).padStart(2, '0')}` : `${h} h`
}
function texteEstimation(e) {
  if (!e) return ''
  const n = (e.base?.leger ?? 0) + (e.base?.lourd ?? 0)
  const parts = [`≈ ${duree(e.secondes)}`, `entre ${duree(e.min)} et ${duree(e.max)}`]
  if (e.parallele > 1 && e.seul > e.secondes * 1.2) parts.push(`${e.parallele} en même temps (seul : ${duree(e.seul)})`)
  parts.push(e.base?.fiable ? `d'après ${n} campagne${n > 1 ? 's' : ''} sur ce Mac` : `estimation grossière (${n} campagne${n > 1 ? 's' : ''} d'historique de ce genre)`)
  if (e.tauxReussite != null && n >= 3) parts.push(`${Math.round(e.tauxReussite * 100)} % réussissent`)
  return parts.join(' · ')
}
const nomVoie = (v) => v ? `${({ nvidia_nim: 'NVIDIA', kilo: 'Kilo', gemini: 'Gemini', open_router: 'OpenRouter', groq: 'Groq', ollama: 'ton Mac', zai_api: 'Z.ai', vercel: 'Vercel', cohere: 'Cohere' })[v.split('/')[0]] ?? v.split('/')[0]} · ${v.split('/').slice(1).join('/').replace(/^nvidia\//, '').replace(/^models\//, '').slice(0, 34)}` : ''

// ─────────────── Chantier fragmenté (parallèle) ───────────────
function carteChantier(bloc, resultat) {
  const e = bloc.input ?? {}
  const frags = Array.isArray(e.fragments) ? e.fragments : []
  const est = el('div', { class: 'estimation' }, 'Estimation…')
  const suivi = el('div', { class: 'chantier-suivi' })
  const t = el('div', { class: 'campagne chantier' },
    el('div', { class: 'campagne-tete' }, el('span', { class: 'pastille' }, `Chantier · ${frags.length} fragments en parallèle`), ' ', el('b', {}, e.titre ?? 'Chantier')),
    el('div', { class: 'campagne-dossier' }, e.dossier ? `📁 ${e.dossier}` : '📁 nouveau dossier dans Documents/FreeWorker (un sous-dossier par fragment)'),
    el('ol', { class: 'fragments' }, ...frags.map((f) => el('li', {},
      el('b', {}, f.titre ?? 'Fragment'), ' — ', el('span', { class: 'aide' }, String(f.consigne ?? '').slice(0, 220)),
      el('details', { class: 'campagne-juge' }, el('summary', {}, 'Juge'), el('pre', {}, f.juge ?? ''))))),
    est,
    el('div', { class: 'campagne-actions' }),
    suivi,
    el('div', { class: 'campagne-fin' }))
  api('/api/file').then((f) => api('/api/estimation', { fragments: frags, parallele: f.reglages.parallele }))
    .then((r) => { est.textContent = '⏱ ' + texteEstimation(r) }).catch(() => { est.textContent = '' })
  const memo = conv()?.campagnes?.[bloc.id]
  if (memo?.chantier) suivreChantier(t, memo.chantier, memo.debut)
  if (memo?.fin) $('.campagne-fin', t).textContent = memo.fin.texte
  if (!resultat && !memo?.fin && !memo?.chantier) t.dataset.attente = bloc.id
  else if (resultat && !memo) $('.campagne-fin', t).textContent = String(resultat.content ?? '').slice(0, 300)
  return t
}

const ETATS_COURTS = { attente: '… en attente', en_cours: '▶ en cours', finie: '✓ réussi', echouee: '✗ échoué', annulee: '■ retiré' }
// Suit les fragments d'un chantier dans la file ; appelle fin(items) quand plus rien ne tourne.
function suivreChantier(carte, chantier, debut, fin) {
  const suivi = $('.chantier-suivi', carte)
  const tick = async () => {
    let f
    try { f = await api('/api/file') } catch { return setTimeout(tick, 8000) }
    const items = f.items.filter((i) => i.chantier === chantier)
    const actifs = items.filter((i) => i.etat === 'attente' || i.etat === 'en_cours')
    const ecoule = debut ? (Date.now() - debut) / 1000 : 0
    suivi.replaceChildren(
      el('div', { class: 'retour' }, actifs.length ? `${items.length - actifs.length}/${items.length} terminés · ${duree(ecoule)} écoulées${f.estimation ? ` · reste ≈ ${duree(f.estimation.secondes)}` : ''}` : `Terminé en ${duree(ecoule)}`),
      el('ul', { class: 'fragments-etat' }, ...items.map((i) => el('li', { class: 'etat-' + i.etat },
        `${ETATS_COURTS[i.etat] ?? i.etat} — ${i.titre}`,
        i.voie ? el('span', { class: 'voie' }, ` · ${nomVoie(i.voie)}`) : null,
        i.secondes ? ` · ${duree(i.secondes)}` : '',
        i.note ? el('div', { class: 'detail' }, i.note) : null))))
    if (actifs.length) return setTimeout(tick, 5000)
    fin?.(items, ecoule)
  }
  tick()
}

function deciderChantier(carte, bloc) {
  return new Promise((fini) => {
    const d = conv()
    const actions = $('.campagne-actions', carte)
    const envoyerChantier = async (immediat) => {
      actions.replaceChildren(el('span', { class: 'retour' }, immediat ? 'Lancement en parallèle…' : 'Mise en file…'))
      let r
      try { r = await api('/api/chantier', { ...bloc.input, immediat }) } catch (e) { actions.replaceChildren(); fini({ texte: `Le chantier n'a pas pu être créé : ${e.message}`, erreur: true }); return }
      const debut = Date.now()
      d.campagnes[bloc.id] = { chantier: r.chantier, debut }
      sauver()
      actions.replaceChildren(el('span', { class: 'retour' }, `📁 ${r.dossier} — `), el('a', { href: '#', onclick: (ev) => { ev.preventDefault(); montrer('file') } }, 'voir la file'))
      if (!immediat) {
        d.campagnes[bloc.id].fin = { texte: 'Mis en file de nuit.' }
        sauver()
        suivreChantier(carte, r.chantier, null)
        fini({ texte: `Chantier mis en file de nuit (${r.items.length} fragments, dossier ${r.dossier}). Durée estimée une fois lancé : ${texteEstimation(r.estimation)}. L'utilisateur suivra le résultat dans « File d'attente ».` })
        return
      }
      suivreChantier(carte, r.chantier, debut, (items, ecoule) => {
        const ok = items.filter((i) => i.etat === 'finie').length
        const texte = `Chantier terminé en ${duree(ecoule)} : ${ok}/${items.length} fragments validés par leur juge.`
        d.campagnes[bloc.id].fin = { texte }
        sauver()
        $('.campagne-fin', carte).textContent = (ok === items.length ? '✓ ' : '■ ') + texte
        fini({ texte: `${texte}\nDossier : ${r.dossier}\n` + items.map((i) => `- ${i.titre} : ${ETATS_COURTS[i.etat]} (${i.dossier})${i.message ? ' — ' + i.message : ''}`).join('\n'), erreur: ok < items.length })
      })
    }
    actions.replaceChildren(
      el('button', { class: 'bouton plein', onclick: () => envoyerChantier(true) }, 'Lancer en parallèle'),
      el('button', { class: 'bouton', onclick: () => envoyerChantier(false) }, 'Mettre en file (nuit)'),
      el('button', { class: 'bouton', onclick: () => {
        actions.replaceChildren(el('span', { class: 'retour' }, 'Refusé.'))
        d.campagnes[bloc.id] = { fin: { texte: 'Refusé par toi.' } }
        sauver()
        fini({ texte: "L'utilisateur a refusé ce chantier. Demande-lui ce qu'il veut changer.", erreur: true })
      } }, 'Refuser'))
  })
}

// ─────────────── Classement (benchmark) ───────────────
const NOMS_F = { nvidia_nim: 'NVIDIA', kilo: 'Kilo', gemini: 'Gemini', zai_api: 'Z.ai', vercel: 'Vercel', open_router: 'OpenRouter', groq: 'Groq', cohere: 'Cohere', opencode_zen: 'OpenCode Zen', ollama: 'Ton Mac' }
const nomModele = (m) => m.split('/').slice(1).join('/').replace(/^(nvidia|models|moonshotai|mistralai|minimaxai|z-ai|stepfun-ai|thinkingmachines|google|recursive|openai|qwen|alibaba|deepseek|zai)\//, '')
const ICONES_EPREUVES = { outil: 'outil', code: 'code', 'code+': 'code+', logique: 'logique', gros: '30 k' }

async function rendreClassement() {
  const box = $('#classement')
  let c
  try { c = await api('/api/classement') } catch (e) { box.replaceChildren(el('p', { class: 'retour mauvais' }, e.message)); return }
  const dispo = new Set(c.disponibles)
  const conseil = new Set([c.conseil.principal, ...c.conseil.secours])
  const ligne = (l, i) => el('tr', { class: (dispo.has(l.fournisseur) ? '' : 'absent ') + (conseil.has(l.modele) ? 'conseille' : '') },
    el('td', {}, String(i + 1)),
    el('td', {}, el('b', {}, nomModele(l.modele)), el('div', { class: 'aide' }, NOMS_F[l.fournisseur] ?? l.fournisseur)),
    el('td', {}, el('div', { class: 'barre-score' }, el('span', { style: `width:${Math.round((l.score / l.max) * 100)}%` })), el('div', { class: 'aide' }, `${l.score}/${l.max}`)),
    el('td', { class: 'epreuves' }, ...Object.entries(ICONES_EPREUVES).map(([k, n]) => {
      const e = l.epreuves?.[k]
      return el('span', { class: 'ep ' + (e?.score > 0 ? (e.score >= 2 || k === 'outil' || k === 'logique' || k === 'gros' ? 'ok' : 'moyen') : 'non'), title: e?.erreur ?? e?.remplacePar ?? e?.detail ?? '' }, n)
    })),
    el('td', {}, l.latence != null ? `${l.latence} s` : '—', l.debit ? el('div', { class: 'aide' }, `${l.debit} tok/s`) : null),
    el('td', {}, l.reserve, el('div', { class: 'aide' }, l.quota)),
    el('td', {}, l.apte ? '✓' : el('span', { class: 'aide' }, 'non')))
  const chaine = [c.conseil.principal, ...c.conseil.secours].filter(Boolean)
  const benchBouton = el('button', { class: 'bouton', onclick: async () => { await api('/api/benchmark', {}); rendreClassement() } }, c.benchmark?.enCours ? 'Benchmark en cours…' : 'Refaire le benchmark sur ce Mac')
  if (c.benchmark?.enCours) { benchBouton.disabled = true; setTimeout(() => { if (!$('#vue-comptes').classList.contains('cache')) rendreClassement() }, 15_000) }
  const info = el('span', { class: 'retour' })
  box.replaceChildren(...[
    el('p', { class: 'intro' }, `Chaque modèle passe les mêmes 5 épreuves, vérifiées par du code : appeler un outil, deux exercices de code exécutés, une question de logique à réponse exacte, et retrouver une info dans ~30 k tokens (la taille des requêtes de FreeWorker). « Apte » = sait faire les deux choses dont FreeWorker a besoin : l'outil et le gros contexte. ${c.source === 'reference' ? 'Mesures livrées avec l\'Atelier' : 'Mesures faites sur ce Mac'}${c.date ? ` le ${new Date(c.date).toLocaleDateString('fr-FR')}` : ''}. Grisé = compte pas branché chez toi.`),
    el('div', { class: 'classement-podiums' },
      el('div', {}, el('h3', {}, 'Les plus puissants'), el('ol', {}, ...c.puissants.filter((m) => dispo.has(m.split('/')[0])).slice(0, 5).map((m) => el('li', {}, nomModele(m), el('span', { class: 'aide' }, ` · ${NOMS_F[m.split('/')[0]]}`))))),
      el('div', {}, el('h3', {}, 'Le plus de réserve'), el('ol', {}, ...c.reserves.filter((m) => dispo.has(m.split('/')[0])).slice(0, 5).map((m) => el('li', {}, nomModele(m), el('span', { class: 'aide' }, ` · ${NOMS_F[m.split('/')[0]]}`))))),
      el('div', {}, el('h3', {}, 'Ordre conseillé'), el('ol', {}, ...chaine.map((m) => el('li', {}, nomModele(m), el('span', { class: 'aide' }, ` · ${NOMS_F[m.split('/')[0]]}`)))), c.conseil.local ? el('div', { class: 'aide' }, `puis ${nomModele(c.conseil.local)} (ton Mac) en dernier recours`) : null)),
    el('div', { class: 'ligne' },
      el('button', { class: 'bouton plein', onclick: async () => {
        info.textContent = 'Application…'
        try { await api('/api/classement/appliquer', {}); info.textContent = 'Ordre conseillé appliqué ✓'; await rafraichirEtat(true) } catch (e) { info.textContent = e.message }
      } }, c.ordreManuel ? 'Revenir à l\'ordre conseillé' : 'Appliquer l\'ordre conseillé'),
      benchBouton, info),
    c.ordreManuel ? el('p', { class: 'aide' }, 'Tu as réglé l\'ordre de passage toi-même : l\'Atelier ne le change plus tout seul.') : el('p', { class: 'aide' }, 'Ordre automatique : il est recalculé quand tu ajoutes un compte ou refais le benchmark.'),
    c.benchmark?.enCours ? el('pre', { class: 'bench-journal' }, c.benchmark.lignes.join('\n')) : null,
    el('table', { class: 'table-classement' },
      el('thead', {}, el('tr', {}, ...['#', 'Modèle', 'Puissance', 'Épreuves', 'Vitesse', 'Réserve gratuite', 'Apte FreeWorker'].map((t) => el('th', {}, t)))),
      el('tbody', {}, ...c.lignes.map(ligne)))].filter(Boolean))
}

// ─────────────── Nouveautés : nouvelles offres gratuites, montrées une seule fois ───────────────
let nouveautesA = 0
async function montrerNouveautes() {
  if (document.hidden || $('#nouveautes') || Date.now() - nouveautesA < 600_000) return
  nouveautesA = Date.now()
  let liste
  try { liste = (await api('/api/nouveautes')).nouveautes.slice(-5).reverse() } catch { return }
  if (!liste.length) return
  const avant = document.activeElement
  const fermer = async () => {
    document.removeEventListener('keydown', touche); fond.remove(); avant?.focus?.()
    try { await api('/api/nouveautes', { vus: liste.map((n) => n.id) }) } catch {}
  }
  const touche = (e) => { if (e.key === 'Escape') fermer() }
  const site = (n) => el('a', { href: n.lien, target: '_blank', rel: 'noopener' }, 'Ouvrir le site ↗')
  const fiche = (n) => n.genre.startsWith('carte')
    ? el('div', { class: 'nouv alerte' }, el('b', {}, `Attention : ${n.nom} demande maintenant une carte`), el('div', {}, 'Cette offre n\'est peut-être plus gratuite.'), el('div', { class: 'nouv-pied' }, el('span', {}), site(n)))
    : el('div', { class: 'nouv' },
      el('div', { class: 'nouv-tete' }, el('b', {}, n.nom + (n.genre === 'offre changée' ? ' : l\'offre a changé' : '')), el('span', { class: 'nouv-etat' + (n.confirme ? '' : ' doute') }, n.confirme ? 'Confirmé' : 'À vérifier')),
      el('div', {}, el('i', {}, 'Pour'), n.fort),
      el('div', {}, el('i', {}, 'Contre'), n.defaut),
      el('div', { class: 'nouv-pied' }, el('span', {}, [n.carte === false ? 'Sans carte' : n.carte ? 'Carte demandée' : 'Carte : non précisé', n.telephone ? 'téléphone demandé' : null, n.duree ? `durée : ${n.duree}` : null].filter(Boolean).join(' · ')), site(n)))
  const compris = el('button', { class: 'nouv-compris', onclick: fermer }, 'Compris')
  const fond = el('div', { id: 'nouveautes', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Nouveautés' },
    el('div', { class: 'nouv-boite' },
      el('div', { class: 'nouv-titre' }, el('span', {}, 'Nouveautés'), el('small', {}, `${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}, ${liste.length} info${liste.length > 1 ? 's' : ''}`)),
      ...liste.map(fiche),
      el('div', { class: 'nouv-fin' }, compris)))
  document.body.append(fond); document.addEventListener('keydown', touche); compris.focus()
}
montrerNouveautes()
document.addEventListener('visibilitychange', montrerNouveautes)
