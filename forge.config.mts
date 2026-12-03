import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { WebpackPlugin } from '@electron-forge/plugin-webpack';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

import fs from 'node:fs';
import path from 'node:path';

import { mainConfig } from './webpack.main.config';
import { externalModules } from './webpack.externals';
import { rendererConfig } from './webpack.renderer.config';

/** Collect an external module and its installed runtime deps (transitively). */
function collectDeps(name: string, seen: Set<string>): void {
  if (seen.has(name)) return;
  const pkgJson = path.join(process.cwd(), 'node_modules', name, 'package.json');
  if (!fs.existsSync(pkgJson)) return; // optional dep not installed for this platform
  seen.add(name);
  const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    collectDeps(dep, seen);
  }
}

const config: ForgeConfig = {
  packagerConfig: {
    // ffmpeg binary and sharp's libvips DLLs must sit on disk next to their loaders.
    asar: { unpack: '**/node_modules/{ffmpeg-static,@img}/**' },
  },
  hooks: {
    // The webpack plugin packages only .webpack/; copy the externals in.
    packageAfterCopy: async (_config, buildPath) => {
      const mods = new Set<string>();
      for (const m of externalModules) collectDeps(m, mods);
      for (const m of mods) {
        fs.cpSync(
          path.join(process.cwd(), 'node_modules', m),
          path.join(buildPath, 'node_modules', m),
          { recursive: true, dereference: true },
        );
      }
    },
  },
  rebuildConfig: {},
  makers: [
    new MakerSquirrel({}),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({}),
    new MakerDeb({}),
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new WebpackPlugin({
      mainConfig,
      renderer: {
        config: rendererConfig,
        entryPoints: [
          {
            html: './src/index.html',
            js: './src/renderer.ts',
            name: 'main_window',
            preload: {
              js: './src/preload.ts',
            },
          },
        ],
      },
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
