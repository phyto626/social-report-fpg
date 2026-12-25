/**
 * 長時間工作的進度回報
 *
 * 用戶端帶 Accept: application/x-ndjson 時，逐行送出進度，最後一行是結果；
 * 否則維持原本的單一 JSON 回應。
 */
function openProgressStream(req, res) {
  const streaming = (req.get('accept') || '').includes('application/x-ndjson');
  const send = (obj) => res.write(JSON.stringify(obj) + '\n');

  if (streaming) {
    res.status(200).set({
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
  }

  return {
    progress(detail) {
      if (streaming) send({ type: 'progress', ...detail });
    },
    finish(body, status = 200) {
      if (!streaming) return res.status(status).json(body);
      send({ type: 'result', ...body });
      return res.end();
    },
  };
}

module.exports = { openProgressStream };
