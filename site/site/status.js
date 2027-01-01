// The note about invitations goes away by itself once anyone can sign up.
fetch('/api/status').then((r) => r.json()).then((s) => {
  if (s.hosted && s.hosted.signups === 'open') document.documentElement.classList.add('open')
}).catch(() => {})
