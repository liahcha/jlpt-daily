/* JLPT Daily - 일본어 음성(TTS)
 * 1차: Web Speech API(ja-JP)  2차: data/audio/{level}/{id}.mp3 (있을 때만)
 */
(function (root) {
  'use strict';
  var synth = root.speechSynthesis || null;
  var voice = null;
  function pickVoice() {
    if (!synth) return null;
    var vs = synth.getVoices() || [];
    voice = vs.filter(function (v) { return /ja[-_]JP/i.test(v.lang); })[0] || vs.filter(function (v) { return /^ja/i.test(v.lang); })[0] || null;
    return voice;
  }
  // 음성 목록이 늦게 로드되는 브라우저(Chrome 등) 대응: 변경 시 onchange 콜백으로 화면 갱신
  if (synth) {
    pickVoice();
    if ('onvoiceschanged' in synth) synth.onvoiceschanged = function () { var had = !!voice; pickVoice(); if (!had && voice && root.JLPTTTS && root.JLPTTTS.onchange) root.JLPTTTS.onchange(); };
  }

  function clean(text) {
    return String(text || '').replace(/<[^>]+>/g, '').replace(/[（(]\s*[　 ]*\s*[）)]/g, '、').replace(/★/g, '').trim();
  }
  function supported() { return !!(synth && (voice || pickVoice())); }
  function reason() {
    if (!synth) return '이 브라우저는 음성 합성을 지원하지 않습니다.';
    return '이 기기에 일본어(ja-JP) 음성이 없습니다. OS 설정에서 일본어 음성을 추가하세요.';
  }
  /** iOS Safari: 반드시 사용자 제스처(클릭/키) 핸들러 안에서만 호출할 것. 자동 재생 금지.
   * @returns {boolean} 재생 시도 여부 */
  function speak(text, opt) {
    opt = opt || {};
    var t = clean(text);
    if (!t) return false;
    if (supported()) {
      synth.cancel();
      var u = new SpeechSynthesisUtterance(t);
      u.lang = 'ja-JP'; u.voice = voice; u.rate = opt.rate || 1;
      synth.speak(u);
      return true;
    }
    if (opt.audio) {
      var a = new Audio(opt.audio);
      a.playbackRate = opt.rate || 1;
      a.play().catch(function () { if (opt.onError) opt.onError(reason()); });
      return true;
    }
    if (opt.onError) opt.onError(reason());
    return false;
  }
  function stop() { if (synth) synth.cancel(); }
  root.JLPTTTS = { supported: supported, speak: speak, stop: stop, reason: reason };
})(window);
