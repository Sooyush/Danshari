import type { Configuration } from 'webpack';

import { rules } from './webpack.rules';
import { plugins } from './webpack.plugins';

rules.push({
  test: /\.css$/,
  use: [{ loader: 'style-loader' }, { loader: 'css-loader' }],
});

// Icon webfont (bundled; the app works offline).
rules.push({
  test: /\.(woff2?|ttf|eot)$/,
  type: 'asset/resource',
});

export const rendererConfig: Configuration = {
  // No eval-based source maps: the page CSP forbids 'unsafe-eval'.
  devtool: 'source-map',
  module: {
    rules,
  },
  plugins,
  resolve: {
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
  },
};
