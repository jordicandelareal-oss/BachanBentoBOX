import * as pdfjsLib from 'pdfjs-dist';

// Worker local de pdf.js empaquetado por Vite (sin llamadas a CDN externo)
try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();
} catch {
  // Se gestionará con fallback en extractPdfTextLines
}

async function openPdfDocument(uint8) {
  try {
    return await pdfjsLib.getDocument({ data: uint8 }).promise;
  } catch (workerErr) {
    console.warn('[pdfTextExtractor] Fallo worker pdf.js, reintentando sin worker:', workerErr);
    return await pdfjsLib.getDocument({ data: uint8, useWorkerFetch: false, isEvalSupported: false, disableAutoFetch: true }).promise;
  }
}

/**
 * Extrae el texto completo de un archivo PDF preservando el orden visual
 * de filas/líneas por coordenadas (Y descendente, X ascendente).
 */
export async function extractPdfTextLines(fileOrArrayBuffer) {
  const buffer =
    fileOrArrayBuffer instanceof ArrayBuffer
      ? fileOrArrayBuffer
      : await fileOrArrayBuffer.arrayBuffer();

  const pdf = await openPdfDocument(new Uint8Array(buffer));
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
