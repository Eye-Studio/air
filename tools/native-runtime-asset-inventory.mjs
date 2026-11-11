export function assetId(value) {
  if (typeof value !== 'string' || !value.startsWith('assets/') || /[\\:\0]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..')) throw Error('Invalid runtime asset identifier');
  return value;
}

export function nativeRuntimeAssets(character, materials, rocket) {
  if (character?.version !== 5) throw Error('Expected cooked character v5');
  const base = 'assets/character/baked-v5/';
  const blob = value => {
    if (typeof value !== 'string' || value.includes('/')) throw Error('Invalid cooked blob filename');
    return assetId(base + value);
  };
  const files = [
    'assets/ui/ground/ground-background.jpg', 'assets/ui/ground/oswald.ttf', 'assets/ui/ground/inter.ttf',
    'assets/ui/ground/oswald-license.txt', 'assets/ui/ground/inter-license.txt',
    'assets/earth_bmng_august_16384.jpg', 'assets/earth_black_marble_8192.jpg',
    'assets/lab/floor_smoked_oak.png', 'assets/lab/wall_plaster.jpg', base + 'manifest.json',
    ...['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].map(key => blob(character.mesh?.attributes?.[key]?.file)),
    blob(character.mesh?.indices?.file),
    ...['color', 'normal', 'metallic', 'roughness'].map(key => {
      const name = materials?.[key];
      if (typeof name !== 'string' || name.includes('/')) throw Error('Invalid material filename');
      return assetId('assets/character/textures/' + name);
    }),
    assetId(rocket?.render?.mesh), assetId(rocket?.render?.texture),
  ];
  return [...new Set(files)].sort();
}
