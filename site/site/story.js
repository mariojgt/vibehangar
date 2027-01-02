// Moves the scene on "How it works" along with the steps that scroll past. Without this file the page shows everything, standing still.
const stage = document.querySelector('.stage')
const beats = [...document.querySelectorAll('.beat')]
const chips = [...document.querySelectorAll('.chip b')].map((el) => ({ el, plain: el.textContent, locked: el.dataset.locked }))
const still = matchMedia('(prefers-reduced-motion: reduce)')
let locked = 0
let wanted = 0
let running = false

/** The locked text takes over from the left, one sign after the other. */
function write() {
  for (const { el, plain, locked: secret } of chips) {
    const n = Math.round(locked * Math.max(plain.length, secret.length))
    el.textContent = secret.slice(0, n) + plain.slice(n)
  }
}
function turn() {
  locked = still.matches ? wanted : Math.min(1, Math.max(0, locked + (wanted > locked ? 0.03 : -0.06)))
  write()
  running = locked !== wanted
  if (running) requestAnimationFrame(turn)
}
function show(step) {
  stage.dataset.step = step
  beats.forEach((b, i) => b.classList.toggle('on', i === step))
  wanted = step > 2 ? 1 : 0
  if (!running && locked !== wanted) requestAnimationFrame(turn)
  running = running || locked !== wanted
}
if (stage && beats.length && 'IntersectionObserver' in window) {
  document.documentElement.classList.add('moving')
  show(0)
  // A step counts while it crosses a line in the lower half of the window, where the text is on a phone too.
  const seen = new IntersectionObserver((list) => {
    for (const e of list) if (e.isIntersecting) show(beats.indexOf(e.target))
  }, { rootMargin: '-62% 0px -38% 0px' })
  for (const b of beats) seen.observe(b)
}
