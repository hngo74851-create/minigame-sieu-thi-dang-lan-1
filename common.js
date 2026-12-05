'use strict';

window.SHD = (() => {
  const $ = (id) => document.getElementById(id);
  const cfg = window.SHOP_CONFIG || {};
  const base = String(cfg.url || '').replace(/\/$/, '');
  const apiKey = String(cfg.key || '');
  const storageBase = String(cfg.storageBase || '').replace(/\/$/, '');
  const configured = Boolean(base && apiKey);

  const GAMES = [
    {
      id: 'wheel',
      icon: '🎡',
      name: 'Vòng quay may mắn',
      shortName: 'Vòng quay',
      tagline: 'Quay số nhận quà tức thì!',
      theme: 'wheel'
    },
    {
      id: 'draw',
      icon: '🎁',
      name: 'Bốc thăm may mắn',
      shortName: 'Bốc thăm',
      tagline: 'Cơ hội trúng quà giá trị!',
      theme: 'draw'
    },
    {
      id: 'sticks',
      icon: '🥢',
      name: 'Rút đũa may mắn',
      shortName: 'Rút đũa',
      tagline: 'Rút đũa - Rinh quà liền tay!',
      theme: 'sticks'
    },
    {
      id: 'duck',
      icon: '🦆',
      name: 'Đua vịt',
      shortName: 'Đua vịt',
      tagline: 'Cổ vũ đàn vịt - Nhận quà vui!',
      theme: 'duck'
    },
    {
      id: 'horse',
      icon: '🐎',
      name: 'Đua ngựa',
      shortName: 'Đua ngựa',
      tagline: 'Chọn ngựa yêu thích - Về đích nhận thưởng!',
      theme: 'horse'
    }
  ];

  // Cơ cấu phần thưởng mặc định đúng theo poster & cấu hình đã xác minh
  const DEFAULT_PRIZES = [
    { id: 'miss1', name: 'Chúc bạn may mắn lần sau!', icon: '😊', kind: 'miss', weight: 18 },
    { id: 'miss2', name: 'Chúc bạn may mắn lần sau!', icon: '😊', kind: 'miss', weight: 18 },
    { id: 'miss3', name: 'Chúc bạn may mắn lần sau!', icon: '😊', kind: 'miss', weight: 18 },
    { id: 'cash', name: 'Tặng 5K', icon: '🎟️', kind: 'gift', weight: 20 },
    { id: 'ship', name: 'Miễn phí vận chuyển + 1 bịch bánh Oxi 10K', icon: '🚚', kind: 'gift', weight: 12 },
    { id: 'custom', name: '1 món quà theo yêu cầu (dưới 20K)', icon: '🎁', kind: 'gift', weight: 9 },
    { id: 'again', name: 'Được chơi thêm 1 lần', icon: '🔄', kind: 'again', weight: 5 }
  ];

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
      (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)
    );
  }

  function esc(val) {
    return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function setStatus(id, msg = '', type = 'info') {
    const el = $(id);
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('err', 'ok');
    if (msg) {
      el.classList.add(type === 'err' || type === true ? 'err' : 'ok');
    }
  }

  function show(id, visible = true) {
    const el = $(id);
    if (el) el.hidden = !visible;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatTime(iso) {
    return new Date(iso || Date.now()).toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function randomPin() {
    return String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  }

  function assetUrl(filename) {
    // Ưu tiên asset cục bộ để tải nhanh, fallback Supabase Storage nếu cần
    return 'assets/' + filename;
  }

  function storageAssetUrl(filename) {
    return storageBase ? `${storageBase}/${filename}` : assetUrl(filename);
  }

  let auth = null;
  try {
    auth = JSON.parse(sessionStorage.getItem('shd-auth') || 'null');
  } catch {
    auth = null;
  }

  function getAuth() {
    return auth;
  }

  function setAuth(session) {
    auth = session;
    if (session) {
      sessionStorage.setItem('shd-auth', JSON.stringify(session));
    } else {
      sessionStorage.removeItem('shd-auth');
    }
  }

  function assertConfigured() {
    if (!configured) {
      throw new Error('Chưa cấu hình kết nối Supabase (Project URL & Publishable Key) trong config.js.');
    }
  }

  async function rawAuth(grantType, body) {
    assertConfigured();
    const res = await fetch(`${base}/auth/v1/token?grant_type=${encodeURIComponent(grantType)}`, {
      method: 'POST',
      headers: {
        apikey: apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.msg || data?.error_description || data?.message || 'Đăng nhập quản trị thất bại.');
    }
    if (!data.expires_at && data.expires_in) {
      data.expires_at = Math.floor(Date.now() / 1000) + Number(data.expires_in);
    }
    return data;
  }

  async function ensureFreshAdminToken() {
    if (!auth) throw new Error('Vui lòng đăng nhập tài khoản quản trị.');
    if (auth.expires_at && auth.expires_at * 1000 < Date.now() + 30000) {
      if (!auth.refresh_token) {
        setAuth(null);
        throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      }
      const refreshed = await rawAuth('refresh_token', { refresh_token: auth.refresh_token });
      setAuth(refreshed);
    }
    return auth.access_token;
  }

  async function request(path, body = null, admin = false, method = 'POST') {
    assertConfigured();
    const headers = {
      apikey: apiKey,
      'Content-Type': 'application/json'
    };
    if (admin) {
      const token = await ensureFreshAdminToken();
      headers.Authorization = `Bearer ${token}`;
    } else if (apiKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers,
        ...(method === 'GET' || body === null ? {} : { body: JSON.stringify(body) })
      });
    } catch {
      throw new Error('Không thể kết nối tới máy chủ Supabase. Vui lòng kiểm tra mạng Internet.');
    }

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.message || data?.hint || data?.error_description || `Lỗi máy chủ Supabase (${res.status})`;
      if (res.status === 404 || String(msg).includes('Could not find the function')) {
        throw new Error('Cơ sở dữ liệu Supabase chưa được khởi tạo (chưa chạy supabase/setup.sql).');
      }
      throw new Error(msg);
    }
    return data;
  }

  async function rpc(name, body = {}, admin = false) {
    return request(`/rest/v1/rpc/shd_${name}`, body, admin, 'POST');
  }

  async function list(table, query = '') {
    return request(`/rest/v1/shd_${table}?${query}`, null, true, 'GET');
  }

  async function allRows(table, query = 'select=*') {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const sep = query ? '&' : '';
      const chunk = await list(table, `${query}${sep}limit=500&offset=${offset}`);
      rows.push(...chunk);
      if (chunk.length < 500) return rows;
    }
  }

  async function fetchPublicPrizes() {
    return rpc('public_prizes', {}, false);
  }

  async function player(secret, customer, pin, game = null, req = null) {
    const data = await rpc(
      'player',
      {
        p_secret: secret || null,
        p_customer: customer || '',
        p_pin: pin || '',
        p_game: game || null,
        p_request: req || null
      },
      false
    );
    if (data && data.error) {
      throw new Error(data.error);
    }
    return data;
  }

  function linkFor(ticket) {
    const u = new URL('index.html', location.href);
    u.searchParams.set('ticket', ticket.secret);
    return u.href;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      window.prompt('Sao chép nội dung bên dưới:', text);
      return false;
    }
  }

  let realtimeClient = null;
  function getRealtimeClient(accessToken = null) {
    if (!configured || !window.supabase?.createClient) return null;
    if (!realtimeClient) {
      realtimeClient = window.supabase.createClient(base, apiKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        },
        realtime: {
          params: { eventsPerSecond: 10 }
        }
      });
    }
    if (accessToken && realtimeClient.realtime) {
      realtimeClient.realtime.setAuth(accessToken);
    }
    return realtimeClient;
  }

  function isSameDayVN(iso) {
    if (!iso) return false;
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    return fmt.format(new Date(iso)) === fmt.format(new Date());
  }

  return {
    $,
    cfg,
    base,
    configured,
    GAMES,
    DEFAULT_PRIZES,
    uuid,
    esc,
    setStatus,
    show,
    formatDate,
    formatTime,
    randomPin,
    assetUrl,
    storageAssetUrl,
    getAuth,
    setAuth,
    rawAuth,
    rpc,
    list,
    allRows,
    fetchPublicPrizes,
    player,
    linkFor,
    copyText,
    getRealtimeClient,
    isSameDayVN
  };
})();
