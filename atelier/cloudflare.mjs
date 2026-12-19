// Cloudflare demande DEUX valeurs : un jeton et l'identifiant du compte (32 caractères hexadécimaux).
// On accepte les deux collés ensemble dans n'importe quel ordre, ou le jeton seul.
export function lireCleCloudflare(texte) {
  const bouts = String(texte).trim().split(/[\s:;,|]+/).filter(Boolean)
  const compte = bouts.find((b) => /^[0-9a-f]{32}$/i.test(b)) ?? null
  return { compte, jeton: bouts.find((b) => b !== compte) ?? '' }
}
// Avec le jeton seul, Cloudflare peut dire à quel compte il appartient (si le jeton en a le droit).
export async function trouverCompte(jeton) {
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts', { headers: { authorization: `Bearer ${jeton}` }, signal: AbortSignal.timeout(15_000) })
    const comptes = (await r.json()).result ?? []
    return comptes.length === 1 ? comptes[0].id : null
  } catch { return null }
}
