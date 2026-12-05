'use strict';

(() => {
  const {
    $,
    GAMES,
    DEFAULT_PRIZES,
    esc,
    uuid,
    setStatus,
    show,
    formatDate,
    player: callPlayerRpc,
    fetchPublicPrizes,
    configured
  } = window.SHD;

  const SESSION_KEY = 'shd-player-session';
  const params = new URLSearchParams(location.search);
  const urlTicket = params.get('ticket') || null;

  function sanitizePrizes(list) {
    if (!Array.isArray(list)) return [];
    return list.map(({ id, name, icon, kind }) => ({ id, name, icon, kind }));
  }

  let ticketSecret = urlTicket;
  let customer = '';
  let ticketCode = '';
  let pin = '';
  let loggedIn = false;
  let remaining = 0;
  let prizes = sanitizePrizes(DEFAULT_PRIZES);
  let historyResults = [];
  let lastResult = null;
  let selectedGame = 'wheel';
  let rewardFilter = 'all';
  let busy = false;
  let pendingRequest = null;
  let soundEnabled = true;
  let audioCtx = null;
  let prizeSyncTimer = null;
  let currentWheelRotation = 0;

  // ========================================================================
  // SVG ARTWORK HELPERS (GAME CARDS, WHEEL SEGMENTS, PRIZES, RUNNERS)
  // ========================================================================
  function gameCardArt(gameId) {
    if (gameId === 'wheel') {
      return `<svg viewBox="0 0 90 90" width="76" height="76" aria-hidden="true">
        <circle cx="45" cy="46" r="36" fill="#ffd54f" stroke="#fff" stroke-width="3"/>
        <g transform="translate(45 46)">
          <path d="M0 0 L0-31 A31 31 0 0 1 27-15 Z" fill="#facc15"/>
          <path d="M0 0 L27-15 A31 31 0 0 1 27 16 Z" fill="#ec4899"/>
          <path d="M0 0 L27 16 A31 31 0 0 1 0 31 Z" fill="#8b5cf6"/>
          <path d="M0 0 L0 31 A31 31 0 0 1 -27 16 Z" fill="#2563eb"/>
          <path d="M0 0 L-27 16 A31 31 0 0 1 -27-15 Z" fill="#16a34a"/>
          <path d="M0 0 L-27-15 A31 31 0 0 1 0-31 Z" fill="#ef4444"/>
          <circle r="9" fill="#ffe066" stroke="#fff" stroke-width="2"/>
          <text y="4" text-anchor="middle" font-size="11" fill="#7c4a00">★</text>
        </g>
        <path d="M45 4 L52 17 L38 17 Z" fill="#ef4444" stroke="#fff" stroke-width="1.5"/>
      </svg>`;
    }
    if (gameId === 'draw') {
      return `<svg viewBox="0 0 90 90" width="76" height="76" aria-hidden="true">
        <rect x="17" y="34" width="56" height="42" rx="7" fill="#dc2626" stroke="#fff5cc" stroke-width="2"/>
        <rect x="13" y="25" width="64" height="14" rx="5" fill="#ef4444" stroke="#fff5cc" stroke-width="2"/>
        <rect x="40" y="25" width="10" height="51" fill="#ffd54f"/>
        <rect x="17" y="48" width="56" height="8" fill="#ffd54f"/>
        <path d="M45 26 C32 10 22 18 33 26 Z" fill="#ffdf6d" stroke="#b45309" stroke-width="1.5"/>
        <path d="M45 26 C58 10 68 18 57 26 Z" fill="#ffdf6d" stroke="#b45309" stroke-width="1.5"/>
        <circle cx="45" cy="26" r="5" fill="#f59e0b"/>
      </svg>`;
    }
    if (gameId === 'sticks') {
      return `<svg viewBox="0 0 90 90" width="76" height="76" aria-hidden="true">
        <g stroke="#92400e" stroke-width="1.2">
          <rect x="27" y="10" width="7" height="44" rx="3" fill="#fde68a" transform="rotate(-11 30 32)"/>
          <rect x="37" y="8" width="7" height="46" rx="3" fill="#fcd34d" transform="rotate(-3 40 32)"/>
          <rect x="47" y="8" width="7" height="46" rx="3" fill="#fde68a" transform="rotate(4 50 32)"/>
          <rect x="57" y="11" width="7" height="43" rx="3" fill="#fbbf24" transform="rotate(12 60 32)"/>
        </g>
        <path d="M24 38 L66 38 L61 78 C60 82 30 82 29 78 Z" fill="#dc2626" stroke="#ffd54f" stroke-width="2.5"/>
        <ellipse cx="45" cy="38" rx="21" ry="5" fill="#991b1b" stroke="#ffd54f" stroke-width="2"/>
        <text x="45" y="64" text-anchor="middle" font-size="18" fill="#ffd54f">★</text>
      </svg>`;
    }
    if (gameId === 'duck') {
      return `<svg viewBox="0 0 90 90" width="76" height="76" aria-hidden="true">
        <path d="M10 65 Q24 57 38 65 T66 65 T82 65 L82 78 L10 78 Z" fill="#0ea5e9" opacity="0.88"/>
        <ellipse cx="45" cy="54" rx="22" ry="15" fill="#fde047" stroke="#b45309" stroke-width="2"/>
        <circle cx="48" cy="31" r="14" fill="#fde047" stroke="#b45309" stroke-width="2"/>
        <path d="M60 32 L74 35 L60 39 Z" fill="#f97316" stroke="#9a3412" stroke-width="1.5"/>
        <rect x="41" y="25" width="10" height="6" rx="2" fill="#0f172a"/>
        <rect x="53" y="25" width="8" height="6" rx="2" fill="#0f172a"/>
        <line x1="51" y1="28" x2="53" y2="28" stroke="#0f172a" stroke-width="2"/>
        <path d="M31 53 Q44 46 52 56" fill="none" stroke="#eab308" stroke-width="3" stroke-linecap="round"/>
      </svg>`;
    }
    return `<svg viewBox="0 0 90 90" width="76" height="76" aria-hidden="true">
      <rect x="12" y="16" width="3" height="36" fill="#fff"/>
      <path d="M15 16 L36 16 L36 30 L15 30 Z" fill="#fff" stroke="#1e293b" stroke-width="1.5"/>
      <rect x="15" y="16" width="7" height="7" fill="#1e293b"/>
      <rect x="29" y="16" width="7" height="7" fill="#1e293b"/>
      <rect x="22" y="23" width="7" height="7" fill="#1e293b"/>
      <ellipse cx="52" cy="52" rx="18" ry="11" fill="#92400e"/>
      <path d="M63 46 L73 30 L80 34 L73 48 Z" fill="#92400e"/>
      <circle cx="52" cy="34" r="7" fill="#dc2626"/>
      <path d="M45 41 L58 41 L56 51 L46 51 Z" fill="#ef4444"/>
      <path d="M38 60 L33 74 M47 61 L44 75 M58 61 L63 75 M66 59 L74 71" stroke="#78350f" stroke-width="4" stroke-linecap="round"/>
    </svg>`;
  }

  function classifyPrizeArt(prize) {
    const name = String(prize?.name || '').toLowerCase();
    if (prize?.kind === 'miss') return 'miss';
    if (prize?.kind === 'again') return 'again';
    if (name.includes('5k') || name.includes('5.000')) return 'cash';
    if (name.includes('vận chuyển') || name.includes('ship') || name.includes('oxi')) return 'ship';
    return 'gift';
  }

  // Vector artwork rendered INSIDE wheel segments, prize list, and result dialog
  function prizeInnerSvg(kindKey, size = 38) {
    if (kindKey === 'miss') {
      return `<svg viewBox="0 0 44 44" width="${size}" height="${size}" aria-hidden="true">
        <circle cx="22" cy="22" r="18" fill="#fde047" stroke="#b45309" stroke-width="2"/>
        <circle cx="16" cy="18" r="2.3" fill="#78350f"/>
        <circle cx="28" cy="18" r="2.3" fill="#78350f"/>
        <circle cx="12.5" cy="23" r="2.6" fill="#fb7185" opacity="0.65"/>
        <circle cx="31.5" cy="23" r="2.6" fill="#fb7185" opacity="0.65"/>
        <path d="M15 25 Q22 32 29 25" fill="none" stroke="#78350f" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
    }
    if (kindKey === 'cash') {
      return `<svg viewBox="0 0 48 44" width="${size}" height="${size}" aria-hidden="true">
        <rect x="4" y="9" width="40" height="26" rx="5" fill="#fde047" stroke="#b45309" stroke-width="2"/>
        <rect x="8" y="13" width="32" height="18" rx="3" fill="none" stroke="#d97706" stroke-width="1.3" stroke-dasharray="3 2"/>
        <text x="24" y="26" text-anchor="middle" font-size="13" font-weight="900" fill="#7c2d12">5K</text>
      </svg>`;
    }
    if (kindKey === 'ship') {
      return `<svg viewBox="0 0 52 44" width="${size}" height="${size}" aria-hidden="true">
        <rect x="4" y="14" width="22" height="16" rx="3" fill="#ffffff" stroke="#1e3a8a" stroke-width="1.8"/>
        <path d="M26 18 L36 18 L41 24 L41 30 L26 30 Z" fill="#60a5fa" stroke="#1e3a8a" stroke-width="1.8"/>
        <circle cx="13" cy="32" r="4" fill="#1e293b" stroke="#fff" stroke-width="1.5"/>
        <circle cx="34" cy="32" r="4" fill="#1e293b" stroke="#fff" stroke-width="1.5"/>
        <rect x="33" y="6" width="16" height="16" rx="3" fill="#facc15" stroke="#b45309" stroke-width="1.5"/>
        <text x="41" y="17" text-anchor="middle" font-size="7" font-weight="900" fill="#1e3a8a">Oxi</text>
      </svg>`;
    }
    if (kindKey === 'again') {
      return `<svg viewBox="0 0 44 44" width="${size}" height="${size}" aria-hidden="true">
        <circle cx="22" cy="22" r="18" fill="#fef08a" stroke="#15803d" stroke-width="2.2"/>
        <path d="M22 9 A13 13 0 1 1 11 28" fill="none" stroke="#16a34a" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M22 4 L29 10 L21 14 Z" fill="#16a34a"/>
        <text x="22" y="26" text-anchor="middle" font-size="11" font-weight="900" fill="#14532d">+1</text>
      </svg>`;
    }
    return `<svg viewBox="0 0 44 44" width="${size}" height="${size}" aria-hidden="true">
      <rect x="9" y="18" width="26" height="20" rx="4" fill="#dc2626" stroke="#fff" stroke-width="1.8"/>
      <rect x="7" y="13" width="30" height="7" rx="3" fill="#ef4444" stroke="#fff" stroke-width="1.6"/>
      <rect x="19" y="13" width="6" height="25" fill="#ffd54f"/>
      <rect x="9" y="25" width="26" height="4.5" fill="#ffd54f"/>
      <path d="M22 13 C16 5 11 9 17 13 Z" fill="#fde047"/>
      <path d="M22 13 C28 5 33 9 27 13 Z" fill="#fde047"/>
    </svg>`;
  }

  function giftBoxSvg(index, size = 62) {
    const palettes = [
      ['#dc2626', '#ef4444', '#ffd54f'],
      ['#2563eb', '#3b82f6', '#fde047'],
      ['#9333ea', '#a855f7', '#ffd54f'],
      ['#059669', '#10b981', '#fde047'],
      ['#db2777', '#ec4899', '#fef08a'],
      ['#d97706', '#f59e0b', '#ffffff']
    ];
    const [body, lid, ribbon] = palettes[index % palettes.length];
    return `<svg viewBox="0 0 80 80" width="${size}" height="${size}" aria-hidden="true">
      <rect x="15" y="31" width="50" height="39" rx="7" fill="${body}"/>
      <rect x="11" y="22" width="58" height="13" rx="5" fill="${lid}"/>
      <rect x="35" y="22" width="10" height="48" fill="${ribbon}"/>
      <rect x="15" y="45" width="50" height="8" fill="${ribbon}"/>
      <path d="M40 23 C28 9 20 17 30 23 Z" fill="${ribbon}"/>
      <path d="M40 23 C52 9 60 17 50 23 Z" fill="${ribbon}"/>
      <circle cx="40" cy="23" r="4.5" fill="#f59e0b"/>
    </svg>`;
  }

  function stickSvg(index) {
    return `<svg viewBox="0 0 70 84" width="52" height="62" aria-hidden="true">
      <rect x="28" y="8" width="14" height="66" rx="7" fill="#fcd34d" stroke="#b45309" stroke-width="2"/>
      <rect x="28" y="8" width="14" height="17" rx="5" fill="#dc2626"/>
      <circle cx="35" cy="48" r="9" fill="#fffbeb" stroke="#b45309" stroke-width="1.5"/>
      <text x="35" y="52" text-anchor="middle" font-size="11" font-weight="900" fill="#7c2d12">${index + 1}</text>
    </svg>`;
  }

  function fortuneCupHeroSvg() {
    return `<svg viewBox="0 0 64 64" width="46" height="46" aria-hidden="true">
      <rect x="18" y="8" width="6" height="28" rx="3" fill="#fde68a" stroke="#92400e" stroke-width="1" transform="rotate(-12 21 22)"/>
      <rect x="29" y="6" width="6" height="30" rx="3" fill="#fcd34d" stroke="#92400e" stroke-width="1"/>
      <rect x="40" y="9" width="6" height="27" rx="3" fill="#fbbf24" stroke="#92400e" stroke-width="1" transform="rotate(12 43 22)"/>
      <path d="M16 28 L48 28 L44 58 C43 60 21 60 20 58 Z" fill="#dc2626" stroke="#ffd54f" stroke-width="2"/>
      <ellipse cx="32" cy="28" rx="16" ry="4" fill="#991b1b" stroke="#ffd54f" stroke-width="1.6"/>
      <text x="32" y="48" text-anchor="middle" font-size="14" fill="#ffd54f">★</text>
    </svg>`;
  }

  function duckRunnerSvg() {
    return `<svg viewBox="0 0 60 48" width="44" height="36" aria-hidden="true">
      <ellipse cx="26" cy="31" rx="16" ry="11" fill="#fde047" stroke="#b45309" stroke-width="2"/>
      <circle cx="38" cy="18" r="10" fill="#fde047" stroke="#b45309" stroke-width="2"/>
      <path d="M46 18 L57 21 L46 24 Z" fill="#f97316"/>
      <rect x="35" y="13" width="9" height="5" rx="2" fill="#0f172a"/>
      <path d="M16 30 Q26 25 32 32" fill="none" stroke="#eab308" stroke-width="2.5" stroke-linecap="round"/>
    </svg>`;
  }

  function horseRunnerSvg(index) {
    const silks = ['#ef4444', '#2563eb', '#9333ea', '#f59e0b', '#0f172a'];
    const silk = silks[index % silks.length];
    return `<svg viewBox="0 0 68 48" width="50" height="36" aria-hidden="true">
      <ellipse cx="32" cy="29" rx="16" ry="9" fill="#92400e"/>
      <path d="M42 25 L52 12 L58 16 L51 28 Z" fill="#92400e"/>
      <circle cx="32" cy="14" r="5" fill="#fde047"/>
      <path d="M27 19 L37 19 L36 27 L28 27 Z" fill="${silk}"/>
      <path d="M20 35 L14 45 M28 36 L25 46 M38 36 L42 46 M45 34 L53 43" stroke="#78350f" stroke-width="3.2" stroke-linecap="round"/>
    </svg>`;
  }

  // ========================================================================
  // AUDIO SYNTHESIS (WEB AUDIO API)
  // ========================================================================
  function ensureAudio() {
    if (!soundEnabled) return;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch {
      // Ignore audio errors
    }
  }

  function playTone(freq = 440, dur = 0.08, vol = 0.07, type = 'sine', endFreq = freq) {
    if (!soundEnabled || !audioCtx) return;
    try {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const now = audioCtx.currentTime;
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + dur);
    } catch {
      // Ignore audio errors
    }
  }

  const sfxTick = () => playTone(1650, 0.032, 0.06, 'triangle', 450);
  const sfxQuack = () => playTone(380, 0.13, 0.065, 'sawtooth', 195);
  const sfxHoof = () => {
    playTone(130, 0.055, 0.12, 'triangle', 50);
    setTimeout(() => playTone(95, 0.05, 0.085, 'triangle', 42), 70);
  };
  const sfxNeigh = () => {
    playTone(720, 0.22, 0.055, 'triangle', 420);
    setTimeout(() => playTone(460, 0.2, 0.055, 'sawtooth', 210), 210);
  };
  const sfxFanfare = (kind) => {
    const notes = kind === 'miss' ? [392, 349, 294] : [523, 659, 784, 1047, 1318];
    notes.forEach((f, idx) => setTimeout(() => playTone(f, 0.24, 0.07, 'triangle'), idx * 120));
  };

  function updateSoundButtons() {
    const txt = soundEnabled ? '🔊 Âm thanh' : '🔇 Tắt tiếng';
    if ($('soundToggle')) $('soundToggle').textContent = txt;
    if ($('mobileSoundBtn')) $('mobileSoundBtn').textContent = soundEnabled ? '🔊' : '🔇';
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    updateSoundButtons();
    if (soundEnabled) {
      ensureAudio();
      sfxTick();
    }
  }

  if ($('soundToggle')) $('soundToggle').onclick = toggleSound;
  if ($('mobileSoundBtn')) $('mobileSoundBtn').onclick = toggleSound;

  // ========================================================================
  // MOBILE MENU, POSTER MODAL & RESULT MODAL
  // ========================================================================
  const mobileMenuBtn = $('mobileMenuBtn');
  const mobileDrawer = $('mobileDrawer');
  if (mobileMenuBtn && mobileDrawer) {
    mobileMenuBtn.onclick = () => {
      const opening = mobileDrawer.hidden;
      mobileDrawer.hidden = !opening;
      mobileMenuBtn.setAttribute('aria-expanded', String(opening));
    };
    mobileDrawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        mobileDrawer.hidden = true;
        mobileMenuBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  function openPosterModal() {
    show('posterModal', true);
  }
  function closePosterModal() {
    show('posterModal', false);
  }
  if ($('openPosterBtn')) $('openPosterBtn').onclick = openPosterModal;
  if ($('posterCard')) {
    $('posterCard').onclick = openPosterModal;
    $('posterCard').onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPosterModal();
      }
    };
  }
  if ($('closePosterModal')) $('closePosterModal').onclick = closePosterModal;
  if ($('posterModal')) {
    $('posterModal').onclick = (e) => {
      if (e.target === $('posterModal')) closePosterModal();
    };
  }

  function closeResultModal() {
    show('resultModal', false);
  }
  if ($('closeResultModal')) $('closeResultModal').onclick = closeResultModal;
  if ($('resultContinueBtn')) $('resultContinueBtn').onclick = closeResultModal;
  if ($('resultViewRewardsBtn')) {
    $('resultViewRewardsBtn').onclick = () => {
      closeResultModal();
    };
  }
  if ($('resultModal')) {
    $('resultModal').onclick = (e) => {
      if (e.target === $('resultModal')) closeResultModal();
    };
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if ($('posterModal') && !$('posterModal').hidden) closePosterModal();
      if ($('resultModal') && !$('resultModal').hidden) closeResultModal();
    }
  });

  function showResultDialog(res) {
    const kindKey = classifyPrizeArt(res);
    const badgeEl = $('resultModalBadge');
    const titleEl = $('resultModalTitle');
    const prizeEl = $('resultModalPrize');
    const descEl = $('resultModalDesc');
    const artEl = $('resultModalArt');
    const statusEl = $('resultModalStatusBadge');
    const remEl = $('resultModalRemainingBadge');

    if (artEl) artEl.innerHTML = prizeInnerSvg(kindKey, 86);
    if (prizeEl) prizeEl.textContent = res.prize_name;

    if (res.kind === 'gift') {
      if (badgeEl) badgeEl.textContent = '🎉 Chúc mừng trúng thưởng!';
      if (titleEl) titleEl.textContent = 'Bạn đã trúng phần quà từ Siêu thị Đăng!';
      if (descEl) descEl.textContent = 'Phần thưởng đã được ghi nhận vào hệ thống. Vui lòng xuất trình tên hoặc mã phiếu tại quầy để nhận quà.';
      if (statusEl) {
        statusEl.className = res.delivered ? 'badge badge-green' : 'badge badge-amber';
        statusEl.textContent = res.delivered ? 'Trạng thái: Đã nhận' : 'Trạng thái: Đang chờ nhận';
      }
    } else if (res.kind === 'again') {
      if (badgeEl) badgeEl.textContent = '✨ Quá đã! Thêm 1 lượt chơi!';
      if (titleEl) titleEl.textContent = 'Bạn được tặng thêm 1 lượt chơi mới!';
      if (descEl) descEl.textContent = 'Bạn có thể chọn bất kỳ trò chơi nào trong 5 mini game để tiếp tục thử vận may.';
      if (statusEl) {
        statusEl.className = 'badge badge-green';
        statusEl.textContent = 'Đã cộng +1 lượt chơi';
      }
    } else {
      if (badgeEl) badgeEl.textContent = '😊 Cảm ơn bạn đã tham gia';
      if (titleEl) titleEl.textContent = 'Chúc bạn may mắn lần sau!';
      if (descEl) descEl.textContent = 'Mua đủ 8 lần tại Siêu thị Đăng để tiếp tục nhận lượt chơi mới nhé!';
      if (statusEl) {
        statusEl.className = 'badge badge-gray';
        statusEl.textContent = 'Trạng thái: Không trúng thưởng';
      }
    }

    if (remEl) remEl.textContent = `Còn lại: ${remaining} lượt`;
    show('resultModal', true);
  }

  // ========================================================================
  // LOGIN UI HELPERS & SESSION PERSISTENCE
  // ========================================================================
  function refreshTicketBadge() {
    show('ticketDetected', Boolean(ticketSecret));
  }
  refreshTicketBadge();

  function savePlayerSession() {
    if (!loggedIn) return;
    try {
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ secret: ticketSecret, customer, pin })
      );
    } catch {
      // Ignore storage errors
    }
  }

  function clearPlayerSession() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore
    }
  }

  if ($('clearTicketBtn')) {
    $('clearTicketBtn').onclick = () => {
      ticketSecret = null;
      refreshTicketBadge();
      const url = new URL(location.href);
      url.searchParams.delete('ticket');
      history.replaceState(null, '', url);
      setStatus('loginStatus', 'Đã bỏ link phiếu cũ. Bạn có thể nhập Tên khách hàng hoặc Mã phiếu + PIN.', 'info');
    };
  }

  if ($('togglePinBtn') && $('pinInput')) {
    $('togglePinBtn').onclick = () => {
      const input = $('pinInput');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      $('togglePinBtn').textContent = showing ? '👁' : '🙈';
    };
  }

  // ========================================================================
  // CONNECTION STATUS & REALTIME PRIZE SYNC (WITHOUT WEIGHTS)
  // ========================================================================
  function setConnState(state, label) {
    ['connPill', 'mobileConnPill'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.classList.remove('ok', 'err', 'warn');
      el.classList.add(state);
      el.textContent = label;
    });
  }

  async function syncPublicPrizes() {
    const dbPrizes = await fetchPublicPrizes();
    if (Array.isArray(dbPrizes) && dbPrizes.length) {
      const clean = sanitizePrizes(dbPrizes);
      const changed = JSON.stringify(clean) !== JSON.stringify(prizes);
      prizes = clean;
      if (changed) {
        renderPrizesPanel();
        if (loggedIn && selectedGame === 'wheel' && !busy) {
          renderStage();
        }
      }
    }
  }

  async function initSupabaseConnection() {
    if (!configured) {
      setConnState('err', 'Chưa cấu hình Supabase');
      $('dbAlert').textContent = 'Lỗi cấu hình: Chưa thiết lập Project URL và Publishable Key trong config.js.';
      show('dbAlert', true);
      return;
    }

    try {
      await syncPublicPrizes();
      show('dbAlert', false);
      setConnState('ok', 'Đã kết nối Supabase');
      renderPrizesPanel();

      // Khôi phục phiên đăng nhập hiện tại sau khi F5 (xác thực lại qua Supabase RPC)
      await tryRestoreSession();

      // Đồng bộ cấu hình quà mới từ admin mỗi 15 giây (chỉ đọc API công khai không chứa weight)
      clearInterval(prizeSyncTimer);
      prizeSyncTimer = setInterval(() => {
        if (!busy) {
          syncPublicPrizes().catch(() => {});
        }
      }, 15000);
    } catch (err) {
      setConnState('err', err.message.includes('setup.sql') ? 'Chưa chạy setup.sql' : 'Lỗi kết nối DB');
      $('dbAlert').textContent = `Không thể kết nối cơ sở dữ liệu Supabase: ${err.message}`;
      show('dbAlert', true);
    }
  }

  async function refreshAuthenticatedCustomer(silent = false) {
    if (!loggedIn || busy) return;
    try {
      const data = await callPlayerRpc(ticketSecret, customer, pin);
      applyCustomerPayload(data);
      renderCustomerPortal();
      if (!silent) {
        setStatus('playStatus', 'Đã đồng bộ trạng thái phiếu & phần thưởng mới nhất từ Supabase.', 'ok');
      }
    } catch (err) {
      if (!silent) {
        setStatus('playStatus', err.message, 'err');
      }
    }
  }

  function applyCustomerPayload(data) {
    ticketSecret = data.ticket_secret || ticketSecret;
    ticketCode = data.ticket_code || ticketCode;
    customer = data.customer || customer;
    remaining = Number(data.remaining ?? 0);
    if (Array.isArray(data.prizes) && data.prizes.length) {
      prizes = sanitizePrizes(data.prizes);
    }
    historyResults = Array.isArray(data.results) ? data.results : data.result ? [data.result] : [];
    lastResult = data.result || null;
  }

  async function tryRestoreSession() {
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    } catch {
      saved = null;
    }
    if (!saved || !saved.customer || !saved.pin) return;
    if (urlTicket && saved.secret && urlTicket !== saved.secret) {
      clearPlayerSession();
      return;
    }
    try {
      const data = await callPlayerRpc(urlTicket || saved.secret || null, saved.customer, saved.pin);
      pin = saved.pin;
      applyCustomerPayload(data);
      loggedIn = true;
      savePlayerSession();
      show('loginSection', false);
      show('gameArea', true);
      renderCustomerPortal();
    } catch {
      clearPlayerSession();
    }
  }

  // ========================================================================
  // CUSTOMER PORTAL RENDERING (STATS, WHEEL, 5 GAMES, PHẦN THƯỞNG CỦA TÔI)
  // ========================================================================
  function renderGamesGrid() {
    const grid = $('gamesGrid');
    if (!grid) return;

    grid.innerHTML = GAMES.map((g) => {
      const activeClass = loggedIn && selectedGame === g.id ? 'active' : '';
      return `
        <button class="game-card game-card--${g.theme} ${activeClass}" type="button" data-game="${g.id}" ${busy ? 'disabled' : ''}>
          <div class="game-art">${gameCardArt(g.id)}</div>
          <div class="game-card-body">
            <h3 class="game-card-title">${esc(g.name)}</h3>
            <p class="game-card-sub">${esc(g.tagline)}</p>
          </div>
          <span class="game-card-cta">Chơi ngay ›</span>
        </button>
      `;
    }).join('');

    grid.querySelectorAll('[data-game]').forEach((btn) => {
      btn.onclick = () => selectGame(btn.dataset.game, true);
    });
  }

  function renderStageSwitcher() {
    const switcher = $('stageSwitcher');
    if (!switcher) return;
    switcher.innerHTML = GAMES.map((g) => `
      <button
        class="stage-tab ${selectedGame === g.id ? 'active' : ''}"
        type="button"
        role="tab"
        aria-selected="${selectedGame === g.id}"
        data-switch-game="${g.id}"
        ${busy ? 'disabled' : ''}
      >
        <span>${g.icon}</span>
        <span>${esc(g.shortName)}</span>
      </button>
    `).join('');

    switcher.querySelectorAll('[data-switch-game]').forEach((btn) => {
      btn.onclick = () => selectGame(btn.dataset.switchGame, false);
    });
  }

  function selectGame(gameId, shouldScroll = false) {
    if (busy) return;
    selectedGame = gameId;
    if (!loggedIn) {
      $('loginCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('customerInput').focus({ preventScroll: true });
      const gObj = GAMES.find((x) => x.id === selectedGame);
      setStatus('loginStatus', `Đã chọn "${gObj.name}". Hãy nhập thông tin phiếu để bắt đầu chơi!`, 'info');
      return;
    }
    renderGamesGrid();
    renderStageSwitcher();
    renderStage();
    if (shouldScroll) {
      $('gameStage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function renderPrizesPanel() {
    const list = $('prizeList');
    if (!list) return;
    list.innerHTML = prizes
      .map((p, idx) => {
        const kindKey = classifyPrizeArt(p);
        const typeTag =
          p.kind === 'gift'
            ? '<span class="badge badge-green">Quà tặng</span>'
            : p.kind === 'again'
            ? '<span class="badge badge-amber">Thêm lượt</span>'
            : '<span class="badge badge-gray">May mắn</span>';
        return `
          <div class="prize-item">
            <div class="prize-item-left">
              <span class="prize-item-icon">${prizeInnerSvg(kindKey, 28)}</span>
              <span class="prize-item-name">${idx + 1}. ${esc(p.name)}</span>
            </div>
            ${typeTag}
          </div>`;
      })
      .join('');
  }

  function renderCustomerStats() {
    const played = historyResults.length;
    const delivered = historyResults.filter((r) => r.kind === 'gift' && r.delivered).length;
    const pending = historyResults.filter((r) => r.kind === 'gift' && !r.delivered).length;

    if ($('playerHello')) $('playerHello').textContent = `Xin chào, ${customer}!`;
    if ($('playerTicketMeta')) $('playerTicketMeta').textContent = ticketCode ? `Mã phiếu: ${ticketCode}` : 'Phiếu hợp lệ';
    if ($('balanceBadge')) $('balanceBadge').textContent = `🎟 Còn ${remaining} lượt`;
    if ($('statRemaining')) $('statRemaining').textContent = String(remaining);
    if ($('statPlayed')) $('statPlayed').textContent = String(played);
    if ($('statDelivered')) $('statDelivered').textContent = String(delivered);
    if ($('statPending')) $('statPending').textContent = String(pending);
    if ($('myRewardsOwnerText')) {
      $('myRewardsOwnerText').textContent = `Chỉ hiển thị dữ liệu riêng của ${customer}${ticketCode ? ` · Mã phiếu ${ticketCode}` : ''}`;
    }
    if ($('exitBtn')) $('exitBtn').disabled = busy;
    if ($('refreshCustomerBtn')) $('refreshCustomerBtn').disabled = busy;
  }

  function formatRewardStatus(r) {
    if (r.kind === 'gift') {
      if (r.delivered) {
        return {
          outcome: 'Trúng thưởng',
          badgeHtml: `<span class="badge badge-green">✓ Đã nhận</span>${r.delivered_at ? `<div style="font-size:11px;color:var(--muted);margin-top:2px;">${esc(formatDate(r.delivered_at))}</div>` : ''}`
        };
      }
      return {
        outcome: 'Trúng thưởng',
        badgeHtml: '<span class="badge badge-amber">⏳ Đang chờ nhận</span>'
      };
    }
    if (r.kind === 'again') {
      return {
        outcome: 'Thêm lượt',
        badgeHtml: '<span class="badge badge-green">🔄 Đã cộng +1 lượt</span>'
      };
    }
    return {
      outcome: 'Chưa trúng',
      badgeHtml: '<span class="badge badge-gray">Không trúng thưởng</span>'
    };
  }

  function renderMyRewards() {
    const tbody = $('myRewardsTableBody');
    const mobileList = $('myRewardsMobileList');
    if (!tbody || !mobileList) return;

    const filtered = historyResults.filter((r) => {
      if (rewardFilter === 'pending') return r.kind === 'gift' && !r.delivered;
      if (rewardFilter === 'delivered') return r.kind === 'gift' && r.delivered;
      if (rewardFilter === 'miss') return r.kind === 'miss';
      return true;
    });

    if (!filtered.length) {
      const emptyMsg = historyResults.length
        ? 'Không có bản ghi nào khớp với bộ lọc đang chọn.'
        : 'Bạn chưa có lượt chơi nào trên phiếu này. Hãy chọn 1 trong 5 mini game ở trên để bắt đầu!';
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:22px;">${emptyMsg}</td></tr>`;
      mobileList.innerHTML = `<div style="text-align:center;color:var(--muted);padding:16px;font-size:13px;">${emptyMsg}</div>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((r) => {
        const g = GAMES.find((x) => x.id === r.game);
        const st = formatRewardStatus(r);
        const artKey = classifyPrizeArt(r);
        return `
          <tr>
            <td>${esc(formatDate(r.created_at))}</td>
            <td><strong>${esc(g?.icon || '')} ${esc(g?.name || r.game)}</strong></td>
            <td>${esc(st.outcome)}</td>
            <td class="wrap-cell">
              <div style="display:flex;align-items:center;gap:8px;">
                ${prizeInnerSvg(artKey, 26)}
                <strong>${esc(r.prize_name)}</strong>
              </div>
            </td>
            <td>${st.badgeHtml}</td>
          </tr>`;
      })
      .join('');

    mobileList.innerHTML = filtered
      .map((r) => {
        const g = GAMES.find((x) => x.id === r.game);
        const st = formatRewardStatus(r);
        const artKey = classifyPrizeArt(r);
        return `
          <div class="my-reward-item-card">
            <div class="my-reward-item-top">
              <span style="font-size:12px;color:var(--muted);font-weight:700;">${esc(formatDate(r.created_at))}</span>
              ${st.badgeHtml}
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              ${prizeInnerSvg(artKey, 34)}
              <div>
                <div style="font-weight:900;font-size:14.5px;color:var(--navy);">${esc(r.prize_name)}</div>
                <div style="font-size:12.5px;color:var(--muted);font-weight:600;">${esc(g?.icon || '')} ${esc(g?.name || r.game)} · ${esc(st.outcome)}</div>
              </div>
            </div>
          </div>`;
      })
      .join('');
  }

  // ========================================================================
  // POSTER-MATCHED LUCKY WHEEL SVG BUILDER
  // ========================================================================
  function wrapVietnameseLines(text, maxChars = 14, maxLines = 4) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
        if (lines.length === maxLines - 1) {
          // Join remaining carefully
          continue;
        }
      }
    }
    if (current) lines.push(current);
    if (lines.length > maxLines) {
      const head = lines.slice(0, maxLines - 1);
      head.push(lines.slice(maxLines - 1).join(' '));
      return head;
    }
    return lines;
  }

  function renderInlineWheelIllustration(kindKey) {
    if (kindKey === 'miss') {
      return `
        <g transform="translate(-17, -172)">
          <circle cx="17" cy="17" r="15" fill="#fde047" stroke="#92400e" stroke-width="1.8"/>
          <circle cx="12" cy="14" r="2" fill="#78350f"/>
          <circle cx="22" cy="14" r="2" fill="#78350f"/>
          <circle cx="9.5" cy="18.5" r="2.2" fill="#fb7185" opacity="0.7"/>
          <circle cx="24.5" cy="18.5" r="2.2" fill="#fb7185" opacity="0.7"/>
          <path d="M11 20 Q17 26 23 20" fill="none" stroke="#78350f" stroke-width="2" stroke-linecap="round"/>
        </g>`;
    }
    if (kindKey === 'cash') {
      return `
        <g transform="translate(-20, -172)">
          <rect x="2" y="5" width="36" height="22" rx="4" fill="#fde047" stroke="#92400e" stroke-width="1.8"/>
          <rect x="5" y="8" width="30" height="16" rx="2.5" fill="none" stroke="#d97706" stroke-width="1.2" stroke-dasharray="2.5 2"/>
          <text x="20" y="20" text-anchor="middle" font-size="11" font-weight="900" fill="#7c2d12">5K</text>
        </g>`;
    }
    if (kindKey === 'ship') {
      return `
        <g transform="translate(-22, -174)">
          <rect x="2" y="10" width="18" height="14" rx="2.5" fill="#ffffff" stroke="#1e3a8a" stroke-width="1.5"/>
          <path d="M20 13 L29 13 L33 18 L33 24 L20 24 Z" fill="#60a5fa" stroke="#1e3a8a" stroke-width="1.5"/>
          <circle cx="9" cy="25" r="3.2" fill="#0f172a" stroke="#fff" stroke-width="1.2"/>
          <circle cx="27" cy="25" r="3.2" fill="#0f172a" stroke="#fff" stroke-width="1.2"/>
          <rect x="29" y="2" width="14" height="14" rx="2.5" fill="#facc15" stroke="#92400e" stroke-width="1.4"/>
          <text x="36" y="12" text-anchor="middle" font-size="6.5" font-weight="900" fill="#1e3a8a">Oxi</text>
        </g>`;
    }
    if (kindKey === 'again') {
      return `
        <g transform="translate(-17, -172)">
          <circle cx="17" cy="17" r="15" fill="#fef08a" stroke="#14532d" stroke-width="1.8"/>
          <text x="17" y="21" text-anchor="middle" font-size="12" font-weight="900" fill="#15803d">+1</text>
        </g>`;
    }
    return `
      <g transform="translate(-17, -172)">
        <rect x="4" y="11" width="26" height="19" rx="3.5" fill="#dc2626" stroke="#fff" stroke-width="1.5"/>
        <rect x="2" y="7" width="30" height="6" rx="2.5" fill="#ef4444" stroke="#fff" stroke-width="1.4"/>
        <rect x="14" y="7" width="6" height="23" fill="#ffd54f"/>
        <rect x="4" y="18" width="26" height="4" fill="#ffd54f"/>
        <path d="M17 7 C12 1 8 4 13 7 Z" fill="#fde047"/>
        <path d="M17 7 C22 1 26 4 21 7 Z" fill="#fde047"/>
      </g>`;
  }

  function buildWheelMarkup() {
    const n = prizes.length;
    const cx = 270;
    const cy = 270;
    const rOuter = 232;
    const colors = ['#ffd426', '#f43f8e', '#8b5cf6', '#2563eb', '#16a34a', '#dc2626', '#f97316', '#0ea5e9'];

    const leds = Array.from({ length: 24 }, (_, idx) => {
      const ang = (idx * 2 * Math.PI) / 24 - Math.PI / 2;
      const lx = cx + 250 * Math.cos(ang);
      const ly = cy + 250 * Math.sin(ang);
      const fill = idx % 2 === 0 ? '#fffbeb' : '#fde047';
      return `<circle class="wheel-led" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="5" fill="${fill}" stroke="#b45309" stroke-width="1.2"/>`;
    }).join('');

    const segments = prizes
      .map((p, i) => {
        const a = (i * 2 * Math.PI) / n - Math.PI / 2;
        const b = ((i + 1) * 2 * Math.PI) / n - Math.PI / 2;
        const midDeg = ((i + 0.5) * 360) / n;
        const x1 = cx + rOuter * Math.cos(a);
        const y1 = cy + rOuter * Math.sin(a);
        const x2 = cx + rOuter * Math.cos(b);
        const y2 = cy + rOuter * Math.sin(b);
        const bg = colors[i % colors.length];
        const isLightBg = i % colors.length === 0;
        const textFill = isLightBg ? '#1e293b' : '#ffffff';
        const strokeColor = isLightBg ? 'rgba(255,255,255,0.45)' : 'rgba(15,23,42,0.55)';
        const artKey = classifyPrizeArt(p);
        const maxChars = n <= 6 ? 15 : n <= 8 ? 13 : 11;
        const lines = wrapVietnameseLines(p.name, maxChars, 4);
        const fontSize = lines.length >= 4 ? 10.2 : lines.length === 3 ? 11 : 12;
        const startY = -126;

        const textLines = lines
          .map(
            (line, lineIdx) =>
              `<tspan x="0" y="${startY + lineIdx * 13.5}">${esc(line)}</tspan>`
          )
          .join('');

        return `
          <g>
            <path d="M${cx} ${cy} L${x1.toFixed(2)} ${y1.toFixed(2)} A${rOuter} ${rOuter} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${bg}" stroke="#fff9e6" stroke-width="2.6"/>
            <g transform="translate(${cx} ${cy}) rotate(${midDeg.toFixed(2)})">
              <circle cx="0" cy="-204" r="12" fill="rgba(16, 23, 38, 0.78)" stroke="#ffd54f" stroke-width="1.4"/>
              <text x="0" y="-200" text-anchor="middle" font-size="11.5" font-weight="900" fill="#ffffff">${i + 1}</text>
              ${renderInlineWheelIllustration(artKey)}
              <text text-anchor="middle" font-size="${fontSize}" font-weight="800" fill="${textFill}" stroke="${strokeColor}" stroke-width="2" paint-order="stroke fill">${textLines}</text>
            </g>
          </g>
        `;
      })
      .join('');

    return `
      <div class="wheel-arena">
        <div class="wheel-wrap" id="wheelWrap">
          <svg class="wheel-pointer" id="wheelPointer" viewBox="0 0 44 54" aria-hidden="true">
            <path d="M22 52 C14 38 4 28 4 17 A18 18 0 1 1 40 17 C40 28 30 38 22 52 Z" fill="#dc2626" stroke="#ffd54f" stroke-width="3"/>
            <circle cx="22" cy="17" r="7" fill="#fffbeb"/>
          </svg>
          <svg class="wheel-svg" id="wheelSvg" viewBox="0 0 540 540" style="transform: rotate(${currentWheelRotation}deg);" aria-label="Vòng quay may mắn ${n} ô phần thưởng">
            <defs>
              <radialGradient id="wheelRimGrad" cx="35%" cy="30%" r="75%">
                <stop offset="0%" stop-color="#fff4b8"/>
                <stop offset="55%" stop-color="#f7b500"/>
                <stop offset="100%" stop-color="#b45309"/>
              </radialGradient>
            </defs>
            <circle cx="270" cy="270" r="264" fill="url(#wheelRimGrad)"/>
            <circle cx="270" cy="270" r="235" fill="#fffbeb"/>
            ${leds}
            ${segments}
          </svg>
          <button class="wheel-center-btn" id="wheelCenterBtn" type="button" ${busy ? 'disabled' : ''} aria-label="Quay vòng quay may mắn">
            <span class="wheel-center-star">★</span>
            <span class="wheel-center-label">QUAY</span>
          </button>
        </div>
        <div class="wheel-pedestal" aria-hidden="true"></div>
      </div>
    `;
  }

  function renderStage() {
    if (!loggedIn) return;
    const stage = $('gameStage');
    if (!stage) return;

    const game = GAMES.find((g) => g.id === selectedGame) || GAMES[0];

    if (remaining <= 0) {
      const lastCard = lastResult
        ? `
          <div class="result-box ${lastResult.kind === 'miss' ? 'miss' : ''}" style="max-width:460px;">
            <div style="margin-bottom:8px;">${prizeInnerSvg(classifyPrizeArt(lastResult), 64)}</div>
            <h4>${esc(lastResult.prize_name)}</h4>
            <p>${lastResult.kind === 'gift' ? (lastResult.delivered ? 'Trạng thái: Đã nhận quà tại Siêu thị Đăng.' : 'Trạng thái: Đang chờ nhận quà tại quầy Siêu thị Đăng.') : 'Cảm ơn bạn đã tham gia chương trình!'}</p>
          </div>`
        : '';
      stage.innerHTML = `
        <h3>🎟 Phiếu này đã hết lượt chơi</h3>
        ${lastCard}
        <p class="stage-subtitle" style="margin-top:14px;">Mua đủ 8 lần tại Siêu thị Đăng để được cấp thêm lượt chơi mới! Bạn vẫn có thể xem lại toàn bộ lịch sử tại mục <strong>Phần thưởng của tôi</strong> bên dưới.</p>
      `;
      return;
    }

    let body = '';
    if (game.id === 'wheel') {
      body = `
        <p class="stage-subtitle">Nhấn nút <strong>QUAY NGAY</strong> hoặc ngôi sao ở tâm vòng quay để nhận thưởng</p>
        ${buildWheelMarkup()}
        <button class="btn btn-red btn-lg" id="spinBtn" type="button" ${busy ? 'disabled' : ''}>✦ QUAY NGAY</button>
      `;
    } else if (game.id === 'draw') {
      body = `
        <div class="draw-arena">
          <p class="stage-subtitle">Chọn 1 hộp quà bí mật để mở món quà may mắn của bạn</p>
          <div class="choices-grid">
            ${Array.from({ length: 6 }, (_, i) => `
              <button class="choice-tile" type="button" data-pick="${i}" ${busy ? 'disabled' : ''}>
                ${giftBoxSvg(i, 62)}
                <small>Hộp quà ${i + 1}</small>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    } else if (game.id === 'sticks') {
      body = `
        <div class="sticks-arena">
          <div class="fortune-cup-hero" id="fortuneCupHero">
            ${fortuneCupHeroSvg()}
            <div style="text-align:left;">
              <strong style="display:block;font-size:14px;color:var(--navy);">Ống xăm may mắn Siêu thị Đăng</strong>
              <span style="font-size:12px;color:var(--muted);font-weight:600;">Chọn 1 chiếc đũa vàng để rút quẻ</span>
            </div>
          </div>
          <div class="choices-grid">
            ${Array.from({ length: 6 }, (_, i) => `
              <button class="choice-tile" type="button" data-pick="${i}" ${busy ? 'disabled' : ''}>
                ${stickSvg(i)}
                <small>Đũa số ${i + 1}</small>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    } else if (game.id === 'duck') {
      body = `
        <p class="stage-subtitle">Chọn chú vịt bạn cổ vũ để bắt đầu cuộc đua dưới nước</p>
        <div class="choices-grid">
          ${Array.from({ length: 5 }, (_, i) => `
            <button class="choice-tile" type="button" data-pick="${i}" ${busy ? 'disabled' : ''}>
              ${duckRunnerSvg()}
              <small>Vịt số ${i + 1}</small>
            </button>
          `).join('')}
        </div>
        <div class="race-arena" id="raceArena" hidden>
          <div class="race-markers"><span>Xuất phát</span><span>50%</span><span>🏁 Về đích</span></div>
          <div id="raceTrack" class="race-track race-track--duck"></div>
        </div>
      `;
    } else {
      body = `
        <p class="stage-subtitle">Chọn chiến mã yêu thích để bắt đầu cuộc đua kịch tính</p>
        <div class="choices-grid">
          ${Array.from({ length: 5 }, (_, i) => `
            <button class="choice-tile" type="button" data-pick="${i}" ${busy ? 'disabled' : ''}>
              ${horseRunnerSvg(i)}
              <small>Ngựa số ${i + 1}</small>
            </button>
          `).join('')}
        </div>
        <div class="race-arena" id="raceArena" hidden>
          <div class="race-markers"><span>Xuất phát</span><span>50%</span><span>🏁 Về đích</span></div>
          <div id="raceTrack" class="race-track race-track--horse"></div>
        </div>
      `;
    }

    stage.innerHTML = `
      <h3>${game.icon} ${esc(game.name)}</h3>
      ${body}
      <div class="stage-waiting-pill" id="stageWaitPill" hidden>
        <span class="waiting-spinner" aria-hidden="true"></span>
        <span id="stageWaitText">Đang xử lý…</span>
      </div>
    `;

    if ($('spinBtn')) $('spinBtn').onclick = () => executePlay(0);
    if ($('wheelCenterBtn')) $('wheelCenterBtn').onclick = () => executePlay(0);
    stage.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.onclick = () => executePlay(Number(btn.dataset.pick));
    });
  }

  function renderCustomerPortal() {
    renderCustomerStats();
    renderGamesGrid();
    renderStageSwitcher();
    renderPrizesPanel();
    renderMyRewards();
    renderStage();
  }

  // ========================================================================
  // 5–7 SECOND REALISTIC ANIMATIONS + AUTHORITATIVE REVEAL
  // ========================================================================
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function setWaitingMessage(msg) {
    const banner = $('waitingBanner');
    const txt = $('waitingText');
    const stagePill = $('stageWaitPill');
    const stageTxt = $('stageWaitText');

    if (msg) {
      if (txt) txt.textContent = msg;
      if (banner) banner.hidden = false;
      if (stageTxt) stageTxt.textContent = msg;
      if (stagePill) stagePill.hidden = false;
    } else {
      if (banner) banner.hidden = true;
      if (stagePill) stagePill.hidden = true;
    }
  }

  function launchConfetti() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const colors = ['#f7b500', '#ef4444', '#22c55e', '#3b82f6', '#ec4899'];
    for (let i = 0; i < 65; i++) {
      const piece = document.createElement('i');
      piece.className = 'confetti';
      piece.style.left = `${Math.random() * 100}vw`;
      piece.style.background = colors[i % colors.length];
      piece.style.setProperty('--dx', `${Math.random() * 180 - 90}px`);
      piece.style.animationDelay = `${Math.random() * 0.45}s`;
      document.body.append(piece);
      setTimeout(() => piece.remove(), 3300);
    }
  }

  async function animateWheel(result) {
    const wheelSvg = $('wheelSvg');
    const wheelWrap = $('wheelWrap');
    const pointer = $('wheelPointer');
    const n = prizes.length;
    const wedgeDeg = 360 / n;
    let idx = prizes.findIndex((p) => p.id === result.prize_id);
    if (idx < 0) idx = 0;

    // Góc dừng chính xác dưới kim chỉ 12 giờ (kèm lệch nhẹ tự nhiên trong ô)
    const jitter = (Math.random() - 0.5) * wedgeDeg * 0.36;
    const targetMod = (360 - (idx + 0.5) * wedgeDeg + jitter + 360) % 360;
    const currentMod = ((currentWheelRotation % 360) + 360) % 360;
    const deltaMod = (targetMod - currentMod + 360) % 360;
    const extraSpins = 360 * 7;
    const startRot = currentWheelRotation;
    const endRot = startRot + extraSpins + deltaMod;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      currentWheelRotation = endRot;
      if (wheelSvg) wheelSvg.style.transform = `rotate(${endRot}deg)`;
      await sleep(300);
      return;
    }

    if (wheelWrap) wheelWrap.classList.add('spinning');
    const duration = 6200; // ~6.2 giây giảm tốc mượt mà
    const startTime = performance.now();
    let lastWedgeCrossed = Math.floor(startRot / wedgeDeg);

    await new Promise((resolve) => {
      function frame(now) {
        const t = Math.min(1, (now - startTime) / duration);
        // easeOutQuart: tăng tốc nhanh lúc đầu, giảm tốc kéo dài hồi hộp ở cuối
        const eased = 1 - Math.pow(1 - t, 4);
        const angle = startRot + (endRot - startRot) * eased;
        if (wheelSvg) {
          wheelSvg.style.transform = `rotate(${angle.toFixed(3)}deg)`;
        }

        const crossed = Math.floor(angle / wedgeDeg);
        if (crossed !== lastWedgeCrossed) {
          lastWedgeCrossed = crossed;
          sfxTick();
          if (pointer) {
            pointer.style.setProperty('--ptr-tilt', '-16deg');
            setTimeout(() => pointer?.style.setProperty('--ptr-tilt', '0deg'), 65);
          }
        }

        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          currentWheelRotation = endRot;
          resolve();
        }
      }
      requestAnimationFrame(frame);
    });

    if (wheelWrap) wheelWrap.classList.remove('spinning');
    await sleep(450);
  }

  async function animateDrawOrSticks(gameId, pick, result) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const buttons = [...$('gameStage').querySelectorAll('.choice-tile')];
    const cupHero = $('fortuneCupHero');

    buttons.forEach((b, idx) => {
      if (idx === pick) b.classList.add('selected');
      else b.classList.add('dimmed');
    });
    if (cupHero) cupHero.classList.add('shaking');

    if (!reduced) {
      // Hồi hộp ~5.2 giây trước khi mở quà
      const steps = 20;
      for (let i = 0; i < steps; i++) {
        const freq = 320 + i * 28;
        playTone(freq, 0.08, 0.055, 'triangle');
        await sleep(235);
      }
    } else {
      await sleep(300);
    }

    if (cupHero) cupHero.classList.remove('shaking');
    if (buttons[pick]) {
      buttons[pick].classList.remove('selected');
      buttons[pick].classList.add('opened');
      buttons[pick].innerHTML = `${prizeInnerSvg(classifyPrizeArt(result), 54)}<small>${esc(result.prize_name)}</small>`;
    }
    await sleep(reduced ? 150 : 750);
  }

  async function animateRace(gameId, pick, result) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const choices = $('gameStage').querySelector('.choices-grid');
    const arena = $('raceArena');
    const track = $('raceTrack');
    if (choices) choices.hidden = true;
    if (arena) arena.hidden = false;

    const lanes = 5;
    const winner = result.kind === 'miss' ? (pick + 1 + Math.floor(Math.random() * 4)) % lanes : pick;
    track.innerHTML = Array.from({ length: lanes }, (_, i) => `
      <div class="race-lane" id="lane${i}">
        <span class="lane-label ${i === pick ? 'picked' : ''}">Số ${i + 1}${i === pick ? ' ★ Bạn chọn' : ''}</span>
        <span class="lane-runner ${reduced ? '' : 'running'}" id="runner${i}">${gameId === 'duck' ? duckRunnerSvg() : horseRunnerSvg(i)}</span>
      </div>
    `).join('');

    if (gameId === 'horse') sfxNeigh();
    else sfxQuack();

    if (reduced) {
      const wRunner = $('runner' + winner);
      if (wRunner) wRunner.style.left = '83%';
      $('lane' + winner)?.classList.add('winner-lane');
      await sleep(250);
      return;
    }

    const duration = 5600; // ~5.6 giây đua kịch tính
    const startTime = performance.now();
    let lastSoundTick = 0;
    const phases = Array.from({ length: lanes }, () => Math.random() * Math.PI * 2);
    const finishOffsets = Array.from({ length: lanes }, (_, i) => (i === winner ? 83 : 66 + Math.random() * 11));

    await new Promise((resolve) => {
      function step(now) {
        const t = Math.min(1, (now - startTime) / duration);
        // Đua bám đuổi đến 75%, sau đó người thắng bứt phá về đích
        const baseEase = t < 0.7 ? t * 0.92 : 0.644 + (t - 0.7) * (0.356 / 0.3);

        for (let i = 0; i < lanes; i++) {
          const surge = Math.sin(t * 14 + phases[i]) * (1 - t) * 4.2;
          const pct = 12 + (finishOffsets[i] - 12) * Math.min(1, baseEase + (i === winner && t > 0.68 ? (t - 0.68) * 0.25 : 0)) + surge;
          const el = $('runner' + i);
          if (el) el.style.left = `${Math.max(12, Math.min(84, pct)).toFixed(2)}%`;
        }

        if (now - lastSoundTick > 210) {
          lastSoundTick = now;
          if (gameId === 'horse') sfxHoof();
          else if (Math.random() < 0.45) sfxQuack();
        }

        if (t < 1) {
          requestAnimationFrame(step);
        } else {
          resolve();
        }
      }
      requestAnimationFrame(step);
    });

    track.querySelectorAll('.lane-runner').forEach((r) => r.classList.remove('running'));
    $('lane' + winner)?.classList.add('winner-lane');
    await sleep(650);
  }

  async function animateGame(gameId, pick, result) {
    if (gameId === 'wheel') return animateWheel(result);
    if (gameId === 'draw' || gameId === 'sticks') return animateDrawOrSticks(gameId, pick, result);
    return animateRace(gameId, pick, result);
  }

  // ========================================================================
  // PLAY EXECUTION (SERVER-AUTHORITATIVE + ANTI-SPAM LOCK)
  // ========================================================================
  async function executePlay(pick) {
    if (busy || remaining <= 0) return;
    busy = true;
    ensureAudio();

    if (!pendingRequest) {
      pendingRequest = { game: selectedGame, pick, req: uuid() };
    }
    const { game, pick: lockedPick, req } = pendingRequest;
    if (game !== selectedGame) {
      selectedGame = game;
      renderGamesGrid();
      renderStageSwitcher();
      renderStage();
    }

    // Khóa toàn bộ nút bấm trong khi hệ thống xử lý và chạy hiệu ứng
    $('gameStage').querySelectorAll('button').forEach((b) => (b.disabled = true));
    $('gamesGrid').querySelectorAll('button').forEach((b) => (b.disabled = true));
    $('stageSwitcher').querySelectorAll('button').forEach((b) => (b.disabled = true));
    if ($('exitBtn')) $('exitBtn').disabled = true;
    if ($('refreshCustomerBtn')) $('refreshCustomerBtn').disabled = true;

    const waitMsgs = {
      wheel: '⏳ Vòng quay may mắn đang quay... Vui lòng chờ trong giây lát!',
      draw: '⏳ Đang mở hộp quà bí mật... Chờ xem phần thưởng nhé!',
      sticks: '⏳ Đang lắc ống xăm và rút đũa vàng... Vui lòng chờ!',
      duck: '⏳ Đàn vịt đang tăng tốc về đích... Cổ vũ nào!',
      horse: '⏳ Các chiến mã đang bứt tốc về đích... Vui lòng chờ!'
    };
    setWaitingMessage('⏳ Đang kết nối máy chủ Supabase để xác nhận lượt chơi…');
    setStatus('playStatus', '');

    try {
      const data = await callPlayerRpc(ticketSecret, customer, pin, game, req);
      pendingRequest = null;
      const result = data.result;
      if (Array.isArray(data.prizes) && data.prizes.length) {
        prizes = sanitizePrizes(data.prizes);
      }

      if (game === 'wheel') {
        const arena = $('gameStage').querySelector('.wheel-arena');
        if (arena) arena.outerHTML = buildWheelMarkup();
      }

      // Hiển thị thông báo chờ trong suốt thời gian animation (5–7 giây), KHÔNG tiết lộ kết quả sớm
      setWaitingMessage(waitMsgs[game] || '⏳ Đang xử lý kết quả...');
      await animateGame(game, lockedPick, result);

      // Cập nhật số liệu & lịch sử chỉ SAU KHI animation hoàn tất
      applyCustomerPayload(data);
      savePlayerSession();
      setWaitingMessage('');
      sfxFanfare(result.kind);
      if (result.kind !== 'miss') launchConfetti();

      setStatus(
        'playStatus',
        result.kind === 'again'
          ? 'Chúc mừng! Hệ thống đã tự động cộng thêm 1 lượt chơi.'
          : 'Kết quả đã được lưu an toàn vào tài khoản của bạn trên Supabase.',
        'ok'
      );

      renderCustomerPortal();
      showResultDialog(result);
    } catch (err) {
      setWaitingMessage('');
      setStatus('playStatus', `${err.message} Nếu mất mạng, bạn có thể bấm lại để khôi phục lượt chơi.`, 'err');
      try {
        const check = await callPlayerRpc(ticketSecret, customer, pin);
        applyCustomerPayload(check);
        savePlayerSession();
        if (remaining <= 0) pendingRequest = null;
      } catch {
        // Giữ pendingRequest để khôi phục
      }
      renderCustomerPortal();
    } finally {
      busy = false;
      renderGamesGrid();
      renderStageSwitcher();
      renderCustomerStats();
      if (remaining > 0) {
        // Bật lại nút nếu vẫn còn lượt (renderStage đã render nút với busy=false khi cần)
        $('gameStage').querySelectorAll('button').forEach((b) => (b.disabled = false));
      }
    }
  }

  // ========================================================================
  // LOGIN, LOGOUT & REWARD FILTERS
  // ========================================================================
  if ($('loginForm')) {
    $('loginForm').onsubmit = async (e) => {
      e.preventDefault();
      const enteredName = $('customerInput').value.trim();
      const enteredPin = $('pinInput').value.trim();

      if (!enteredName) {
        setStatus('loginStatus', 'Vui lòng nhập Tên khách hàng hoặc Mã phiếu.', 'err');
        $('customerInput').focus();
        return;
      }
      if (!/^\d{4}$/.test(enteredPin)) {
        setStatus('loginStatus', 'Mã PIN phải gồm đúng 4 chữ số.', 'err');
        $('pinInput').focus();
        return;
      }

      const submitBtn = $('loginSubmitBtn');
      submitBtn.disabled = true;
      setStatus('loginStatus', 'Đang xác thực với Supabase…', 'info');

      try {
        const data = await callPlayerRpc(ticketSecret, enteredName, enteredPin);
        pin = enteredPin;
        applyCustomerPayload(data);
        pendingRequest = null;
        loggedIn = true;
        savePlayerSession();

        setStatus('loginStatus', '');
        show('loginSection', false);
        show('gameArea', true);
        renderCustomerPortal();
        $('gameArea').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (err) {
        setStatus('loginStatus', err.message, 'err');
      } finally {
        submitBtn.disabled = false;
      }
    };
  }

  if ($('exitBtn')) {
    $('exitBtn').onclick = () => {
      if (busy) return;
      loggedIn = false;
      pendingRequest = null;
      customer = '';
      ticketCode = '';
      pin = '';
      historyResults = [];
      lastResult = null;
      clearPlayerSession();
      if (!urlTicket) ticketSecret = null;
      refreshTicketBadge();
      if ($('pinInput')) $('pinInput').value = '';
      setStatus('playStatus', '');
      setWaitingMessage('');
      show('gameArea', false);
      show('loginSection', true);
      renderGamesGrid();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
  }

  if ($('refreshCustomerBtn')) {
    $('refreshCustomerBtn').onclick = () => refreshAuthenticatedCustomer(false);
  }
  if ($('refreshRewardsBtn')) {
    $('refreshRewardsBtn').onclick = () => refreshAuthenticatedCustomer(false);
  }

  if ($('rewardFilterPills')) {
    $('rewardFilterPills').querySelectorAll('[data-reward-filter]').forEach((btn) => {
      btn.onclick = () => {
        rewardFilter = btn.dataset.rewardFilter;
        $('rewardFilterPills').querySelectorAll('[data-reward-filter]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderMyRewards();
      };
    });
  }

  // Khởi tạo giao diện ban đầu
  updateSoundButtons();
  renderGamesGrid();
  renderPrizesPanel();
  initSupabaseConnection();
})();
