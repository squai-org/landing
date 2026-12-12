# Video del hero de Squai One

El video original (4K, varios cientos de MB) no se versiona. El sitio publica una version web:

* `public/video/squai-one-hero.<hash>.mp4`: H.264 + AAC, 720x1280, ~1,8 Mbps, `faststart`. Debe pesar menos de 25 MiB (lo verifica `test/build/one-hero-video-peso.test.ts`).
* `src/assets/one/hero-poster.jpg`: fotograma de 0:03, entrada del pipeline de imagenes de Astro.

`<hash>` son los 8 primeros caracteres hex del SHA-256 del MP4. El video se cachea un ano como `immutable`, asi que un archivo nuevo necesita un nombre nuevo: al cambiar el corte final se renombra el MP4 y se actualiza `ONE_HERO_VIDEO_SRC` en `src/config/one.ts`. El test falla si el nombre no coincide con el contenido o si queda un MP4 viejo en `public/video/`.

## Como se sirve

Los assets estaticos de Cloudflare Workers no responden peticiones `Range` (devuelven `200` con el archivo entero), y Safari las necesita para reproducir video sin descargarlo completo. Por eso `/video/*` esta en `run_worker_first` de `wrangler.jsonc` y lo atiende `src/server/routes/video.ts`, que pide el archivo al binding `ASSETS` y responde `206 Partial Content` con el tramo pedido. Esa ruta tambien pone las cabeceras de cache y seguridad del video, porque `public/_headers` no se aplica a las respuestas del Worker. Referencia: https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/#range-requests

## Precarga

Al terminar de cargar la pagina, en un momento ocioso (`requestIdleCallback`), `src/lib/hero-video-preload.ts` descarga con prioridad baja los primeros `ONE_HERO_VIDEO_PRELOAD_BYTES` del MP4 (1,5 MB, unos 5 s de video) y luego pasa el `<video>` a `preload="metadata"`. Ese tramo queda en la cache del navegador, asi que el video arranca al instante al abrir el dialogo y no se traba en los primeros segundos aunque la conexion sea lenta. No descarga nada si el usuario tiene activado el ahorro de datos (`navigator.connection.saveData`). Si cambias el bitrate del video, revisa que el tramo siga cubriendo unos 5 s.

## Requisitos

ffmpeg (`winget install Gyan.FFmpeg`). En Windows puede no estar en el PATH: usa la ruta completa a `ffmpeg.exe`.

## Regenerar

Dos pasadas (la segunda reparte mejor el bitrate en los tramos con movimiento; en Linux/macOS usa `/dev/null` en vez de `NUL`; borra `hero2pass*` al terminar). Desde la raiz del repo, con `ORIGINAL` apuntando al video fuente:

```
ffmpeg -y -i ORIGINAL -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1" -an -c:v libx264 -profile:v high -pix_fmt yuv420p -b:v 1.8M -maxrate 2.2M -bufsize 4M -preset veryslow -pass 1 -passlogfile hero2pass -f null NUL

ffmpeg -y -i ORIGINAL -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1" -c:v libx264 -profile:v high -pix_fmt yuv420p -b:v 1.8M -maxrate 2.2M -bufsize 4M -preset veryslow -pass 2 -passlogfile hero2pass -c:a aac -b:a 96k -movflags +faststart squai-one-hero.mp4

ffmpeg -y -ss 3 -i ORIGINAL -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1" -frames:v 1 -q:v 3 src/assets/one/hero-poster.jpg
```

Despues borra el MP4 anterior de `public/video/` y mueve el nuevo con su hash en el nombre:

```
# Linux/macOS
mv squai-one-hero.mp4 "public/video/squai-one-hero.$(sha256sum squai-one-hero.mp4 | cut -c1-8).mp4"

# Windows (PowerShell)
$hash = (Get-FileHash squai-one-hero.mp4 -Algorithm SHA256).Hash.Substring(0,8).ToLower()
Move-Item squai-one-hero.mp4 "public/video/squai-one-hero.$hash.mp4"
```

## Verificar

```
ffprobe -v error -show_entries stream=codec_name,width,height,bit_rate -of compact public/video/squai-one-hero.*.mp4
```

Debe mostrar `h264` 720x1280 y `aac`.
