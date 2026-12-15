// Use the exact same PNG for the preview, download and native share sheet.
// This function receives only aggregate values, never individual records.
function paintPass({ period, count, km, hours, airports, tripsCount }, sky, jet) {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 1360;
    const ctx = canvas.getContext('2d');
    const ink = '#071929', paper = '#faf7ee', bronze = '#985323';
    function text(value, x, y, font, color = ink, width = 830) {
        ctx.fillStyle = color;
        ctx.font = font;
        ctx.fillText(value, x, y, width);
    }
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, 960, 1360);
    ctx.fillStyle = ink;
    ctx.fillRect(0, 0, 960, 540);
    if (sky.naturalWidth) ctx.drawImage(sky, 0, 0, 960, 540);
    text('FLIGHT PASSPORT    /    飛行回顧', 60, 82, 'bold 30px monospace', '#ffdc88');
    text('Flight', 55, 214, 'bold 122px Arial, sans-serif', paper);
    text('Wrapped', 52, 332, 'italic 120px Georgia, serif', paper, 483);
    if (jet.naturalWidth) ctx.drawImage(jet, 530, 214, 412, 137);
    text('紀念登機證   /   SOUVENIR PASS', 60, 630, 'bold 32px monospace', bronze);
    text(period, 50, 781, 'bold 120px Arial, sans-serif', ink, 575);
    ctx.save();
    ctx.translate(777, 691);
    ctx.rotate(-.23);
    ctx.strokeStyle = bronze;
    ctx.lineWidth = 4;
    for (const r of [105, 115]) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI*2);
        ctx.stroke();
    }
    ctx.textAlign = 'center';
    text('ARRIVED', 0, -8, 'bold 37px monospace', bronze);
    text('平安抵達', 0, 43, 'bold 32px sans-serif', bronze);
    ctx.restore();
    const metrics = [
        ['航班  FLIGHTS', count], ['飛行日  DAYS', tripsCount],
        ['里程  DISTANCE', km], ['飛行時間  TIME', hours], ['機場  AIRPORTS', airports],
    ].filter(([,value]) => value).slice(0, 4);
    metrics.forEach(([label, value], i) => {
        const x = i % 2 ? 500 : 60, y = 884 + Math.floor(i/2)*172;
        text(label, x, y, '28px monospace', '#38556a');
        text(value, x, y + 74, 'bold 55px sans-serif', ink, 398);
    });
    ctx.setLineDash([16,12]);
    ctx.strokeStyle = '#a4aaae';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0,1200);
    ctx.lineTo(960,1200);
    ctx.stroke();
    ctx.globalCompositeOperation = 'destination-out';
    for (const x of [0,960]) {
        ctx.beginPath();
        ctx.arc(x,1200,32,0,Math.PI*2);
        ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    text('僅供紀念    /    NOT VALID FOR TRAVEL', 60, 1298, 'bold 32px monospace');
    return canvas;
}

let passUrl;
async function preparePass(summary) {
    const version = revision;
    const pass = byId('pass'), save = byId('save'), share = byId('share');
    const status = byId('shareStatus');
    byId('actions').hidden = pass.hidden = true;
    share.onclick = null;
    status.textContent = '';
    if (passUrl) URL.revokeObjectURL(passUrl);
    try {
        const sky = new Image();
        sky.src = 'assets/wrapped/sky.webp';
        const jet = document.querySelector('.jet');
        await Promise.allSettled([sky.decode(), jet.decode()]);
        if (version !== revision) return;
        const canvas = paintPass(summary, sky, jet);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (version !== revision) return;
        if (!blob) throw new Error('PNG encoding failed');
        const name = 'Flight-Wrapped-' + summary.period.replace(' ', '-') + '.png';
        passUrl = URL.createObjectURL(blob);
        pass.src = save.href = passUrl;
        save.download = name;
        byId('actions').hidden = pass.hidden = false;
        share.hidden = true;
        if (!navigator.share || !navigator.canShare) return;
        const files = [new File([blob], name, { type: blob.type })];
        if (!navigator.canShare({ files })) return;
        share.hidden = false;
        share.onclick = async () => {
            status.textContent = '';
            try {
                await navigator.share({ files });
            } catch (error) {
                if (version === revision && error.name !== 'AbortError') {
                    status.textContent = '無法開啟分享，請下載圖片後分享。';
                }
            }
        };
    } catch {
        if (version === revision) status.textContent = '這個瀏覽器無法製作登機證。';
    }
}
