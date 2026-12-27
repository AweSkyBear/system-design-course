# SPEC — Hands-on labs

Scope: everything under `labs/`. Parent spec: [../SPEC.md](../SPEC.md).

System design labs are **simulators and small working models**. The learner changes a parameter, watches
the system behave differently, and explains why.

## 1. Conventions

* **Node 24+**, ESM, TypeScript run directly: `node src/main.ts`. Erasable syntax only (no `enum`,
  `namespace`, parameter properties, decorators). Relative imports end in `.ts`; types use `import type`.
* **Zero runtime dependencies.** `typescript` and `@types/node` come from the root `node_modules`
  (`npm install` once in the course root). Labs have no `node_modules` and no lockfile.
* `package.json` per lab:
  ```json
  {
    "name": "lab-06-cache-simulator",
    "private": true,
    "type": "module",
    "engines": { "node": ">=24" },
    "scripts": {
      "dev": "node src/main.ts",
      "test": "node --test \"test/**/*.test.ts\"",
      "typecheck": "tsc -p ."
    }
  }
  ```
  Servers use `"dev": "node --watch src/server.ts"` and print their URL. Extra scripts are welcome.
* `tsconfig.json`: `{ "extends": "../tsconfig.base.json", "include": ["src", "test"] }`, plus
  `"compilerOptions": { "lib": ["ES2023", "DOM", "DOM.Iterable"] }` when there is browser code.
* Servers listen on `127.0.0.1`, port `3000` (override with `PORT`). Tests use port `0`, close every server and
  timer, and finish in seconds.
* **Deterministic simulations**: seeded PRNG and virtual time, never `Math.random()` or real sleeps, so the
  output in the README matches what the learner sees.
* Browser code is vanilla ES modules in `public/`. To share logic between server, tests and browser, keep it
  in `src/*.ts` and serve it through `stripTypeScriptTypes` from `node:module`.
* UI: one clean page, usable by keyboard, `prefers-color-scheme` aware, system font, accent `#0f766e`.
* Render user data with `textContent`, never `innerHTML`.
* Works on Windows, macOS and Linux (use `node:path`, no shell-specific scripts).

## 2. Layout

```
labs/NN-slug/  README.md  package.json  tsconfig.json  src/  test/  public/ (if UI)
```

`README.md` is the terse version of `docs/modules/NN-*/lab.md`: Goal · Run it (real output) · Code tour ·
Exercises (solutions in `<details>`) · Troubleshooting.

## 3. Acceptance

`npm test`, `npm run typecheck` and `npm run dev` work from the lab folder; documented output was observed, not
imagined.
