const $ = id => document.getElementById(id);
const store = (k, v) => v === undefined ? JSON.parse(localStorage.getItem(k)) : localStorage.setItem(k, JSON.stringify(v));
const pick = a => a[Math.random() * a.length | 0];
const me = store('me') || { id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
  name: pick(['Amber','Jade','Coral','Indigo','Silver']) + ' ' + pick(['Otter','Yak','Panda','Falcon','Tiger']) };
store('me', me); $('me').textContent = me.name;
let links = store('links') || {};
for (const id in links) if (Date.now() - links[id].t > 30 * 864e5) delete links[id];
store('links', links);

firebase.initializeApp(LOB_FIREBASE);
const db = firebase.database();
const ref = p => db.ref('lob/' + p);
const send = (to, msg) => ref('inbox/' + to).push({ ...msg, from: me.id, name: me.name });
const present = [];
function announce(path, value) { const r = ref(path); present.push(r); r.onDisconnect().remove(); r.set(value); }

let nearby = {}, online = {}, target, busy = false, code = null;
const peers = {};

function render() {
  const all = { ...online, ...nearby }; delete all[me.id];
  $('devices').replaceChildren(...Object.entries(all).map(([id, name]) => {
    const b = document.createElement('button');
    b.className = 'dev'; b.textContent = name;
    b.onclick = () => { target = id; $('pick').click(); };
    b.ondragover = e => { e.preventDefault(); b.classList.add('drag'); };
    b.ondragleave = () => b.classList.remove('drag');
    b.ondrop = e => { e.preventDefault(); b.classList.remove('drag'); offer(id, [...e.dataTransfer.files]); };
    return b;
  }));
  if (!Object.keys(all).length) $('devices').textContent = 'No devices yet. Open Lob on another device on this Wi-Fi, or connect with a code.';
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
const say = t => $('status').textContent = t;
function progress(v) { $('bar').hidden = v === null; $('bar').value = v || 0; }

async function start() {
  render();
  await ref('inbox/' + me.id).remove();
  ref('inbox/' + me.id).on('child_added', s => { const m = s.val(); s.ref.remove(); handle(m); });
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

function peer(sid) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') finish(sid, 'Connection failed. These networks may block direct transfers.'); };
  return peers[sid] = pc;
}
function finish(sid, text) { if (peers[sid]) { peers[sid].close(); delete peers[sid]; } busy = false; progress(null); say(text); }
const gathered = pc => new Promise(r => { setTimeout(r, 3000); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r(); });

async function offer(to, files) {
  if (busy || !files.length) return;
  busy = true; say('Waiting for the other device to accept');
  const sid = String(Date.now()), pc = peer(sid), dc = pc.createDataChannel('f');
  dc.onopen = () => upload(sid, dc, files).catch(() => finish(sid, 'Transfer stopped. Send the files again.'));
  dc.onmessage = () => finish(sid, 'Sent');
  dc.onclose = () => peers[sid] && finish(sid, 'Transfer stopped. Send the files again.');
  await pc.setLocalDescription(await pc.createOffer()); await gathered(pc);
  send(to, { t: 'offer', sid, sdp: pc.localDescription.sdp, count: files.length, size: files.reduce((a, f) => a + f.size, 0) });
  setTimeout(() => peers[sid] && dc.readyState === 'connecting' && finish(sid, 'No answer. Try again.'), 60000);
}
async function upload(sid, dc, files) {
  const total = files.reduce((a, f) => a + f.size, 0) || 1; let done = 0;
  dc.bufferedAmountLowThreshold = 1 << 20;
  for (const f of files) {
    dc.send(JSON.stringify({ name: f.name, type: f.type }));
    for (let o = 0; o < f.size; o += 65536) {
      const chunk = await f.slice(o, o + 65536).arrayBuffer();
      if (dc.bufferedAmount > 8 << 20) await new Promise((res, rej) => { dc.onbufferedamountlow = res; dc.addEventListener('close', rej, { once: true }); });
      dc.send(chunk); done += chunk.byteLength; progress(done / total); say('Sending ' + f.name);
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
        got += data.byteLength; progress(got / (total || 1)); return;
      }
      const m = JSON.parse(data);
      if (m.name) { file = m; parts = []; say('Receiving ' + m.name); if (app && !app.begin(m.name)) throw 0; }
      else if (m.end) {
        if (app) app.end();
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(parts, { type: file.type })); a.download = file.name; a.click(); parts = []; }
      } else if (m.done) { dc.send('ok'); dc.onclose = null; progress(null); busy = false; say('Saved to Downloads'); }
    } catch { finish(sid, 'Could not save the file. Check free space.'); }
  };
}

async function handle(m) {
  if (m.t === 'offer') {
    const mb = (m.size / 1048576).toFixed(1);
    if (busy || !confirm(`${m.name} wants to send ${m.count} file(s), ${mb} MB. Accept?`)) return send(m.from, { t: 'no', sid: m.sid });
    busy = true;
    const pc = peer(m.sid);
    pc.ondatachannel = e => receive(m.sid, e.channel, m.size);
    await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
    await pc.setLocalDescription(await pc.createAnswer()); await gathered(pc);
    send(m.from, { t: 'answer', sid: m.sid, sdp: pc.localDescription.sdp });
  } else if (m.t === 'answer' && peers[m.sid]) peers[m.sid].setRemoteDescription({ type: 'answer', sdp: m.sdp });
  else if (m.t === 'no') finish(m.sid, 'The other device declined or is busy.');
  else if (m.t === 'link' && code && m.code === code && confirm(`Link with ${m.name}?`)) { send(m.from, { t: 'linked' }); addLink(m.from, m.name); }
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
