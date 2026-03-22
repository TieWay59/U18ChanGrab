# U18ChanGrab

Userscript project based on Vite + TypeScript + vite-plugin-monkey.

## Scripts

- `pnpm dev`: start development mode
- `pnpm typecheck`: run TypeScript checks for app and node configs
- `pnpm fmt`: format code with Deno FMT
- `pnpm fmt:check`: verify formatting without modifying files
- `pnpm build`: typecheck + build userscript bundle
- `pnpm preview`: preview build output

## Output

- Built userscript file: `dist/u18changrab.user.js`

## Notes

- Runtime dependencies (`@zip.js/zip.js`, `p-throttle`) are installed locally
  and bundled.
- Vue dependencies are kept for future migration (`vue`, `@vitejs/plugin-vue`,
  `vue-tsc`).
