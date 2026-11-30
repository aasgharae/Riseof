import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
const worker=fs.readFileSync(new URL('../online/worker/index.js',import.meta.url),'utf8');
const renderer=fs.readFileSync(new URL('../js/renderer.js',import.meta.url),'utf8');

test('resource display never truncates resources to warehouse capacity',()=>{
  const start=app.indexOf('function updTop()');
  const end=app.indexOf('\n\nfunction setViewUI',start);
  assert.notEqual(start,-1);
  const updater=app.slice(start,end);
  assert.doesNotMatch(updater,/storageCap|Math\.min\s*\(/);
  assert.doesNotMatch(app,/save,storageCap,addLog/);
});

test('building production display uses the same per-minute rate as the game tick',()=>{
  assert.match(app,/fmt\(v\*20\)\+'\/د'/);
  assert.doesNotMatch(app,/fmt\(v\*60\)\+'\/د'/);
});

test('online inbox exposes a real private-message composer',()=>{
  assert.match(app,/privatePeerSelect/);
  assert.match(app,/privateComposeInput/);
  assert.match(app,/window\.sendPrivateCompose=async/);
  assert.match(app,/ONLINE\.api\.sendChat\(\{peerId,message\}\)/);
});

test('chat composer remains reachable on mobile layouts',()=>{
  assert.match(css,/#sheetCard:has\(\.chatwrap\)/);
  assert.match(css,/\.chatbar\s*\{[^}]*position:sticky/s);
  assert.match(css,/\.chatwrap\s*\{[^}]*min-height:180px/s);
});

test('clan creation uses one atomic database statement',()=>{
  assert.match(worker,/WITH new_clan AS/);
  assert.match(worker,/new_member AS/);
  assert.match(worker,/linked AS/);
});

test('health endpoint reports missing social and archive schema',()=>{
  assert.match(worker,/schema: missing\.length \? "incomplete" : "ready"/);
  assert.match(worker,/social_clans/);
  assert.match(worker,/chat_archive_columns/);
});

test('camp placement hit testing defines canvas-space pointer coordinates',()=>{
  const hitTest=renderer.slice(renderer.indexOf('  hitTest(cx,cy){'),renderer.indexOf('  _clampCam()',renderer.indexOf('  hitTest(cx,cy){')));
  assert.match(hitTest,/const px2=cx\*2,py2=cy\*2/);
  assert.match(hitTest,/wx:this\.camX\+\(px2-W\/2\)\/ppu/);
  assert.match(hitTest,/wy:this\.camY\+\(py2-this\.cv\.height\/2\)\/ppu/);
});
