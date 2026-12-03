import type { Configuration } from 'webpack';

import { rules } from './webpack.rules';
import { plugins } from './webpack.plugins';
import { externalModules } from './webpack.externals';

export const mainConfig: Configuration = {
  /**
   * This is the main entry point for your application, it's the first file
   * that runs in the main process.
   */
  entry: './src/main.ts',
  // Put your normal webpack config below here
  module: {
    rules,
  },
  plugins,
  // Native / binary-shipping modules stay out of the bundle; forge.config.mts
  // copies them into the packaged app.
  externals: Object.fromEntries(
    externalModules.map((m) => [m, `commonjs ${m}`]),
  ),
  resolve: {
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css', '.json'],
  },
};
