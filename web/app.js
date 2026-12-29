const $ = id => document.getElementById(id);
const store = (k, v) => v === undefined ? JSON.parse(localStorage.getItem(k)) : localStorage.setItem(k, JSON.stringify(v));
const pick = a => a[Math.random() * a.length | 0];
const me = store('me') || { id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
  name: pick(['Amber','Jade','Coral','Indigo','Silver']) + ' ' + pick(['Otter','Yak','Panda','Falcon','Tiger']) };
store('me', me); $('name').textContent = me.name;
let links = store('links') || {};
for (const id in links) if (Date.now() - links[id].t > 30 * 864e5) delete links[id];
store('links', links);

firebase.initializeApp(LOB_FIREBASE);
const db = firebase.database();
const ref = p => db.ref('lob/' + p);
const send = (to, msg) => ref('inbox/' + to).push({ ...msg, from: me.id, name: me.name });
const present = new Map();
function announce(path, value) { present.set(path, value); const r = ref(path); r.onDisconnect().remove(); r.set(value); }
db.ref('.info/connected').on('value', s => {
  $('net').className = s.val() ? 'on' : '';
  $('net').textContent = s.val() ? 'Live' : 'Reconnecting';
  if (s.val()) present.forEach((v, p) => announce(p, v));
});
let nearby = {}, online = {}, target, busy = false, code = null;
const peers = {};

const nodes = {};
function render() {
  const all = { ...online, ...nearby }; delete all[me.id];
  for (const id in nodes) if (!all[id]) { nodes[id].remove(); delete nodes[id]; }
  for (const [id, name] of Object.entries(all)) {
    let b = nodes[id];
    if (!b) {
      b = nodes[id] = document.createElement('button');
      b.className = 'dev'; b.append(document.createElement('i'), document.createElement('b'), document.createElement('small'));
      b.onclick = () => { target = id; $('pick').click(); };
      b.ondragover = e => { e.preventDefault(); b.classList.add('drag'); };
      b.ondragleave = () => b.classList.remove('drag');
      b.ondrop = e => { e.preventDefault(); b.classList.remove('drag'); offer(id, [...e.dataTransfer.files]); };
      $('devices').append(b);
    }
    const [icon, label, tag] = b.children;
    icon.textContent = name[0].toUpperCase(); label.textContent = name; tag.textContent = nearby[id] ? 'Nearby' : 'Linked, online';
  }
  const n = Object.keys(all).length;
  $('count').textContent = n ? n + (n > 1 ? ' devices ready' : ' device ready') : 'Looking for devices';
  let empty = $('empty');
  if (!empty) { empty = document.createElement('p'); empty.id = 'empty'; empty.textContent = 'Open Lob on another device on this Wi-Fi, or connect with a code.'; $('devices').append(empty); }
  empty.hidden = n > 0;
}
function watch(id) {
  ref('online/' + id).on('value', s => {
    if (!links[id]) return;
    if (s.val()) { online[id] = s.val(); links[id] = { name: s.val(), t: Date.now() }; store('links', links); }
    else delete online[id];
    render();
  });
}
function addLink(id, name) { links[id] = { name, t: Date.now() }; store('links', links); watch(id); $('dlg').close(); say('Linked with ' + name); }
let toastTimer, began, active;
function say(t) { $('toast').textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').textContent = '', 4000); }
function log(t) { const li = document.createElement('li'); li.textContent = new Date().toLocaleTimeString([], { timeStyle: 'short' }) + '  ' + t; if (!$('log').dataset.used) { $('log').replaceChildren(); $('log').dataset.used = 1; } $('log').prepend(li); }
function status(t) { $('transfer').hidden = false; $('what').textContent = t; }
let painted = 0;
function progress(done, total) {
  if (done < total && performance.now() - painted < 100) return;
  painted = performance.now();
  began ||= performance.now();
  const speed = done / Math.max((performance.now() - began) / 1000, .2), v = done / (total || 1);
  $('fill').style.width = v * 100 + '%';
  $('stats').textContent = `${Math.round(v * 100)}% of ${mb(total)}, ${mb(speed)}/s, ${Math.ceil((total - done) / (speed || 1))} s left`;
}
const mb = n => (n / 1048576).toFixed(1) + ' MB';
function idle() { busy = false; began = 0; $('transfer').hidden = true; $('fill').style.width = 0; $('stats').textContent = ''; }
function ask(text) {
  const d = $('ask'); if (d.open) return Promise.resolve(false);
  $('q').textContent = text; d.returnValue = ''; d.showModal(); navigator.vibrate?.(150);
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'yes'), { once: true }));
}
async function start() {
  render();
  await ref('inbox/' + me.id).remove();
  ref('inbox/' + me.id).on('child_added', s => { const m = s.val(); s.ref.remove(); handle(m).catch(() => { idle(); say('Something went wrong. Try again.'); }); });
  announce('online/' + me.id, me.name);
  Object.keys(links).forEach(watch);
  try { // same public IP = same network
    const { ip } = await (await fetch('https://api.ipify.org?format=json')).json();
    let h = 0; for (const c of 'lob' + ip) h = Math.imul(h, 31) + c.charCodeAt(0) | 0;
    const room = 'rooms/n' + (h >>> 0);
    announce(room + '/' + me.id, me.name);
    ref(room).on('value', s => { nearby = s.val() || {}; render(); });
  } catch { say('Nearby search is unavailable. Connect with a code.'); }
  const q = new URLSearchParams(location.search).get('code');
  if (q) { showCode(); $('enter').value = q; }
}

