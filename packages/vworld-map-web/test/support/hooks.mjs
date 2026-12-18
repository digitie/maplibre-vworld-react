// SPDX-License-Identifier: GPL-3.0-only
const FAKE_MAPLIBRE = new URL('./fake-maplibre.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'maplibre-gl') return { url: FAKE_MAPLIBRE, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: 'data:text/javascript,', shortCircuit: true };
  return nextResolve(specifier, context);
}
