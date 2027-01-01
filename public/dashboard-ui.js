// 顯示層只處理動畫，原始數字與月份仍由報告／趨勢 API 提供。
const DashboardUI = (() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const running = new WeakMap();

    function updateText(element, value) {
        if (element.textContent === value) return;
        element.textContent = value;
        if (!reduced.matches && element.animate) {
            element.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
                { duration: 210, easing: 'ease-out' });
        }
    }

    // 每個品牌會分次拿到月份。只在數值改變時開始動畫，避免其他月份到達時重播。
    function countTo(element, value, format) {
        const target = format(value);
        if (element.dataset.target === target) return;
        stopCount(element);
        element.dataset.target = target;
        element.setAttribute('aria-label', target);
        const start = performance.now();
        function frame(now) {
            const t = reduced.matches ? 1 : Math.min(1, Math.max(0, now - start) / 800);
            element.textContent = format(value * (1 - (1 - t) ** 3));
            if (t < 1) running.set(element, requestAnimationFrame(frame));
            else running.delete(element);
        }
        frame(start);
    }

    function stopCount(element) {
        cancelAnimationFrame(running.get(element));
        running.delete(element);
        element.removeAttribute('aria-label');
        delete element.dataset.target;
    }

    function sparkline(element, values, color) {
        const signature = values.join(',');
        if (element.dataset.values === signature) return;
        element.dataset.values = signature;
        const valid = values.filter(Number.isFinite);
        if (valid.length < 2) return element.replaceChildren();
        const min = Math.min(...valid);
        const span = Math.max(...valid) - min;
        const coords = values.map((value, i) => Number.isFinite(value)
            ? [i * 100 / (values.length - 1), span ? 32 - 27 * (value - min) / span : 18]
            : null);
        // 缺月斷線，不能當成 0 或跨過缺口連線。
        const d = coords.map((point, i) => point ? (coords[i - 1] ? 'L' : 'M') + point.join(' ') : '').join(' ');
        const fill = coords.every(Boolean) ? `<path d="${d} V40 H0 Z" fill="url(#${element.id}Fill)"/>` : '';
        const points = coords.map((point, i) => point && (!coords[i + 1] || !coords[i - 1])
            ? `<circle cx="${point[0]}" cy="${point[1]}" r="${i ? 2.6 : 1.4}" fill="${color}"/>` : '').join('');
        element.innerHTML = `<svg viewBox="0 0 100 40">
            <linearGradient id="${element.id}Fill" x2="0" y2="1">
                <stop stop-color="${color}" stop-opacity=".17"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>
            </linearGradient>
            ${fill}<path d="${d}" stroke="${color}" stroke-width="2.2" fill="none" stroke-linejoin="round"/>${points}
        </svg>`;
    }

    // 用圖表繪製週期裁切折線，保持原本的座標軸、懸停與缺值行為。
    const plotMotion = {
        id: 'plotMotion',
        beforeDatasetsDraw(chart) {
            const { ctx, chartArea: area } = chart;
            ctx.save();
            if (chart.config.type === 'line' && chart.revealStart && !reduced.matches) {
                const t = Math.min(1, (performance.now() - chart.revealStart) / 960);
                if (t === 1) return;
                ctx.beginPath();
                ctx.rect(0, 0, chart.width * t * t * (3 - 2 * t), chart.height);
                ctx.clip();
            }
        },
        afterDatasetsDraw(chart) {
            const { ctx, chartArea: area, data } = chart;
            // 小螢幕、長區間或密集的點交給 tooltip，避免標籤互相遮蓋。
            if (area.width / data.labels.length >= 66 && !chart.getActiveElements().length) {
                const labels = [];
                ctx.font = '600 12px Inter, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                chart.getSortedVisibleDatasetMetas().forEach(meta => {
                    const dataset = data.datasets[meta.index];
                    if (dataset.isPrevious) return;
                    meta.data.forEach((point, i) => {
                        const n = dataset.data[i];
                        if (!Number.isFinite(n) || point.skip) return;
                        const bar = meta.type === 'bar';
                        const text = bar ? n.toFixed(1) + '%' : n.toLocaleString('zh-TW');
                        const half = ctx.measureText(text).width / 2;
                        const x = Math.min(chart.width - half - 2, Math.max(area.left + half, point.x));
                        const below = !bar && meta.index > 0 && n < data.datasets[0].data[i] && point.y < area.bottom - 20;
                        const y = Math.max(9, point.y + (below ? 16 : -16));
                        if (labels.some(p => Math.abs(p.x - x) < p.half + half + 3 && Math.abs(p.y - y) < 15)) return;
                        labels.push({ x, y, half });
                        ctx.fillStyle = bar ? dataset.borderColor : dataset.pointBorderColor;
                        ctx.fillText(text, x, y);
                    });
                });
            }
            ctx.restore();
        },
    };

    return { updateText, countTo, stopCount, sparkline, plotMotion, reduced };
})();