const pending = {}, others = {}, dead = new Set();
async function remote(sid, desc) {
  await peers[sid].setRemoteDescription(desc);
  for (const c of pending[sid] || []) await peers[sid].addIceCandidate(c);
  delete pending[sid];
}
function peer(sid, to) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') finish(sid, 'Connection failed. These networks may block direct transfers.'); };
  pc.onicecandidate = e => e.candidate && send(to, { t: 'ice', sid, c: e.candidate.toJSON() });
  others[sid] = to; active = sid; return peers[sid] = pc;
}
function finish(sid, text) { if (peers[sid]) { peers[sid].close(); delete peers[sid]; } idle(); say(text); log(text); }

async function offer(to, files) {
  if (busy || !files.length) return;
  busy = true; status('Waiting for them to accept');
  const sid = String(Date.now()), pc = peer(sid, to), dc = pc.createDataChannel('f');
  dc.onopen = () => upload(sid, dc, files).catch(() => finish(sid, 'Transfer stopped. Send the files again.'));
  dc.onmessage = () => finish(sid, `Sent ${files.length} file(s): ${files.map(f => f.name).join(', ')}`);
  dc.onclose = () => peers[sid] && finish(sid, 'Transfer stopped. Send the files again.');
  await pc.setLocalDescription(await pc.createOffer());
  send(to, { t: 'offer', sid, sdp: pc.localDescription.sdp, count: files.length, size: files.reduce((a, f) => a + f.size, 0) });
  setTimeout(() => peers[sid] && dc.readyState === 'connecting' && finish(sid, 'No answer. Try again.'), 60000);
}
async function upload(sid, dc, files) {
  const total = files.reduce((a, f) => a + f.size, 0) || 1; let done = 0;
  dc.bufferedAmountLowThreshold = 1 << 20;
  for (const f of files) {
    dc.send(JSON.stringify({ name: f.name, type: f.type }));
    let block;
    for (let o = 0; o < f.size; o += 65536) {
      const at = o % 4194304;
      if (!at) block = await f.slice(o, o + 4194304).arrayBuffer();
      const chunk = block.slice(at, at + 65536);
      if (dc.bufferedAmount > 8 << 20) await new Promise((res, rej) => { dc.onbufferedamountlow = res; dc.addEventListener('close', rej, { once: true }); });
      dc.send(chunk); done += chunk.byteLength; if ($('what').textContent !== 'Sending ' + f.name) status('Sending ' + f.name); progress(done, total);
    }
    dc.send('{"end":1}');
  }
  dc.send('{"done":1}');
}

function receive(sid, dc, total) {
  let file, parts, got = 0; const app = window.Android;
  dc.binaryType = 'arraybuffer';
  dc.onclose = () => peers[sid] && finish(sid, 'Transfer stopped. Ask them to send again.');
  dc.onmessage = ({ data }) => {
    try {
      if (typeof data !== 'string') {
        if (app) { if (!app.chunk(btoa(String.fromCharCode(...new Uint8Array(data))))) throw 0; }
        else parts.push(data);
        got += data.byteLength; progress(got, total); return;
      }
      const m = JSON.parse(data);
      if (m.name) { file = m; parts = []; status('Receiving ' + m.name); if (app && !app.begin(m.name)) throw 0; }
      else if (m.end) {
        log('Received ' + file.name);
        if (app) app.end();
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(parts, { type: file.type })); a.download = file.name; a.click(); parts = []; }
      } else if (m.done) { dc.send('ok'); dc.onclose = null; idle(); say('Saved to Downloads'); }
    } catch { finish(sid, 'Could not save the file. Check free space.'); }
  };
}

