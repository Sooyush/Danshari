// File kinds by extension, shared by main (thumbnails) and renderer (seeker).

/** Decoded by sharp (HEIC falls back to ffmpeg). */
export const IMAGE_EXT = new Set([
  'jpg', 'jpeg', 'jpe', 'jfif', 'png', 'gif', 'webp', 'avif', 'tif', 'tiff', 'bmp', 'svg', 'heic', 'heif',
]);

/** A frame is grabbed with ffmpeg. */
export const VIDEO_EXT = new Set([
  'mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'm2ts', 'mts', 'ts', '3gp', 'ogv',
]);

/** Lower-case extension without the dot; '' for none. A leading dot alone is not an extension. */
export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase() : '';
}

export function hasThumbnail(name: string): boolean {
  const ext = extOf(name);
  return IMAGE_EXT.has(ext) || VIDEO_EXT.has(ext);
}

/** Thumbnail URL scheme served by the main process (file id only; never a path). */
export const THUMB_SCHEME = 'thumb';

/** Edge of the cached thumbnail in pixels (48 px tile at 2× density). */
export const THUMB_PX = 96;

/** Full-size media served by the main process: media://f/<id> (original), media://p/<id> (preview). */
export const MEDIA_SCHEME = 'media';

/** Detected image formats Chromium shows as-is. */
export const NATIVE_IMAGE_FORMATS = new Set(['JPEG', 'PNG', 'GIF', 'WEBP', 'AVIF', 'BMP', 'ICO', 'SVG']);

/** Detected formats sharp can write; only these can be cropped. */
export const CROPPABLE_FORMATS = new Set(['JPEG', 'PNG', 'WEBP', 'AVIF', 'TIFF', 'GIF']);

/** Text preview length. */
export const TEXT_PREVIEW_CHARS = 1000;
