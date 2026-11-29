import * as esbuild from 'esbuild';
import { watch, existsSync, readFileSync } from 'node:fs';
import { argv } from 'node:process';

const loadEnv = (path) => {
  if (existsSync(path)) {
    const envConfig = readFileSync(path, 'utf-8');
    envConfig.split('\n').forEach(line => {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match) {
        let val = match[2] || '';
        if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
        if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
        process.env[match[1]] = val;
      }
    });
  }
};

loadEnv('../../.env');
loadEnv('.env');

const isWatch = argv.includes('--watch');

const sharedConfig = {
  bundle: true,
  platform: 'browser',
  target: 'chrome114',
  format: 'iife',
  sourcemap: isWatch ? 'inline' : false,
  define: {
    '__WITHUS_API_URL__': JSON.stringify(process.env.WITHUS_API_URL || ''),
  },
};

const entryPoints = [
  { in: 'src/background/service-worker.ts', out: 'background/service-worker' },
  { in: 'src/content/autofill.ts', out: 'content/autofill' },
  { in: 'src/content/capability-enforcer.ts', out: 'content/capability-enforcer' },
  { in: 'src/popup/popup.ts', out: 'popup/popup' },
];

async function build() {
  await esbuild.build({
    ...sharedConfig,
    entryPoints,
    outdir: 'dist',
  });
  
  // Copy static assets
  import('node:fs').then(fs => {
    fs.copyFileSync('manifest.json', 'dist/manifest.json');
    fs.copyFileSync('src/popup/popup.html', 'dist/popup/popup.html');
    
    // Copy icons if they exist
    if (fs.existsSync('icons')) {
      if (!fs.existsSync('dist/icons')) fs.mkdirSync('dist/icons');
      for (const file of fs.readdirSync('icons')) {
        fs.copyFileSync(`icons/${file}`, `dist/icons/${file}`);
      }
    }

    // Copy bundled fonts if they exist
    if (fs.existsSync('fonts')) {
      if (!fs.existsSync('dist/fonts')) fs.mkdirSync('dist/fonts', { recursive: true });
      for (const file of fs.readdirSync('fonts')) {
        fs.copyFileSync(`fonts/${file}`, `dist/fonts/${file}`);
      }
    }
  });
  
  console.log('[WITHUS Extension] Build complete');
}

if (isWatch) {
  const ctx = await esbuild.context({ ...sharedConfig, entryPoints, outdir: 'dist' });
  await ctx.watch();
  console.log('[WITHUS Extension] Watching for changes…');
} else {
  await build();
}
