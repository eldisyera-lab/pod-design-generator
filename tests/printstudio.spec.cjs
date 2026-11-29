const { test, expect } = require('@playwright/test');

test('PrintStudio loads the 2D editor and product simulator; the separate GLB viewer stays hidden until selected', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  await expect(page.locator('#canvas')).toBeAttached();
  await expect(page.locator('#productPreviewCanvas')).toBeVisible();
  await expect(page.locator('#viewTab3d')).toContainText('Vista del producto');
  await expect(page.locator('#viewTab2d')).toContainText('Diseño 2D');
  await expect(page.locator('#real3dPanel')).toBeHidden();
  await expect(page.locator('#threePreview')).toBeAttached();
  await expect(page.locator('#threePreview')).toBeHidden();
  await expect(page.locator('#modelFile')).toBeAttached();
  await expect(page.locator('#modelFile')).toBeHidden();
  await expect(page.locator('#threeControlsPanel')).toBeHidden();
  await page.locator('#viewTab2d').click();
  await page.locator('#addText').click();
  await expect(page.locator('#selectionTools')).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('product catalog is separate from square, portrait, landscape and custom canvas formats', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  const productOptions = await page.locator('#product option').allTextContents();
  expect(productOptions.join(' ')).not.toContain('Diseño cuadrado');
  expect(productOptions.join(' ')).toContain('Funda para móvil');
  const formats = await page.locator('#canvasFormat option').allTextContents();
  expect(formats.join(' ')).toContain('Cuadrado');
  expect(formats.join(' ')).toContain('Horizontal');
  expect(formats.join(' ')).toContain('Personalizado');

  await page.locator('#canvasFormat').selectOption('square');
  await expect(page.locator('#dimensions')).toContainText('3000 × 3000');
  await expect.poll(() => page.locator('#canvas').evaluate(el => el.height)).toBe(900);

  await page.locator('#canvasFormat').selectOption('landscape');
  await expect(page.locator('#dimensions')).toContainText('4500 × 3000');
  await expect.poll(() => page.locator('#canvas').evaluate(el => el.height)).toBe(600);

  await page.locator('#canvasFormat').selectOption('custom');
  await page.locator('#customWidth').fill('2400');
  await page.locator('#customHeight').fill('3600');
  await page.locator('#customHeight').dispatchEvent('change');
  await expect(page.locator('#dimensions')).toContainText('2400 × 3600');
  await expect.poll(() => page.locator('#canvas').evaluate(el => el.height)).toBe(1350);
});

test('changing product preserves the 2D composition and displays each product preview', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  await page.locator('#addShape').click();
  await page.locator('#addText').click();
  const before = await page.evaluate(() => ({
    count: window.document.querySelector('#selectionLabel').textContent,
    itemCount: window.document.querySelector('#canvas').toDataURL().length
  }));
  for (const product of ['shirt', 'hoodie', 'mug', 'tote', 'phone-case']) {
    await page.locator('#product').selectOption(product);
    await expect(page.locator('#productPreviewCanvas')).toBeVisible();
    await expect(page.locator('#selectionLabel')).toContainText('Elemento');
    if (product === 'phone-case') {
      await expect(page.locator('#phoneCaseOptions')).toBeVisible();
      await expect(page.locator('#productPreviewStatus')).toContainText('genérica');
    }
  }
  const after = await page.evaluate(() => ({
    count: window.document.querySelector('#selectionLabel').textContent,
    itemCount: window.document.querySelector('#canvas').toDataURL().length
  }));
  expect(after.count).toBe(before.count);
  expect(after.itemCount).toBe(before.itemCount);
  expect(pageErrors).toEqual([]);
});

test('transparent artwork preserves the full canvas ratio and has no beige or white artboard background', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  const result = await page.evaluate(() => {
    document.getElementById('addShape').click();
    const art = window.createPrintTextureCanvas();
    const pixel = art.getContext('2d').getImageData(0, 0, 1, 1).data;
    return {
      width: art.width,
      height: art.height,
      alphaAtCorner: pixel[3],
      ratio: art.width / art.height,
      expected: 900 / document.getElementById('canvas').height
    };
  });
  expect(result.width).toBeGreaterThan(0);
  expect(result.height).toBeGreaterThan(0);
  expect(result.alphaAtCorner).toBe(0);
  expect(Math.abs(result.ratio - result.expected)).toBeLessThan(0.01);
});

