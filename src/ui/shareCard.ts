/**
 * Shareable result image: draws a square "result card" on a canvas and hands
 * it to the native share sheet (phones) or downloads it (desktop).
 */
import { TEAM_META, type LeaderboardRow } from '@/types/game';
import type { Award } from '@/game/engine';

const TEAM_HEX: Record<string, string> = {
  cyan: '#2ee6ff',
  magenta: '#ff4fa3',
  yellow: '#ffd23f',
  green: '#7cff4f',
};

export interface ShareCardData {
  rows: LeaderboardRow[];
  awards: Award[];
  meId: string;
  rounds: number;
}

/** One-line text summary (for clipboard / share text). */
export function shareText(d: ShareCardData): string {
  const winner = d.rows[0];
  const me = d.rows.flatMap((r) => r.players.map((p) => ({ ...p, teamId: r.teamId }))).find((p) => p.playerId === d.meId);
  const lines = [
    `🔐 MAUIPOWERUP — ${d.rounds} round${d.rounds === 1 ? '' : 's'}`,
    winner ? `🏆 ${TEAM_META[winner.teamId].mascot} ${winner.teamName} won with ${winner.score} pts` : '',
    me ? `🎯 I cracked ${me.roundsSolved}/${d.rounds} · ${me.score} pts` : '',
    ...d.awards.filter((a) => a.playerId === d.meId).map((a) => `${a.icon} ${a.title}`),
  ];
  return lines.filter(Boolean).join('\n');
}

/** Draw the card. Returns null where canvas isn't available (tests, old browsers). */
export function drawShareCard(d: ShareCardData): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1080;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;

  const bg = ctx.createLinearGradient(0, 0, 1080, 1080);
  bg.addColorStop(0, '#1a0f45');
  bg.addColorStop(1, '#3b1670');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1080);

  // Confetti dots.
  const dots = ['#ffd23f', '#ff4fa3', '#2ee6ff', '#7cff4f'];
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = dots[i % 4];
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc((i * 337) % 1080, (i * 571) % 1080, 6 + (i % 5) * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd23f';
  ctx.font = 'bold 88px "Lilita One", system-ui, sans-serif';
  ctx.fillText('MAUIPOWERUP', 540, 150);
  ctx.fillStyle = '#cfc6ff';
  ctx.font = '600 40px Fredoka, system-ui, sans-serif';
  ctx.fillText(`${d.rounds} round${d.rounds === 1 ? '' : 's'} · final standings`, 540, 210);

  d.rows.slice(0, 4).forEach((r, i) => {
    const y = 290 + i * 130;
    const color = TEAM_HEX[TEAM_META[r.teamId].color];
    ctx.fillStyle = 'rgba(15, 8, 41, 0.75)';
    roundRect(ctx, 120, y, 840, 110, 28);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.font = '72px system-ui, sans-serif';
    ctx.fillText(['🥇', '🥈', '🥉', '🏅'][r.rank - 1] ?? '🏅', 150, y + 80);
    ctx.fillStyle = color;
    ctx.font = 'bold 52px "Lilita One", system-ui, sans-serif';
    ctx.fillText(`${TEAM_META[r.teamId].mascot} ${r.teamName}`, 260, y + 74);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(r.score), 920, y + 74);
  });

  const mine = d.awards.filter((a) => a.playerId === d.meId);
  const shown = (mine.length ? mine : d.awards).slice(0, 3);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px Fredoka, system-ui, sans-serif';
  if (shown.length) {
    ctx.fillText(mine.length ? 'My awards' : 'Awards', 540, 860);
    ctx.font = '600 40px Fredoka, system-ui, sans-serif';
    ctx.fillText(shown.map((a) => `${a.icon} ${a.title}`).join('   '), 540, 920);
  }
  ctx.fillStyle = '#9d8cff';
  ctx.font = '600 32px Fredoka, system-ui, sans-serif';
  ctx.fillText('Crack codes. Sabotage friends. Play again?', 540, 1020);
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Share the card: native share sheet with the image when supported, else
 * download the PNG; falls back to copying the text summary.
 * Returns what happened, for a little confirmation message.
 */
export async function shareResult(d: ShareCardData): Promise<'shared' | 'downloaded' | 'copied' | 'failed'> {
  const text = shareText(d);
  const canvas = drawShareCard(d);
  const blob = canvas ? await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png')) : null;
  try {
    if (blob && typeof File !== 'undefined' && navigator.canShare) {
      const file = new File([blob], 'mauipowerup-result.png', { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text });
        return 'shared';
      }
    }
    if (blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mauipowerup-result.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      void navigator.clipboard?.writeText(text);
      return 'downloaded';
    }
    await navigator.clipboard?.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
