const axios = require('axios');

// 兩個章節共用 Standard generateContent，不切換到其他模型或推論方案。
const MODEL = 'gemini-helium';
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

// 僅提供固定文字，不把金鑰、提示詞或服務端的原始錯誤傳回瀏覽器。
function failureReason(err) {
  if (err instanceof SyntaxError) return 'Gemini 回應的 JSON 不完整';
  if (['ECONNABORTED', 'ETIMEDOUT'].includes(err.code)) return 'Gemini 回應逾時';
  const details = err.response?.data?.error?.details;
  if (Array.isArray(details) && details.some(d => d?.reason === 'API_KEY_INVALID')) return 'Gemini 金鑰無效';
  switch (err.response?.status) {
    case 400: return 'Gemini 拒絕請求，請檢查金鑰與模型參數（400）';
    case 401: return 'Gemini 金鑰驗證失敗（401）';
    case 403: return 'Gemini 存取權限不足（403）';
    case 404: return '此專案或 API 版本找不到 Gemini Helium（404）';
    case 429: return 'Gemini 額度或請求頻率已達上限（429）';
    case 503: return 'Gemini 暫時無法服務（503）';
    default: return 'Gemini 連線或服務異常';
  }
}

async function generateJson(prompt, geminiApiKey, onFailure, { responseSchema, timeoutMs = 90000 } = {}) {
  // 每章節的重試共用時間上限，預留抓取資料與寫入報告的時間。
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      onFailure?.('Gemini 回應逾時');
      return null;
    }
    try {
      const { data } = await axios.post(endpoint, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema,
          maxOutputTokens: 4096,
          thinkingConfig: { thinkingLevel: 'MINIMAL' },
        },
      }, {
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
        timeout: remaining,
      });

      // 思考摘要不屬於答案，JSON 可能跨多個文字區塊。
      const candidate = data?.candidates?.[0];
      if (candidate?.finishReason === 'MAX_TOKENS') {
        onFailure?.('Gemini 回應超出輸出長度上限');
        return null;
      }
      const parts = candidate?.content?.parts || [];
      const text = parts.filter(part => !part.thought).map(part => part.text || '').join('');
      const json = text.match(/\{[\s\S]*\}/);
      if (!json) {
        onFailure?.('Gemini 未回傳可用的 JSON');
        return null;
      }
      return JSON.parse(json[0]);
    } catch (err) {
      const status = err.response?.status;
      const reason = failureReason(err);
      console.error(`[Gemini] ${MODEL} 第 ${attempt} 次分析失敗，${reason}`);
      if (attempt === 3 || ![429, 503].includes(status)) {
        onFailure?.(reason);
        return null;
      }
      await new Promise(resolve => setTimeout(resolve, attempt * 3000));
    }
  }
}

module.exports = { generateJson };
