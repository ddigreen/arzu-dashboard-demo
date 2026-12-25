/**
 * Shrinks a phone photo before upload: JPEG, at most `max` px on the long side (or a centred square
 * of `max`×`max`). A 4 MB camera shot becomes a couple of hundred kilobytes.
 */
export async function shrinkImage(file: File, max: number, opts: { square?: boolean; quality?: number } = {}): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { naturalWidth: w, naturalHeight: h } = img;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    if (opts.square) {
      const side = Math.min(w, h);
      canvas.width = canvas.height = Math.min(max, side);
      ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    } else {
      const k = Math.min(1, max / Math.max(w, h));
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Не удалось обработать фото.'))), 'image/jpeg', opts.quality ?? 0.8));
  } catch {
    throw new Error('Не удалось открыть фото. Выберите снимок в формате JPEG или PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
