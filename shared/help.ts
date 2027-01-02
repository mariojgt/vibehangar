import { inline, type LegalDoc } from './legal.ts'

/** The help page. The app shows it behind the lock, and the live site as a public page. */
const REPO = 'https://github.com/mariojgt/vibehangar'

/** Help that has every word of the question, in any order. What has them in its title comes first. */
export function findHelp(q: string): { title: string; text: string }[] {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 2)
  if (!words.length) return []
  const has = (s: string) => words.every((w) => s.toLowerCase().includes(w))
  return HELP.sections
    .map(([title, body]) => ({ title, text: inline(String(body.flat()[0])).map((t) => t.text).join(''), all: `${title} ${body.flat().join(' ')}` }))
    .filter((x) => has(x.all)).sort((a, b) => Number(has(b.title)) - Number(has(a.title)))
    .map(({ title, text }) => ({ title, text }))
}

export const HELP: LegalDoc = {
  title: 'Help',
  lead: 'Short answers to what people ask first.',
  sections: [
    ['Get your projects in', [
      'Open **Apps** and choose **Scan a folder**. Pick the folder that holds your projects. It finds each one with its `.env` files, services, domains and signing keys, and saves only what you tick. Your files are read in the browser and stay on your computer.',
      'The command line does the same, and can also see keys in old versions of files that Git still has: `vibehangar scan ~/code`, and `--save` to keep the result. **Connect AI** shows how to get it, and `npm install -g vibehangar` gives you the short command.',
      'It also finds the scripts in your pages, such as Google Analytics, Tag Manager, Microsoft Clarity, Hotjar and pixels. Search for an id like `G-…` to see which app uses it.',
    ]],
    ['Give your apps their own icon', [
      'A scan finds the icon of a project by itself: the one for a phone, a home screen or the browser tab. You can also open an app, click **Edit**, and choose, drop or paste a picture.',
      'To take it from a website, tell your AI “give my-app the icon of example.com”, or run `vibehangar icon my-app example.com`. `vibehangar icon --all` does every app that has none. The pictures are kept in your vault, encrypted like the rest.',
    ]],
    ['Find apps by what they are', [
      'Vibehangar takes from the code whether something is a website, an Android or iPhone app, a program for computers, a backend, an extension, a game or a tool. Filter by it on the **Apps** page, which also finds apps by a service they use. The search knows it too: try “android”.',
      'If it is wrong, click **Edit** on the app and choose under **What it is**. There you can also add your own **Categories**, such as Work or Side projects, and filter by those.',
    ]],
    ['Link apps that belong together', [
      'A website and its backend are often two projects. When a scan sees that one mentions the other, or has its address in a variable, Vibehangar asks you whether they belong together. It links nothing by itself.',
      'You can also do it by hand: open the app and click **Link an app**. Both apps then say what they work with, the maps draw a line between them, and your AI tools know where the other half is.',
    ]],
    ['See what happened, and when', [
      '**Activity** is one line through time: what you changed, which keys your AI tools read, sign-ins, and the releases and errors of the accounts you connected. Filter it by who, by what, or by app.',
      'Each app has an **Activity** tab with only its own part. The names and values stay encrypted: the server knows that something changed and when, and your browser fills in what it was.',
    ]],
    ['See what you pay, and for what', [
      'Open **Costs** and click a line. A service opens into the apps that share it, and an app into the services it uses. However you look at it, the parts add up to the same total. The **Overview** of each app has its own part, under **Money**.',
      'A price counts once it is saved: open the service and click **Edit**. Yearly prices count as a twelfth each month. **Where you may save** lists what no app uses, or only apps that are paused or forgotten.',
    ]],
    ['Set a budget, and hear when it is over', [
      'Open **Costs** and click **Set a budget**: a limit for a month, for everything or for one app, one type of cost or one service. From 90% on it is in your list of things to look at, and your AI tools and the terminal say it too.',
      'It counts the prices you saved, and what connected accounts charged this month beyond them.',
    ]],
    ['Make the dashboard your own', [
      'Click **Customize** on the dashboard. Drag a card to its place, or use the menu on it to move it, change its size, choose what it shows or remove it. With the keyboard: Enter picks a card up, the arrow keys move it, Enter puts it down and Escape puts it back.',
      '**Add widget** shows all there are with your own numbers. **Ready-made** has whole dashboards for spending, income, projects, security, releases or one app. Each step can be undone.',
      'It is saved in your vault, so it is the same on every device, and the server cannot read it.',
    ]],
    ['See what an app earns', [
      'Open **Accounts** and connect **Stripe**. The form says which permissions the key needs, all of them only for reading. Vibehangar refuses keys that can move money, and it keeps totals, never names or cards of your customers.',
      'What comes in is then under **Costs**, and next to the price of each app. Subscriptions count before tax and fees, a yearly one as a twelfth each month, and without trials.',
      'A product finds its app by its name or address, or because only one app uses Stripe. If it does not, choose the app under **Accounts**, **Projects found**.',
    ]],
    ['See how many people use an app', [
      'Open **Accounts** and connect **Google Analytics**, which also brings Search Console, or **Microsoft Clarity**. The form shows each step. The numbers are then on the dashboard and under **Visitors** of each app.',
      'For Google you make a service account, download its key file and allow its address to look at your sites. Clarity has one token for each project, and only tells about the last three days.',
      'A site finds its app by the id in the code, such as `G-…`, or by its address. If it does not, choose the app under **Accounts**, **Projects found**.',
    ]],
    ['Save the keys of an app', [
      'Open the app, go to **Variables**, choose the environment and click **Paste**. It takes a whole `.env` file, but also JSON, YAML, a table, or what the command line of your host prints. Each key is linked to the service it belongs to.',
      'To get them back, click **Copy as .env** or **Download**, or run `vibehangar env pull my-app production` in the folder of the project.',
    ]],
    ['Find a key, a file or a folder', [
      'Press `⌘K` or `Ctrl K` and type what you remember, such as “stripe key”. It names the app, the environment and the login. `⌘↵` or `Ctrl ↵` copies the key, or opens the folder of an app. Typing mistakes are fine, and “token” or “password” finds keys too.',
      'The **Keys** page lists everything in one place. In a terminal, `vibehangar find stripe` gives the same answer.',
    ]],
    ['Keep several accounts of one service apart', [
      'Open **Accounts** and connect each of them. Give them names, such as Work or Client. Every project says which account it is in.',
      'For a service that cannot be connected, add it under **Services** once for each login. **Your other logins** on the **Accounts** page then shows which apps are in which account.',
    ]],
    ['Connect an AI tool', [
      'Open **Connect AI** and paste the one command it shows into a terminal. Your browser opens, you sign in, choose which AI tools on your computer to set up, such as Claude, Codex, Cursor, Copilot or Gemini, and choose **Connect**. Or choose **My AI does it**, and let your AI run the setup. Only you can agree in the browser.',
      'When the access of a computer ends, you need no terminal. The next time an AI tool wants to use Vibehangar, your browser opens and asks you, and the tool tells you the code that the page shows.',
      'They connect through MCP, the standard way to give an AI more tools. The MCP server is a small program on your computer. Your vault is only opened there, so the website never sees what is in it. What an AI tool reads, such as names and costs, does go to the company behind that AI.',
      'You choose what they may do. With **Use, without showing them**, an AI can save keys and write `.env` files, and only gets names back. The switch **AI access** in the side bar stops all of them at once.',
      'Then ask it: “Scan my projects folder with Vibehangar, show me what you found, then save it.”',
    ]],
    ['Replace a key that got out', [
      [
        'Click **Replace** next to the key. It shows every app and environment that uses it, and opens the page where you make a new one.',
        'Paste the new key once. It is saved everywhere.',
        'Put it into your files with `vibehangar env update my-app production`, and into your host.',
        'Turn the old key off at the service. Until you do, it still works for whoever has it.',
      ],
      'If a key is in the history of a repository, deleting the file is not enough. Only a new key helps.',
    ]],
    ['Check which keys still work', [
      'Run `vibehangar keys`, or ask your AI tool to test them. It asks 25 services, such as OpenAI, Stripe, AWS and GitHub, and marks the keys they refuse. A key only goes to the company that made it.',
    ]],
    ['Keep keys out of Git', [
      'Run `vibehangar guard on ~/code`. From then on every commit in those projects is checked on your computer, also the ones an AI makes, and stopped when there is a key in it.',
    ]],
    ['You forgot your master password', [
      'Choose **I forgot my password** on the sign-in page and type your recovery key. You then set a new password. If you added a passkey, that opens the vault too.',
      'Without the password, the recovery key or a passkey, nobody can open your vault. We cannot reset it, because we never had it.',
    ]],
    ['Make signing in safer', [
      'In **Settings**, turn on **Code from your phone**. A new browser then needs the password and a code, so a stolen password is not enough. Add a **passkey** to open the vault with your fingerprint or face.',
      'For the strongest lock, choose **Only in browsers I used** under **Where your password works**. A random key that only your browsers keep is then mixed into your password, so nobody can try passwords on a stolen backup. In a new browser you need your recovery key once, or a passkey.',
      'Keep the recovery key away from the computer, for example on paper.',
    ]],
    ['Make a backup', [
      '**Settings**, then **Download backup**, gives you one encrypted file with everything. **Set up daily backups** lets your computer save one every day by itself.',
      'To open one, start an empty Vibehangar and choose **Restore from a backup file instead**. The same steps move your vault between your own server and the online version.',
    ]],
    ['Undo a mistake', [
      'Deleted items wait in the trash under **Activity**, and each key keeps its earlier values under **Earlier versions**. Both stay until you empty them in **Settings**.',
    ]],
    ['Open it on your phone', [
      'Open the page in the browser of your phone and choose **Add to Home Screen**. It then opens like any other app, with the same vault.',
      'On your own server this needs an address with HTTPS, because browsers only allow encryption there. The [README](https://github.com/mariojgt/vibehangar#open-it-from-other-devices) shows how.',
    ]],
    ['What the server can see', [
      'How many items you have, how big they are, when they changed, and the names of your AI tokens and passkeys. Not what is in them: names of apps, keys, files, notes and costs are encrypted before they leave your browser. The [security page](https://vibehangar.com/security) says what that protects you from, and what it does not.',
      `The server also sends you the page that you type your password into. If you would rather not trust it with that, run the page from your own copy of the code and leave the vault where it is. The [README](${REPO}#your-own-copy-of-the-page) shows the two commands.`,
    ]],
    ['Something does not work', [
      `Look in the [open issues](${REPO}/issues), or write a new one. Issues are public, so leave out keys, names and addresses. Report a security problem [in private](${REPO}/security/advisories/new).`,
    ]],
  ],
}
