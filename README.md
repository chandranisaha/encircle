<h1><img src="docs/icon.png" width="44" align="top" alt=""> Encircle</h1>

[![Check](https://github.com/chandranisaha/encircle/actions/workflows/check.yml/badge.svg)](https://github.com/chandranisaha/encircle/actions/workflows/check.yml)

Press **Ctrl+Q**, circle something on your screen, and ask Claude about it. The answer opens in a small window next to what you circled, so you don't have to take a screenshot, switch to a browser and paste it in.

https://github.com/user-attachments/assets/c54e81d9-9c90-4fd5-9970-f5c3b009d8e0

Encircle runs on Windows 10 and 11. You need a paid Claude plan with Claude Code, or a Claude API key.

## Install

1. Download `Encircle-Setup-1.0.0.exe` from the [latest release](https://github.com/chandranisaha/encircle/releases/latest) and run it.
2. Windows will probably warn you that the publisher is unknown. The installer isn't signed, because a signing certificate costs money every year. Click **More info**, then **Run anyway**.
3. Encircle opens its Settings page if it isn't connected to Claude yet. Click **Sign in**, or switch to **API key** and paste one in.

If Smart App Control is on, Windows blocks the installer and there is no "run anyway" button. In that case, [run it from the source](#run-it-from-the-source).

## Use it

| Do this | To |
|---|---|
| Ctrl+Q | Freeze the screen and start |
| Click | Select the button, picture, text block or window under the pointer |
| Draw a loop | Select what's inside it |
| Drag in a straight line, or hold Shift | Select a box |
| Ctrl+A | Select the whole screen |
| Tab | Go through the ready-made questions: explain, solve, fix this error, summarize, translate and so on |
| Enter | Send |
| Esc | Cancel. Nothing is sent |

**Fast** uses Claude Haiku and suits most questions. **Smart** uses Claude Sonnet, which takes longer and does better on hard ones. You can switch at any point in a conversation.

<img src="docs/answer.png" width="480" alt="The answer window with a question, the captured chart and the answer">

In the answer window:

- Type a follow-up, or paste or drop in another screenshot.
- **Shorten** (Ctrl+B) cuts the last answer to a line or two.
- **Pin** (Ctrl+P) keeps the window open and on top. The next capture then opens beside it.
- The menu can save the conversation as a Markdown note or copy all of it.

A window you haven't pinned fades after 10 seconds without use and comes back when you point at it.

The dashboard (click the ring in an answer window, or the tray icon) has your past captures, with search, and the settings.

![The dashboard with the latest capture, recent ones below it and the menu on the left](docs/home.png)

## Use it as an agent skill

[`skill/encircle`](skill/encircle) is a smaller version for coding agents that support skills, such as Claude Code. The agent opens the capture screen, you circle something and type a question, and the answer comes back in the same chat. It runs on Windows PowerShell, so you don't need the app or Node.js.

For Claude Code, clone this repository and copy the folder into your skills folder:

```powershell
git clone https://github.com/chandranisaha/encircle.git
New-Item -ItemType Directory -Force "$HOME\.claude\skills"
Copy-Item -Recurse encircle\skill\encircle "$HOME\.claude\skills\"
```

Then type `/encircle`, or ask "what does this error on my screen mean?".

You can draw a loop, drag a box, click a window or press Ctrl+A. It has no shortcut, answer window or history, and a click selects a whole window, not a single button. The picture is saved in your temp folder, and the next capture deletes pictures older than 10 minutes. Your agent sends it to whichever AI provider it uses.

## Privacy

This section is about the app.

- Only the part you select is sent, and only when you press Enter. It goes to Anthropic, together with your question and the earlier messages in that conversation.
- Captures and answers are saved in `%APPDATA%\Encircle` on your computer. They are **not encrypted**, so anyone who can open your Windows account can read them. You can turn history off or clear it.
- An API key is encrypted with your Windows account before it is saved.
- Encircle has no server, analytics or tracking.
- Claude Code is started with its tools, plugins and MCP servers switched off, so it can read what you send and reply, and nothing else.

## Limits

- Windows only.
- Click to select depends on what other apps report about their buttons and text. When an app reports nothing, Encircle looks for edges in the picture, which is less exact.
- It doesn't update itself. New versions are on the releases page.

## Run it from the source

You need [Node.js](https://nodejs.org) 22.12 or newer.

```
git clone https://github.com/chandranisaha/encircle.git
cd encircle
npm install
npm start
```

<details>
<summary>If Electron fails to install</summary>

Smart App Control can block the helper that unpacks Electron. Unpack it by hand:

1. Find `electron-v45.8.2-win32-x64.zip` in a folder under `%LOCALAPPDATA%\electron\Cache`. The number may differ.
2. Extract it into `node_modules\electron\dist`.
3. Create `node_modules\electron\path.txt` containing only `electron.exe`, with no line break after it.

</details>

`npm run dist` builds the installer into `dist`. Smart App Control blocks that step too, so the released installer is built on GitHub.

### Where things are

| File | What it does |
|---|---|
| `src/main.js` | Tray, shortcut, screen capture and windows |
| `src/conversation.js` | One conversation: questions, follow-ups, retries |
| `src/claude-code.js` | Finds Claude Code and streams answers from it |
| `src/uia.js`, `src/native/uia.ps1` | Asks Windows which buttons and text are on screen |
| `src/history.js`, `src/store.js` | History, and saving files so a crash can't damage them |
| `src/renderer/` | The capture screen, the answer window and the dashboard |
| `skill/encircle/` | The agent skill. It doesn't share code with the app |

See [CONTRIBUTING.md](CONTRIBUTING.md) for tests and pull requests.

## Licence

[MIT](LICENSE). The bundled Figtree font is under the SIL Open Font License.

Encircle is an independent project. It is not made or endorsed by Anthropic.
