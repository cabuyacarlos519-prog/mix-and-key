# Mix & Key

Aplicación web en español para analizar archivos de audio localmente, mostrar una estimación de BPM y tonalidad/Camelot, guardar la biblioteca en IndexedDB y exportar el audio renombrado.

## Ejecutar
```bash
npm install
npm run dev
```
## Publicar
Importa este repositorio en Vercel y usa los valores predeterminados de Vite. Build: `npm run build`; Output: `dist`.

## Nota técnica
Esta primera versión funcional incluye análisis local aproximado de BPM y tonalidad, biblioteca persistente y exportación mediante compartir/descargar. El análisis musical avanzado de la especificación (estimación robusta multiventana, afinación, perfiles completos y hot cues musicales) requiere validación y refinamiento adicional; los hot cues actuales son marcadores iniciales espaciados, no detección semántica de secciones.