async function handle(m) {
  if (m.t === 'offer') {
    if (busy) return send(m.from, { t: 'no', sid: m.sid });
    busy = true; active = m.sid; others[m.sid] = m.from;
    if (!await ask(`${m.name} wants to send ${m.count} file(s), ${mb(m.size)}`)) { busy = false; return send(m.from, { t: 'no', sid: m.sid }); }
    if (dead.has(m.sid)) return idle();
    status('Connecting');
    const pc = peer(m.sid, m.from);
    pc.ondatachannel = e => receive(m.sid, e.channel, m.size);
    await remote(m.sid, { type: 'offer', sdp: m.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    send(m.from, { t: 'answer', sid: m.sid, sdp: pc.localDescription.sdp });
  } else if (m.t === 'answer' && peers[m.sid]) await remote(m.sid, { type: 'answer', sdp: m.sdp });
  else if (m.t === 'ice') {
    if (peers[m.sid]?.remoteDescription) await peers[m.sid].addIceCandidate(m.c);
    else (pending[m.sid] ||= []).push(m.c);
  }
  else if (m.t === 'no') {
    dead.add(m.sid);
    if (m.sid === active && busy) { if ($('ask').open) $('ask').close(); finish(m.sid, 'The other device cancelled, declined or is busy.'); }
  }
  else if (m.t === 'link' && code && m.code === code) {
    $('dlg').close(); if (!await ask(`Link with ${m.name}?`)) return;
    send(m.from, { t: 'linked' }); addLink(m.from, m.name); }
  else if (m.t === 'linked') addLink(m.from, m.name);
}

let codeRef, timer;
function newCode() {
  codeRef?.remove();
  code = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
  codeRef = ref('codes/' + code); codeRef.onDisconnect().remove(); codeRef.set(me.id);
  $('code').textContent = code; $('qr').replaceChildren();
  new QRCode($('qr'), { text: (location.protocol === 'file:' ? LOB_URL : location.origin + location.pathname) + '?code=' + code, width: 180, height: 180 });
}
function showCode() { $('dlg').showModal(); newCode(); timer = setInterval(newCode, 120000); }
$('rename').onclick = () => { $('newname').value = me.name; $('namer').returnValue = ''; $('namer').showModal(); };
$('namer').onclose = () => {
  const n = $('newname').value.trim();
  if ($('namer').returnValue !== 'yes' || !n) return;
  present.forEach((v, p) => announce(p, n));
  me.name = n; store('me', me); $('name').textContent = n; say('Name saved');
};
$('cancel').onclick = () => { if (others[active]) send(others[active], { t: 'no', sid: active }); finish(active, 'Transfer cancelled'); };
$('connect').onclick = showCode;
$('close').onclick = () => $('dlg').close();
$('dlg').onclose = () => { clearInterval(timer); codeRef?.remove(); code = null; };
$('link').onclick = async () => {
  const c = $('enter').value.trim(); if (!/^\d{6}$/.test(c)) return;
  const id = (await ref('codes/' + c).get()).val();
  if (id && id !== me.id) { send(id, { t: 'link', code: c }); $('enter').value = ''; $('enter').placeholder = 'Confirm on the other device'; }
  else { $('enter').value = ''; $('enter').placeholder = 'Code expired, try again'; }
};
$('pick').onchange = e => { offer(target, [...e.target.files]); e.target.value = ''; };
$('forget').onclick = () => { store('links', links = {}); online = {}; render(); };
start();

// Offer the Android app in browsers (not inside the app, not on iPhone)
if (window.LOB_APK && !window.Android && !/iPhone|iPad/.test(navigator.userAgent)) {
  $('getapp').href = $('apklink').href = LOB_APK;
  $('getapp').hidden = false;
  $('apk').hidden = !/Android/.test(navigator.userAgent) || !!store('noapk');
  $('later').onclick = () => { store('noapk', 1); $('apk').hidden = true; };
}
