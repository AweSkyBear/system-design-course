# Set up your environment

> Ten minutes from now you can run every lab in the course.

System design labs here are simulators and small working systems written in TypeScript. There is **no
Docker, no database and no cloud account** to set up. You need Node and a browser.

## Option A: your machine

| Tool | Version | Why |
| --- | --- | --- |
| **Node.js** | 24 or newer | Runs TypeScript files directly, and includes the test runner and SQLite the labs use |
| **Git** | any recent | To clone the course |
| **An editor** | your choice | VS Code, WebStorm, Vim |
| **A modern browser** | current | For the labs with a UI. You will use DevTools |

If you manage Node versions with `nvm`, `fnm` or Volta, install 24 with it. Otherwise use the installer from
[nodejs.org](https://nodejs.org/).

Then, in the course folder:

```bash
npm install
```

That is the only install. Labs have **no dependencies of their own**: they borrow the TypeScript compiler and
the Node type definitions from the course root.

## Option B: GitHub Codespaces

If the course is on GitHub, open the repository and choose **Code → Codespaces → Create codespace**. The
included dev container has Node 24 and runs `npm install` for you. Forwarded ports open in your browser.

## Check that it works

```bash
node --version
```

You should see `v24` or higher. Then run every lab's tests:

```bash
npm run labs:test
```

Each lab should print a `✔`. Now try one simulator:

```bash
cd labs/01-estimator
npm run dev
```

It prints a capacity report for Corkboard, the course's running example.

## How labs are organized

```
labs/06-cache-simulator/
  README.md     short instructions
  src/          the code you read and change
  test/         the behaviour, written down
  public/       a page, for labs with a UI
```

Three commands work in every lab folder:

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the simulator, or starts the server and prints its URL |
| `npm test` | Runs the tests. Keep it green while you do the exercises |
| `npm run typecheck` | Checks types |

::: tip How Node runs TypeScript here
Node 24 removes type annotations and runs the rest. It does not check types, which is why `typecheck` is a
separate command, and it does not support syntax that needs compiling, such as `enum`.
:::

## Run the course site locally

```bash
npm run docs:dev
```

Open the URL it prints. Search, progress and walkthroughs all work offline, apart from the videos.

## Paper matters more than tooling

For the case studies you need something to draw on: paper, a whiteboard, or any diagram tool. Use whatever
you would use in a real conversation, so you practise speed as well as content.

## Troubleshooting

**`ERR_UNKNOWN_FILE_EXTENSION ".ts"` or a syntax error on a type.** Your Node is too old. Check
`node --version`, and check that your editor's terminal uses the same version.

**`tsc` is not recognized.** Run `npm install` in the course root, not in the lab folder.

**`EADDRINUSE`: port 3000 is in use.** Stop the other process or choose another port.

::: code-group

```bash [macOS / Linux]
PORT=3100 npm run dev
```

```powershell [PowerShell]
$env:PORT=3100; npm run dev
```

:::

**`ExperimentalWarning` lines.** Some labs use newer Node features such as built-in SQLite. The warning is
harmless.

Ready? Read [From components to systems](/start/mindset).
