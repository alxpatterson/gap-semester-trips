/** Three times the biggest size it is drawn at, so it stays sharp on a phone. */
const SIDE = 192;

/**
 * A picked picture as a small square JPEG data URL: the middle of it, shrunk. Redrawing it also
 * drops whatever the camera wrote into the file, such as where it was taken.
 */
export async function squarePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIDE;
    const ctx = canvas.getContext("2d");
    if (!ctx || !side) throw new Error("Can't draw this picture");
    // JPEG has no transparency; without a ground a see-through logo would come out on black.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIDE, SIDE);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
