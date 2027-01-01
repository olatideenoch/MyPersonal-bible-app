// After "Delete all my data", every signed-in device clears its own copy.
window.MPBWipe = function (marker) {
    function clear() {
        Object.keys(localStorage).forEach(function (k) {
            if (/^(bible(?!AppTheme|AppPalette)|reading_progress_|mpbSync)/.test(k)) localStorage.removeItem(k);
        });
        if (marker) localStorage.setItem('mpbWipe', marker);
        window.location.reload();
    }
    // Also cancel this device's daily reminder, or notifications keep arriving.
    function stopReminder() {
        return navigator.serviceWorker.getRegistration().then(function (reg) {
            return reg && reg.pushManager && reg.pushManager.getSubscription();
        }).then(function (sub) {
            if (!sub) return;
            return fetch('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subscription: sub.toJSON(), enabled: false })
            }).catch(function () {}).then(function () { return sub.unsubscribe(); });
        });
    }
    if (!('serviceWorker' in navigator)) return clear();
    // Never let a slow network hold up the deletion.
    Promise.race([stopReminder(), new Promise(function (r) { setTimeout(r, 3000); })]).then(clear, clear);
};
(function () {
    var send = window.fetch;
    window.fetch = function (url) {
        return send.apply(this, arguments).then(function (res) {
            if (String(url).indexOf('/api/sync') !== -1) {
                res.clone().json().then(function (d) { if (d && d.wipe && !d.success) window.MPBWipe(d.wipe); }).catch(function () {});
            }
            return res;
        });
    };
})();
/* ============================================================
   MyPersonal Bible - Shared JS (Study pages & tools)
   Theme, offline service worker, toasts, sync helpers,
   verse share cards and quick reference navigation.
   ============================================================ */

