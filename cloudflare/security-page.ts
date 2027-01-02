import type { LegalDoc } from '../shared/legal.ts'

/** What people ask before they put their keys somewhere. docs/SECURITY.md has the details, and both have to say the same. */
export const SECURITY: LegalDoc = {
  version: '2027-01-02',
  title: 'Security',
  lead: 'You are about to put the keys of every app you have built in one place. Here is what protects them, what does not, and how you can check it.',
  sections: [
    ['What the server gets', [
      'Your browser or the command line encrypts everything before it is sent: keys, .env values, signing files, and also the names of your apps, services and domains. It uses AES-256-GCM, with keys made from random numbers on your device. The server stores the result and has nothing to open it with.',
      'It can see your email address, the name of your vault, the names of your tokens and passkeys, how many items there are, how big they are, when they changed, and which kind of browser signed in. The [privacy policy](/privacy) has the full list.',
    ]],
    ['If somebody steals the database', [
      'They still have to guess your master password. On their own computers they can try as often as they like, but each guess takes 64 MB of memory and three rounds of Argon2id, which makes it slow and expensive. Easy passwords are refused when you choose one. A long one that you use nowhere else is the most important thing you can do.',
      'The recovery key and AI tokens are long random values. Nobody can guess those.',
    ]],
    ['If somebody finds out your password', [
      [
        '**A code from your phone.** Turn it on in Settings, and a new browser needs the six numbers from your authenticator app too. Without them the server does not even hand out the encrypted vault.',
        '**You are told.** Wrong passwords and wrong codes are shown to you the next time you sign in.',
        '**You see who is signed in.** The Security page lists every browser and can sign each one out.',
        '**New encryption keys.** One step in Settings encrypts everything again. All AI tokens, all passkeys and the old recovery key open nothing after that.',
      ],
    ]],
    ['What AI tools can do', [
      'Each tool gets its own token, and you choose how far it goes. At the lowest level it never receives the key that opens the values, so that limit is kept by the encryption and not only by a rule. By default it can write a .env file without the values showing up in the chat.',
      'Every read and change is in a log. Whatever a tool deletes or overwrites can be restored, and only you can empty the trash. One switch turns off all of them.',
      'An AI can be tricked by text in a project or on a web page. That is why its tools refuse to save files from private folders such as .ssh, to scan through links that lead out of a project, and to write anywhere but .env and key files.',
    ]],
    ['What it cannot protect you from', [
      [
        '**A program on your computer that can read your files.** It can read your .env files with or without Vibehangar.',
        '**A server that somebody took over.** The page you open comes from the server. Somebody who controls it could send you a changed page that gives away your password. This is true of every password manager you open as a website. For your most important keys, run Vibehangar on a computer of your own.',
        '**Keys that were already copied.** Turning off a token ends its access, but it does not take back what was read before. Make a new key at the service. "Replace" then saves it in every app that uses it.',
        '**Losing everything that opens your vault.** Without your password, recovery key and passkeys, nobody can open it, and that includes us.',
      ],
    ]],
    ['How you can check it', [
      'All of the code is [on GitHub](https://github.com/mariojgt/vibehangar). [build.json](/build.json) says which version this site runs. Every day GitHub builds that version again and compares each file with what this site really sends. [The results are public](https://github.com/mariojgt/vibehangar/actions/workflows/live.yml), and you can run the same check yourself.',
      'The check notices a change that is sent to everybody. It does not notice one that is sent to a single person.',
      'There has not been an audit by an independent security company yet.',
    ]],
    ['Found a problem?', [
      'Please [report it privately on GitHub](https://github.com/mariojgt/vibehangar/security/advisories/new), so that it can be fixed before others read about it.',
      '[The full description](https://github.com/mariojgt/vibehangar/blob/main/docs/SECURITY.md) has the technical details: how each key is made, what the server stores, and the limits of every part.',
    ]],
  ],
}
