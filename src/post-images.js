/**
 * 下載要放進簡報的貼文圖片
 *
 * Facebook 的圖片網址幾天後就會失效，失效時用貼文編號換一個新的再試一次。
 * 圖片只是輔助，抓不到就不放，不影響簡報產出。
 */
const axios = require('axios');

// Vercel 單次回應上限 4.5 MB；一份簡報最多放四張圖
const MAX_BYTES = 900 * 1024;

/** 讀出圖片格式與尺寸；只收 PowerPoint 都能開的 JPEG、PNG */
function readImage(buffer) {
  if (buffer.length > 24 && buffer.readUInt32BE(0) === 0x89504e47) {
    return { type: 'png', w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) };
  }
  if (buffer.length < 4 || buffer.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 < buffer.length && buffer[at] === 0xff) {
    const marker = buffer[at + 1];
    // SOF 區段記錄圖片尺寸；C4、C8、CC 不是 SOF
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { type: 'jpeg', w: buffer.readUInt16BE(at + 7), h: buffer.readUInt16BE(at + 5) };
    }
    at += 2 + buffer.readUInt16BE(at + 2);
  }
  return null;
}

async function download(url, get) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' || !hostname.endsWith('.fbcdn.net')) return null;
  const { data } = await get(url, { responseType: 'arraybuffer', timeout: 8000, maxContentLength: MAX_BYTES });
  const buffer = Buffer.from(data);
  const image = readImage(buffer);
  return image?.w && image.h ? { w: image.w, h: image.h, data: `image/${image.type};base64,${buffer.toString('base64')}` } : null;
}

/**
 * @param {{id: string, picture: string}[]} posts
 * @param {(id: string) => Promise<string>} refreshUrl 用貼文編號換新的圖片網址
 * @returns {Promise<Map<string, {data: string, w: number, h: number}>>} 只含抓得到的圖片
 */
async function loadPostImages(posts, refreshUrl, get = axios.get) {
  const loaded = await Promise.all(posts.map(async ({ id, picture }) => {
    for (const findUrl of [() => picture, () => refreshUrl(id)]) {
      try {
        const image = await download(await findUrl(), get);
        if (image) return [id, image];
      } catch {
        // 網址失效或下載失敗，換下一個來源
      }
    }
    return null;
  }));
  return new Map(loaded.filter(Boolean));
}

module.exports = { loadPostImages, readImage };
