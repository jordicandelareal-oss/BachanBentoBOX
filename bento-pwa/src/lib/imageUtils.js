import { supabase } from './supabaseClient';

/**
 * Compresses and resizes an image to a maximum dimension.
 * @param {File|Blob} file - The image file/blob to compress.
 * @param {number} maxSize - Maximum width/height in px (default: 1024).
 * @param {number} quality - JPEG quality 0..1 (default: 0.84).
 * @returns {Promise<Blob>} - The compressed image as a JPEG Blob.
 */
export async function compressImage(file, maxSize = 1024, quality = 0.84) {
  if (!file) {
    throw new Error('No se ha seleccionado ninguna imagen válida.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;

          if (!width || !height) {
            reject(new Error('La imagen no tiene dimensiones válidas o está dañada.'));
            return;
          }

          if (width > height) {
            if (width > maxSize) {
              height = Math.round(height * (maxSize / width));
              width = maxSize;
            }
          } else if (height > maxSize) {
            width = Math.round(width * (maxSize / height));
            height = maxSize;
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('No se pudo inicializar el lienzo para procesar la imagen.'));
            return;
          }
          // Fondo blanco por si la imagen original es PNG/WebP con transparencia
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          canvas.toBlob(
            (blob) => {
              canvas.width = 0;
              canvas.height = 0;
              if (!blob) {
                reject(new Error('No se pudo comprimir la imagen (memoria insuficiente o formato no soportado).'));
                return;
              }
              resolve(blob);
            },
            'image/jpeg',
            quality
          );
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Error inesperado al comprimir la imagen.'));
        }
      };
      img.onerror = () => {
        reject(new Error('Formato de imagen no compatible o archivo dañado. Prueba con JPG o PNG.'));
      };
      img.src = event.target.result;
    };
    reader.onerror = () => {
      reject(new Error('No se pudo leer el archivo de imagen desde el dispositivo.'));
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Prepares an image Blob for upload without double-compressing already-optimized JPEGs
 * (e.g. output from ImageEditorModal).
 */
export async function prepareImageForUpload(blobOrFile, maxBytes = 900 * 1024) {
  if (!blobOrFile) {
    throw new Error('No se recibió ninguna imagen para subir.');
  }
  const isAlreadyOptimizedJpeg =
    blobOrFile.type === 'image/jpeg' &&
    typeof blobOrFile.size === 'number' &&
    blobOrFile.size > 0 &&
    blobOrFile.size <= maxBytes;

  if (isAlreadyOptimizedJpeg) {
    return blobOrFile;
  }
  return compressImage(blobOrFile, 1024, 0.84);
}

/**
 * Uploads an image to Supabase Storage and returns the public URL.
 * @param {Blob|File} imageBlob - The image to upload.
 * @param {string} bucketName - The name of the bucket (default: 'images').
 * @param {string} folder - Optional folder path.
 * @returns {Promise<string>} - The public URL of the uploaded image.
 */
export async function uploadImage(imageBlob, bucketName = 'images', folder = 'ingredients') {
  if (!imageBlob || imageBlob.size === 0) {
    throw new Error('La imagen generada está vacía. Inténtalo de nuevo.');
  }

  const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(2, 9)}.jpg`;

  const { error } = await supabase.storage
    .from(bucketName)
    .upload(fileName, imageBlob, {
      contentType: imageBlob.type || 'image/jpeg',
      upsert: true,
    });

  if (error) {
    console.error('Error uploading image:', error);
    throw new Error(error.message || 'Error al subir la imagen al servidor.');
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(bucketName).getPublicUrl(fileName);

  return publicUrl;
}

/**
 * Deletes an image from Supabase Storage given its public URL (best-effort, never throws).
 */
export async function deleteImageByUrl(publicUrl, bucketName = 'images') {
  if (!publicUrl || typeof publicUrl !== 'string') return;
  try {
    const marker = `/storage/v1/object/public/${bucketName}/`;
    const idx = publicUrl.indexOf(marker);
    if (idx === -1) return;
    const rawPath = publicUrl.slice(idx + marker.length).split('?')[0];
    const storagePath = decodeURIComponent(rawPath);
    if (!storagePath) return;
    const { error } = await supabase.storage.from(bucketName).remove([storagePath]);
    if (error) {
      console.warn('No se pudo eliminar imagen anterior de Storage:', error.message);
    }
  } catch (err) {
    console.warn('Error limpiando imagen anterior de Storage:', err);
  }
}

/**
 * Sube un archivo multimedia (imagen full-screen o vídeo mp4/webm) a Supabase Storage.
 */
export async function uploadMediaFile(file, bucketName = 'images', folder = 'backdrops') {
  const ext = (file?.name || '').split('.').pop()?.toLowerCase() || (file?.type?.includes('video') ? 'mp4' : 'jpg');
  const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(7)}.${ext}`;

  const { error } = await supabase.storage
    .from(bucketName)
    .upload(fileName, file, {
      contentType: file?.type || 'application/octet-stream',
      upsert: true,
    });

  if (error) {
    console.error('Error uploading media:', error);
    throw error;
  }

  const { data: { publicUrl } } = supabase.storage
    .from(bucketName)
    .getPublicUrl(fileName);

  return publicUrl;
}

/**
 * Descarga una imagen externa usando AllOrigins para evitar CORS 
 * y la sube al bucket 'images' de Supabase.
 */
export async function uploadFromUrl(url) {
  try {
    const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
    const response = await fetch(proxyUrl);
    
    if (!response.ok) throw new Error('No se pudo descargar la imagen del servidor externo');
    
    const blob = await response.blob();
    
    if (!blob.type.startsWith('image/')) {
      throw new Error(`El archivo descargado no es una imagen válida (${blob.type})`);
    }

    // Generar un nombre único
    const fileName = `cat/prod_${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`;

    const { data, error: uploadError } = await supabase.storage
      .from('images')
      .upload(fileName, blob, {
        contentType: blob.type,
        upsert: false
      });

    if (uploadError) throw uploadError;

    const { data: { publicUrl } } = supabase.storage
      .from('images')
      .getPublicUrl(fileName);

    return publicUrl;
  } catch (err) {
    console.error('❌ [Critical Error] uploadFromUrl:', err);
    throw err;
  }
}

/**
 * Converts a Blob to a Base64 string.
 * @param {Blob} blob 
 * @returns {Promise<string>}
 */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
