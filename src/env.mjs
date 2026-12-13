// Lecture partagée de ~/.fcc/.env (sonde, sélecteur de modèles).
// Lit une valeur de ~/.fcc/.env. Trois formats rencontrés : sans guillemets (fcc v6.2),
// entre guillemets, et — depuis fcc v6.19 (schéma 2) — une liste JSON échappée
// `"[\"nvapi-…\"]"` (plusieurs clés possibles). On rend la première clé.
export function lireValeurEnv(env, nom) {
  const brut = env.match(new RegExp(`^${nom}=(.*)$`, 'm'))?.[1]?.trim()
  if (!brut) return ''
  let v = brut
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  if (v.startsWith('[')) {
    try { const l = JSON.parse(v); return (Array.isArray(l) ? l.find((x) => typeof x === 'string' && x) : '') ?? '' } catch { return '' }
  }
  return v
}
