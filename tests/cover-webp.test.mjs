import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { buildCoverVariants, responsiveCover } from '../scripts/cover-webp.mjs';

test('picture keeps original fallback, relative path, priority and accessible text', () => {
  const img = '<img src="../assets/covers/sample.png" loading="lazy" alt="Artwork">';
  assert.equal(responsiveCover(img, [], '75vw', '../'), img);
  const result = responsiveCover(img, [{file:'assets/cover-webp/v1-sample.webp',width:768}], '75vw', '../');
  assert.match(result, /srcset="\.\.\/assets\/cover-webp\/v1-sample\.webp 768w" sizes="75vw"/);
  assert.ok(result.includes(img));
});

const supportsWebP = /\bWEBP\*?\s+WEBP\s+rw/.test(spawnSync('convert',['-list','format'],{encoding:'utf8'}).stdout ?? '');
test('real conversion is sized, cached, and fails back without touching original bytes', {skip: !supportsWebP}, () => {
  const originalDir = process.cwd();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'riftbound-webp-test-'));
  try {
    process.chdir(temp);
    fs.mkdirSync('assets/covers',{recursive:true});
    const image = 'assets/covers/sample.png';
    // Uncompressed gradient guarantees a substantial source without a network fixture.
    assert.equal(spawnSync('convert',['-size','1536x1024','gradient:navy-gold','-define','png:compression-level=0',image]).status,0);
    const original = fs.readFileSync(image);
    const invalid = 'assets/covers/broken.png';
    fs.writeFileSync(invalid, original.subarray(0, 200000));
    const log = {log(){},warn(){}};
    const records = [{image},{image},{image:invalid},{image:'../outside.png'}];
    const versions = buildCoverVariants(records,{log,disabled:false});
    assert.deepEqual([...versions.keys()],[image]);
    for (const {file,width} of versions.get(image)) {
      assert.equal(fs.readFileSync(file).toString('ascii',8,12),'WEBP');
      assert.ok(fs.statSync(file).size < original.length * .85);
      assert.equal(spawnSync('identify',['-format','%w',file],{encoding:'utf8'}).stdout,String(width));
    }
    assert.deepEqual(versions.get(image).map(v=>v.width),[768,1536]);
    assert.deepEqual(buildCoverVariants(records,{log,disabled:false}),versions);
    assert.deepEqual(buildCoverVariants(records,{log,disabled:true}),new Map());
    assert.deepEqual(fs.readFileSync(image),original);
  } finally {
    process.chdir(originalDir);
    fs.rmSync(temp,{recursive:true,force:true});
  }
});
