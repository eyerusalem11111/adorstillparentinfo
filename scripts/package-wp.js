#!/usr/bin/env node
import { execSync, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const distAssetsDir = path.join(distDir, 'assets');
const publicDir = path.join(rootDir, 'public');
const pluginRootDir = path.join(rootDir, 'adortutorial-wordpress-plugin');
const pluginPhpPath = path.join(pluginRootDir, 'adortutorial.php');
const pluginAssetsDir = path.join(pluginRootDir, 'assets');
const targetZip = path.join(publicDir, 'adortutorial-wordpress-plugin.zip');

function copyDirRecursive(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile() && !entry.name.endsWith('.map')) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// 1. Ensure fresh Vite production build exists in dist/assets/
const lifecycleEvent = process.env.npm_lifecycle_event || '';
if (lifecycleEvent !== 'postbuild') {
  console.log('[package-wp] Running fresh vite production build...');
  execSync('npx vite build', { cwd: rootDir, stdio: 'inherit' });
}

// 2. Clear adortutorial-wordpress-plugin/assets/ and copy fresh dist/assets/* into it
fs.rmSync(pluginAssetsDir, { recursive: true, force: true });
fs.mkdirSync(pluginAssetsDir, { recursive: true });

const hashSum = crypto.createHash('sha1');
const copiedBundles = [];

if (fs.existsSync(distAssetsDir)) {
  const entries = fs.readdirSync(distAssetsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.endsWith('.map')) continue;
    const srcPath = path.join(distAssetsDir, entry.name);
    const destPath = path.join(pluginAssetsDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      const fileBuf = fs.readFileSync(srcPath);
      hashSum.update(entry.name);
      hashSum.update(fileBuf);
      copiedBundles.push(entry.name);
      if (entry.name.endsWith('.js')) {
        const rawJs = fileBuf.toString('utf8');
        const tsSafeJs = rawJs.startsWith('// @ts-nocheck') ? rawJs : `// @ts-nocheck\n${rawJs}`;
        fs.writeFileSync(destPath, tsSafeJs, 'utf8');
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}

// Update ADOR_PLUGIN_VERSION and ADORTUTORIAL_WP_VERSION in adortutorial-wordpress-plugin/adortutorial.php to force WordPress cache invalidation
const bundleShortHash = hashSum.digest('hex').slice(0, 8) || String(Date.now()).slice(-8);
const nextPluginVersion = `9.9.6-${bundleShortHash}`;
if (fs.existsSync(pluginPhpPath)) {
  let phpContent = fs.readFileSync(pluginPhpPath, 'utf8');
  phpContent = phpContent.replace(
    /(\*\s*Version:\s*)[^\r\n]+/,
    `$1${nextPluginVersion}`
  );
  phpContent = phpContent.replace(
    /(define\(\s*'ADOR_PLUGIN_VERSION'\s*,\s*')[^']+('\s*\);)/,
    `$1${nextPluginVersion}$2`
  );
  fs.writeFileSync(pluginPhpPath, phpContent, 'utf8');
}

// Copy active static logos and educational/parent images into adortutorial-wordpress-plugin/assets/
const staticRootFiles = [
  'ador-logo-mark.png',
  'ador-logo-new.png',
  'ador-logo-header-transparent.png',
  'ador-logo.svg',
  'favicon.ico',
  'favicon.svg',
  'favicon-32x32.png',
  'favicon-48x48.png',
  'favicon-96x96.png',
  'favicon-192x192.png',
  'apple-touch-icon.png',
  'site.webmanifest',
  'Monthly Report.pdf',
  'Monthly report3.pdf',
  'Tutor Employment Agreement.pdf',
  'service-computer.png',
  'service-ethics.png',
  'hero-tutor.jpg',
  'team-advisor.jpg',
];

for (const fileName of staticRootFiles) {
  const srcFile = path.join(publicDir, fileName);
  const destFile = path.join(pluginAssetsDir, fileName);
  if (fs.existsSync(srcFile) && !fs.existsSync(destFile)) {
    fs.copyFileSync(srcFile, destFile);
  }
}

for (const dirName of ['educational-levels', 'parents', 'vendor']) {
  const srcSubDir = path.join(publicDir, dirName);
  const destSubDir = path.join(pluginAssetsDir, dirName);
  if (fs.existsSync(srcSubDir)) {
    copyDirRecursive(srcSubDir, destSubDir);
  }
}

// 3. Zip adortutorial-wordpress-plugin/ directly into public/adortutorial-wordpress-plugin.zip
fs.mkdirSync(publicDir, { recursive: true });
if (fs.existsSync(targetZip)) {
  fs.unlinkSync(targetZip);
}

const pyScript = `
import os, time, zipfile
from pathlib import Path

plugin_dir = Path(${JSON.stringify(pluginRootDir)})
target_zip = Path(${JSON.stringify(targetZip)})
plugin_slug = "adortutorial-wordpress-plugin"

def add_dir(zf, rel_path):
    rel_path = rel_path.replace("\\\\", "/").rstrip("/") + "/"
    zinfo = zipfile.ZipInfo(rel_path)
    zinfo.date_time = time.localtime(time.time())[:6]
    zinfo.external_attr = (0o040755 << 16) | 0x10
    zf.writestr(zinfo, b"")

def add_file(zf, full_path, rel_path):
    rel_path = rel_path.replace("\\\\", "/")
    zinfo = zipfile.ZipInfo(rel_path)
    zinfo.date_time = time.localtime(time.time())[:6]
    zinfo.external_attr = 0o100644 << 16
    with open(full_path, "rb") as f:
        zf.writestr(zinfo, f.read(), compress_type=zipfile.ZIP_DEFLATED)

with zipfile.ZipFile(target_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    add_dir(zf, plugin_slug)
    for root, dirs, files in os.walk(plugin_dir):
        dirs[:] = sorted([d for d in dirs if not d.startswith(".")])
        files = sorted([f for f in files if not f.startswith(".") and not f.endswith(".map")])
        rel_root = Path(root).relative_to(plugin_dir)
        if str(rel_root) != ".":
            add_dir(zf, f"{plugin_slug}/{rel_root.as_posix()}")
        for fname in files:
            full_p = Path(root) / fname
            rel_p = f"{plugin_slug}/{(rel_root / fname).as_posix()}" if str(rel_root) != "." else f"{plugin_slug}/{fname}"
            add_file(zf, full_p, rel_p)
`;

const zipRes = spawnSync('python3', ['-c', pyScript], {
  cwd: rootDir,
  stdio: 'inherit',
});
if (zipRes.status !== 0) {
  console.error('[package-wp] Python zip creation exited with status:', zipRes.status);
  process.exit(zipRes.status || 1);
}

if (fs.existsSync(targetZip)) {
  const stats = fs.statSync(targetZip);
  const portalAliasZip = path.join(publicDir, 'ador-tutorial-portal.zip');
  try {
    fs.copyFileSync(targetZip, portalAliasZip);
    if (fs.existsSync(distDir)) {
      fs.copyFileSync(targetZip, path.join(distDir, 'adortutorial-wordpress-plugin.zip'));
      fs.copyFileSync(targetZip, path.join(distDir, 'ador-tutorial-portal.zip'));
    }
  } catch {
    // Ignore secondary copy errors
  }
  console.log(
    `[package-wp] Packaged ${copiedBundles.join(', ')} (v${nextPluginVersion}) -> public/adortutorial-wordpress-plugin.zip (${(
      stats.size / 1024
    ).toFixed(1)} KB)`
  );
} else {
  console.error('[package-wp] Failed to create public/adortutorial-wordpress-plugin.zip');
  process.exit(1);
}