(function () {
    'use strict';

    /* ---------- Theme ---------- */
    function initTheme() {
        const savedTheme = localStorage.getItem('bibleAppTheme');
        if (savedTheme) {
            document.documentElement.setAttribute('data-theme', savedTheme);
        } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
            document.documentElement.setAttribute('data-theme', 'dark');
        }
        document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                const current = document.documentElement.getAttribute('data-theme');
                const next = current === 'dark' ? 'light' : 'dark';
                document.documentElement.setAttribute('data-theme', next);
                localStorage.setItem('bibleAppTheme', next);
                updateThemeIcons(next);
            });
        });
        updateThemeIcons(document.documentElement.getAttribute('data-theme') || 'light');
    }

    function updateThemeIcons(theme) {
        document.querySelectorAll('[data-theme-icon]').forEach(function (icon) {
            icon.className = theme === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
        });
    }

    /* ---------- Service worker (offline reading) ---------- */
    function registerServiceWorker() {
        if ('serviceWorker' in navigator) {
            window.addEventListener('load', function () {
                navigator.serviceWorker.register('/sw.js').catch(function (err) {
                    console.warn('Service worker registration failed:', err);
                });
            });
        }
    }

    /* ---------- Toast ---------- */
    function showToast(message, type) {
        type = type || 'info';
        const icon = type === 'success' ? 'check-circle' : (type === 'warning' ? 'exclamation-circle' : 'info-circle');
        const toast = document.createElement('div');
        toast.className = 'sync-toast';
        toast.innerHTML = '<i class="fas fa-' + icon + ' me-2"></i>' + message;
        document.body.appendChild(toast);
        setTimeout(function () { toast.remove(); }, 3200);
    }

    /* ---------- User / sync helpers ---------- */
    async function fetchUser() {
        try {
            const res = await fetch('/api/user');
            if (res.ok) return await res.json();
        } catch (e) { /* offline */ }
        return { authenticated: false };
    }

    async function fetchSyncData() {
        try {
            const res = await fetch('/api/sync');
            if (res.ok) return await res.json();
        } catch (e) { /* offline or unauthenticated */ }
        return null;
    }

    /* (sync engine: see "Cross-device sync engine" further down) */

    /* ---------- Verse share card (canvas -> PNG, multiple designs) ---------- */
    const VERSE_CARD_TEMPLATES = [
        {
            id: 'classic',
            name: 'Classic Gold',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, w, h);
                if (document.documentElement.getAttribute('data-theme') === 'dark') {
                    bg.addColorStop(0, '#1a0f00');
                    bg.addColorStop(1, '#3d2205');
                } else {
                    bg.addColorStop(0, '#3d2205');
                    bg.addColorStop(1, '#7a4b10');
                }
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                ctx.globalAlpha = 0.15;
                ctx.fillStyle = '#e8b86a';
                ctx.beginPath(); ctx.arc(w - w * 0.065, h * 0.074, w * 0.14, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.arc(w * 0.055, h - h * 0.074, w * 0.1, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 1;
            },
            label: '#e8b86a', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(232,184,106,0.6)',
            verse: '#faf6ee', verseFont: 'italic 50px Georgia, serif',
            ref: '#e8b86a', refFont: '600 56px Georgia, serif',
            footer: 'rgba(250,246,238,0.8)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'midnight',
            name: 'Midnight',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#0f1b33');
                bg.addColorStop(1, '#1e3a5f');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // star field
                const stars = [[0.12, 0.2], [0.3, 0.12], [0.55, 0.18], [0.75, 0.09], [0.88, 0.24],
                               [0.2, 0.75], [0.45, 0.8], [0.7, 0.72], [0.9, 0.8], [0.08, 0.5], [0.35, 0.45], [0.85, 0.55]];
                stars.forEach(function (s, i) {
                    ctx.globalAlpha = 0.25 + (i % 3) * 0.2;
                    ctx.fillStyle = '#f0d9a8';
                    ctx.beginPath(); ctx.arc(s[0] * w, s[1] * h, w * 0.006, 0, Math.PI * 2); ctx.fill();
                });
                // moon
                ctx.globalAlpha = 0.2;
                ctx.fillStyle = '#e8b86a';
                ctx.beginPath(); ctx.arc(w * 0.85, h * 0.14, w * 0.13, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 1;
            },
            label: '#e8b86a', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(232,184,106,0.55)',
            verse: '#eef2f7', verseFont: 'italic 50px Georgia, serif',
            ref: '#f0c987', refFont: '600 56px Georgia, serif',
            footer: 'rgba(238,242,247,0.7)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'sunrise',
            name: 'Sunrise',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#f9e3bd');
                bg.addColorStop(0.55, '#f2c07f');
                bg.addColorStop(1, '#e8975a');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // sun
                ctx.globalAlpha = 0.35;
                ctx.fillStyle = '#fff3dd';
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.42, w * 0.16, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 0.18;
                ctx.fillStyle = '#ffffff';
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.42, w * 0.24, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 0.12;
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.42, w * 0.32, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 1;
            },
            label: '#6b3f12', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(107,63,18,0.55)',
            verse: '#3d2205', verseFont: 'italic 50px Georgia, serif',
            ref: '#7a4b10', refFont: '600 56px Georgia, serif',
            footer: 'rgba(61,34,5,0.75)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'forest',
            name: 'Forest',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, w, h);
                bg.addColorStop(0, '#12301f');
                bg.addColorStop(1, '#1f5c38');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                ctx.globalAlpha = 0.12;
                ctx.fillStyle = '#9be8c0';
                ctx.beginPath(); ctx.arc(w - w * 0.06, h * 0.08, w * 0.15, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.arc(w * 0.06, h - h * 0.06, w * 0.12, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 0.1;
                ctx.beginPath(); ctx.arc(w * 0.85, h * 0.88, w * 0.1, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 1;
            },
            label: '#9be8c0', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(155,232,192,0.55)',
            verse: '#f2f7f0', verseFont: 'italic 50px Georgia, serif',
            ref: '#a8e6c0', refFont: '600 56px Georgia, serif',
            footer: 'rgba(242,247,240,0.7)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'ocean',
            name: 'Ocean',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#0b3954');
                bg.addColorStop(1, '#1d6a96');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // waves
                ctx.globalAlpha = 0.16;
                ctx.strokeStyle = '#bfe9ff';
                ctx.lineWidth = Math.max(2, w * 0.006);
                [[0.62, 0.18], [0.5, 0.22], [0.55, 0.16], [0.48, 0.2]].forEach(function (wave) {
                    ctx.beginPath();
                    ctx.moveTo(0, h * wave[0]);
                    ctx.quadraticCurveTo(w * 0.25, h * (wave[0] - wave[1]), w * 0.5, h * wave[0]);
                    ctx.quadraticCurveTo(w * 0.75, h * (wave[0] + wave[1]), w, h * wave[0]);
                    ctx.stroke();
                });
                ctx.globalAlpha = 0.14;
                ctx.fillStyle = '#bfe9ff';
                ctx.beginPath(); ctx.arc(w * 0.82, h * 0.12, w * 0.12, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 1;
            },
            label: '#bfe9ff', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(191,233,255,0.55)',
            verse: '#f0faff', verseFont: 'italic 50px Georgia, serif',
            ref: '#9fd8f7', refFont: '600 56px Georgia, serif',
            footer: 'rgba(240,250,255,0.7)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'cream',
            name: 'Minimal Cream',
            paint: function (ctx, w, h) {
                ctx.fillStyle = '#faf6ee';
                ctx.fillRect(0, 0, w, h);
                // thin gold frame
                ctx.strokeStyle = '#c9923a';
                ctx.lineWidth = w * 0.006;
                ctx.strokeRect(w * 0.03, h * 0.03, w * 0.94, h * 0.94);
                // corner accents
                ctx.fillStyle = '#c9923a';
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.2, w * 0.008, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.78, w * 0.008, 0, Math.PI * 2); ctx.fill();
            },
            label: '#9a6a1e', labelFont: '700 42px Georgia, serif',
            divider: 'rgba(154,106,30,0.6)',
            verse: '#3d2205', verseFont: 'italic 50px Georgia, serif',
            ref: '#9a6a1e', refFont: '600 56px Georgia, serif',
            footer: 'rgba(61,34,5,0.7)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'parchment',
            name: 'Parchment',
            paint: function (ctx, w, h) {
                ctx.fillStyle = '#f3e6c8';
                ctx.fillRect(0, 0, w, h);
                // aged blotches
                const blotches = [[0.15, 0.2, 0.22], [0.6, 0.12, 0.18], [0.85, 0.3, 0.2], [0.2, 0.78, 0.25], [0.5, 0.85, 0.3], [0.8, 0.82, 0.2]];
                blotches.forEach(function (b) {
                    const g = ctx.createRadialGradient(b[0] * w, b[1] * h, 0, b[0] * w, b[1] * h, b[2] * w);
                    g.addColorStop(0, 'rgba(154,116,60,0.10)');
                    g.addColorStop(1, 'rgba(154,116,60,0)');
                    ctx.fillStyle = g;
                    ctx.fillRect(0, 0, w, h);
                });
                // double frame
                ctx.strokeStyle = 'rgba(122,75,16,0.55)';
                ctx.lineWidth = w * 0.005;
                ctx.strokeRect(w * 0.045, h * 0.045, w * 0.91, h * 0.91);
                ctx.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
                // corner dots
                ctx.fillStyle = 'rgba(122,75,16,0.6)';
                [[0.045, 0.045], [0.955, 0.045], [0.045, 0.955], [0.955, 0.955]].forEach(function (c) {
                    ctx.beginPath(); ctx.arc(c[0] * w, c[1] * h, w * 0.012, 0, Math.PI * 2); ctx.fill();
                });
            },
            label: '#7a4b10', labelFont: '700 42px Cinzel, Georgia, serif',
            divider: 'rgba(122,75,16,0.6)',
            verse: '#4a2d0c', verseFont: 'italic 50px Lora, Georgia, serif',
            ref: '#7a4b10', refFont: '600 56px Georgia, serif',
            footer: 'rgba(74,45,12,0.75)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'royal',
            name: 'Royal Purple',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, w, h);
                bg.addColorStop(0, '#2a0a3a');
                bg.addColorStop(1, '#5b1a6e');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // soft center glow
                const glow = ctx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, w * 0.5);
                glow.addColorStop(0, 'rgba(232,184,106,0.16)');
                glow.addColorStop(1, 'rgba(232,184,106,0)');
                ctx.fillStyle = glow;
                ctx.fillRect(0, 0, w, h);
                // double gold frame
                ctx.strokeStyle = 'rgba(232,184,106,0.7)';
                ctx.lineWidth = w * 0.006;
                ctx.strokeRect(w * 0.045, h * 0.045, w * 0.91, h * 0.91);
                ctx.strokeRect(w * 0.055, h * 0.055, w * 0.89, h * 0.89);
                // corner diamonds
                ctx.fillStyle = 'rgba(232,184,106,0.9)';
                const s = w * 0.028;
                [[0.045, 0.045], [0.955, 0.045], [0.045, 0.955], [0.955, 0.955]].forEach(function (c) {
                    ctx.save();
                    ctx.translate(c[0] * w, c[1] * h);
                    ctx.rotate(Math.PI / 4);
                    ctx.fillRect(-s / 2, -s / 2, s, s);
                    ctx.restore();
                });
            },
            label: '#e8b86a', labelFont: '700 44px Cinzel, Georgia, serif',
            divider: 'rgba(232,184,106,0.7)',
            verse: '#f6e9d7', verseFont: 'italic 50px Lora, Georgia, serif',
            ref: '#e8b86a', refFont: '600 56px Georgia, serif',
            footer: 'rgba(246,233,215,0.7)', footerFont: '30px Georgia, serif'
        },
        {
            id: 'sunset',
            name: 'Sunset',
            scrim: 'rgba(24,8,28,0.30)',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#3a1c4f');
                bg.addColorStop(0.45, '#b23a6a');
                bg.addColorStop(0.75, '#ef8a4a');
                bg.addColorStop(1, '#f7c66a');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // glowing sun
                const sun = ctx.createRadialGradient(w * 0.5, h * 0.62, w * 0.01, w * 0.5, h * 0.62, w * 0.16);
                sun.addColorStop(0, 'rgba(255,240,200,0.95)');
                sun.addColorStop(1, 'rgba(255,240,200,0)');
                ctx.fillStyle = sun;
                ctx.fillRect(0, 0, w, h);
                // hill silhouettes
                ctx.fillStyle = 'rgba(35,10,40,0.55)';
                ctx.beginPath();
                ctx.moveTo(0, h * 0.78);
                ctx.quadraticCurveTo(w * 0.25, h * 0.68, w * 0.5, h * 0.78);
                ctx.quadraticCurveTo(w * 0.75, h * 0.88, w, h * 0.74);
                ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
            },
            label: '#ffe9b3', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(255,233,179,0.8)',
            verse: '#fff8ec', verseFont: 'italic 50px Georgia, serif',
            ref: '#ffd98a', refFont: '600 56px Georgia, serif',
            footer: 'rgba(255,248,236,0.8)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'stained',
            name: 'Stained Glass',
            scrim: 'rgba(8,10,14,0.62)',
            paint: function (ctx, w, h) {
                ctx.fillStyle = '#101418';
                ctx.fillRect(0, 0, w, h);
                const cols = ['rgba(201,146,58,0.5)', 'rgba(84,144,196,0.45)', 'rgba(153,84,166,0.45)', 'rgba(64,158,110,0.45)', 'rgba(196,84,84,0.45)'];
                const rows = 3, per = 4;
                const bw = w / per, bh = h / rows;
                const lw = w * 0.006;
                ctx.strokeStyle = 'rgba(12,12,14,0.9)';
                ctx.lineWidth = lw;
                for (let r = 0; r < rows; r++) {
                    for (let c = 0; c < per; c++) {
                        const x = c * bw, y = r * bh;
                        ctx.fillStyle = cols[(r * per + c) % cols.length];
                        ctx.fillRect(x, y, bw, bh);
                        // diagonal light streak
                        ctx.fillStyle = 'rgba(255,255,255,0.08)';
                        ctx.beginPath();
                        ctx.moveTo(x, y + bh);
                        ctx.lineTo(x + bw, y);
                        ctx.lineTo(x + bw * 0.7, y);
                        ctx.lineTo(x, y + bh * 0.7);
                        ctx.closePath(); ctx.fill();
                        ctx.strokeRect(x + lw / 2, y + lw / 2, bw - lw, bh - lw);
                    }
                }
            },
            label: '#f0d9a8', labelFont: '700 44px Cinzel, Georgia, serif',
            divider: 'rgba(240,217,168,0.8)',
            verse: '#fdf6e3', verseFont: 'italic 50px Georgia, serif',
            ref: '#e8b86a', refFont: '600 56px Georgia, serif',
            footer: 'rgba(253,246,227,0.8)', footerFont: '30px Georgia, serif'
        },
        {
            id: 'goldblack',
            name: 'Gold & Black',
            paint: function (ctx, w, h) {
                ctx.fillStyle = '#0d0d0f';
                ctx.fillRect(0, 0, w, h);
                // diagonal gold foil streaks
                for (let i = -1; i < 6; i++) {
                    ctx.save();
                    ctx.translate(i * w * 0.22, 0);
                    ctx.rotate(-0.35);
                    const g = ctx.createLinearGradient(0, -h, 0, h * 2);
                    g.addColorStop(0, 'rgba(232,184,106,0)');
                    g.addColorStop(0.5, 'rgba(232,184,106,0.14)');
                    g.addColorStop(1, 'rgba(232,184,106,0)');
                    ctx.fillStyle = g;
                    ctx.fillRect(0, -h, w * 0.07, h * 3);
                    ctx.restore();
                }
                // thin gold frame
                ctx.strokeStyle = 'rgba(232,184,106,0.8)';
                ctx.lineWidth = w * 0.004;
                ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
            },
            label: '#e8b86a', labelFont: '700 44px Cinzel, Georgia, serif',
            divider: 'rgba(232,184,106,0.8)',
            verse: '#f5ead0', verseFont: 'italic 50px Georgia, serif',
            ref: '#e8b86a', refFont: '600 56px Georgia, serif',
            footer: 'rgba(245,234,208,0.65)', footerFont: '30px Georgia, serif'
        },
        {
            id: 'aurora',
            name: 'Aurora',
            scrim: 'rgba(5,14,22,0.34)',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#07131f');
                bg.addColorStop(1, '#0c2433');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // stars
                [[0.1, 0.15], [0.25, 0.08], [0.45, 0.2], [0.65, 0.1], [0.85, 0.18], [0.15, 0.35], [0.9, 0.4]].forEach(function (s) {
                    ctx.globalAlpha = 0.5;
                    ctx.fillStyle = '#dcecf5';
                    ctx.beginPath(); ctx.arc(s[0] * w, s[1] * h, w * 0.005, 0, Math.PI * 2); ctx.fill();
                });
                ctx.globalAlpha = 1;
                // aurora ribbons
                ctx.save();
                ctx.shadowBlur = w * 0.06;
                [['#37d67a', 0.30], ['#7ae6b3', 0.20], ['#b57ae6', 0.16]].forEach(function (rb) {
                    ctx.shadowColor = rb[0];
                    ctx.strokeStyle = rb[0];
                    ctx.globalAlpha = rb[1];
                    ctx.lineWidth = w * 0.05;
                    ctx.beginPath();
                    ctx.moveTo(-w * 0.1, h * 0.55);
                    ctx.bezierCurveTo(w * 0.3, h * 0.32, w * 0.6, h * 0.7, w * 1.1, h * 0.4);
                    ctx.stroke();
                });
                ctx.restore();
                ctx.globalAlpha = 1;
            },
            label: '#9fe8c8', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(159,232,200,0.7)',
            verse: '#f0fbf6', verseFont: 'italic 50px Georgia, serif',
            ref: '#9fe8c8', refFont: '600 56px Georgia, serif',
            footer: 'rgba(240,251,246,0.7)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'bokeh',
            name: 'Bokeh Lights',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, w, h);
                bg.addColorStop(0, '#10222b');
                bg.addColorStop(1, '#1d3a3f');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                const lights = [
                    [0.2, 0.2, 0.16, 'rgba(240,200,120,0.35)'],
                    [0.8, 0.15, 0.12, 'rgba(240,200,120,0.28)'],
                    [0.7, 0.72, 0.2, 'rgba(150,220,210,0.25)'],
                    [0.25, 0.75, 0.14, 'rgba(150,220,210,0.3)'],
                    [0.5, 0.5, 0.1, 'rgba(255,255,255,0.12)'],
                    [0.9, 0.85, 0.1, 'rgba(240,200,120,0.22)'],
                    [0.08, 0.5, 0.08, 'rgba(255,255,255,0.15)'],
                    [0.55, 0.12, 0.06, 'rgba(255,255,255,0.18)']
                ];
                lights.forEach(function (l) {
                    const g = ctx.createRadialGradient(l[0] * w, l[1] * h, 0, l[0] * w, l[1] * h, l[2] * w);
                    g.addColorStop(0, l[3]);
                    g.addColorStop(1, 'rgba(0,0,0,0)');
                    ctx.fillStyle = g;
                    ctx.fillRect(0, 0, w, h);
                });
                // soft dark vignette behind the verse for contrast
                const vg = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, w * 0.34);
                vg.addColorStop(0, 'rgba(0,0,0,0.35)');
                vg.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = vg;
                ctx.fillRect(0, 0, w, h);
            },
            label: '#f0c878', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(240,200,120,0.7)',
            verse: '#fdf6e3', verseFont: 'italic 50px Georgia, serif',
            ref: '#f0c878', refFont: '600 56px Georgia, serif',
            footer: 'rgba(253,246,227,0.7)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'rose',
            name: 'Rose',
            paint: function (ctx, w, h) {
                const bg = ctx.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#7a2f43');
                bg.addColorStop(1, '#b85c72');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, w, h);
                // soft petal glow
                const petals = [[0.15, 0.15, 0.12], [0.85, 0.1, 0.1], [0.12, 0.85, 0.14], [0.88, 0.88, 0.12], [0.5, 0.5, 0.2]];
                petals.forEach(function (pt) {
                    const g = ctx.createRadialGradient(pt[0] * w, pt[1] * h, 0, pt[0] * w, pt[1] * h, pt[2] * w);
                    g.addColorStop(0, 'rgba(255,205,215,0.22)');
                    g.addColorStop(1, 'rgba(255,205,215,0)');
                    ctx.fillStyle = g;
                    ctx.fillRect(0, 0, w, h);
                });
                // delicate frame
                ctx.strokeStyle = 'rgba(255,214,222,0.55)';
                ctx.lineWidth = w * 0.004;
                ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
            },
            label: '#ffd6de', labelFont: '600 42px Georgia, serif',
            divider: 'rgba(255,214,222,0.75)',
            verse: '#fff3f5', verseFont: 'italic 50px Georgia, serif',
            ref: '#ffd6de', refFont: '600 56px Georgia, serif',
            footer: 'rgba(255,243,245,0.75)', footerFont: '32px Georgia, serif'
        },
        {
            id: 'terracotta',
            name: 'Terracotta',
            paint: function (ctx, w, h) {
                ctx.fillStyle = '#c96f4a';
                ctx.fillRect(0, 0, w, h);
                // outline circles
                ctx.strokeStyle = 'rgba(255,244,230,0.22)';
                ctx.lineWidth = w * 0.01;
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.44, w * 0.26, 0, Math.PI * 2); ctx.stroke();
                ctx.strokeStyle = 'rgba(255,244,230,0.14)';
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.44, w * 0.31, 0, Math.PI * 2); ctx.stroke();
                // accent dots
                ctx.fillStyle = 'rgba(255,244,230,0.5)';
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.2, w * 0.008, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.arc(w * 0.5, h * 0.68, w * 0.008, 0, Math.PI * 2); ctx.fill();
            },
            label: '#fff0e0', labelFont: '700 42px Georgia, serif',
            divider: 'rgba(255,240,224,0.7)',
            verse: '#fff7ef', verseFont: 'italic 50px Georgia, serif',
            ref: '#ffdfc2', refFont: '600 56px Georgia, serif',
            footer: 'rgba(255,247,239,0.75)', footerFont: '32px Georgia, serif'
        },
    ];

    function drawRoundRect(ctx, x, y, w, h, r) {
        if (typeof ctx.roundRect === 'function') {
            ctx.beginPath();
            ctx.roundRect(x, y, w, h, r);
            return;
        }
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function getCardTemplate(id) {
        for (let i = 0; i < VERSE_CARD_TEMPLATES.length; i++) {
            if (VERSE_CARD_TEMPLATES[i].id === id) return VERSE_CARD_TEMPLATES[i];
        }
        return VERSE_CARD_TEMPLATES[0];
    }

    function generateVerseCard(reference, text, options) {
        options = options || {};
        const tpl = getCardTemplate(options.template || 'classic');
        const width = 1080;
        const height = 1080; // square card (1:1 - ideal for social feeds)
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');

        tpl.paint(ctx, width, height);

        // Web fonts for canvas are async; warm them up with graceful fallbacks
        try {
            if (document.fonts && document.fonts.load) {
                ['600 42px Cinzel', '700 42px Cinzel', 'italic 50px Lora'].forEach(function (f) {
                    document.fonts.load(f).catch(function () {});
                });
            }
        } catch (e) { /* ignore */ }

        // Readability scrim behind the text on busy backgrounds
        if (tpl.scrim) {
            ctx.save();
            ctx.fillStyle = typeof tpl.scrim === 'string' ? tpl.scrim : 'rgba(10,12,16,0.32)';
            drawRoundRect(ctx, width * 0.06, height * 0.065, width * 0.88, height * 0.79, width * 0.03);
            ctx.fill();
            drawRoundRect(ctx, width * 0.32, height * 0.885, width * 0.36, height * 0.055, width * 0.02);
            ctx.fill();
            ctx.restore();
        }

        // Top label
        ctx.fillStyle = tpl.label;
        ctx.font = tpl.labelFont;
        ctx.textAlign = 'center';
        ctx.fillText('MyPersonal Bible', width / 2, 110);

        // Divider
        ctx.strokeStyle = tpl.divider;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(width / 2 - 60, 150);
        ctx.lineTo(width / 2 + 60, 150);
        ctx.stroke();

        // Verse text (wrapped, vertically centered)
        ctx.fillStyle = tpl.verse;
        ctx.font = tpl.verseFont;
        const words = text.split(' ');
        const maxWidth = width - 160;
        const maxLines = 7;
        let lines = [];
        let line = '';
        for (let i = 0; i < words.length; i++) {
            const test = line + (line ? ' ' : '') + words[i];
            if (ctx.measureText(test).width > maxWidth && line) {
                lines.push(line);
                line = words[i];
            } else {
                line = test;
            }
        }
        if (line) lines.push(line);

        let truncated = false;
        if (lines.length > maxLines) {
            lines = lines.slice(0, maxLines);
            truncated = true;
        }
        if (truncated) {
            lines[maxLines - 1] = lines[maxLines - 1].replace(/[.,;:!?\s]+$/, '') + ' …';
        }

        const lineHeight = 80;
        const blockHeight = lines.length * lineHeight;
        const bandTop = 220;
        const bandBottom = 800;
        let y = bandTop + Math.max(0, (bandBottom - bandTop - blockHeight) / 2) + 60;
        lines.forEach(function (l) {
            ctx.fillText(l, width / 2, y);
            y += lineHeight;
        });

        // Reference
        ctx.fillStyle = tpl.ref;
        ctx.font = tpl.refFont;
        ctx.fillText('— ' + reference + ' —', width / 2, 900);

        // Footer
        ctx.fillStyle = tpl.footer;
        ctx.font = tpl.footerFont;
        ctx.fillText('mypersbible.app', width / 2, 990);

        return canvas;
    }

    function renderTemplateThumb(templateId, size) {
        size = size || 84;
        const tpl = getCardTemplate(templateId);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        tpl.paint(canvas.getContext('2d'), size, size);
        return canvas;
    }

    function ensureShareStyles() {
        if (document.getElementById('mpb-share-styles')) return;
        const style = document.createElement('style');
        style.id = 'mpb-share-styles';
        style.textContent =
            '.share-template-btn{display:inline-flex;flex-direction:column;align-items:center;gap:5px;' +
            'background:none;border:2px solid transparent;border-radius:12px;padding:5px;cursor:pointer;' +
            'color:var(--text-muted);font-size:0.68rem;line-height:1.2;min-width:74px;transition:border-color .15s ease,color .15s ease;}' +
            '.share-template-btn canvas{border-radius:8px;width:64px;height:64px;display:block;}' +
            '.share-template-btn:hover{border-color:var(--border-color);}' +
            '.share-template-btn.active{border-color:var(--accent-text);color:var(--accent-text);font-weight:600;}';
        document.head.appendChild(style);
    }

    function shareVerse(reference, text, verseTextEl) {
        ensureShareStyles();
        let currentTemplate = localStorage.getItem('bibleCardTemplate') || 'classic';
        let currentUrl = null;

        function regenerate() {
            const canvas = generateVerseCard(reference, text, { template: currentTemplate });
            return new Promise(function (resolve) {
                canvas.toBlob(function (blob) {
                    if (currentUrl) URL.revokeObjectURL(currentUrl);
                    currentUrl = URL.createObjectURL(blob);
                    resolve(currentUrl);
                }, 'image/png');
            });
        }

        const encRef = encodeURIComponent(reference);
        const encText = encodeURIComponent(reference + ' - "' + text + '"');
        const pageUrl = encodeURIComponent(window.location.origin);

        const pickerHtml = VERSE_CARD_TEMPLATES.map(function (tpl) {
            return '<button type="button" class="share-template-btn' + (tpl.id === currentTemplate ? ' active' : '') +
                '" data-template="' + tpl.id + '" title="' + tpl.name + '">' +
                '<canvas width="84" height="84" data-thumb="' + tpl.id + '"></canvas>' +
                '<span>' + tpl.name + '</span></button>';
        }).join('');

        const shareHtml =
            '<div class="text-center mb-3">' +
            '  <img id="shareCardPreview" src="" alt="Verse card" style="width:100%;max-width:340px;aspect-ratio:1/1;object-fit:cover;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,0.25);">' +
            '</div>' +
            '<div class="d-flex flex-wrap justify-content-center gap-1 mb-3" id="shareTemplateRow">' + pickerHtml + '</div>' +
            '<div class="d-flex flex-wrap justify-content-center gap-2 mb-3">' +
            '  <a class="btn btn-success btn-sm" href="https://wa.me/?text=' + encText + '" target="_blank" rel="noopener"><i class="fab fa-whatsapp me-1"></i> WhatsApp</a>' +
            '  <a class="btn btn-primary btn-sm" href="https://twitter.com/intent/tweet?text=' + encText + '&url=' + pageUrl + '" target="_blank" rel="noopener"><i class="fab fa-x-twitter me-1"></i> X</a>' +
            '  <a class="btn btn-sm" style="background:#1877f2;color:#fff;" href="https://www.facebook.com/sharer/sharer.php?u=' + pageUrl + '&quote=' + encText + '" target="_blank" rel="noopener"><i class="fab fa-facebook-f me-1"></i> Facebook</a>' +
            '  <a class="btn btn-sm" style="background:#0088cc;color:#fff;" href="https://t.me/share/url?url=' + pageUrl + '&text=' + encText + '" target="_blank" rel="noopener"><i class="fab fa-telegram-plane me-1"></i> Telegram</a>' +
            '</div>' +
            '<div class="d-flex justify-content-center gap-2">' +
            '  <button class="btn btn-outline-secondary btn-sm" id="shareDownloadBtn"><i class="fas fa-download me-1"></i> Download Image</button>' +
            '  <button class="btn btn-outline-secondary btn-sm" id="shareCopyBtn"><i class="fas fa-copy me-1"></i> Copy Text</button>' +
            '</div>';

        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:3000;display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto;';
        modal.innerHTML =
            '<div style="background:var(--card-bg);border-radius:16px;max-width:560px;width:100%;padding:20px;position:relative;margin:auto;">' +
            '  <button id="shareCloseBtn" style="position:absolute;top:12px;right:12px;background:none;border:none;font-size:1.4rem;color:var(--text-muted);cursor:pointer;">&times;</button>' +
            '  <h5 class="text-center mb-3" style="color:var(--text-primary);">Share This Verse</h5>' +
            '  <p class="text-center text-muted small mb-2" style="font-size:0.78rem;">Pick a card style</p>' +
            shareHtml +
            '</div>';
        document.body.appendChild(modal);

        // draw the template thumbnails
        modal.querySelectorAll('canvas[data-thumb]').forEach(function (c) {
            const thumb = renderTemplateThumb(c.dataset.thumb);
            c.getContext('2d').drawImage(thumb, 0, 0);
        });

        // initial preview
        regenerate().then(function (url) {
            const img = modal.querySelector('#shareCardPreview');
            if (img) img.src = url;
        });

        // template switching
        modal.querySelectorAll('.share-template-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (btn.dataset.template === currentTemplate) return;
                currentTemplate = btn.dataset.template;
                try { localStorage.setItem('bibleCardTemplate', currentTemplate); } catch (e) { /* ignore */ }
                modal.querySelectorAll('.share-template-btn').forEach(function (b) {
                    b.classList.toggle('active', b.dataset.template === currentTemplate);
                });
                regenerate().then(function (url) {
                    const img = modal.querySelector('#shareCardPreview');
                    if (img) img.src = url;
                });
            });
        });

        modal.addEventListener('click', function (e) { if (e.target === modal) modal.remove(); });
        modal.querySelector('#shareCloseBtn').addEventListener('click', function () { modal.remove(); });
        modal.querySelector('#shareDownloadBtn').addEventListener('click', function () {
            const a = document.createElement('a');
            a.href = currentUrl;
            a.download = reference.replace(/[^a-z0-9]+/gi, '-') + '.png';
            a.click();
        });
        modal.querySelector('#shareCopyBtn').addEventListener('click', function () {
            const copyText = reference + ' - "' + text + '"';
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(copyText).then(function () { showToast('Verse copied!', 'success'); });
            } else {
                const ta = document.createElement('textarea');
                ta.value = copyText;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                ta.remove();
                showToast('Verse copied!', 'success');
            }
        });
    }

    /* ---------- Quick reference jump ---------- */
    // Parses "John 3:16", "psalm 23", "1 cor 13:4" etc -> /books/{slug}?chapter=N&verse=M
    const BOOK_ALIASES = {
        '1sam': '1-samuel', '2sam': '2-samuel', '1samuel': '1-samuel', '2samuel': '2-samuel',
        '1kgs': '1-kings', '2kgs': '2-kings', '1ki': '1-kings', '2ki': '2-kings',
        '1king': '1-kings', '2king': '2-kings', '1kings': '1-kings', '2kings': '2-kings',
        '1chr': '1-chronicles', '2chr': '2-chronicles', '1chron': '1-chronicles', '2chron': '2-chronicles',
        '1chronicles': '1-chronicles', '2chronicles': '2-chronicles',
        '1cor': '1-corinthians', '2cor': '2-corinthians', '1corinthians': '1-corinthians', '2corinthians': '2-corinthians',
        '1thes': '1-thessalonians', '2thes': '2-thessalonians', '1thess': '1-thessalonians', '2thess': '2-thessalonians',
        '1tim': '1-timothy', '2tim': '2-timothy', '1timothy': '1-timothy', '2timothy': '2-timothy',
        '1pet': '1-peter', '2pet': '2-peter', '1peter': '1-peter', '2peter': '2-peter',
        '1jn': '1-john', '2jn': '2-john', '3jn': '3-john', '1john': '1-john', '2john': '2-john', '3john': '3-john',
        'ps': 'psalms', 'psalm': 'psalms', 'psa': 'psalms', 'sos': 'song-of-solomon', 'song': 'song-of-solomon',
        'ss': 'song-of-solomon', 'ecc': 'ecclesiastes', 'eccles': 'ecclesiastes', 'gen': 'genesis', 'exo': 'exodus',
        'ex': 'exodus', 'lev': 'leviticus', 'num': 'numbers', 'deut': 'deuteronomy', 'dt': 'deuteronomy',
        'jos': 'joshua', 'josh': 'joshua', 'jdg': 'judges', 'judg': 'judges', 'rev': 'revelation', 'revelations': 'revelation',
        'mt': 'matthew', 'matt': 'matthew', 'mk': 'mark', 'mrk': 'mark', 'lk': 'luke', 'luk': 'luke',
        'jn': 'john', 'jhn': 'john', 'joh': 'john', 'act': 'acts', 'rom': 'romans', 'phil': 'philippians',
        'php': 'philippians', 'col': 'colossians', 'gal': 'galatians', 'eph': 'ephesians', 'heb': 'hebrews',
        'jas': 'james', 'jam': 'james', 'jud': 'jude', 'phm': 'philemon', 'philem': 'philemon', 'tit': 'titus',
        'prov': 'proverbs', 'pro': 'proverbs', 'isa': 'isaiah', 'jer': 'jeremiah', 'ezek': 'ezekiel', 'eze': 'ezekiel',
        'dan': 'daniel', 'hos': 'hosea', 'joel': 'joel', 'amos': 'amos', 'obad': 'obadiah', 'oba': 'obadiah',
        'jon': 'jonah', 'mic': 'micah', 'nah': 'nahum', 'hab': 'habakkuk', 'zeph': 'zephaniah', 'zep': 'zephaniah',
        'hag': 'haggai', 'zech': 'zechariah', 'zec': 'zechariah', 'mal': 'malachi', 'neh': 'nehemiah', 'est': 'esther',
        'ezr': 'ezra', 'rut': 'ruth', 'lam': 'lamentations', 'lament': 'lamentations'
    };

    function parseReference(input) {
        const cleaned = String(input || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (!cleaned) return null;
        // Match: <book tokens> <chapter>[:<verse>]
        const m = cleaned.match(/^([1-3]?\s?[a-z]+(?:\s+of\s+[a-z]+)?)\s+(\d{1,3})(?:\s*[:.]\s*(\d{1,3}))?$/);
        if (!m) return null;
        let bookToken = m[1].trim().replace(/\s+of\s+$/, '');
        // Normalize "1 samuel" -> "1samuel"
        bookToken = bookToken.replace(/\s+/g, '');
        const chapter = parseInt(m[2], 10);
        const verse = m[3] ? parseInt(m[3], 10) : null;

        // Build candidate slugs
        const candidates = [];
        candidates.push(bookToken);
        if (BOOK_ALIASES[bookToken]) candidates.push(BOOK_ALIASES[bookToken]);
        if (/^[123]/.test(bookToken) && bookToken.length > 1) {
            candidates.push(bookToken.slice(1)); // e.g. "1samuel" -> "samuel"
            candidates.push(bookToken[0] + '-' + bookToken.slice(1)); // "1-samuel"
            candidates.push(bookToken.slice(0, 1) + ' ' + bookToken.slice(1)); // handled by hyphen version below
        }
        candidates.push(bookToken.replace(/^([123])([a-z])/, '$1-$2')); // "1samuel" -> "1-samuel"
        candidates.push(bookToken.replace(/^([123])([a-z])/, '$1 $2')); // "1samuel" -> "1 samuel"

        const knownSlugs = MPB_BOOK_SLUGS || [];
        let slug = null;
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i].replace(/[\s']/g, '-');
            if (knownSlugs.indexOf(c) !== -1) { slug = c; break; }
        }
        if (!slug) {
            // Last resort: contains-match on the first word
            const firstWord = bookToken.replace(/^[123]\s*/, '');
            for (let i = 0; i < knownSlugs.length; i++) {
                if (knownSlugs[i].indexOf(firstWord) === 0) { slug = knownSlugs[i]; break; }
            }
        }
        if (!slug) return null;
        return { slug: slug, chapter: chapter, verse: verse };
    }

    function jumpToReference(input) {
        const ref = parseReference(input);
        if (!ref) {
            showToast('Could not understand that reference. Try e.g. "John 3:16"', 'warning');
            return false;
        }
        let url = '/books/' + ref.slug + '?chapter=' + ref.chapter;
        if (ref.verse) url += '&verse=' + ref.verse;
        window.location.href = url;
        return true;
    }

    /* ====================================================================
       Cross-device sync engine (protocol v2)
       --------------------------------------------------------------------
       One engine for every page. Principles:

       1. localStorage stays the working copy (the app works offline).
       2. We remember a "base": what the server confirmed at the last sync.
          Comparing the current local copy with the base tells us exactly
          what THIS device added / changed / removed since then.
       3. Only those changes are sent. The server merges them into its copy
          and answers with the merged result, which we write back (a 3-way
          merge, so edits made while the request was in flight survive).
       4. Because removals are explicit, deleting a note, bookmark,
          highlight, prayer, plan day... on one device deletes it everywhere
          instead of being "restored" by a device that still had it.
       5. Reading time and chapters are reported per device and summed.
       6. Syncing is automatic: shortly after any change, when the app is
          opened or comes back to the foreground, when the connection returns,
          and by a light check every 45 seconds.
       ==================================================================== */
    var SYNC_BASE_KEY = 'bibleSyncBase';
    var SYNC_SERVER_ID_KEY = 'bibleSyncServerId';
    var SYNC_REV_KEY = 'bibleSyncRev';
    var SYNC_META_KEY = 'bibleSyncMeta';

    // localStorage keys that hold user data (everything else is ignored by the sync hook)
    var SYNC_KEYS = { bibleMine: 1, bibleMyWalk: 1, bibleReaderStyle: 1, bibleHome: 1,
        bibleBookmarks: 1, bibleHighlights: 1, bibleHighlightColors: 1, bibleHighlightLabels: 1,
        bibleMemoryState: 1, bibleNotes: 1, biblePrayers: 1, biblePlans: 1, bibleCustomPlans: 1,
        bibleQuizStats: 1, bibleReadingLog: 1, biblePreferredVersion: 1, bibleFontSize: 1,
        bibleAppTheme: 1, bibleAppPalette: 1
    };
    var SYNC_RISKY_CATS = { bookmarks: 1, highlights: 1, highlightColors: 1, highlightLabels: 1,
        memoryState: 1, notes: 1, prayers: 1, plans: 1, customPlans: 1 };
    var SYNC_CATS = ['bookmarks', 'highlights', 'highlightColors', 'highlightLabels', 'memoryState',
        'notes', 'prayers', 'plans', 'customPlans', 'progress', 'readingLog', 'prefs'];
    var PREF_KEYS = { font_size: 'bibleFontSize', theme: 'bibleAppTheme', palette: 'bibleAppPalette',
        preferred_version: 'biblePreferredVersion', walk: 'bibleMyWalk', reader_style: 'bibleReaderStyle', home: 'bibleHome', mine: 'bibleMine' };
    try { var accent = JSON.parse(localStorage.getItem('bibleHome') || '{}').accent; if (accent) document.documentElement.style.setProperty('--accent-primary', accent); } catch (e) { /* ignore */ }

    var syncInflight = null;
    var syncRerun = false;
    var syncTimer = null;
    var syncApplying = false;
    var syncAuth = null;          // null = unknown, true / false once known
    var syncLastRun = 0;
    var syncStarted = false;
    var syncReloadPending = false;

    function jget(key, fallback) {
        try {
            var raw = localStorage.getItem(key);
            if (raw === null || raw === undefined || raw === '') return fallback;
            var v = JSON.parse(raw);
            return (v === null || v === undefined) ? fallback : v;
        } catch (e) { return fallback; }
    }

    function hashStr(str) {
        var h = 5381;
        for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
        return (h >>> 0).toString(36);
    }

    function itemId(o) {
        // notes / prayers: stable id (older entries without an id are given one)
        return o.id || o.created_at || ('legacy-' + hashStr(JSON.stringify(o)));
    }

    // ---- local copy -> plain object --------------------------------------
    function readLocalState() {
        var progress = {};
        for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (key && key.indexOf('reading_progress_') === 0) {
                try { var v = JSON.parse(localStorage.getItem(key)); if (v) progress[key] = v; } catch (e) { /* skip */ }
            }
        }
        var prefs = {};
        Object.keys(PREF_KEYS).forEach(function (name) {
            var v = localStorage.getItem(PREF_KEYS[name]);
            if (v !== null && v !== '') prefs[name] = v;
        });
        return {
            bookmarks: jget('bibleBookmarks', []),
            highlights: jget('bibleHighlights', {}),
            highlightColors: jget('bibleHighlightColors', {}),
            highlightLabels: jget('bibleHighlightLabels', {}),
            memoryState: jget('bibleMemoryState', {}),
            notes: jget('bibleNotes', []),
            prayers: jget('biblePrayers', []),
            plans: jget('biblePlans', {}),
            customPlans: jget('bibleCustomPlans', {}),
            progress: progress,
            readingLog: jget('bibleReadingLog', []),
            prefs: prefs,
            quizStats: jget('bibleQuizStats', null)
        };
    }

    // ---- state -> {category: {itemKey: valueString}} ---------------------
    function toItems(state) {
        var it = {};
        SYNC_CATS.forEach(function (c) { it[c] = {}; });
        (Array.isArray(state.bookmarks) ? state.bookmarks : []).forEach(function (b) {
            if (b && b.reference) it.bookmarks[b.reference] = JSON.stringify(b);
        });
        ['highlights'].forEach(function (c) {
            var m = state[c] || {};
            Object.keys(m).forEach(function (ch) {
                (m[ch] || []).forEach(function (v) { it[c][ch + '|' + v] = JSON.stringify(v); });
            });
        });
        ['highlightColors', 'highlightLabels'].forEach(function (c) {
            var m = state[c] || {};
            Object.keys(m).forEach(function (ch) {
                var vm = m[ch] || {};
                Object.keys(vm).forEach(function (v) { it[c][ch + '|' + v] = JSON.stringify(vm[v]); });
            });
        });
        ['memoryState', 'customPlans', 'progress'].forEach(function (c) {
            var m = state[c] || {};
            Object.keys(m).forEach(function (k) { it[c][k] = JSON.stringify(m[k]); });
        });
        ['notes', 'prayers'].forEach(function (c) {
            (Array.isArray(state[c]) ? state[c] : []).forEach(function (o) {
                if (o && typeof o === 'object') {
                    var id = itemId(o);
                    it[c][id] = JSON.stringify(o.id ? o : Object.assign({}, o, { id: id }));
                }
            });
        });
        var plans = state.plans || {};
        Object.keys(plans).forEach(function (pid) {
            var p = plans[pid] || {};
            it.plans[pid] = JSON.stringify({ start_date: p.start_date || null });
            (p.completed_days || []).forEach(function (d) { it.plans[pid + '|' + d] = JSON.stringify(d); });
        });
        (Array.isArray(state.readingLog) ? state.readingLog : []).forEach(function (d) { it.readingLog[d] = '1'; });
        Object.keys(state.prefs || {}).forEach(function (k) { it.prefs[k] = String(state.prefs[k]); });
        return it;
    }

    // ---- {category: {key: value}} -> state shapes -------------------------
    function splitKey(k) { var i = k.lastIndexOf('|'); return [k.slice(0, i), k.slice(i + 1)]; }
    function numericOrString(v) { return /^\d+$/.test(v) ? parseInt(v, 10) : v; }

    function fromItems(it) {
        var s = {};
        s.bookmarks = Object.keys(it.bookmarks).map(function (k) { return JSON.parse(it.bookmarks[k]); });
        s.highlights = {};
        Object.keys(it.highlights).forEach(function (k) {
            var p = splitKey(k);
            (s.highlights[p[0]] = s.highlights[p[0]] || []).push(JSON.parse(it.highlights[k]));
        });
        Object.keys(s.highlights).forEach(function (ch) {
            s.highlights[ch].sort(function (a, b) { return a - b; });
        });
        ['highlightColors', 'highlightLabels'].forEach(function (c) {
            s[c] = {};
            Object.keys(it[c]).forEach(function (k) {
                var p = splitKey(k);
                (s[c][p[0]] = s[c][p[0]] || {})[p[1]] = JSON.parse(it[c][k]);
            });
        });
        ['memoryState', 'customPlans', 'progress'].forEach(function (c) {
            s[c] = {};
            Object.keys(it[c]).forEach(function (k) { s[c][k] = JSON.parse(it[c][k]); });
        });
        ['notes', 'prayers'].forEach(function (c) {
            s[c] = Object.keys(it[c]).map(function (k) { return JSON.parse(it[c][k]); });
            s[c].sort(function (a, b) { return String(a.created_at || '') < String(b.created_at || '') ? -1 : 1; });
        });
        s.plans = {};
        Object.keys(it.plans).forEach(function (k) {
            if (k.indexOf('|') === -1) {
                var meta = JSON.parse(it.plans[k]);
                s.plans[k] = s.plans[k] || { start_date: null, completed_days: [] };
                s.plans[k].start_date = meta.start_date || null;
            }
        });
        Object.keys(it.plans).forEach(function (k) {
            if (k.indexOf('|') !== -1) {
                var p = splitKey(k);
                s.plans[p[0]] = s.plans[p[0]] || { start_date: null, completed_days: [] };
                s.plans[p[0]].completed_days.push(JSON.parse(it.plans[k]));
            }
        });
        Object.keys(s.plans).forEach(function (pid) {
            s.plans[pid].completed_days.sort(function (a, b) { return a - b; });
        });
        s.readingLog = Object.keys(it.readingLog).sort();
        s.prefs = {};
        Object.keys(it.prefs).forEach(function (k) { s.prefs[k] = it.prefs[k]; });
        return s;
    }

    // ---- what changed between two item maps -------------------------------
    function diffItems(cur, base, full) {
        var add = {}, del = {};
        SYNC_CATS.forEach(function (c) {
            add[c] = {}; del[c] = [];
            Object.keys(cur[c]).forEach(function (k) {
                if (full || base[c][k] !== cur[c][k]) add[c][k] = cur[c][k];
            });
            if (!full && c !== 'readingLog' && c !== 'prefs') {
                Object.keys(base[c] || {}).forEach(function (k) {
                    if (!(k in cur[c])) del[c].push(k);
                });
            }
        });
        return { add: add, del: del };
    }

    function emptyItems() {
        var it = {};
        SYNC_CATS.forEach(function (c) { it[c] = {}; });
        return it;
    }

    // Wire format the server expects (see apply_sync_delta in storage.py)
    function buildWire(addItems, delItems, quizStats) {
        var add = fromItems(addItems);
        var prefsAdd = add.prefs;
        delete add.prefs;
        Object.keys(prefsAdd).forEach(function (k) { add[k] = prefsAdd[k]; });
        if (quizStats) add.quizStats = quizStats;

        function plainKeys(list) { return list; }
        var del = {
            bookmarks: plainKeys(delItems.bookmarks),
            notes: plainKeys(delItems.notes),
            prayers: plainKeys(delItems.prayers),
            highlights: plainKeys(delItems.highlights),
            highlightColors: plainKeys(delItems.highlightColors),
            highlightLabels: plainKeys(delItems.highlightLabels),
            memoryState: plainKeys(delItems.memoryState),
            customPlans: plainKeys(delItems.customPlans),
            progress: plainKeys(delItems.progress),
            plans: {},
            plansRemoved: []
        };
        // plans: "pid|day" = un-ticked day, bare "pid" = plan removed
        delItems.plans.forEach(function (k) {
            if (k.indexOf('|') === -1) del.plansRemoved.push(k);
            else {
                var p = splitKey(k);
                (del.plans[p[0]] = del.plans[p[0]] || []).push(numericOrString(p[1]));
            }
        });
        // a plan that was only removed has no add entry; a plan with only a changed
        // start date still needs its entry
        return { add: add, del: del };
    }

    // ---- is it a bad moment to rewrite what the page shows? ---------------
    function syncUserBusy() {
        try {
            var a = document.activeElement;
            if (a && (a.tagName === 'TEXTAREA' || a.isContentEditable ||
                (a.tagName === 'INPUT' && /^(text|search|email|url|tel|number|password)$/i.test(a.type || 'text')))) return true;
            if (document.querySelector('.modal.show')) return true;
        } catch (e) { /* ignore */ }
        return false;
    }

    function itemsEqual(a, b) {
        var ka = Object.keys(a), kb = Object.keys(b);
        if (ka.length !== kb.length) return false;
        for (var i = 0; i < ka.length; i++) if (a[ka[i]] !== b[ka[i]]) return false;
        return true;
    }

    // ---- write a merged server copy back into localStorage ----------------
    // Returns { changedCats: [...], postponed: [...] }.
    function applyServerState(serverState, snapItems, busy) {
        var serverItems = toItems(serverState);
        var curItems = toItems(readLocalState());
        var changed = [], postponed = [];
        var finalItems = emptyItems();

        SYNC_CATS.forEach(function (c) {
            // 3-way: start from the server, re-apply whatever the user changed
            // locally while the request was in flight
            var out = Object.assign({}, serverItems[c]);
            Object.keys(curItems[c]).forEach(function (k) {
                if (snapItems[c][k] !== curItems[c][k]) out[k] = curItems[c][k];
            });
            if (c !== 'readingLog' && c !== 'prefs') {
                Object.keys(snapItems[c]).forEach(function (k) {
                    if (!(k in curItems[c])) delete out[k];
                });
            }
            if (c === 'prefs') {
                // never erase a local preference just because the server has none
                Object.keys(curItems.prefs).forEach(function (k) { if (!(k in out)) out[k] = curItems.prefs[k]; });
            }
            finalItems[c] = out;
            if (!itemsEqual(out, curItems[c])) {
                if (busy && SYNC_RISKY_CATS[c]) postponed.push(c);
                else changed.push(c);
            }
        });
        if (!changed.length) return { changedCats: [], postponed: postponed, finalItems: finalItems };

        var st = fromItems(finalItems);
        syncApplying = true;
        try {
            function put(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
            if (changed.indexOf('bookmarks') !== -1) put('bibleBookmarks', st.bookmarks);
            if (changed.indexOf('highlights') !== -1) put('bibleHighlights', st.highlights);
            if (changed.indexOf('highlightColors') !== -1) put('bibleHighlightColors', st.highlightColors);
            if (changed.indexOf('highlightLabels') !== -1) put('bibleHighlightLabels', st.highlightLabels);
            if (changed.indexOf('memoryState') !== -1) put('bibleMemoryState', st.memoryState);
            if (changed.indexOf('notes') !== -1) put('bibleNotes', st.notes);
            if (changed.indexOf('prayers') !== -1) put('biblePrayers', st.prayers);
            if (changed.indexOf('plans') !== -1) put('biblePlans', st.plans);
            if (changed.indexOf('customPlans') !== -1) put('bibleCustomPlans', st.customPlans);
            if (changed.indexOf('readingLog') !== -1) put('bibleReadingLog', st.readingLog);
            if (changed.indexOf('progress') !== -1) {
                var existing = [];
                for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i);
                    if (k && k.indexOf('reading_progress_') === 0) existing.push(k);
                }
                existing.forEach(function (k) { if (!(k in st.progress)) localStorage.removeItem(k); });
                Object.keys(st.progress).forEach(function (k) { put(k, st.progress[k]); });
            }
            if (changed.indexOf('prefs') !== -1) {
                Object.keys(PREF_KEYS).forEach(function (name) {
                    if (st.prefs[name] !== undefined && localStorage.getItem(PREF_KEYS[name]) !== st.prefs[name]) {
                        localStorage.setItem(PREF_KEYS[name], st.prefs[name]);
                        if (name === 'theme') {
                            document.documentElement.setAttribute('data-theme', st.prefs[name]);
                            try { updateThemeIcons(st.prefs[name]); } catch (e) { /* ignore */ }
                        }
                        if (name === 'palette' && window.MPBPalette) window.MPBPalette.apply(st.prefs[name]);
                    }
                });
            }
        } finally { syncApplying = false; }
        return { changedCats: changed, postponed: postponed, finalItems: finalItems };
    }

    function applyQuizStats(serverStats, snapQuiz) {
        // server total = union of every device's attempts. Keep the local copy
        // only if the user finished a quiz while the request was in flight.
        if (!serverStats) return;
        var cur = localStorage.getItem('bibleQuizStats');
        var curStr = cur === null ? 'null' : cur;
        if (curStr !== snapQuiz) return;
        syncApplying = true;
        try { localStorage.setItem('bibleQuizStats', JSON.stringify(serverStats)); } finally { syncApplying = false; }
    }

    // ---- network ----------------------------------------------------------
    function localDay() { return readingTodayKey(); }

    async function postSync(body) {
        var res = await fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            credentials: 'same-origin'
        });
        if (res.status === 401) { syncAuth = false; return { unauth: true }; }
        if (!res.ok) throw new Error('sync http ' + res.status);
        return await res.json();
    }

    function scheduleReload() {
        // Pages keep notes / highlights / etc. in memory. After another device
        // changed them we reload once (when the user is not typing) so the
        // page shows - and later saves - the merged data, never a stale copy.
        try {
            var last = parseInt(sessionStorage.getItem('mpbSyncReloadAt') || '0', 10);
            if (Date.now() - last < 15000) return;
        } catch (e) { /* ignore */ }
        if (document.hidden) { syncReloadPending = true; return; }
        if (syncUserBusy()) { setTimeout(scheduleReload, 8000); return; }
        try { sessionStorage.setItem('mpbSyncReloadAt', String(Date.now())); } catch (e) { /* ignore */ }
        showToast('Updated from your other device', 'success');
        setTimeout(function () { window.location.reload(); }, 900);
    }

    async function doSync(opts) {
        opts = opts || {};
        if (syncAuth === null) {
            var u = await fetchUser();
            syncAuth = !!(u && u.authenticated);
        }
        if (!syncAuth) {
            if (opts.toast) showToast('Please sign in to sync your data', 'warning');
            return false;
        }
        if (opts.toast) showToast('Syncing your data...');

        var baseRaw = jget(SYNC_BASE_KEY, null);
        var serverId = localStorage.getItem(SYNC_SERVER_ID_KEY);
        var full = !(baseRaw && serverId);
        var baseItems = full ? emptyItems() : baseRaw;
        SYNC_CATS.forEach(function (c) { if (!baseItems[c]) baseItems[c] = {}; });

        for (var attempt = 0; attempt < 2; attempt++) {
            var local = readLocalState();
            var snapItems = toItems(local);
            var snapQuiz = localStorage.getItem('bibleQuizStats');
            snapQuiz = snapQuiz === null ? 'null' : snapQuiz;
            var diff = diffItems(snapItems, baseItems, full);
            var wire = buildWire(fromItemsMap(diff.add), diff.del, local.quizStats);
            var daily = readingCollectDaily();
            var body = {
                sync_v: 2, wiped: localStorage.getItem('mpbWipe'),
                server_id: full ? null : serverId,
                full: full,
                add: wire.add,
                del: wire.del,
                daily: daily.payload,
                device_id: readingDeviceId(),
                today: localDay()
            };
            var resp;
            try { resp = await postSync(body); }
            catch (e) { if (opts.toast) showToast('Sync failed. Please try again.', 'warning'); return false; }
            if (resp.unauth) { if (opts.toast) showToast('Please sign in to sync your data', 'warning'); return false; }
            if (resp.need_full) { full = true; baseItems = emptyItems(); continue; }
            if (!resp.success) { if (opts.toast) showToast('Sync failed. Please try again.', 'warning'); return false; }

            // ---- success: confirm what we sent, then merge the answer in
            readingMarkPosted(daily.sent);
            var sdata = resp.data || {};
            var serverState = {
                bookmarks: sdata.bookmarks || [], highlights: sdata.highlights || {},
                highlightColors: sdata.highlightColors || {}, highlightLabels: sdata.highlightLabels || {},
                memoryState: sdata.memoryState || {}, notes: sdata.notes || [], prayers: sdata.prayers || [],
                plans: sdata.plans || {}, customPlans: sdata.customPlans || {}, progress: sdata.progress || {},
                readingLog: sdata.readingLog || [],
                prefs: {}
            };
            Object.keys(PREF_KEYS).forEach(function (name) {
                if (sdata[name] !== null && sdata[name] !== undefined && sdata[name] !== '') serverState.prefs[name] = String(sdata[name]);
            });
            var serverItems = toItems(serverState);
            var busy = syncUserBusy();
            var res2 = applyServerState(serverState, snapItems, busy);
            applyQuizStats(sdata.quizStats, snapQuiz);
            if (sdata.dailyActivity) readingApplyServerDaily(sdata.dailyActivity);

            // base = what the server holds. For categories we postponed (user busy)
            // the base is the old one patched with the changes we just sent, so the
            // server's other-device changes are still seen as "new" next time.
            var newBase = {};
            SYNC_CATS.forEach(function (c) {
                if (res2.postponed.indexOf(c) !== -1) {
                    var patched = Object.assign({}, baseItems[c]);
                    Object.keys(diff.add[c]).forEach(function (k) { patched[k] = diff.add[c][k]; });
                    diff.del[c].forEach(function (k) { delete patched[k]; });
                    newBase[c] = patched;
                } else {
                    newBase[c] = serverItems[c];
                }
            });
            try {
                localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(newBase));
                localStorage.setItem(SYNC_SERVER_ID_KEY, resp.server_id || '');
                if (!res2.postponed.length) localStorage.setItem(SYNC_REV_KEY, String(resp.rev || 0));
                localStorage.setItem(SYNC_META_KEY, JSON.stringify({ at: Date.now() }));
            } catch (e) { /* storage full: next sync will simply send a full copy */ }

            // streak badge / bible-year info for pages that show them
            try { window.dispatchEvent(new CustomEvent('mpb:synced', { detail: { data: sdata, changed: res2.changedCats } })); } catch (e) { /* old browsers */ }

            var risky = res2.changedCats.filter(function (c) { return SYNC_RISKY_CATS[c]; });
            if (risky.length) scheduleReload();
            if (res2.postponed.length) setTimeout(function () { syncNow({ silent: true }); }, 6000);

            if (opts.toast) showToast('Sync completed successfully!', 'success');
            return true;
        }
        if (opts.toast) showToast('Sync failed. Please try again.', 'warning');
        return false;
    }

    function fromItemsMap(items) {
        // diff.add holds changed items only; fromItems rebuilds the shapes from them
        var it = emptyItems();
        SYNC_CATS.forEach(function (c) { it[c] = items[c] || {}; });
        return it;
    }

    // Single-flight: if a sync is running, run exactly one more right after it.
    function syncNow(opts) {
        opts = opts || {};
        if (opts.silent === undefined && opts.toast === undefined) opts.toast = true;   // MPB.syncNow() from menus
        if (opts.silent) opts.toast = false;
        if (syncInflight) { syncRerun = true; return syncInflight; }
        syncLastRun = Date.now();
        syncInflight = doSync(opts).catch(function (e) { console.warn('sync error', e); return false; })
            .then(function (ok) {
                syncInflight = null;
                if (syncRerun) { syncRerun = false; syncNow({ silent: true }); }
                return ok;
            });
        return syncInflight;
    }

    function scheduleSync(delayMs) {
        if (syncAuth === false) return;
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(function () { syncTimer = null; syncNow({ silent: true }); }, delayMs || 2500);
    }

    function hasUnreportedReading() {
        try { return Object.keys(readingCollectDaily().sent).length > 0; } catch (e) { return false; }
    }

    // light check: has another device changed anything?
    async function pollServer() {
        if (syncAuth === false || syncInflight || document.hidden) return;
        try {
            if (hasUnreportedReading()) { syncNow({ silent: true }); return; }
            var res = await fetch('/api/sync?rev_only=1', { credentials: 'same-origin' });
            if (res.status === 401) { syncAuth = false; return; }
            if (!res.ok) return;
            var j = await res.json();
            var known = localStorage.getItem(SYNC_REV_KEY);
            if (String(j.rev) !== known || j.server_id !== localStorage.getItem(SYNC_SERVER_ID_KEY)) syncNow({ silent: true });
        } catch (e) { /* offline */ }
    }

    // Send what we can while the page is closing / hidden (reading time!)
    function flushOnHide() {
        if (syncAuth === false) return;
        try {
            readingFlushTime();
            var daily = readingCollectDaily();
            if (!Object.keys(daily.sent).length) return;
            fetch('/api/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sync_v: 2, wiped: localStorage.getItem('mpbWipe'), server_id: localStorage.getItem(SYNC_SERVER_ID_KEY), full: false,
                    add: {}, del: {}, daily: daily.payload, device_id: readingDeviceId(), today: localDay() }),
                keepalive: true, credentials: 'same-origin'
            }).then(function (r) { if (r.ok) readingMarkPosted(daily.sent); }).catch(function () { /* ignore */ });
        } catch (e) { /* ignore */ }
    }

    function hookStorage() {
        try {
            var proto = Storage.prototype;
            if (proto.__mpbHooked) return;
            var origSet = proto.setItem, origRemove = proto.removeItem;
            function tracked(key) {
                return !!key && (SYNC_KEYS[key] === 1 || String(key).indexOf('reading_progress_') === 0);
            }
            proto.setItem = function (key, value) {
                var before = (this === window.localStorage && tracked(key)) ? this.getItem(key) : undefined;
                origSet.apply(this, arguments);
                if (this === window.localStorage && !syncApplying && tracked(key) && before !== String(value)) scheduleSync(2500);
            };
            proto.removeItem = function (key) {
                var had = (this === window.localStorage && tracked(key)) ? this.getItem(key) !== null : false;
                origRemove.apply(this, arguments);
                if (this === window.localStorage && !syncApplying && had) scheduleSync(2500);
            };
            proto.__mpbHooked = true;
        } catch (e) { /* storage hook unavailable: periodic sync still covers changes */ }
    }

    async function startAutoSync() {
        if (syncStarted) return;
        syncStarted = true;
        var u = await fetchUser();
        syncAuth = !!(u && u.authenticated);
        if (!syncAuth) return;
        syncNow({ silent: true });
        setInterval(pollServer, 45000);
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) flushOnHide();
            else {
                if (syncReloadPending) { syncReloadPending = false; scheduleReload(); }
                else if (Date.now() - syncLastRun > 5000) syncNow({ silent: true });
            }
        });
        window.addEventListener('pagehide', flushOnHide);
        window.addEventListener('online', function () { syncNow({ silent: true }); });
        window.addEventListener('focus', function () { if (Date.now() - syncLastRun > 15000) syncNow({ silent: true }); });
    }

    // Lightweight push of today's reading time (kept for pages that call it)
    function pushDailyActivity() { flushOnHide(); scheduleSync(1500); }


    /* ---------- Daily verse reminders (Web Push) ---------- */
    const PUSH_STATE_KEY = 'biblePushReminders';

    function pushSupported() {
        return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    }

    function urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
        const rawData = atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
        return outputArray;
    }

    async function pushGetConfig() {
        try {
            const res = await fetch('/api/push/config');
            if (res.ok) return await res.json();
        } catch (e) { /* offline */ }
        return { available: false, public_key: '' };
    }

    // True when an existing browser subscription was made with a different
    // VAPID public key than the server uses now (e.g. keys were regenerated).
    // Such a subscription can never receive a push, so it must be replaced.
    function pushKeyMatches(sub, publicKey) {
        try {
            const current = sub.options && sub.options.applicationServerKey;
            if (!current) return true; // browser doesn't expose it - assume fine
            const a = new Uint8Array(current);
            const b = urlBase64ToUint8Array(publicKey);
            if (a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
            return true;
        } catch (e) { return true; }
    }

    // Get a working subscription (re-using the current one when it is valid).
    async function pushGetOrCreateSubscription(reg, publicKey) {
        let sub = await reg.pushManager.getSubscription();
        if (sub && !pushKeyMatches(sub, publicKey)) {
            try { await sub.unsubscribe(); } catch (e) { /* ignore */ }
            sub = null;
        }
        if (!sub) {
            sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicKey)
            });
        }
        return sub;
    }

    // What the server needs to time reminders: the clock offset, the choices made
    // on the Profile page, and whether today's reading is done.
    function pushDetails(sub) {
        const now = new Date();
        const body = { subscription: sub.toJSON(), enabled: true, tz: -now.getTimezoneOffset() };
        try { body.prefs = JSON.parse(localStorage.getItem('bibleNotifyPrefs') || '{}'); } catch (e) { /* defaults */ }
        try {
            const log = JSON.parse(localStorage.getItem('bibleReadingLog') || '[]');
            if (log.indexOf(now.toISOString().slice(0, 10)) !== -1) {
                body.last_read = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
            }
        } catch (e) { /* no log yet */ }
        // a subscription made at the old web address, for the server to retire
        const old = localStorage.getItem('mpbOldPush');
        if (old) body.replaces = old;
        return JSON.stringify(body);
    }

    // Runs quietly on every page load for people who turned reminders on.
    // The server keeps subscribers in a file, so after a redeploy / restart
    // without a persistent disk it forgets them and the daily push silently
    // stops. Re-sending the (unchanged) subscription restores it; the endpoint
    // is idempotent, so this is cheap and safe.
    async function pushResync() {
        try {
            if (!pushSupported()) return;
            if (localStorage.getItem(PUSH_STATE_KEY) !== 'on') return;
            if (Notification.permission !== 'granted') return;
            const cfg = await pushGetConfig();
            if (!cfg.available) return;
            const reg = await navigator.serviceWorker.ready;
            const sub = await pushGetOrCreateSubscription(reg, cfg.public_key);
            await fetch('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: pushDetails(sub),
                keepalive: true
            });
        } catch (e) { /* offline or unsupported - try again next visit */ }
    }

    async function pushStatus() {
        if (!pushSupported()) return 'unsupported';
        const cfg = await pushGetConfig();
        if (!cfg.available) return 'unconfigured';
        if (Notification.permission === 'denied') return 'denied';
        if (localStorage.getItem(PUSH_STATE_KEY) !== 'on') return 'off';
        try {
            const reg = await navigator.serviceWorker.getRegistration();
            if (!reg) return 'off';
            const sub = await reg.pushManager.getSubscription();
            return sub ? 'on' : 'off';
        } catch (e) { return 'off'; }
    }

    function updatePushUI(status) {
        document.querySelectorAll('[data-push-reminders]').forEach(function (btn) {
            const icon = btn.querySelector('[data-push-icon]');
            const label = btn.querySelector('[data-push-label]');
            const enabled = status === 'on';
            if (icon) icon.className = 'fas ' + (enabled ? 'fa-bell' : 'fa-bell-slash');
            btn.title = enabled ? 'Daily verse reminders: ON (tap to turn off)' : 'Daily verse reminders: OFF (tap to turn on)';
            if (enabled) btn.classList.add('push-on');
            else btn.classList.remove('push-on');
            if (label) label.textContent = enabled ? 'Reminder On' : 'Verse Reminder';
        });
    }

    async function refreshPushUI() {
        const status = await pushStatus();
        updatePushUI(status);
        return status;
    }

    async function pushToggle() {
        const status = await pushStatus();
        if (status === 'unsupported') {
            showToast('This browser does not support notifications', 'warning');
            return;
        }
        if (status === 'unconfigured') {
            showToast('Daily reminders are not configured yet on this server (see README)', 'warning');
            return;
        }
        if (status === 'denied') {
            showToast('Notifications are blocked in your browser settings', 'warning');
            return;
        }
        if (status === 'on') {
            // Disable
            try {
                const reg = await navigator.serviceWorker.getRegistration();
                const sub = reg ? await reg.pushManager.getSubscription() : null;
                if (sub) {
                    await fetch('/api/push/subscribe', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ subscription: sub.toJSON(), enabled: false })
                    });
                    await sub.unsubscribe();
                }
                localStorage.setItem(PUSH_STATE_KEY, 'off');
                updatePushUI('off');
                showToast('Daily verse reminders turned off');
            } catch (e) {
                showToast('Could not turn off reminders', 'warning');
            }
            return;
        }
        // Enable
        if (Notification.permission === 'default') {
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') {
                showToast('Permission not granted — reminders stay off', 'warning');
                updatePushUI('off');
                return;
            }
        }
        try {
            const cfg = await pushGetConfig();
            if (!cfg.available) {
                showToast('Daily reminders are not configured yet on this server (see README)', 'warning');
                return;
            }
            const reg = await navigator.serviceWorker.ready;
            const sub = await pushGetOrCreateSubscription(reg, cfg.public_key);
            const res = await fetch('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: pushDetails(sub)
            });
            if (res.ok) {
                localStorage.setItem(PUSH_STATE_KEY, 'on');
                updatePushUI('on');
                showToast('Notifications are ON 🎉 A daily verse, plus reminders and greetings. Choose which on your Profile page.', 'success');
            } else {
                showToast('Could not enable reminders', 'warning');
            }
        } catch (e) {
            console.error('Push enable error:', e);
            showToast('Could not enable reminders on this browser', 'warning');
        }
    }

    
    /* ---------- Greetings and news inside the app (reaches people without notifications) ---------- */
    function showNotice(n) {
        let seen = [];
        try { seen = JSON.parse(localStorage.getItem('bibleNoticesSeen') || '[]'); } catch (e) { /* none */ }
        if (seen.indexOf(n.id) !== -1 || document.getElementById('notice-' + n.id)) return;
        const card = document.createElement('div');
        card.id = 'notice-' + n.id;
        card.setAttribute('role', 'status');
        card.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;max-width:420px;margin:0 auto;z-index:1040;padding:16px 18px;border-radius:16px;background:var(--card-bg,#fff);color:var(--text-primary,#222);border:2px solid var(--accent-primary,#9a6a1e);box-shadow:0 12px 32px rgba(0,0,0,.35)';
        const title = document.createElement('strong'), body = document.createElement('p'), row = document.createElement('div');
        title.textContent = n.title;
        body.textContent = n.body;
        body.style.margin = '6px 0 12px';
        row.className = 'd-flex flex-wrap gap-2';
        function close() {
            seen.push(n.id);
            try { localStorage.setItem('bibleNoticesSeen', JSON.stringify(seen.slice(-30))); } catch (e) { /* ignore */ }
            card.remove();
        }
        const open = document.createElement('a'), dismiss = document.createElement('button');
        open.className = 'btn btn-primary btn-sm';
        open.href = n.url;
        open.textContent = 'Open';
        open.addEventListener('click', close);
        dismiss.type = 'button';
        dismiss.className = 'btn btn-outline-secondary btn-sm';
        dismiss.textContent = 'Close';
        dismiss.addEventListener('click', close);
        row.append(open, dismiss);
        if (pushSupported() && Notification.permission === 'default') {
            const on = document.createElement('button');
            on.type = 'button';
            on.className = 'btn btn-outline-secondary btn-sm';
            on.textContent = 'Turn on notifications';
            on.addEventListener('click', function () { on.remove(); pushToggle(); });
            row.append(on);
        }
        card.append(title, body, row);
        document.body.appendChild(card);
        setTimeout(function () { card.remove(); }, Math.min(n.ends_in - n.starts_in, 86400) * 1000);
    }

    async function initNotices() {
        // Someone who comes straight to the new address has not brought their
        // saved items yet; one visit to the old address does that
        if (location.hostname === 'mypersbible.app' && !localStorage.getItem('mpbMovedIn')) {
            showNotice({
                id: 'bring-notes', title: 'Used MyPersonal Bible before?',
                body: 'Your notes and highlights are safe. Tap Open to bring them to our new address.',
                url: 'https://mypersonal-bible-app.onrender.com/', starts_in: 0, ends_in: 86400
            });
        }
        // Notification permission belongs to one web address, so people who had
        // reminders at the old one are asked to switch them on here
        if (localStorage.getItem('mpbOldPush') && localStorage.getItem(PUSH_STATE_KEY) !== 'on' && pushSupported()) {
            showNotice({
                id: 'moved-address', title: 'We have a new address',
                body: 'MyPersonal Bible now lives at mypersbible.app. Please turn your notifications on again here.',
                url: '/', starts_in: 0, ends_in: 86400
            });
        }
        try {
            const res = await fetch('/api/notices?tz=' + (-new Date().getTimezoneOffset()));
            if (!res.ok) return;
            const loaded = Date.now();
            (await res.json()).notices.forEach(function (n) {
                // a page left open at midnight shows the greeting on the stroke
                const wait = Math.max(0, n.starts_in * 1000 - (Date.now() - loaded));
                setTimeout(function () { showNotice(n); }, wait);
            });
        } catch (e) { /* offline */ }
    }

    /* ---------- "What's new" box: shown on two visits, then never again ---------- */
    function initWhatsNew() {
        const KEY = 'mpbNews-2027-new-home', TIMES = 2;
        if (location.pathname === '/install') return;  // that page says it all already
        function read(store) { try { return Number(store.getItem(KEY)) || 0; } catch (e) { return TIMES; } }
        // once per visit, not once per page
        if (read(localStorage) >= TIMES || read(sessionStorage)) return;

        function show() {
            // wait our turn behind the welcome window and the version chooser
            if (document.querySelector('.modal.show, .vp-overlay')) return setTimeout(show, 1000);
            try {
                localStorage.setItem(KEY, read(localStorage) + 1);
                sessionStorage.setItem(KEY, 1);
            } catch (e) { return; }  // could not count it, so do not risk showing it for ever

            const before = document.activeElement;
            const shade = document.createElement('div');
            shade.id = 'whats-new-popup';
            shade.style.cssText = 'position:fixed;inset:0;z-index:1060;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.5)';
            shade.innerHTML = '<div role="dialog" aria-modal="true" aria-labelledby="whats-new-title" style="width:100%;max-width:340px;max-height:90vh;overflow:auto;padding:22px;border-radius:18px;text-align:center;background:var(--card-bg,#fff);color:var(--text-primary,#222);border:2px solid var(--accent-primary,#9a6a1e);box-shadow:0 20px 50px rgba(0,0,0,.4)">'
                + '<h2 id="whats-new-title" style="font-size:1.25rem;font-weight:700">&#127881; What&rsquo;s new</h2>'
                + '<p class="mb-2">We have a new home:<br><strong>mypersbible.app</strong></p>'
                + '<p>Plus better Scripture search, with filters and highlighted words.</p>'
                + '<a class="btn btn-primary w-100 mb-2" href="/install#whats-new">Used the app before? See what to do</a>'
                + '<button type="button" class="btn btn-outline-secondary w-100">Got it</button></div>';
            function close() {
                shade.remove();
                document.removeEventListener('keydown', keys);
                if (before && before.focus) before.focus();
            }
            function keys(e) {
                if (e.key === 'Escape') return close();
                if (e.key !== 'Tab') return;
                // keep the keyboard inside the box while it is open
                const items = shade.querySelectorAll('a, button');
                const next = e.shiftKey ? items[0] : items[items.length - 1];
                if (document.activeElement === next || !shade.contains(document.activeElement)) {
                    e.preventDefault();
                    (e.shiftKey ? items[items.length - 1] : items[0]).focus();
                }
            }
            shade.addEventListener('click', function (e) { if (e.target === shade) close(); });
            shade.querySelector('button').addEventListener('click', close);
            document.addEventListener('keydown', keys);
            document.body.appendChild(shade);
            shade.querySelector('button').focus();
        }
        setTimeout(show, 2500);
    }

    /* ---------- Scroll reveal (subtle fade-up) ---------- */
    function initScrollReveal() {
        const els = document.querySelectorAll('.reveal');
        if (!els.length) return;
        if (!('IntersectionObserver' in window)) {
            els.forEach(function (el) { el.classList.add('reveal-visible'); });
            return;
        }
        const io = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('reveal-visible');
                    io.unobserve(entry.target);
                }
            });
        }, { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });
        els.forEach(function (el) { io.observe(el); });
    }


    /* ---------- Welcome / Features modal (shared across pages) ---------- */
    function initWelcomeModal() {
        const modalEl = document.getElementById('welcomeModal');
        if (!modalEl || typeof bootstrap === 'undefined') return;

        const wm = new bootstrap.Modal(modalEl, { backdrop: true, keyboard: true, focus: true });
        const dsc = document.getElementById('dontShowAgain');
        const WELCOME_VERSION = '2.8.0';

        // Show the modal once per app version (resets the "don't show" flag on updates)
        const lsv = localStorage.getItem('bibleAppVersion');
        if (lsv !== WELCOME_VERSION) {
            localStorage.removeItem('bibleAppWelcomeSeen');
            localStorage.removeItem('bibleAppDontShowWelcome');
            localStorage.setItem('bibleAppVersion', WELCOME_VERSION);
        }

        function showWelcome() {
            wm.show();
        }
        window.MPB.openWelcome = showWelcome;

        // Every trigger: the ? icons and the "Help & Features" dropdown item
        document.querySelectorAll('[data-welcome-open]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                // close the dropdown menu if the trigger lives inside one
                const menu = btn.closest('.dropdown-menu');
                if (menu && menu.classList.contains('show')) {
                    const toggle = menu.parentElement.querySelector('[data-bs-toggle="dropdown"]');
                    if (toggle && bootstrap.Dropdown) {
                        const inst = bootstrap.Dropdown.getInstance(toggle) || new bootstrap.Dropdown(toggle);
                        inst.hide();
                    }
                }
                showWelcome();
            });
        });

        if (dsc) {
            dsc.addEventListener('change', function () {
                if (this.checked) localStorage.setItem('bibleAppDontShowWelcome', 'true');
                else localStorage.removeItem('bibleAppDontShowWelcome');
            });
        }
        modalEl.addEventListener('hidden.bs.modal', function () {
            if (dsc && dsc.checked) localStorage.setItem('bibleAppDontShowWelcome', 'true');
        });

        // Auto-show on the home page only, and only when not dismissed
        if (document.body.getAttribute('data-welcome-autoshow') === '1' &&
            localStorage.getItem('bibleAppDontShowWelcome') !== 'true') {
            setTimeout(function () { showWelcome(); }, 250);
        }
    }

    /* ---------- Preferred Bible version ---------- */
    function getPreferredVersion(fallback) {
        const pref = localStorage.getItem('biblePreferredVersion');
        return pref || (fallback || 'en-kjv');
    }

    /* ---------- Shared reading-time tracker (books reader + profile) ----------
       Every device counts ITS OWN minutes and chapters per day, stored in
       localStorage under 'bibleDailyActivity' ({date: {chapters, minutes}}).
       The day key is the local date. Each device reports its own numbers to
       the server under its device id; the server SUMS the devices, so time
       read on the phone and on the laptop adds up. What is shown is
       "everyone else's total + what this device has counted since it last
       reported", so every device shows the same figure. */
    var READING_DAILY_KEY = 'bibleDailyActivity';
    var READING_SYNC_KEY = 'bibleDailySync';
    var READING_POSTED_KEY = 'bibleDailyPosted';
    var READING_DEVICE_KEY = 'bibleDeviceId';
    var readingTrackerStarted = false;
    var readingLastFlush = Date.now();
    var readingTickCallbacks = [];

    // Local calendar date key (NOT UTC). toISOString shifts the day by the
    // timezone offset, which mislabeled today's minutes as yesterday's near
    // midnight. Local keys keep every device's day boundary aligned.
    function readingLocalDateKey(d) {
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    function readingTodayKey() { return readingLocalDateKey(new Date()); }

    function readingDeviceId() {
        try {
            var id = localStorage.getItem(READING_DEVICE_KEY);
            if (!id) {
                id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
                localStorage.setItem(READING_DEVICE_KEY, id);
            }
            return id;
        } catch (e) { return 'dev-unknown'; }
    }

    // {date, serverTotal, serverChapters}: the cross-device totals the server
    // last reported for today (they include what this device already sent).
    function readingSyncState() {
        try {
            var s = JSON.parse(localStorage.getItem(READING_SYNC_KEY) || 'null');
            if (s && s.date === readingTodayKey()) return s;
        } catch (e) { /* ignore */ }
        return { date: readingTodayKey(), serverTotal: 0, serverChapters: 0 };
    }

    function readingSaveSyncState(st) {
        try { localStorage.setItem(READING_SYNC_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ }
    }

    // {date: {m, c}}: the numbers the server has confirmed for THIS device.
    function readingPostedMap() {
        try { return JSON.parse(localStorage.getItem(READING_POSTED_KEY) || '{}') || {}; } catch (e) { return {}; }
    }

    function readingDailyLoad() {
        try { return JSON.parse(localStorage.getItem(READING_DAILY_KEY) || '{}'); } catch (e) { return {}; }
    }

    function readingDailySave(d) {
        try {
            var cutoff = readingLocalDateKey(new Date(Date.now() - 60 * 24 * 3600 * 1000));
            Object.keys(d).forEach(function (k) { if (k < cutoff) delete d[k]; });
            localStorage.setItem(READING_DAILY_KEY, JSON.stringify(d));
        } catch (e) { /* storage full or blocked */ }
    }

    function readingTodayEntry(d) {
        var k = readingTodayKey();
        if (!d[k]) d[k] = { chapters: 0, minutes: 0 };
        return { key: k, entry: d[k] };
    }

    function readingGetToday() {
        var d = readingDailyLoad();
        var k = readingTodayKey();
        var e = d[k] || { chapters: 0, minutes: 0 };
        var ownMin = e.minutes || 0;
        var ownCh = e.chapters || 0;
        var st = readingSyncState();
        var p = readingPostedMap()[k] || { m: 0, c: 0 };
        var dispMin = Math.max(0, (st.serverTotal || 0) - (p.m || 0) + ownMin);
        var dispCh = Math.max(0, (st.serverChapters || 0) - (p.c || 0) + ownCh);
        return {
            date: k,
            chapters: Math.round(dispCh),
            minutes: Math.round(dispMin * 10) / 10,
            ownMinutes: ownMin,
            ownChapters: ownCh
        };
    }

    function readingFlushTime() {
        try {
            var elapsed = (Date.now() - readingLastFlush) / 60000;
            readingLastFlush = Date.now();
            if (elapsed < 0.03) return;
            var d = readingDailyLoad();
            var today = readingTodayEntry(d);
            today.entry.minutes = Math.round(((today.entry.minutes || 0) + elapsed) * 10) / 10;
            readingDailySave(d);
            readingNotify(readingGetToday());
        } catch (e) { /* ignore */ }
    }

    function readingNotify(today) {
        readingTickCallbacks.forEach(function (cb) {
            try { cb(today); } catch (e) { /* listener error */ }
        });
    }

    function startReadingTracker(opts) {
        if (readingTrackerStarted) return;
        readingTrackerStarted = true;
        opts = opts || {};
        readingLastFlush = Date.now();
        setInterval(function () { if (!document.hidden) readingFlushTime(); }, opts.intervalMs || 30000);
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) readingFlushTime();
            else readingLastFlush = Date.now();
        });
        window.addEventListener('beforeunload', readingFlushTime);
        window.addEventListener('pagehide', readingFlushTime);
    }

    function trackChapterRead(slug, chapter) {
        if (!slug || !chapter) return;
        try {
            var now = new Date();
            var lastKey = localStorage.getItem('bibleLastChapterKey');
            var lastTime = parseInt(localStorage.getItem('bibleLastChapterTime') || '0', 10);
            var thisKey = slug + '_' + chapter;
            var isSame = (lastKey === thisKey) && (now.getTime() - lastTime) < 5 * 60 * 1000;
            if (isSame) return;
            var d = readingDailyLoad();
            var today = readingTodayEntry(d);
            today.entry.chapters = (today.entry.chapters || 0) + 1;
            readingDailySave(d);
            localStorage.setItem('bibleLastChapterKey', thisKey);
            localStorage.setItem('bibleLastChapterTime', String(now.getTime()));
            readingNotify(readingGetToday());
            scheduleSync(4000);   // new chapter counted -> report it soon
        } catch (e) { /* ignore */ }
    }

    function onReadingActivity(cb) {
        if (typeof cb === 'function') readingTickCallbacks.push(cb);
    }

    // What this device still has to report: every recent day whose own
    // minutes / chapters differ from what the server confirmed. Sending ALL
    // unreported days (not just today) means time read just before midnight,
    // or while offline, is never lost.
    function readingCollectDaily() {
        var d = readingDailyLoad();
        var posted = readingPostedMap();
        var dev = readingDeviceId();
        var minutes = {}, chapters = {}, sent = {};
        Object.keys(d).forEach(function (day) {
            var e = d[day] || {};
            var m = Math.round((e.minutes || 0) * 10) / 10;
            var c = e.chapters || 0;
            var p = posted[day] || { m: 0, c: 0 };
            if (m > (p.m || 0) || c > (p.c || 0)) {
                if (m > 0) { minutes[day] = {}; minutes[day][dev] = m; }
                if (c > 0) { chapters[day] = {}; chapters[day][dev] = c; }
                sent[day] = { m: m, c: c };
            }
        });
        return { payload: { dailyActivityContrib: minutes, dailyChaptersContrib: chapters }, sent: sent };
    }

    function readingMarkPosted(sent) {
        try {
            var posted = readingPostedMap();
            Object.keys(sent || {}).forEach(function (day) { posted[day] = sent[day]; });
            var cutoff = readingLocalDateKey(new Date(Date.now() - 70 * 24 * 3600 * 1000));
            Object.keys(posted).forEach(function (k) { if (k < cutoff) delete posted[k]; });
            localStorage.setItem(READING_POSTED_KEY, JSON.stringify(posted));
        } catch (e) { /* ignore */ }
    }

    // Cache the server's cross-device totals for today so this device shows
    // the same figure as the others.
    function readingApplyServerDaily(serverDaily) {
        try {
            if (!serverDaily) return;
            var serverToday = serverDaily[readingTodayKey()] || { chapters: 0, minutes: 0 };
            var st = readingSyncState();
            st.serverTotal = serverToday.minutes || 0;
            st.serverChapters = serverToday.chapters || 0;
            readingSaveSyncState(st);
            readingNotify(readingGetToday());
        } catch (e) { /* ignore */ }
    }

    /* ---------- Expose API ---------- */


    window.MPB = {
        showToast: showToast,
        fetchUser: fetchUser,
        fetchSyncData: fetchSyncData,
        syncNow: syncNow,
        generateVerseCard: generateVerseCard,
        verseCardTemplates: VERSE_CARD_TEMPLATES.map(function (t) { return { id: t.id, name: t.name }; }),
        shareVerse: shareVerse,
        parseReference: parseReference,
        jumpToReference: jumpToReference,
        getPreferredVersion: getPreferredVersion,
        pushToggle: pushToggle,
        pushResync: pushResync,
        pushStatus: pushStatus,
        startReadingTracker: startReadingTracker,
        trackChapterRead: trackChapterRead,
        getTodayActivity: readingGetToday,
        onReadingActivity: onReadingActivity,
        pushDailyActivity: pushDailyActivity,
        scheduleSync: scheduleSync,
        getLocalDateKey: readingTodayKey,
        getDailySyncPayload: function () { return readingCollectDaily().payload; },
        applyServerDailyActivity: readingApplyServerDaily,
        markDailyPosted: function () { /* handled by the sync engine */ },
        openVersionPicker: showVersionPicker
    };

    /* ---------- First-time preferred-version picker ----------
       Shown once per session until the user picks a version or skips.
       Skip = ask again in 7 days. Picking writes biblePreferredVersion
       locally and syncs preferred_version to the account (same plumbing
       as the profile card), so every device follows the choice. */
    var VP_SKIP_KEY = 'bibleVersionPickerSkippedAt';
    var VP_SESSION_KEY = 'bibleVersionPickerShown';
    var VP_DESCRIPTIONS = {
        'en-kjv': 'Traditional, the classic',
        'en-web': 'Modern English, free',
        'en-nkjv': 'Classic, modern words',
        'en-niv': 'Easy modern English',
        'en-nlt': 'Simple, everyday words',
        'en-amp': 'Expanded meanings',
        'en-nasb': 'Word-for-word literal',
        'en-csb': 'Balanced and clear',
        'en-asv': 'Literal, scholarly',
        'en-bbe': 'Basic simple English',
        'en-darby': 'Literal, older style',
        'en-dra': 'Traditional Catholic',
        'fr-ls1910': 'Français classique',
        'yo-yoruba': 'Èdè Yorùbá',
        'ro-rccv': 'Română clasică'
    };

    function vpShortName(versionStr) {
        var m = String(versionStr || '').match(/\(([^)]+)\)\s*$/);
        if (m) return m[1];
        return String(versionStr || '').split(' ').slice(0, 3).join(' ');
    }

    function vpEnsureStyles() {
        if (document.getElementById('mpb-version-picker-styles')) return;
        var style = document.createElement('style');
        style.id = 'mpb-version-picker-styles';
        style.textContent =
            '.vp-overlay{position:fixed;inset:0;background:rgba(20,10,0,0.55);z-index:2900;' +
            'display:flex;align-items:center;justify-content:center;padding:18px;overflow-y:auto;}' +
            '.vp-modal{background:var(--card-bg);border:1px solid var(--border-color);border-radius:18px;' +
            'width:100%;max-width:660px;padding:26px;position:relative;margin:auto;' +
            'box-shadow:0 24px 60px rgba(0,0,0,0.35);}' +
            '.vp-close{position:absolute;top:12px;right:14px;background:none;border:none;' +
            'font-size:1.4rem;color:var(--text-muted);cursor:pointer;line-height:1;}' +
            '.vp-title{font-family:"Lora",serif;color:var(--text-primary);text-align:center;' +
            'font-size:1.25rem;font-weight:700;margin:0 0 8px;}' +
            '.vp-sub{text-align:center;color:var(--text-muted);font-size:0.9rem;margin:0 0 18px;line-height:1.5;}' +
            '.vp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:10px;' +
            'max-height:320px;overflow-y:auto;padding:2px 4px 2px 2px;}' +
            '.vp-card{border:2px solid var(--border-color);border-radius:12px;padding:12px 10px;' +
            'text-align:center;cursor:pointer;position:relative;background:var(--input-bg);' +
            'color:var(--text-primary);font-family:inherit;transition:border-color .15s ease,background .15s ease;}' +
            '.vp-card:hover{border-color:var(--accent-primary);}' +
            '.vp-card.selected{border-color:var(--accent-text);' +
            'background:color-mix(in srgb, var(--accent-text) 12%, transparent);}' +
            '.vp-name{font-family:"Lora",serif;font-weight:700;font-size:0.85rem;color:var(--text-primary);}' +
            '.vp-desc{font-size:0.72rem;color:var(--text-muted);margin-top:3px;line-height:1.3;}' +
            '.vp-check{position:absolute;top:6px;right:6px;width:18px;height:18px;border-radius:50%;' +
            'background:var(--accent-primary);color:var(--accent-contrast);font-size:0.65rem;' +
            'display:none;align-items:center;justify-content:center;}' +
            '.vp-card.selected .vp-check{display:flex;}' +
            '.vp-actions{display:flex;gap:10px;justify-content:center;margin-top:18px;flex-wrap:wrap;}' +
            '.vp-btn{border-radius:8px;padding:11px 26px;font-size:0.95rem;cursor:pointer;' +
            'font-family:"Lora",serif;font-weight:600;border:1px solid transparent;}' +
            '.vp-btn-primary{background:var(--accent-primary);color:var(--accent-contrast);}' +
            '.vp-btn-primary:hover{opacity:0.92;}' +
            '.vp-btn-ghost{background:transparent;border-color:var(--input-border);color:var(--text-primary);}' +
            '.vp-btn-ghost:hover{border-color:var(--accent-text);color:var(--accent-text);}' +
            '@media (max-width:480px){' +
            '.vp-modal{padding:20px 16px;}' +
            '.vp-grid{grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:8px;max-height:300px;}' +
            '.vp-name{font-size:0.78rem;}' +
            '.vp-desc{font-size:0.68rem;}' +
            '.vp-btn{padding:10px 20px;font-size:0.9rem;}}';
        document.head.appendChild(style);
    }

    async function showVersionPicker() {
        var versions = [];
        try {
            var res = await fetch('/api/versions');
            var data = await res.json();
            versions = data.versions || [];
        } catch (e) { /* offline: skip this visit, retry next time */ }
        if (!versions.length) return;

        vpEnsureStyles();
        var selected = 'en-web';
        if (!versions.some(function (v) { return v.id === selected; })) {
            selected = versions[0].id;
        }

        var cards = versions.map(function (v) {
            var name = vpShortName(v.version);
            var desc = VP_DESCRIPTIONS[v.id] || v.version;
            return '<button type="button" class="vp-card' + (v.id === selected ? ' selected' : '') + '" data-id="' + v.id + '" data-name="' + name + '">' +
                '<span class="vp-check">&#10003;</span>' +
                '<div class="vp-name">' + name + '</div>' +
                '<div class="vp-desc">' + desc + '</div>' +
                '</button>';
        }).join('');

        var overlay = document.createElement('div');
        overlay.className = 'vp-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Pick your preferred Bible version');
        overlay.innerHTML =
            '<div class="vp-modal">' +
            '  <button class="vp-close" id="vpCloseBtn" aria-label="Close">&times;</button>' +
            '  <h3 class="vp-title">Pick your preferred Bible version</h3>' +
            '  <p class="vp-sub">It will be used for every chapter you open, the daily verse and quick lookup. You can change it anytime from your profile.</p>' +
            '  <div class="vp-grid">' + cards + '</div>' +
            '  <div class="vp-actions">' +
            '    <button type="button" class="vp-btn vp-btn-primary" id="vpSaveBtn">Save preference</button>' +
            '    <button type="button" class="vp-btn vp-btn-ghost" id="vpSkipBtn">Skip for now</button>' +
            '  </div>' +
            '</div>';
        document.body.appendChild(overlay);

        function skip() {
            try { localStorage.setItem(VP_SKIP_KEY, String(Date.now())); } catch (e) { /* ignore */ }
            overlay.remove();
            document.removeEventListener('keydown', escHandler);
        }

        function escHandler(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                skip();
            }
        }
        document.addEventListener('keydown', escHandler);

        overlay.querySelectorAll('.vp-card').forEach(function (card) {
            card.addEventListener('click', function () {
                selected = card.dataset.id;
                overlay.querySelectorAll('.vp-card').forEach(function (c) {
                    c.classList.toggle('selected', c.dataset.id === selected);
                });
            });
        });

        overlay.querySelector('#vpSaveBtn').addEventListener('click', async function () {
            var name = overlay.querySelector('.vp-card.selected') ? overlay.querySelector('.vp-card.selected').dataset.name : '';
            try { localStorage.setItem('biblePreferredVersion', selected); } catch (e) { /* ignore */ }
            try {
                await fetch('/api/sync', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ preferred_version: selected })
                });
            } catch (e) { /* offline: the next sync picks it up */ }
            overlay.remove();
            document.removeEventListener('keydown', escHandler);
            showToast(name + ' is now your preferred version', 'success');
        });

        overlay.querySelector('#vpSkipBtn').addEventListener('click', skip);
        overlay.querySelector('#vpCloseBtn').addEventListener('click', skip);
        overlay.addEventListener('click', function (e) { if (e.target === overlay) skip(); });
    }

    function vpPickerDue() {
        try {
            if (localStorage.getItem('biblePreferredVersion')) return false;
            var skipAt = parseInt(localStorage.getItem(VP_SKIP_KEY) || '0', 10);
            if (skipAt && (Date.now() - skipAt) < 7 * 24 * 3600 * 1000) return false;
            return true;
        } catch (e) { return false; }
    }

    function maybeShowVersionPicker() {
        try {
            if (sessionStorage.getItem(VP_SESSION_KEY)) return;
        } catch (e) { /* ignore */ }
        if (!vpPickerDue()) return;
        try { sessionStorage.setItem(VP_SESSION_KEY, '1'); } catch (e) { /* ignore */ }

        var opened = false;
        var open = function () {
            if (opened) return;
            opened = true;
            showVersionPicker();
        };
        var wm = document.getElementById('welcomeModal');
        if (wm && wm.classList.contains('show')) {
            // Wait for the welcome modal to close so the two never overlap,
            // but never wait forever: open anyway after a grace period.
            wm.addEventListener('hidden.bs.modal', function once() {
                wm.removeEventListener('hidden.bs.modal', once);
                open();
            });
            setTimeout(open, 12000);
        } else {
            open();
        }
    }

    function scheduleVersionPicker() {
        var run = function () { setTimeout(maybeShowVersionPicker, 1200); };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run);
        } else {
            run();
        }
    }

    /* ---------- Boot ---------- */
    initTheme();
    registerServiceWorker();
    initScrollReveal();
    initWelcomeModal();
    scheduleVersionPicker();
    document.querySelectorAll('[data-push-reminders]').forEach(function (btn) {
        btn.addEventListener('click', function (e) { e.preventDefault(); pushToggle(); });
    });
    refreshPushUI();
    pushResync();
    // Tell the server about reading done on this visit, so no streak nudge follows it.
    document.addEventListener('visibilitychange', function () { if (document.hidden) pushResync(); });
    initNotices();
    initWhatsNew();
    hookStorage();
    startAutoSync();
    if (window.MPB_BOOK_SLUGS === undefined) {
        // Default list of book slugs (used by parseReference)
        window.MPB_BOOK_SLUGS = [
            'genesis','exodus','leviticus','numbers','deuteronomy','joshua','judges','ruth','1-samuel','2-samuel',
            '1-kings','2-kings','1-chronicles','2-chronicles','ezra','nehemiah','esther','job','psalms','proverbs',
            'ecclesiastes','song-of-solomon','isaiah','jeremiah','lamentations','ezekiel','daniel','hosea','joel','amos',
            'obadiah','jonah','micah','nahum','habakkuk','zephaniah','haggai','zechariah','malachi','matthew','mark',
            'luke','john','acts','romans','1-corinthians','2-corinthians','galatians','ephesians','philippians',
            'colossians','1-thessalonians','2-thessalonians','1-timothy','2-timothy','titus','philemon','hebrews',
            'james','1-peter','2-peter','1-john','2-john','3-john','jude','revelation'
        ];
    }
})();

