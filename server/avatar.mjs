/**
 * 参禅町 Sanzencho · 自定义头像解码与文件头校验
 */
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/;

function hasValidImageSignature(mime, buffer) {
  if (mime === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }
  if (mime === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  return false;
}

/** 解析前端裁切后的头像 data URL，并校验大小、MIME 与文件头。 */
export function decodeAvatarDataUrl(dataUrl) {
  const match = AVATAR_DATA_URL.exec(dataUrl);
  if (!match) return { ok: false, message: '头像只支持 PNG、JPEG 或 WebP 图片' };
  let buffer;
  try {
    buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  } catch {
    return { ok: false, message: '头像图片无法解析' };
  }
  if (!buffer.length || buffer.length > MAX_AVATAR_BYTES) {
    return { ok: false, message: '头像图片需小于 2 MB' };
  }
  if (!hasValidImageSignature(match[1], buffer)) {
    return { ok: false, message: '头像文件内容与图片格式不符' };
  }
  return { ok: true, mime: match[1], buffer };
}
