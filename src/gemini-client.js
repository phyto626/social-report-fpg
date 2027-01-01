const axios = require('axios');

// 兩個章節共用 Standard generateContent，不切換到其他模型或推論方案。
const MODEL = 'gemini-helium';
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

async function generateJson(prompt, geminiApiKey) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const { data } = await axios.post(endpoint, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096 },
      }, {
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
        timeout: 60000,
      });

      // 思考摘要不屬於答案，JSON 可能跨多個文字區塊。
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const text = parts.filter(part => !part.thought).map(part => part.text || '').join('');
      const json = text.match(/\{[\s\S]*\}/);
      if (!json) {
        console.error(`[Gemini] ${MODEL} 未回傳 JSON 物件`);
        return null;
      }
      return JSON.parse(json[0]);
    } catch (err) {
      // 不記錄金鑰、提示詞或原始回應。
      const status = err.response?.status;
      const reason = err instanceof SyntaxError ? 'JSON 格式錯誤' : `HTTP ${status || '無回應'}`;
      console.error(`[Gemini] ${MODEL} 第 ${attempt} 次分析失敗，${reason}`);
      if (attempt === 3 || ![429, 503].includes(status)) return null;
      await new Promise(resolve => setTimeout(resolve, attempt * 3000));
    }
  }
}

module.exports = { generateJson };
