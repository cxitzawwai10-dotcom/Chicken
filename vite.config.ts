import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineConfig, loadEnv} from 'vite';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const rawApiBaseUrl = (env.VITE_API_BASE_URL || env.APP_URL || process.env.VITE_API_BASE_URL || process.env.APP_URL || '').trim();
  let apiBaseUrl = '';
  try {
    const parsed = new URL(rawApiBaseUrl);
    const isSecure = parsed.protocol === 'https:';
    const isLocalDev =
      parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname);
    if ((isSecure || isLocalDev) && !parsed.username && !parsed.password) {
      apiBaseUrl = parsed.origin;
    }
  } catch {
    // Keep the base URL empty; native builds then require an explicit valid backend origin.
  }
  return {
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiBaseUrl),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(projectRoot, 'dist');
          const srcAssets = path.resolve(projectRoot, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': projectRoot,
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'motion/react',
      ],
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-vendor',
                test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'motion-vendor',
                test: /node_modules[\\/]motion[\\/]/,
                priority: 25,
                maxSize: 250 * 1024,
              },
              {
                name: 'icons-vendor',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 25,
                maxSize: 250 * 1024,
              },
              {
                name: 'genai-vendor',
                test: /node_modules[\\/]@google[\\/]genai[\\/]/,
                priority: 25,
                maxSize: 250 * 1024,
              },
              {
                name: 'vendor',
                test: /node_modules[\\/]/,
                priority: 10,
                maxSize: 250 * 1024,
              },
              {
                name: 'app',
                test: (id) => id.includes('/src/') && /\.[jt]sx?$/.test(id),
                priority: 1,
                minSize: 100 * 1024,
                maxSize: 2 * 1024 * 1024,
              },
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
