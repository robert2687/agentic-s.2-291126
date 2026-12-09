import type { ProjectFile } from './types.js';

export function isGenerationAsset(file: ProjectFile) {
  return /^public\/assets\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}$/.test(file.path) &&
    file.language === 'binary' && file.content.length <= 4_000_000 &&
    /^data:image\/(?:png|jpeg|gif|webp|bmp|avif|x-icon|vnd.microsoft.icon);base64,[A-Za-z0-9+/=]+$/i.test(file.content);
}