/* Book order: traditional, A to Z, or the order of the Hebrew Bible. */
(function () {
    var HEBREW = 'genesis exodus leviticus numbers deuteronomy joshua judges 1-samuel 2-samuel 1-kings 2-kings isaiah jeremiah ezekiel hosea joel amos obadiah jonah micah nahum habakkuk zephaniah haggai zechariah malachi psalms proverbs job song-of-solomon ruth lamentations ecclesiastes esther daniel ezra nehemiah 1-chronicles 2-chronicles'.split(' ');
    function order() { return localStorage.getItem('bibleBookOrder') || 'traditional'; }
    window.MPBOrder = function (books) {
        var list = books.slice(), mode = order();
        if (mode === 'az') list.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
        if (mode === 'hebrew') {
            var at = function (b) { var i = HEBREW.indexOf(b.slug); return i < 0 ? 100 : i; };
            list.sort(function (a, b) { return at(a) - at(b); });
        }
        return list;
    };
    document.addEventListener('DOMContentLoaded', function () {
        var chooser = document.createElement('select');
        chooser.className = 'form-select w-auto mx-auto mb-3';
        chooser.setAttribute('aria-label', 'Order of the books');
        [['traditional', 'Traditional order'], ['az', 'A to Z'], ['hebrew', 'Hebrew Bible order']].forEach(function (o) { chooser.add(new Option(o[1], o[0])); });
        chooser.value = order();
        chooser.onchange = function () { localStorage.setItem('bibleBookOrder', chooser.value); window.location.reload(); };
        var grid = document.getElementById('booksGrid'), pick = document.getElementById('breadcrumbBookSelect');
        if (grid) grid.before(chooser);
        if (pick) {
            var options = Array.prototype.slice.call(pick.options, 1);
            window.MPBOrder(options.map(function (o) { return { slug: o.value, name: o.text.trim(), el: o }; }))
                .forEach(function (b) { pick.add(b.el); });
        }
    });
})();

/* Screen readers: name any button or field that has only a tooltip or placeholder. */
(function () {
    function name(root) {
        root.querySelectorAll('button, a, input, select, textarea').forEach(function (e) {
            if (e.hasAttribute('aria-label') || e.hasAttribute('aria-labelledby') || (e.labels && e.labels.length)) return;
            if (/^(BUTTON|A)$/.test(e.tagName) && e.textContent.trim()) return;
            var text = e.getAttribute('title') || e.getAttribute('placeholder');
            if (text) e.setAttribute('aria-label', text);
        });
    }
    document.addEventListener('DOMContentLoaded', function () {
        name(document);
        new MutationObserver(function () { name(document); }).observe(document.body, { childList: true, subtree: true });
        var style = document.createElement('style');
        style.textContent = ':focus-visible{outline:3px solid var(--accent-primary,#b8860b)!important;outline-offset:2px}';
        document.head.append(style);
    });
})();
