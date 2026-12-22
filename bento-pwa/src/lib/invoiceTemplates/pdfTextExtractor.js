import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Configurar worker local de pdf.js en Vite (sin dependencias externas)
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Extrae el texto completo de un archivo PDF preservando el orden visual
 * de filas/líneas por coordenadas (Y descendente, X ascendente).
 */
export async function extractPdfTextLines(fileOrArrayBuffer) {
  const buffer =
    fileOrArrayBuffer instanceof ArrayBuffer
      ? fileOrArrayBuffer
      : await fileOrArrayBuffer.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const allLines = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    // Agrupar tokens por coordenada Y (tolerancia ±3 px)
    const buckets = [];
    for (const item of content.items) {
      const str = String(item.str || '').trim();
      if (!str) continue;
      const x = Number(item.transform?.[4] ?? 0);
      const y = Number(item.transform?.[5] ?? 0);

      let bucket = buckets.find((b) => Math.abs(b.y - y) <= 3);
      if (!bucket) {
        bucket = { y, items: [] };
        buckets.push(bucket);
      }
      bucket.items.push({ x, str });
    }

    // Ordenar líneas de arriba abajo y tokens de izquierda a derecha
    buckets.sort((a, b) => b.y - a.y);
    for (const b of buckets) {
      b.items.sort((a, c) => a.x - c.x);
      const line = b.items.map((t) => t.str).join(' ').replace(/\s+/g, ' ').trim();
      if (line) allLines.push(line);
    }
  }

  return allLines.join('\n');
}
