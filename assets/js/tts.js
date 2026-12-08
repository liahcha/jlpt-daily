/* JLPT Daily - 일본어 음성(TTS) 고도화 */
(function (root) {
  'use strict';
  var synth = root.speechSynthesis || null;
  var voice = null;
  var PREFERRED = [
    /O-Ren/i, /Kyoko.*Enhanced|Kyoko.*Premium/i, /Google\s*日本語/i,
    /Microsoft\s*Nanami/i, /Kyoko/i, /Haruka/i, /Sayaka/i, /Ayumi/i
  ];
  var AVOID = /Otoya|Hattori|Ichiro|Keita/i;

  function listVoices() {
    if (!synth) return [];
    return (synth.getVoices() || []).filter(function (v) { return /^ja/i.test(v.lang); });
  }

  function pickVoice(preferredName) {
    var ja = listVoices();
    if (!ja.length) { voice = null; return null; }
    if (preferredName) {
      var exact = ja.filter(function (v) { return v.name === preferredName; })[0];
      if (exact) { voice = exact; return voice; }
    }
    for (var i = 0; i < PREFERRED.length; i++) {
      var hit = ja.filter(function (v) { return PREFERRED[i].test(v.name); })[0];
      if (hit) { voice = hit; return voice; }
    }
    voice = ja.filter(function (v) { return !AVOID.test(v.name); })[0] || ja[0];
    return voice;
  }

  if (synth) {
    pickVoice();
    if ('onvoiceschanged' in synth) {
      synth.onvoiceschanged = function () {
        var had = !!voice;
        pickVoice();
        if (!had && voice && root.JLPTTTS && root.JLPTTTS.onchange) root.JLPTTTS.onchange();
      };
    }
  }

  function clean(text) {
    return String(text || '')
      .replace(/<rt>.*?<\/rt>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/[（(]\s*[  ]*\s*[）)]/g, '、')
      .replace(/★/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function supported() { return !!(synth && (voice || pickVoice())); }
  function reason() {
    if (!synth) return '이 브라우저는 음성 합성을 지원하지 않습니다.';
    return '이 기기에 일본어(ja-JP) 음성이 없습니다. OS 설정에서 일본어 음성을 추가하세요.';
  }

  var speakTimer = null;
  function speak(text, opt) {
    opt = opt || {};
    var t = clean(text);
    if (!t) return false;
    if (supported()) {
      clearTimeout(speakTimer);
      synth.cancel();
      if (opt.voiceName) pickVoice(opt.voiceName);
      var u = new SpeechSynthesisUtterance(t);
      u.lang = 'ja-JP';
      u.voice = voice;
      u.rate = opt.rate || 0.9;
      u.pitch = opt.pitch || 1.02;
      speakTimer = setTimeout(function () { synth.speak(u); }, 60);
      return true;
    }
    if (opt.audio) {
      var a = new Audio(opt.audio);
      a.playbackRate = opt.rate || 0.9;
      a.play().catch(function () { if (opt.onError) opt.onError(reason()); });
      return true;
    }
    if (opt.onError) opt.onError(reason());
    return false;
  }

  function stop() { clearTimeout(speakTimer); if (synth) synth.cancel(); }
  root.JLPTTTS = { supported: supported, speak: speak, stop: stop, reason: reason, listVoices: listVoices, pickVoice: pickVoice };
})(window);
