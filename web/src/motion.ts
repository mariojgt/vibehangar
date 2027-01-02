/** Movement that helps to follow what happens. Nothing waits for it, and without it everything still works. */

/** Somebody asked their device for less movement. */
export const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
export const OUT = 'cubic-bezier(0.2, 0, 0, 1)'

/** What to give to a browser function that scrolls. */
export const scrolling = (): ScrollBehavior => (still() ? 'instant' : 'smooth')
