// Voice typing and "Talk it through" mode.
//
// One recognition session stays open while you move between boxes. Moving to another
// box just points the words somewhere new. Restarting the microphone for each box is
// what made it cut out on phones.
//
// Talk it through: the app reads each question aloud, listens, and moves on when you
// say "next". Say "repeat", "back", "scratch that", or "done" at any point.
window.HL = window.HL || {};

HL.Dictation = (function () {
  const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  const TTS = window.speechSynthesis;
  const MIC = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-2.07A7 7 0 0 1 5 12a1 1 0 1 1 2 0 5 5 0 0 0 10 0Z"/></svg>';
  const $ = (s) => document.getElementById(s);

  let rec = null;
  let wanted = false;      // keep listening (Safari ends sessions on silence; we restart)
  let ta = null;           // box the words go into
  let before = '', after = '';
  let consumed = 0;        // results already used by an earlier box or ignored
  let lastText = '';
  let muted = false;       // true while the app is speaking, so it doesn't transcribe itself
  let busy = false;        // a command is being handled
  let iv = null;           // interview state when Talk it through is running
  let wakeLock = null;
  let lastSeenLength = 0;  // results the engine has produced this session
  let holdMic = false;     // mic is paused while the app reads a question
  let pendingSpeak = null; // speech waiting for the mic to finish closing
  let speakToken = 0;
  let warnedNoAudio = false;

  // ---------- Small helpers ----------
  function toast(msg, ms = 5000) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, ms);
  }

  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* unavailable */ } };

  function applyCommands(s) {
    return s
      .replace(/\s*\bnew paragraph\b\s*/gi, '\n\n')
      .replace(/\s*\bnew line\b\s*/gi, '\n')
      .replace(/\s*\bcomma\b/gi, ',')
      .replace(/\s*\bfull stop\b/gi, '.')
      .replace(/\s*\bperiod\b(?!\s+(of|piece|pieces|film|films|drama|dramas|horror|setting|costume|detail|details|correct|accurate)\b)/gi, '.')
      .replace(/\s*\bquestion mark\b/gi, '?')
      .replace(/\s*\bexclamation (point|mark)\b/gi, '!')
      .replace(/\s*\bcolon\b/gi, ':')
      .replace(/\s*\bopen paren(thesis)?\b\s*/gi, ' (')
      .replace(/\s*\bclose paren(thesis)?\b/gi, ')')
      .replace(/([,.?!:])(?=[A-Za-z])/g, '$1 ')
      .replace(/[ \t]{2,}/g, ' ');
  }

  function capitalize(text, prev) {
    const startsSentence = !prev.trim() || /[.?!]\s*$/.test(prev) || /\n\s*$/.test(prev);
    let out = startsSentence ? text.replace(/^\s*([a-z])/, (m, c) => m.replace(c, c.toUpperCase())) : text;
    out = out.replace(/([.?!]\s+|\n\s*)([a-z])/g, (m, a, c) => a + c.toUpperCase());
    return out.replace(/\bi\b/g, 'I');
  }

  function joined(prev, add) {
    add = add.replace(/^ +/, '');
    if (!add) return '';
    if (!prev || /[\s(]$/.test(prev) || /^[\n,.?!:)]/.test(add)) return add;
    return ' ' + add;
  }

  // ---------- Commands ----------
  // Commands only count as their own phrase at the end of what you said, so
  // "I didn't know what came next" doesn't skip ahead.
  const COMMANDS = [
    ['done', /(?:^|[.?!,]\s*|\b(?:okay|ok|alright)\s+)(stop listening|stop dictation|i'?m done|i am done|end interview|that'?s all|done)$/],
    ['next', /(?:^|[.?!,]\s*|\b(?:okay|ok|alright)\s+)(next question|next box|next one|next please|next|skip(?: this| it| question)?)$/],
    ['back', /(?:^|[.?!,]\s*|\b(?:okay|ok|alright)\s+)(go back|previous question|previous|back)$/],
    ['repeat', /(?:^|[.?!,]\s*|\b(?:okay|ok|alright)\s+)(repeat(?: the question| that| it)?|say that again|what was the question)$/],
    ['scratch', /(?:^|[.?!,]\s*|\b(?:okay|ok|alright)\s+)(scratch that|delete that|undo that)$/]
  ];
  // Outside Talk it through these phrases work anywhere in a sentence's tail.
  const LOOSE = [['next', /\bnext (question|box)$/], ['done', /\b(stop listening|stop dictation)$/]];

  function findCommand(segment, fullText) {
    const s = segment.toLowerCase().replace(/[^a-z' .?!,]/g, '').trim().replace(/[.?!,]+$/, '');
    const f = fullText.toLowerCase().replace(/[^a-z' .?!,]/g, '').trim().replace(/[.?!,]+$/, '');
    for (const [name, re] of COMMANDS) {
      const m = s.match(re);
      if (m) return { name, cut: m[0].length };
    }
    for (const [name, re] of LOOSE) {
      const m = f.match(re);
      if (m) return { name, cutFull: m[0].length };
    }
    return null;
  }

  function stripCommand(raw, cmd) {
    // Remove the spoken command words from the end of the text.
    const words = cmd.name === 'next' ? /\s*\b(okay |ok |alright )?(next question|next box|next one|next please|next|skip this|skip it|skip question|skip)[.?!,]*\s*$/i
      : cmd.name === 'done' ? /\s*\b(okay |ok |alright )?(stop listening|stop dictation|i'?m done|i am done|end interview|that'?s all|done)[.?!,]*\s*$/i
      : cmd.name === 'back' ? /\s*\b(okay |ok |alright )?(go back|previous question|previous|back)[.?!,]*\s*$/i
      : cmd.name === 'repeat' ? /\s*\b(okay |ok |alright )?(repeat the question|repeat that|repeat it|repeat|say that again|what was the question)[.?!,]*\s*$/i
      : /\s*\b(okay |ok |alright )?(scratch that|delete that|undo that)[.?!,]*\s*$/i;
    return raw.replace(words, '');
  }

  // ---------- Writing into the box ----------
  function paint(text, final) {
    if (!ta || !ta.isConnected) return;
    const add = joined(before, capitalize(applyCommands(text), before));
    ta.value = before + add + (after && !/^\s/.test(after) && add ? ' ' : '') + after;
    ta.scrollTop = ta.scrollHeight;
    if (final) ta.dispatchEvent(new Event('input', { bubbles: true }));
    if (iv) renderAnswer();
  }

  // Lock in what's in the box and start fresh from the next result.
  function fold(text, nextIndex) {
    if (text != null) paint(text, true);
    if (ta && ta.isConnected) {
      before = ta.value.slice(0, ta.value.length - after.length);
    }
    lastText = '';
    consumed = nextIndex;
  }

  function point(t, resultsLength) {
    if (ta) setButton(ta, false);
    ta = t;
    before = t.value.replace(/\s+$/, '');
    if (before) before += /[.?!]$/.test(before) ? ' ' : ' ';
    after = '';
    consumed = resultsLength;
    lastText = '';
    setButton(t, true);
    if (!iv) bar(labelFor(t));
  }

  // ---------- Recognition ----------
  function onResult(e) {
    const res = e.results;
    if (muted) { consumed = res.length; return; }
    if (busy) return;
    const segs = [];
    for (let i = consumed; i < res.length; i++) segs.push(res[i][0].transcript.trim());
    const raw = segs.filter(Boolean).join(' ');
    const last = res[res.length - 1];
    const lastFinal = last && last.isFinal;
    lastText = raw;
    if (lastFinal && last) {
      const cmd = findCommand(last[0].transcript, raw);
      if (cmd && (iv || cmd.cutFull || cmd.name === 'next' || cmd.name === 'done')) {
        handleCommand(cmd.name, stripCommand(raw, cmd), res.length, segs, cmd);
        return;
      }
    }
    paint(raw, lastFinal);
  }

  function handleCommand(name, text, len, segs, cmd) {
    busy = true;
    if (name === 'scratch') {
      // Drop the last thing you said: the words before "scratch that" in the same breath,
      // or the whole previous phrase if "scratch that" came on its own.
      const keep = segs.slice();
      const tail = stripCommand(keep.pop() || '', cmd).trim();
      if (!tail) keep.pop();
      paint(keep.filter(Boolean).join(' '), true);
      fold(null, len);
      if (iv) flashState('Dropped your last phrase');
      busy = false;
      return;
    }
    fold(text, len);
    busy = false;
    if (name === 'done') return iv ? endInterview(true) : stop();
    if (name === 'repeat') return iv ? ask() : null;
    if (name === 'back') return iv ? go(iv.i - 1) : null;
    if (name === 'next') return iv ? go(iv.i + 1) : nextBox();
  }

  // ---------- Choosing the microphone ----------
  // Browsers' speech recognition listens to the system's current input. Holding the
  // chosen mic open (getUserMedia) is what nudges the phone to route audio through it,
  // and Chrome can also be handed that mic directly.
  const MIC_KEY = 'dl-mic';
  let inputStream = null;
  let opening = false;

  async function openInput() {
    const id = lsGet(MIC_KEY, '');
    if (!id || !navigator.mediaDevices) return null;
    try {
      // Bluetooth route changes can hang; don't wait forever for the headset.
      const ask = navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id } } });
      const late = new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 4000));
      inputStream = await Promise.race([ask, late]);
      if (!inputStream) throw new Error('no stream');
      ask.catch(() => {});
    } catch (e) {
      inputStream = null;
      toast('Your chosen microphone isn\'t available right now, so the default mic is listening. Change it in Settings > Voice and microphone.', 6000);
    }
    return inputStream;
  }

  function closeInput() {
    if (inputStream) inputStream.getTracks().forEach((t) => t.stop());
    inputStream = null;
  }

  async function listMics() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    // Labels only appear after mic permission.
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); } catch (e) { throw new Error('Microphone permission was denied.'); }
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  }

  // Opens a mic and reports its loudness so you can see which one hears you.
  async function testMic(id, onLevel) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { exact: id } } : true });
    const track = stream.getAudioTracks()[0];
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let ctx = null, raf = 0;
    if (Ctx) {
      ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        raf = requestAnimationFrame(tick);
      };
      tick();
    }
    return {
      label: (track && track.label) || 'Unknown microphone',
      stop() { cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); if (ctx) ctx.close().catch(() => {}); }
    };
  }

  function begin() {
    if (lsGet(MIC_KEY, '') && !inputStream) {
      if (opening) return;
      opening = true;
      openInput().finally(() => {
        opening = false;
        touch();
        if (wanted && !rec && !holdMic) safeStart();
      });
      return;
    }
    safeStart();
  }

  function safeStart() {
    try { startRec(); } catch (e) { rec = null; } // the watchdog tries again
    touch();
  }

  // Close the recognizer without waiting on it. iPhone doesn't always report that it
  // stopped, and waiting for that report is what left the mic stuck off.
  function killRec() {
    const old = rec;
    rec = null;
    if (!old) return;
    old.onresult = null;
    old.onend = null;
    old.onerror = null;
    try { old.stop(); } catch (e) { /* already closed */ }
  }

  // ---------- Watchdog ----------
  // Restarts the mic if it goes quiet without telling us, or never came back.
  let lastActivity = 0;
  function touch() { lastActivity = Date.now(); }
  function watchdog() {
    if (!wanted || holdMic || opening) return;
    const idle = Date.now() - lastActivity;
    if (!rec && idle > 2500) {
      safeBegin();
      if (iv) flashState('Mic reconnected');
    } else if (rec && idle > 7000) {
      if (lastText && ta) fold(lastText, lastSeenLength);
      killRec();
      safeBegin();
    }
  }
  function safeBegin() {
    touch();
    try { begin(); } catch (e) { rec = null; }
  }

  function startRec() {
    rec = new R();
    rec.lang = navigator.language || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    consumed = 0;
    lastSeenLength = 0;
    rec.onresult = (e) => { touch(); lastSeenLength = e.results.length; onResult(e); };
    rec.onstart = rec.onaudiostart = rec.onsoundstart = rec.onspeechstart = touch;
    rec.onerror = (e) => {
      touch();
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        wanted = false;
        toast('Microphone access is blocked. Allow it for this site in Settings > Safari > Microphone (or your browser\'s site settings), then try again.', 8000);
      } else if (e.error === 'network') {
        wanted = false;
        toast('Voice typing needs a connection.');
      }
    };
    rec.onend = () => {
      touch();
      // Keep whatever was said, then pick the microphone back up.
      if (lastText && ta) fold(lastText, 0);
      consumed = 0;
      rec = null;
      if (holdMic) {
        // The mic closed so a question can play. Phones won't play audio through the speaker while recording.
        const f = pendingSpeak;
        pendingSpeak = null;
        if (f) f();
        return;
      }
      if (wanted) {
        setTimeout(() => { if (wanted && !rec && !holdMic) safeBegin(); }, 250);
      } else finish();
    };
    const track = inputStream && inputStream.getAudioTracks()[0];
    if (track) {
      try { rec.start(track); return; } catch (e) { /* this browser only takes the system mic */ }
    }
    rec.start();
  }

  function listen() {
    wanted = true;
    if (!rec && !opening) safeBegin();
  }

  function finish() {
    if (ta) setButton(ta, false);
    ta = null;
    if (!iv) bar(null);
    releaseWake();
    if (!wanted) closeInput();
  }

  function stop() {
    if (ta && lastText) fold(lastText, consumed);
    wanted = false;
    holdMic = false;
    pendingSpeak = null;
    speakToken++;
    killRec();
    if (iv) closeOverlay();
    iv = null;
    finish();
    if (TTS) TTS.cancel();
  }

  // ---------- Box mode ----------
  function boxes() {
    return [...document.querySelectorAll('#main textarea[data-mic]')];
  }

  function startBox(t) {
    if (!R) return unsupported(t);
    if (iv) endInterview(false);
    listen();
    point(t, lastSeenLength);
    t.blur();
    holdWake();
  }

  function nextBox() {
    if (!ta) return;
    if (lastText) fold(lastText, lastSeenLength);
    const list = boxes();
    const target = list[list.indexOf(ta) + 1];
    if (!target) { toast('That was the last box.', 2500); return stop(); }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    point(target, lastSeenLength);
  }

  function unsupported(t) {
    toast('Voice typing isn\'t built into this browser. Tap the box, then the microphone key on your keyboard (left of the space bar on iPhone).', 7000);
    if (t) t.focus();
  }

  function bar(text) {
    let b = $('dictBar');
    if (!b) {
      b = document.createElement('div');
      b.id = 'dictBar';
      b.innerHTML = '<span class="dot"></span><div class="dict-text"><strong id="dictLabel"></strong><span>Say "next question" to move on, "stop listening" to finish.</span></div><button class="btn-sm" id="dictNext" type="button">Next box</button><button class="btn-sm btn-primary" id="dictStop" type="button">Done</button>';
      document.body.appendChild(b);
      $('dictStop').onclick = () => stop();
      $('dictNext').onclick = () => nextBox();
    }
    if (text === null) { b.hidden = true; return; }
    b.hidden = false;
    $('dictLabel').textContent = text;
  }

  function labelFor(t) {
    const q = t.closest('.q, .lens-box, .field');
    const l = q && q.querySelector('label, strong');
    return l ? l.textContent.trim() : 'Dictating';
  }

  function setButton(t, on) {
    const b = t && t.parentElement && t.parentElement.querySelector('.mic-btn');
    if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  }

  // ---------- Talk it through ----------
  function steps() {
    const out = [];
    document.querySelectorAll('#qs .q').forEach((q) => {
      const t = q.querySelector('textarea');
      if (t) out.push({ ta: t, label: q.querySelector('label').textContent.trim(), prompt: (q.querySelector('.prompt') || {}).textContent || '' });
    });
    document.querySelectorAll('#lensBoxes .lens-box').forEach((box) => {
      const t = box.querySelector('textarea');
      const name = box.querySelector('strong').textContent.trim();
      const prompts = [...box.querySelectorAll('li')].map((li) => li.textContent.trim());
      if (t) out.push({ ta: t, label: name + ' lens', prompt: prompts.join(' ') });
    });
    const c = document.getElementById('critique');
    if (c) out.push({ ta: c, label: 'Critique', prompt: 'Anything else. The long version.' });
    return out;
  }

  function startInterview(fromFirstEmpty) {
    if (!R) return unsupported();
    const list = steps();
    if (!list.length) return;
    if (ta) stop();
    let i = 0;
    if (fromFirstEmpty) {
      const empty = list.findIndex((s) => !s.ta.value.trim());
      i = empty >= 0 ? empty : 0;
    }
    iv = { steps: list, i: -1, readAloud: lsGet('dl-read-aloud', true) };
    document.body.classList.add('interviewing');
    openOverlay();
    // The first question is spoken inside this tap (iPhone needs that). The mic opens after it.
    wanted = true;
    holdMic = false;
    if (!iv.readAloud || !TTS) safeBegin();
    holdWake();
    go(i);
  }

  function go(i) {
    if (!iv) return;
    if (i < 0) i = 0;
    if (i >= iv.steps.length) return endInterview(true);
    if (lastText && ta) fold(lastText, lastSeenLength);
    iv.i = i;
    const s = iv.steps[i];
    point(s.ta, lastSeenLength);
    renderOverlay();
    ask();
  }

  function ask() {
    if (!iv) return;
    const s = iv.steps[iv.i];
    const has = s.ta.value.trim();
    say(`${s.label}. ${s.prompt}${has ? ' You already have notes here. Keep going, or say next.' : ''}`);
  }

  // Turn-taking: close the mic, read the question, reopen the mic.
  function say(text) {
    if (!iv || !iv.readAloud || !TTS) return;
    holdMic = true;
    setOverlayState('speaking');
    const token = ++speakToken;
    const speakNow = () => {
      if (token !== speakToken) return;
      let cancelled = false;
      if (TTS.speaking || TTS.pending) { TTS.cancel(); cancelled = true; }
      const u = new SpeechSynthesisUtterance(text.replace(/\s+/g, ' '));
      u.rate = 1;
      u.lang = navigator.language || 'en-US';
      let started = false;
      let finished = false;
      const resume = (failed) => {
        if (finished || token !== speakToken) return;
        finished = true;
        clearTimeout(noStart);
        clearTimeout(tooLong);
        holdMic = false;
        if (!iv) return;
        setOverlayState('listening');
        if (failed) noAudio();
        touch();
        if (wanted && !rec) setTimeout(() => { if (iv && wanted && !rec && !holdMic) safeBegin(); }, 250);
      };
      u.onstart = () => { started = true; };
      u.onend = () => resume(false);
      u.onerror = (e) => resume(!started && e && e.error !== 'interrupted' && e.error !== 'canceled');
      const noStart = setTimeout(() => { if (!started) resume(true); }, 2500);
      // iOS sometimes never fires onend.
      const tooLong = setTimeout(() => resume(false), 3000 + text.split(/\s+/).length * 450);
      // Safari can drop an utterance queued in the same moment as cancel().
      if (cancelled) setTimeout(() => TTS.speak(u), 150); else TTS.speak(u);
    };
    if (rec) {
      if (lastText && ta) fold(lastText, lastSeenLength);
      killRec();
      // A moment for the phone to hand audio from the mic to the speaker.
      setTimeout(speakNow, 300);
    } else speakNow();
  }

  function noAudio() {
    flashState('Couldn\'t play the question out loud');
    if (warnedNoAudio) return;
    warnedNoAudio = true;
    toast('The question didn\'t play. Check that the ringer switch on the side of your iPhone isn\'t on silent and the volume is up. You can keep going with the questions on screen.', 9000);
  }

  function endInterview(finished) {
    if (!iv) return;
    const wasLast = finished && iv.i >= iv.steps.length - 1;
    if (TTS) TTS.cancel();
    if (lastText && ta) fold(lastText, lastSeenLength);
    const readAloud = iv.readAloud;
    iv = null;
    muted = false;
    holdMic = false;
    pendingSpeak = null;
    speakToken++;
    wanted = false;
    killRec();
    closeOverlay();
    finish();
    if (finished && readAloud && TTS && wasLast) TTS.speak(new SpeechSynthesisUtterance('That\'s everything. Nice work.'));
    toast(wasLast ? 'That\'s every question. Saved.' : 'Saved. Pick up where you left off any time.', 3500);
  }

  function openOverlay() {
    let o = $('interview');
    if (!o) {
      o = document.createElement('div');
      o.id = 'interview';
      o.setAttribute('role', 'dialog');
      o.setAttribute('aria-modal', 'true');
      o.innerHTML = `
        <div class="iv-top"><span id="ivFilm" class="muted small"></span><span class="spacer"></span><label class="small iv-toggle"><input type="checkbox" id="ivRead"> Read questions aloud</label></div>
        <div class="iv-progress"><span id="ivBar"></span></div>
        <div class="iv-count muted small" id="ivCount"></div>
        <h2 id="ivLabel"></h2>
        <p id="ivPrompt" class="iv-prompt"></p>
        <button type="button" class="iv-state" id="ivState" title="Tap to restart the microphone"><span class="dot"></span><span id="ivStateText">Listening</span><span class="iv-fix">Not hearing you? Tap here</span></button>
        <div class="iv-answer" id="ivAnswer"></div>
        <p class="muted small iv-help">Say <strong>"next"</strong> to move on, <strong>"repeat"</strong> to hear it again, <strong>"back"</strong>, <strong>"scratch that"</strong> to drop your last phrase, or <strong>"done"</strong>.</p>
        <div class="iv-buttons">
          <button type="button" id="ivBack">Back</button>
          <button type="button" id="ivRepeat">Repeat</button>
          <button type="button" class="btn-primary" id="ivNext">Next</button>
          <button type="button" id="ivDone">Done</button>
        </div>`;
      document.body.appendChild(o);
      $('ivBack').onclick = () => go(iv.i - 1);
      $('ivNext').onclick = () => go(iv.i + 1);
      $('ivRepeat').onclick = () => ask();
      $('ivDone').onclick = () => endInterview(false);
      $('ivState').onclick = () => {
        if (!iv) return;
        if (lastText && ta) fold(lastText, lastSeenLength);
        speakToken++;
        if (TTS) TTS.cancel();
        holdMic = false;
        killRec();
        closeInput();
        wanted = true;
        safeBegin();
        setOverlayState('listening');
        flashState('Mic restarted');
      };
      $('ivRead').onchange = (e) => {
        if (!iv) return;
        iv.readAloud = e.target.checked;
        lsSet('dl-read-aloud', iv.readAloud);
        if (!iv.readAloud) {
          speakToken++;
          pendingSpeak = null;
          holdMic = false;
          if (TTS) TTS.cancel();
          setOverlayState('listening');
          if (!rec) safeBegin();
        } else ask();
      };
    }
    o.hidden = false;
    $('ivRead').checked = iv.readAloud;
    const h1 = document.querySelector('#main h1');
    $('ivFilm').textContent = h1 ? h1.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  function renderOverlay() {
    const s = iv.steps[iv.i];
    $('ivLabel').textContent = s.label;
    $('ivPrompt').textContent = s.prompt;
    $('ivCount').textContent = `${iv.i + 1} of ${iv.steps.length}`;
    $('ivBar').style.width = Math.round(((iv.i + 1) / iv.steps.length) * 100) + '%';
    $('ivBack').disabled = iv.i === 0;
    $('ivNext').textContent = iv.i === iv.steps.length - 1 ? 'Finish' : 'Next';
    renderAnswer();
    setOverlayState(iv.readAloud ? 'speaking' : 'listening');
  }

  function renderAnswer() {
    const a = $('ivAnswer');
    if (!a || !ta) return;
    a.textContent = ta.value.trim() || 'Your answer shows up here as you talk.';
    a.classList.toggle('empty', !ta.value.trim());
    a.scrollTop = a.scrollHeight;
  }

  function setOverlayState(state) {
    const el = $('ivState');
    if (!el) return;
    el.dataset.state = state;
    $('ivStateText').textContent = state === 'speaking' ? 'Reading the question' : 'Listening';
  }

  function flashState(msg) {
    const t = $('ivStateText');
    if (!t) return;
    t.textContent = msg;
    clearTimeout(flashState.t);
    flashState.t = setTimeout(() => { if (iv) setOverlayState($('ivState').dataset.state); }, 1800);
  }

  function closeOverlay() {
    const o = $('interview');
    if (o) o.hidden = true;
    document.body.classList.remove('interviewing');
  }

  // ---------- Screen stays on while you talk ----------
  async function holdWake() {
    try { if (navigator.wakeLock && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* not supported */ }
  }
  function releaseWake() {
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  // ---------- Mic buttons ----------
  function enhance(root) {
    (root || document).querySelectorAll('textarea:not([data-mic]):not([data-no-mic])').forEach((t) => {
      t.dataset.mic = '1';
      const wrap = document.createElement('span');
      wrap.className = 'mic-wrap';
      t.parentNode.insertBefore(wrap, t);
      wrap.appendChild(t);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mic-btn';
      b.title = 'Dictate';
      b.setAttribute('aria-label', 'Dictate into this box');
      b.innerHTML = MIC;
      b.onclick = (e) => {
        e.preventDefault();
        if (ta === t && !iv) stop(); else startBox(t);
      };
      wrap.appendChild(b);
      t.addEventListener('keydown', () => { if (ta === t && !iv) stop(); });
    });
    document.querySelectorAll('[data-talk]:not([data-wired])').forEach((b) => {
      b.dataset.wired = '1';
      b.onclick = () => startInterview(true);
    });
  }

  function init() {
    const main = $('main');
    const modal = $('modal');
    let pending = false;
    const run = () => { pending = false; enhance(document); };
    const obs = new MutationObserver(() => { if (!pending) { pending = true; requestAnimationFrame(run); } });
    if (main) obs.observe(main, { childList: true, subtree: true });
    if (modal) obs.observe(modal, { childList: true, subtree: true });
    setInterval(watchdog, 2000);
    window.addEventListener('hashchange', () => { if (ta || iv) stop(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && (ta || iv)) stop(); });
    enhance(document);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return {
    supported: !!R, startBox, stop, startInterview, applyCommands, active: () => !!(ta || iv),
    listMics, testMic, getMic: () => lsGet(MIC_KEY, ''), setMic: (id) => lsSet(MIC_KEY, id || ''),
    getReadAloud: () => lsGet('dl-read-aloud', true), setReadAloud: (v) => lsSet('dl-read-aloud', !!v)
  };
})();
