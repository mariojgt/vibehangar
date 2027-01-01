// Invitations and vault links from before this page existed open the app.
if (location.hash.startsWith('#/')) location.replace('/login' + location.hash)
