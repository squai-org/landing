# Gate de geometría (invariante de escala)

`docs/scripts/geometry-gate.mjs` mide `/servicios/squai-one` compilada en Chrome por CDP, sin dependencias nuevas, y compara dos corridas. Falla si algo baja de tamaño o cambia fuera de la lista permitida. No entra en `pnpm test` porque necesita navegador.

Requisitos: Node 22+ (usa `WebSocket` global) y Chrome instalado. Si no está en una ruta conocida, define `CHROME` con el ejecutable.

## Cómo correrlo

```
pnpm build
node docs/scripts/serve-dist.mjs
```

En otra terminal:

```
node docs/scripts/geometry-gate.mjs record --out antes.json
node docs/scripts/geometry-gate.mjs compare antes.json despues.json --allow permitidos.json
```

La referencia (`antes.json`) se toma sobre el commit base, la otra sobre el cambio. Se puede apuntar a otro servidor o ruta con `--base` y `--path`, y limitar la matriz con `--viewports 390x844,1280x600` (ambas corridas deben cubrir los mismos viewports: uno que falta en `despues` es un fallo).

`compare` sale con código 1 si hay fallos y 0 si no. El código 2 es un error de uso o de Chrome.

## Qué mide

Matriz de #122: 320×568, 360×640, 375×667, 390×844, 393×852, 412×915, 430×932, 844×390, 768×1024, 820×1180, 1024×768, 1280×600, 1366×657, 1440×680, 1536×730, 1440×900, 1920×960 y 2560×1300. Los primeros once usan emulación táctil (`pointer: coarse`, `hover: none`); el resto, puntero fino. Movimiento reducido activado, para que las animaciones no muevan la medición.

Por viewport guarda, para cada elemento visible de cada sección: ancho, alto, `font-size` calculado y su texto. Cada elemento se identifica por `sección/ruta`, con la ruta armada con `etiqueta.clases[n]` (se ignoran `astro-*`, `is-*`, `has-*`, `js-*`; `n` es el índice entre hermanos con la misma firma). La sección es su `id` o su firma. También guarda scroll horizontal y si el hero cabe en el primer pantallazo.

La corrida usa la página sin `/api` (el servidor local no la sirve), así que los estados que dependen de la API de precio no se miden.

## Qué falla

- Un elemento reduce ancho, alto o fuente (tolerancia 0,5 px y 0,01 px).
- Un elemento nuevo, quitado o que crece y no está en la lista permitida.
- Scroll horizontal que antes no había.
- El hero deja de caber en el primer pantallazo.

## Lista permitida

Cada PR declara en un JSON lo que su ticket mueve, agrega o agranda:

```json
{
  "allow": [
    { "match": "datos-clave*", "reason": "#133 agrega el CTA y reordena las tarjetas" },
    { "match": "inscripcion/*", "reason": "#136 reordena el checkout", "viewports": ["390x844", "1280x600"] },
    { "match": "datos-clave/*slider-arrow*", "reason": "piso táctil de 44 px" },
    { "match": "div.one-hero-band*chip-offer*", "reason": "#135 chip dinámico", "shrink": true }
  ]
}
```

- `match`: patrón sobre la clave del elemento; `*` coincide con cualquier texto, incluida `/`. `datos-clave*` cubre la sección y todo lo que contiene.
- `reason`: obligatorio.
- `viewports`: opcional; sin él aplica a toda la matriz.
- `shrink`: `true` solo si la reducción es intencional (por ejemplo un elemento que se quita). Sin él, una reducción sigue fallando aunque el elemento esté en la lista.

`compare` imprime cada cambio permitido con su razón y avisa de las entradas que no coincidieron con nada. Se adjuntan a la PR los dos JSON y la salida de `compare`.
