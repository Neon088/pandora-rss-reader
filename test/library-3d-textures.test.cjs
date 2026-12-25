'use strict';
/* 3D 阅读纹理管理回归测试：验证同一页面 canvas 复用同一纹理对象，纹理 Map 不随翻页增长，
   叶子释放时清理独占纹理，退出时完整释放。用桩对象模拟 Three.js，不依赖浏览器。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/19-library.js'), 'utf8');

/* 提取 lib3dLeafMaterial 和 lib3dClearLeaves 两个函数源码。 */
const leafMatSrc = src.slice(src.indexOf('/* 一页的纹理'), src.indexOf('async function lib3dBuildScene'));
const clearSrc = src.slice(src.indexOf('function lib3dClearLeaves'), src.indexOf('async function lib3dShow'));

/* 桩：模拟 Three.js 纹理和网格对象。纹理用 image 字段指向 canvas，clone/dispose 计数。 */
function makeStub() {
  const disposed = [];
  function Texture(image) {
    this.image = image;
    this.colorSpace = '';
    this.anisotropy = 0;
    this.flipY = false;
    this.wrapS = 0;
    this.repeat = { x: 1, y: 1 };
    this.offset = { x: 0, y: 0 };
    this.needsUpdate = false;
    this._disposed = false;
  }
  Texture.prototype.dispose = function () { this._disposed = true; disposed.push(this); };
  Texture.prototype.clone = function () {
    const t = new Texture(this.image);
    t.wrapS = this.wrapS; t.repeat = { ...this.repeat }; t.offset = { ...this.offset };
    return t;
  };
  return {
    CanvasTexture: Texture,
    SRGBColorSpace: 'srgb',
    RepeatWrapping: 1000,
    disposed
  };
}

function makeCtx() {
  const T = makeStub();
  const ctx = {
    lib3d: { textures: new Map(), leaves: [], book: { remove() {} }, thick: 1 },
    console
  };
  vm.runInNewContext(leafMatSrc + '\n' + clearSrc + '\n;this.__T=' + JSON.stringify({}) + ';', ctx);
  /* 把桩注入：lib3dLeafMaterial 接收 T 参数，lib3dClearLeaves 用全局 lib3d。 */
  ctx.__run = (canvasFront, canvasBack, flip) => {
    const maps = ctx.lib3dLeafMaterial(T, canvasFront, canvasBack, flip);
    /* 模拟 lib3dAddLeaf 的纹理分配，与真实代码一致。 */
    const leaf = {
      front: { material: { map: null, dispose() {} } },
      back: { material: { map: null, dispose() {} } },
      geo: { dispose() {} },
      edge: null,
      ownedTextures: []
    };
    const frontMesh = flip ? leaf.back : leaf.front;
    frontMesh.material.map = maps.frontMap;
    leaf.back.material.map = maps.backMap;
    if (flip && maps.frontMap) leaf.ownedTextures = [maps.frontMap];
    ctx.lib3d.leaves.push(leaf);
    return leaf;
  };
  return { ctx, T };
}

test('同一页面 canvas 复用同一纹理对象，Map 不随重复建叶增长', () => {
  const { ctx, T } = makeCtx();
  const canvas1 = { name: 'page1' }, canvas2 = { name: 'page2' };
  /* 第一次建叶：右页（flip=false），正面 canvas1。 */
  ctx.__run(canvas1, null, false);
  assert.equal(ctx.lib3d.textures.size, 1, '首叶应只建一个正向纹理');
  /* 翻到下一页再翻回来：同一 canvas1 再次建叶，应复用同一纹理对象。 */
  ctx.__run(canvas1, null, false);
  ctx.__run(canvas1, null, false);
  assert.equal(ctx.lib3d.textures.size, 1, '重复建叶不应增加纹理 Map 条目');
  /* 不同 canvas 各建一个纹理。 */
  ctx.__run(canvas2, null, false);
  assert.equal(ctx.lib3d.textures.size, 2, '不同页面应有独立纹理');
});

test('flip 左页建独立翻转纹理，释放叶子时清理且不影响复用纹理', () => {
  const { ctx, T } = makeCtx();
  const canvasL = { name: 'left' };
  /* 左页 flip=true：正面贴到反面网格，建独立翻转纹理。 */
  ctx.__run(canvasL, null, true);
  const leftLeaf = ctx.lib3d.leaves[0];
  assert.equal(leftLeaf.ownedTextures.length, 1, 'flip 叶应有一个独占翻转纹理');
  assert.equal(leftLeaf.ownedTextures[0].repeat.x, -1, '翻转纹理应左右镜像');
  /* flip 正面纹理独占、不进复用 Map，所以 Map 此时为空。 */
  assert.equal(ctx.lib3d.textures.size, 0, 'flip 叶的正面纹理不进复用 Map');
  /* 释放叶子：独占纹理被 dispose，Map 里对应条目被删除。 */
  ctx.lib3dClearLeaves();
  assert.equal(T.disposed.length, 1, '独占纹理应被 dispose');
  assert.equal(ctx.lib3d.textures.size, 0, '释放后 Map 仍为空');
  assert.equal(ctx.lib3d.leaves.length, 0);
});

test('退出 3D 时所有纹理被释放且 Map 清空', () => {
  const { ctx, T } = makeCtx();
  const c1 = { name: 'a' }, c2 = { name: 'b' };
  ctx.__run(c1, null, false);
  ctx.__run(c2, null, true);
  /* Map 只存复用纹理：c1 正向。c2 是 flip 叶，正面纹理独占不进 Map，反面无。 */
  assert.equal(ctx.lib3d.textures.size, 1, 'Map 只存 c1 的正向复用纹理');
  assert.equal(ctx.lib3d.leaves[1].ownedTextures.length, 1, 'flip 叶持有一个独占翻转纹理');
  /* 模拟退出：先 clearLeaves 释放独占纹理，再 dispose 所有剩余纹理并清空 Map。 */
  ctx.lib3dClearLeaves();
  ctx.lib3d.textures.forEach((t) => t.dispose());
  ctx.lib3d.textures = new Map();
  assert.equal(ctx.lib3d.textures.size, 0, '退出后 Map 应为空');
  /* c2 flip 独占纹理（clearLeaves 时 dispose）+ c1 正向复用纹理（退出时 dispose）= 2 个。 */
  assert.equal(T.disposed.length, 2, '所有纹理都应被 dispose');
});

test('释放 flip 叶不会误删同 canvas 的正向复用纹理', () => {
  const { ctx, T } = makeCtx();
  const canvas = { name: 'shared' };
  /* 同一 canvas 先后作为右页正面（复用纹理进 Map）和左页正面（独占翻转纹理）。 */
  ctx.__run(canvas, null, false);
  ctx.__run(canvas, null, true);
  assert.equal(ctx.lib3d.textures.size, 1, 'Map 只应有该 canvas 的正向复用纹理');
  const shared = ctx.lib3d.textures.get(canvas);
  assert.ok(shared, '复用纹理应在 Map 中');
  /* 释放 flip 叶：只 dispose 独占翻转纹理，Map 里的复用纹理必须保留且未被 dispose。 */
  const flipLeaf = ctx.lib3d.leaves[1];
  ctx.lib3dClearLeaves();
  assert.equal(T.disposed.length, 1, '只有独占翻转纹理被 dispose');
  assert.notEqual(T.disposed[0], shared, '被 dispose 的不是复用纹理');
  assert.equal(shared._disposed, false, '复用纹理不应被误删');
  assert.equal(ctx.lib3d.textures.size, 1, '复用纹理仍留在 Map 中');
});
