/**
 * Fork: the system compendium last opened, one for the rules and one for the
 * GM's bestiaries, so the sidebar's Compendium and Bestiary go back to it.
 *
 * A bestiary is a system only GMs see (access level `gm` or `admin`) linked to
 * a monsters sheet; any other system's compendium counts as the rules.
 */
const KEY = 'grimoire.lastCompendium'

export type CompendiumKind = 'compendium' | 'bestiary'

export function kindOf(accessLevel?: string | null): CompendiumKind {
  return accessLevel === 'gm' || accessLevel === 'admin' ? 'bestiary' : 'compendium'
}

function read(): Partial<Record<CompendiumKind, string>> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}')
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

export function readLastCompendium(kind: CompendiumKind): string | undefined {
  const value = read()[kind]
  return typeof value === 'string' ? value : undefined
}

export function rememberCompendium(systemId: string, accessLevel?: string | null): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [kindOf(accessLevel)]: systemId }))
  } catch {
    // Storage full or blocked: the shortcut then asks again.
  }
}