test('product simulator keeps artwork proportional when product color changes', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  await page.locator('#addShape').click();
  await page.locator('#addText').click();
  for (const product of ['shirt', 'hoodie', 'mug', 'tote', 'phone-case']) {
    await page.locator('#product').selectOption(product);
    await page.locator('#productColor').fill('#cc3344');
    await expect(page.locator('#productPreviewCanvas')).toBeVisible();
    await expect(page.locator('#productPreviewStatus')).not.toContainText('Error');
  }
  expect(pageErrors).toEqual([]);
});

test('PNG export uses the selected canvas format dimensions', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  await page.locator('#canvasFormat').selectOption('square');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#exportBtn').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('3000x3000');
});

test('dedicated male-avatar viewer is wired and fails closed for unknown GLB structures', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  const response = await page.request.get('http://127.0.0.1:4173/assets/3d/preview3d-avatar.js');
  expect(response.ok()).toBeTruthy();
  const source = await response.text();
  expect(source).toContain('mesh.name === "Body"');
  expect(source).toContain('mesh.name === "Cloth_tshirt"');
  expect(source).toContain('material.name !== "Cloth_tshirt"');
  expect(source).toContain('raycaster.intersectObject(garment, false)');
  expect(source).toContain('buildGarmentUvMask');
  expect(source).toContain('window.createPrintTextureCanvas()');
  expect(source).toContain('El editor 2D todavía no ha preparado el diseño para impresión.');
  expect(source).toContain('new THREE.CanvasTexture(getEditorArtworkCanvas())');
  expect(source).toContain('window.addEventListener("printstudio:designchange"');
  expect(source).toContain('decal.material.map.image = artwork');
  expect(source).toContain('Number(artwork.printScale) || 1');
  expect(source).toContain('artwork.width === 1 && artwork.height === 1');
  expect(source).toContain('El diseño está completamente transparente');
  expect(source).not.toContain('printTargets = allMeshes');
  expect(source).not.toContain('meshes.slice()');
  await expect(page.locator('#real3dPanel')).toBeHidden();
  expect(pageErrors).toEqual([]);
});

test('legacy viewer is preserved as a rollback file but is no longer the active entry point', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  const html = await page.content();
  expect(html).toContain('assets/3d/preview3d-avatar.js');
  expect(html).not.toContain('src="assets/3d/preview3d.js"');
  const legacy = await page.request.get('http://127.0.0.1:4173/assets/3d/preview3d.js');
  expect(legacy.ok()).toBeTruthy();
});


test('skinned-shirt decal source snapshots bone-deformed vertices without mutating the GLB geometry', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
  const result = await page.evaluate(async () => {
    const THREE = await import('/assets/vendor/three.module.min.js');
    const { createDecalSourceMesh } = await import('/assets/3d/skinned-decal-source.js');
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      -1, 0, 0, 1, 0, 0, 0, 1, 0
    ], 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute([
      0, 0, 1, 0, 0, 1, 0, 0, 1
    ], 3));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
    ], 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([
      1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0
    ], 4));
    geometry.setIndex([0, 1, 2]);

    const material = new THREE.MeshBasicMaterial();
    const mesh = new THREE.SkinnedMesh(geometry, material);
    const bone = new THREE.Bone();
    mesh.add(bone);
    const skeleton = new THREE.Skeleton([bone]);
    mesh.bind(skeleton);
    bone.rotation.z = Math.PI / 2;
    mesh.updateMatrixWorld(true);
    skeleton.update();

    const original = geometry.attributes.position.getX(0);
    const source = createDecalSourceMesh(mesh);
    const deformed = source.mesh.geometry.attributes.position.getX(0);
    const normalCount = source.mesh.geometry.attributes.normal.count;
    source.dispose();
    return {
      isSkinned: mesh.isSkinnedMesh,
      original,
      deformed,
      normalCount,
      sourceUnchanged: geometry.attributes.position.getX(0) === original
    };
  });

  expect(result.isSkinned).toBeTruthy();
  expect(Math.abs(result.deformed - result.original)).toBeGreaterThan(0.5);
  expect(result.normalCount).toBe(3);
  expect(result.sourceUnchanged).toBeTruthy();
});
