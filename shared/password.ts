/** The master password is all that stands between a stolen copy of the database and the keys in it, so an easy one is refused. */

export const MIN_PASSWORD = 12

const COMMON = [
  'password', 'passwort', 'senha', 'contrasena', 'passord', 'passe', 'qwerty', 'qwertz', 'azerty', 'admin', 'root', 'user', 'login', 'welcome', 'letmein', 'iloveyou', 'monkey',
  'dragon', 'master', 'secret', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'batman', 'shadow', 'michael', 'starwars', 'trustno', 'whatever', 'changeme',
  'default', 'vault', 'vibehangar', 'hangar', 'vibe', 'apptracker', 'tracker', 'test', 'demo', 'hello', 'abc', 'pass', 'google', 'github',
]
const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'qwertzuiop', 'azertyuiop']
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' }

const backwards = (s: string) => [...s].reverse().join('')
const inRow = (s: string) => ROWS.some((r) => r.includes(s) || backwards(r).includes(s))

/** About how many characters somebody has to guess. A well-known word, a run such as 1234 and a repeated part count as one each. */
function effort(password: string, own: string[]): number {
  let s = password.toLowerCase()
  const plain = [...s].map((c) => LEET[c] ?? c).join('')
  const words = [...COMMON, ...own.map((w) => w.toLowerCase()).filter((w) => w.length > 2)].sort((a, b) => b.length - a.length)
  for (const text of [s, plain]) {
    let t = text
    for (const w of words) t = t.replaceAll(w, '\u0001')
    if (t.length < s.length) s = t
  }
  // The same part again and again, such as abcabcabc.
  s = s.replace(/(.{1,12}?)[\s_.-]*(?:\1[\s_.-]*)+/g, '$1')
  let n = 0
  for (let i = 0; i < s.length; n++) {
    let run = 1
    while (i + run < s.length && inRow(s.slice(i, i + run + 1))) run++
    i += run > 2 ? run : 1
  }
  return n
}

/** Says what is wrong with a new master password, or nothing when it will do. `own` are words that others know belong to this person. */
export function passwordProblem(password: string, own: string[] = []): string | null {
  if ([...password].length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters. A few random words work well.`
  if (effort(password, own) < 8) return 'That is easy to guess. Use a few random words that do not belong together.'
  return null
}
