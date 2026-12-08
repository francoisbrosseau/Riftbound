import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Web delivery derivatives only. Original article.image is never changed.
const output = 'assets/cover-webp';
const profile = 'v1-q86';
const targetWidths = [768, 1536];
const suitable = /^assets\/covers\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.png$/i;
const signature = Buffer.from([137,80,78,71,13,10,26,10]);

export function buildCoverVariants(records, { log = console, disabled = process.env.RIFTBOUND_SKIP_WEBP === '1' } = {}) {
  const variants = new Map();
  if (disabled) return variants;
  const tool = spawnSync('convert', ['-list','format'], { encoding: 'utf8', timeout: 10000 });
  if (tool.status !== 0 || !tool.stdout?.split('\n').some(line => /^\s*WEBP\*?\s+WEBP\s+rw/.test(line))) {
    log.warn('RIFTBOUND: WebP encoder unavailable; using all original covers.');
    return variants;
  }

  try {
    fs.mkdirSync(output, { recursive: true });
  } catch (error) {
    log.warn(`RIFTBOUND: cannot create WebP directory; using originals (${error.message}).`);
    return variants;
  }

  const wanted = new Set();
  const images = [...new Set(records.map(record => record.image).filter(img => typeof img === 'string' && suitable.test(img)))];
  for (const image of images) {
    try {
      const bytes = fs.readFileSync(image);
      if (bytes.length < 128 * 1024 || !bytes.subarray(0, 8).equals(signature) || bytes.toString('ascii', 12, 16) !== 'IHDR') continue;
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      if (!width || !height || width * height > 25_000_000) continue;
      const identity = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24);
      const choices = [];
      for (const w of new Set(targetWidths.map(x => Math.min(x, width)))) {
        const file = `${output}/${profile}-${identity}-${w}.webp`;
        const tmp = `${file}.${process.pid}.tmp`;
        try {
          if (!fs.existsSync(file)) {
            const result = spawnSync('convert', [
              '-limit','thread','2',image,'-filter','Lanczos','-resize',`${w}x>`,
              '-strip','-define','webp:method=4','-quality','86',`webp:${tmp}`
            ], { encoding: 'utf8', timeout: 20000 });
            if (result.status !== 0) throw new Error(result.error?.message || result.stderr?.trim() || `encoder exited ${result.status}`);
            if (fs.statSync(tmp).size >= bytes.length * .85) continue;
            fs.renameSync(tmp, file);
          }
          const webp = fs.readFileSync(file);
          if (webp.length > 12 && webp.toString('ascii',0,4) === 'RIFF' && webp.toString('ascii',8,12) === 'WEBP') {
            choices.push({ file, width: w });
            wanted.add(path.basename(file));
          }
        } catch (error) {
          log.warn(`RIFTBOUND: skipped ${w}px WebP for ${image} (${error.message}).`);
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      }
      if (choices.length) variants.set(image, choices);
    } catch (error) {
      log.warn(`RIFTBOUND: using original for ${image} (${error.message}).`);
    }
  }

  // Keep the deployed directory bounded when an original changes.
  try {
    for (const name of fs.readdirSync(output)) {
      if (/^v\d+-q\d+-[a-f0-9]{24}-\d+\.webp$/.test(name) && !wanted.has(name)) fs.rmSync(path.join(output, name), { force: true });
    }
  } catch (error) {
    log.warn(`RIFTBOUND: could not remove obsolete delivery files (${error.message}).`);
  }
  log.log(`RIFTBOUND WebP: ${variants.size} covers, ${wanted.size} responsive files; originals retained.`);
  return variants;
}

export function responsiveCover(fallbackImg, choices, sizes, root = '') {
  if (!choices?.length) return fallbackImg;
  const srcset = choices.map(({file,width}) => `${root}${file} ${width}w`).join(', ');
  return `<picture class="cover-picture"><source type="image/webp" srcset="${srcset}" sizes="${sizes}">${fallbackImg}</picture>`;
}
