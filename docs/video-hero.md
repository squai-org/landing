# Video del hero de Squai One

El video original (4K, varios cientos de MB) no se versiona. El sitio publica una version web:

* `public/video/squai-one-hero.mp4`: H.264 + AAC, 720x1280, ~1,8 Mbps, `faststart`. Debe pesar menos de 25 MiB (lo verifica `test/build/one-hero-video-peso.test.ts`).
* `src/assets/one/hero-poster.jpg`: fotograma de 0:03, entrada del pipeline de imagenes de Astro.

Los nombres de salida son fijos: al cambiar el corte final se regeneran los dos archivos y no hay que tocar codigo.

## Requisitos

ffmpeg (`winget install Gyan.FFmpeg`). En Windows puede no estar en el PATH: usa la ruta completa a `ffmpeg.exe`.

## Regenerar

Dos pasadas (la segunda reparte mejor el bitrate en los tramos con movimiento; en Linux/macOS usa `/dev/null` en vez de `NUL`; borra `hero2pass*` al terminar). Desde la raiz del repo, con `ORIGINAL` apuntando al video fuente:

```
ffmpeg -y -i ORIGINAL -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1" -an -c:v libx264 -profile:v high -pix_fmt yuv420p -b:v 1.8M -maxrate 2.2M -bufsize 4M -preset veryslow -pass 1 -passlogfile hero2pass -f null NUL

ffmpeg -y -i ORIGINAL -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1" -c:v libx264 -profile:v high -pix_fmt yuv420p -b:v 1.8M -maxrate 2.2M -bufsize 4M -preset veryslow -pass 2 -passlogfile hero2pass -c:a aac -b:a 96k -movflags +faststart public/video/squai-one-hero.mp4

ffmpeg -y -ss 3 -i ORIGINAL -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1" -frames:v 1 -q:v 3 src/assets/one/hero-poster.jpg
```

## Verificar

```
ffprobe -v error -show_entries stream=codec_name,width,height,bit_rate -of compact public/video/squai-one-hero.mp4
```

Debe mostrar `h264` 720x1280 y `aac`.
