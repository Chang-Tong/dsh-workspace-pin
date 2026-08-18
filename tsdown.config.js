/**
 * dsh-workspace-pin build: node-half ESM library + browser client bundle.
 *
 * The client bundle mirrors the deepseek-harness clientBundle contract:
 * a CJS artifact that hands itself to `window.__ModuleLoader__.load({id,
 * factory})`, with every platform-module specifier left external so the
 * loader's frozen module table answers the require() calls at runtime
 * (react, cordis, slot system, primitives, ...). Anything else gets inlined.
 */
import { defineConfig } from 'tsdown'

const ID = 'dsh-workspace-pin'

/** The browser platform modules seeded into the loader table (mirrors packages/client/web/src/platform.ts). */
const PLATFORM_EXTERNALS = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-web-react',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-attachment',
  '@deepseek-ai/dsh-client-schema-form',
  // Documented runtime store-engine exemption: the snapshot-store helpers.
  '@deepseek-ai/dsh-client-runtime/client',
]

export default defineConfig([
  {
    name: `${ID}/node`,
    entry: { index: 'src/index.js' },
    outDir: 'lib',
    format: 'esm',
    // Keep the .js extension the package.json main/exports point at.
    fixedExtension: false,
    platform: 'node',
    target: 'es2022',
    dts: false,
    clean: false,
  },
  {
    name: `${ID}/client`,
    entry: { client: 'src/client/index.js' },
    // Browser bundle lands next to the node half (lib/client.js pinned by
    // entryFileNames); clean must stay off — a default clean would wipe the
    // node-half output emitted above.
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    clean: false,
    // Keep every platform-module specifier external so the loader's frozen
    // module table answers the require() calls at runtime; everything else
    // (only local files here) is inlined by default.
    deps: {
      neverBundle: PLATFORM_EXTERNALS,
    },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
